const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { Server } = require('socket.io');

const User = require('./models/User');
const Conversation = require('./models/Conversation');

let activeSocketServer = null;
const onlineChatSockets = new Map();

function normalizedEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function getOnlineChatEmails() {
  return [...onlineChatSockets.entries()]
    .filter(([, socketIds]) => socketIds.size > 0)
    .map(([email]) => email)
    .sort();
}

function publishOnlineChatEmails(io = activeSocketServer) {
  if (io) io.to('team_chat').emit('chat:online_users', { emails: getOnlineChatEmails() });
}

function disconnectUserSockets(userId) {
  if (!activeSocketServer || !userId) return;
  activeSocketServer.in(`user:${String(userId)}`).disconnectSockets(true);
}

function isAllowedOrigin(origin, allowedOrigins = []) {
  if (!origin) return true;
  if (allowedOrigins.includes(origin)) return true;
  // Allow all localhost and 127.0.0.1 variants on any port
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  // Allow Vercel preview and production deployments
  if (/^https:\/\/[a-zA-Z0-9_-]+\.vercel\.app$/.test(origin)) return true;
  // Allow codexsolutions.pro and any subdomains (*.codexsolutions.pro)
  if (/^https?:\/\/([a-zA-Z0-9_-]+\.)?codexsolutions\.pro$/.test(origin)) return true;
  return false;
}

function attachRealtime(server, allowedOrigins = []) {
  const io = new Server(server, {
    cors: {
      origin(origin, callback) {
        if (isAllowedOrigin(origin, allowedOrigins)) {
          return callback(null, true);
        }
        return callback(new Error('Origin is not allowed by CORS.'));
      },
      methods: ['GET', 'POST'],
      credentials: true,
    },
    transports: ['websocket', 'polling'],
    pingInterval: 15000,
    pingTimeout: 10000,
  });

  io.use(async (socket, next) => {
    try {
      const token =
        socket.handshake.auth?.token ||
        socket.handshake.headers?.authorization?.replace(/^Bearer\s+/i, '');

      if (typeof token !== 'string' || !token) {
        return next(new Error('Authentication is required.'));
      }

      const payload = jwt.verify(token, process.env.JWT_SECRET);
      if (typeof payload !== 'object' || !payload.sub || !mongoose.isValidObjectId(payload.sub)) {
        return next(new Error('The authentication token is invalid.'));
      }

      const user = await User.findOne({ _id: payload.sub, isActive: { $ne: false } })
        .select('_id role fullName email isActive')
        .lean();
      if (!user || user.isActive === false || !['admin', 'employee'].includes(user.role)) {
        return next(new Error('This account is no longer active.'));
      }

      socket.data.user = {
        id: user._id.toString(),
        role: user.role,
        fullName: user.fullName,
        email: user.email,
      };
      return next();
    } catch (error) {
      console.warn('Realtime socket authentication rejected:', error.message);
      return next(error);
    }
  });

  activeSocketServer = io;

  io.on('connection', (socket) => {
    const user = socket.data.user;
    const email = normalizedEmail(user?.email);
    if (user?.role === 'admin') {
      socket.join('admins');
    }
    if (user?.id) {
      socket.join(`user:${user.id}`);
    }
    if (email && user?.id) {
      socket.join('team_chat');
      if (!onlineChatSockets.has(email)) onlineChatSockets.set(email, new Set());
      onlineChatSockets.get(email).add(socket.id);
      publishOnlineChatEmails(io);
    }

    socket.use(async ([eventName], next) => {
      if (!String(eventName || '').startsWith('chat:')) return next();
      try {
        const activeUser = await User.findOne({ _id: user.id, isActive: { $ne: false } })
          .select('_id role fullName email isActive')
          .lean();
        if (!activeUser || activeUser.isActive === false || !['admin', 'employee'].includes(activeUser.role)) {
          socket.disconnect(true);
          return;
        }
        socket.data.user.email = normalizedEmail(activeUser.email);
        socket.data.user.fullName = activeUser.fullName;
        return next();
      } catch (error) {
        return next(error);
      }
    });

    socket.on('chat:join', async ({ conversationId } = {}) => {
      if (!mongoose.isValidObjectId(conversationId)) return;
      const currentUser = socket.data.user;
      const conversation = await Conversation.findById(conversationId).select('type participantEmails').lean();
      if (!conversation) return;
      const participant = (conversation.participantEmails || []).includes(normalizedEmail(currentUser.email));
      const canJoinGeneral = conversation.type === 'general'
        && ['admin', 'employee'].includes(currentUser.role)
        && (currentUser.role === 'admin' || participant);
      if (!canJoinGeneral && !(conversation.type === 'direct' && participant)) return;
      await socket.join(`chat:${conversationId}`);
      socket.emit('chat:joined', { conversationId: String(conversationId) });
    });

    socket.on('chat:leave', ({ conversationId } = {}) => {
      if (mongoose.isValidObjectId(conversationId)) socket.leave(`chat:${conversationId}`);
    });

    const publishTyping = (eventName) => async ({ conversationId } = {}) => {
      if (!mongoose.isValidObjectId(conversationId)) return;
      const room = `chat:${conversationId}`;
      if (!socket.rooms.has(room)) return;
      const user = socket.data.user;
      socket.to(room).emit(eventName, {
        conversationId: String(conversationId),
        senderEmail: normalizedEmail(user.email),
        senderName: user.fullName,
      });
    };
    socket.on('chat:typing', publishTyping('chat:typing'));
    socket.on('chat:stop_typing', publishTyping('chat:stop_typing'));

    socket.on('disconnect', () => {
      if (!email) return;
      const socketIds = onlineChatSockets.get(email);
      socketIds?.delete(socket.id);
      if (socketIds?.size === 0) onlineChatSockets.delete(email);
      publishOnlineChatEmails(io);
    });
  });

  return io;
}

function publishWorkspaceChange(reqOrIo, resource, data = {}) {
  const io = reqOrIo && reqOrIo.app ? reqOrIo.app.get('io') : reqOrIo;
  if (!io) return;

  const payload = {
    resource,
    timestamp: new Date().toISOString(),
    ...data,
  };

  // Broadcast to all connected clients
  io.emit('workspace:changed', payload);

  // Resource-specific events for targeted listeners
  if (resource === 'attendance') {
    io.emit('attendance:updated', payload);
  } else if (resource === 'tasks') {
    io.emit('tasks:updated', payload);
  } else if (resource === 'leads') {
    io.emit('leads:updated', payload);
  } else if (resource === 'leaves') {
    io.emit('leaves:updated', payload);
  } else if (resource === 'employees') {
    io.emit('employees:updated', payload);
  }
}

module.exports = {
  attachRealtime,
  publishWorkspaceChange,
  isAllowedOrigin,
  disconnectUserSockets,
  getOnlineChatEmails,
};
