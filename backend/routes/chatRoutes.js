const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const multer = require('multer');

const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const User = require('../models/User');
const { authMiddleware } = require('../middleware/authMiddleware');
const { getOnlineChatEmails } = require('../realtime');

const router = express.Router();
const CHAT_UPLOAD_DIR = path.join(__dirname, '..', 'uploads', 'chat');
const MAX_FILE_BYTES = 15 * 1024 * 1024;
fs.mkdirSync(CHAT_UPLOAD_DIR, { recursive: true });

const FILE_TYPES = {
  '.png': { category: 'image', mimeTypes: ['image/png'] },
  '.jpg': { category: 'image', mimeTypes: ['image/jpeg'] },
  '.jpeg': { category: 'image', mimeTypes: ['image/jpeg'] },
  '.webp': { category: 'image', mimeTypes: ['image/webp'] },
  '.gif': { category: 'image', mimeTypes: ['image/gif'] },
  '.pdf': { category: 'pdf', mimeTypes: ['application/pdf'] },
  '.doc': { category: 'document', mimeTypes: ['application/msword'] },
  '.docx': { category: 'document', mimeTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'] },
  '.xls': { category: 'document', mimeTypes: ['application/vnd.ms-excel', 'application/octet-stream'] },
  '.xlsx': { category: 'document', mimeTypes: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/octet-stream'] },
  '.csv': { category: 'document', mimeTypes: ['text/csv', 'application/vnd.ms-excel', 'application/octet-stream'] },
  '.txt': { category: 'document', mimeTypes: ['text/plain'] },
  '.zip': { category: 'archive', mimeTypes: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'] },
  '.rar': { category: 'archive', mimeTypes: ['application/vnd.rar', 'application/x-rar-compressed', 'application/octet-stream'] },
};

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function unreadMapKey(email) {
  return Buffer.from(normalizeEmail(email)).toString('base64url');
}

function getUnreadCount(conversation, email) {
  return Number(conversation?.unreadCounts?.get(unreadMapKey(email))) || 0;
}

function activeEmployeeFilter() {
  // User currently defines isActive as its only deactivation field.
  return { role: 'employee', isActive: { $ne: false } };
}

function sortedEmails(emails) {
  return [...new Set(emails.map(normalizeEmail).filter(Boolean))].sort();
}

function directConversationKey(firstEmail, secondEmail) {
  return sortedEmails([firstEmail, secondEmail]).join('|');
}

async function ensureGeneralConversation() {
  const employees = await User.find(activeEmployeeFilter()).select('email').lean();
  const participantEmails = sortedEmails(employees.map((employee) => employee.email));
  try {
    return await Conversation.findOneAndUpdate(
      { type: 'general' },
      {
        $setOnInsert: { type: 'general', name: 'All Employees' },
        $set: { name: 'All Employees', participantEmails },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    return Conversation.findOne({ type: 'general' });
  }
}

function canAccessConversation(conversation, user) {
  const email = normalizeEmail(user.email);
  if (conversation.type === 'general') {
    return user.role === 'admin' || (user.role === 'employee' && conversation.participantEmails.includes(email));
  }
  return conversation.type === 'direct' && conversation.participantEmails.includes(email);
}

async function getAccessibleConversation(conversationId, user) {
  if (!/^[a-f\d]{24}$/i.test(String(conversationId || ''))) return null;
  const conversation = await Conversation.findById(conversationId);
  if (!conversation || !canAccessConversation(conversation, user)) return null;
  return conversation;
}

function ioForRequest(req) {
  return req.app.get('io');
}

async function emitNewMessage(req, conversation, message) {
  const io = ioForRequest(req);
  if (!io) return;
  const recipientEmails = conversation.type === 'general'
    ? conversation.participantEmails
    : conversation.participantEmails;
  const recipients = await User.find({
    email: { $in: recipientEmails },
    isActive: { $ne: false },
    role: { $in: ['admin', 'employee'] },
  }).select('_id email').lean();

  let emitter = io.to(`chat:${conversation._id}`);
  if (conversation.type === 'general') emitter = emitter.to('team_chat');
  for (const recipient of recipients) emitter = emitter.to(`user:${recipient._id.toString()}`);

  emitter.emit('chat:new_message', {
    conversationId: conversation._id.toString(),
    message: message.toObject ? message.toObject() : message,
  });
}

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => callback(null, CHAT_UPLOAD_DIR),
  filename: (_req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();
    callback(null, `${crypto.randomUUID()}${extension}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_BYTES, files: 1 },
  fileFilter: (_req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();
    const type = FILE_TYPES[extension];
    if (!type || !type.mimeTypes.includes(file.mimetype.toLowerCase())) {
      const error = new Error('This file type is not allowed.');
      error.code = 'CHAT_FILE_TYPE';
      return callback(error);
    }
    return callback(null, true);
  },
});

function parseUpload(req, res, next) {
  upload.single('file')(req, res, (error) => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ success: false, message: 'File size exceeds the 15 MB limit.' });
    }
    if (error.code === 'CHAT_FILE_TYPE' || error.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({ success: false, message: error.message || 'Only one supported file can be attached.' });
    }
    return next(error);
  });
}

async function removeUploadedFile(file) {
  if (!file?.path) return;
  try {
    await fs.promises.unlink(file.path);
  } catch (_) {}
}

router.use(authMiddleware);

router.get('/conversations', async (req, res) => {
  const currentEmail = normalizeEmail(req.user.email);
  const [general, employees] = await Promise.all([
    ensureGeneralConversation(),
    User.find(activeEmployeeFilter()).select('_id fullName email role designation isActive').sort({ fullName: 1 }).lean(),
  ]);
  const peers = employees.filter((employee) => normalizeEmail(employee.email) !== currentEmail);
  const keys = peers.map((employee) => directConversationKey(currentEmail, employee.email));
  const directConversations = keys.length
    ? await Conversation.find({ type: 'direct', directKey: { $in: keys } }).select('+directKey')
    : [];
  const directByKey = new Map(directConversations.map((conversation) => [conversation.directKey, conversation]));
  const onlineEmails = new Set(getOnlineChatEmails());
  const conversations = [
    {
      id: general._id.toString(),
      type: 'general',
      name: 'All Employees',
      memberCount: employees.length,
      unreadCount: getUnreadCount(general, currentEmail),
      lastMessage: general.lastMessage || null,
    },
    ...peers.map((employee) => {
      const direct = directByKey.get(directConversationKey(currentEmail, employee.email));
      return {
        id: direct?._id.toString() || null,
        type: 'direct',
        name: employee.fullName,
        email: normalizeEmail(employee.email),
        role: employee.role,
        designation: employee.designation || '',
        online: onlineEmails.has(normalizeEmail(employee.email)),
        unreadCount: direct ? getUnreadCount(direct, currentEmail) : 0,
        lastMessage: direct?.lastMessage || null,
      };
    }),
  ];
  const unreadCount = conversations.reduce((total, conversation) => total + conversation.unreadCount, 0);
  return res.json({ conversations, unreadCount, onlineEmails: [...onlineEmails] });
});

router.post('/direct', async (req, res) => {
  const targetEmail = normalizeEmail(req.body?.targetEmail);
  if (!targetEmail || targetEmail === normalizeEmail(req.user.email)) {
    return res.status(400).json({ error: 'Choose another active employee to start a direct chat.' });
  }

  const target = await User.findOne({ ...activeEmployeeFilter(), email: targetEmail })
    .select('_id fullName email role isActive')
    .lean();
  if (!target || target.isActive === false) {
    return res.status(404).json({ error: 'That active employee could not be found.' });
  }

  const participantEmails = sortedEmails([req.user.email, target.email]);
  const directKey = directConversationKey(...participantEmails);
  let conversation;
  try {
    conversation = await Conversation.findOneAndUpdate(
      { type: 'direct', directKey },
      { $setOnInsert: { type: 'direct', name: '', participantEmails, directKey } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    conversation = await Conversation.findOne({ type: 'direct', directKey });
  }

  const io = ioForRequest(req);
  const room = `chat:${conversation._id}`;
  if (io) {
    await io.in(`user:${req.user.id}`).socketsJoin(room);
    await io.in(`user:${target._id.toString()}`).socketsJoin(room);
  }
  return res.json({ conversation, user: target });
});

router.get('/messages/:conversationId', async (req, res) => {
  const conversation = await getAccessibleConversation(req.params.conversationId, req.user);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found.' });

  const readUpdate = await Message.updateMany(
    { conversationId: conversation._id, readByEmails: { $ne: normalizeEmail(req.user.email) } },
    { $addToSet: { readByEmails: normalizeEmail(req.user.email) } }
  );
  const unreadBeforeRead = getUnreadCount(conversation, req.user.email);
  conversation.unreadCounts.set(unreadMapKey(req.user.email), 0);
  if (unreadBeforeRead > 0 || readUpdate.modifiedCount > 0) await conversation.save();
  const io = ioForRequest(req);
  if (io && (unreadBeforeRead > 0 || readUpdate.modifiedCount > 0)) {
    const activeParticipants = await User.find({
      email: { $in: conversation.participantEmails },
      isActive: { $ne: false },
      role: { $in: ['admin', 'employee'] },
    }).select('_id').lean();
    let emitter = io.to(`chat:${conversation._id}`);
    if (conversation.type === 'general') emitter = emitter.to('team_chat');
    for (const participant of activeParticipants) emitter = emitter.to(`user:${participant._id.toString()}`);
    emitter.emit('chat:read', {
      conversationId: conversation._id.toString(),
      readerEmail: normalizeEmail(req.user.email),
    });
  }

  const messages = await Message.find({ conversationId: conversation._id })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
  return res.json({
    conversation: {
      id: conversation._id.toString(),
      type: conversation.type,
      name: conversation.name,
      participantEmails: conversation.participantEmails,
    },
    messages: messages.reverse(),
  });
});

router.post('/messages', parseUpload, async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (text.length > 5000) {
    await removeUploadedFile(req.file);
    return res.status(400).json({ error: 'Messages must be 5000 characters or fewer.' });
  }
  if (!text && !req.file) {
    return res.status(400).json({ error: 'Write a message or attach a file.' });
  }

  const conversation = await getAccessibleConversation(req.body?.conversationId, req.user);
  if (!conversation) {
    await removeUploadedFile(req.file);
    return res.status(404).json({ error: 'Conversation not found.' });
  }

  const attachment = req.file
    ? {
        url: `/uploads/chat/${req.file.filename}`,
        originalName: path.basename(String(req.file.originalname).replace(/\\/g, '/')).slice(0, 180),
        mimeType: req.file.mimetype,
        size: req.file.size,
        category: FILE_TYPES[path.extname(req.file.originalname).toLowerCase()].category,
      }
    : null;
  const senderEmail = normalizeEmail(req.user.email);
  const message = await Message.create({
    conversationId: conversation._id,
    senderId: req.user.id,
    senderEmail,
    senderName: req.user.fullName,
    text,
    attachment,
    readByEmails: [senderEmail],
  });

  const createdAt = message.createdAt || new Date();
  conversation.lastMessage = {
    text,
    attachmentType: attachment?.category || '',
    senderEmail,
    senderName: req.user.fullName,
    createdAt,
  };
  const recipients = conversation.type === 'general'
    ? conversation.participantEmails
    : conversation.participantEmails;
  for (const email of recipients) {
    if (email === senderEmail) continue;
    const key = unreadMapKey(email);
    conversation.unreadCounts.set(key, (Number(conversation.unreadCounts.get(key)) || 0) + 1);
  }
  conversation.unreadCounts.set(unreadMapKey(senderEmail), 0);
  await conversation.save();

  const payloadMessage = message.toObject();
  await emitNewMessage(req, conversation, payloadMessage);
  return res.status(201).json({ message: payloadMessage, conversation: { id: conversation._id.toString(), lastMessage: conversation.lastMessage } });
});

async function authorizeChatUpload(req, res, next) {
  const filename = path.basename(req.path);
  if (!/^[a-f\d-]{36}\.[a-z\d]+$/i.test(filename)) {
    return res.status(404).json({ error: 'File not found.' });
  }
  const message = await Message.findOne({ 'attachment.url': `/uploads/chat/${filename}` })
    .select('conversationId')
    .lean();
  if (!message) return res.status(404).json({ error: 'File not found.' });
  const conversation = await Conversation.findById(message.conversationId).select('type participantEmails').lean();
  if (!conversation || !canAccessConversation(conversation, req.user)) {
    return res.status(404).json({ error: 'File not found.' });
  }
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return next();
}

router.authorizeChatUpload = authorizeChatUpload;
router.chatUploadDirectory = CHAT_UPLOAD_DIR;

module.exports = router;
