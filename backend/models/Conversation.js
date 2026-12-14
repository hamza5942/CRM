const mongoose = require('mongoose');

const lastMessageSchema = new mongoose.Schema(
  {
    text: { type: String, default: '' },
    attachmentType: { type: String, default: '' },
    senderEmail: { type: String, lowercase: true, trim: true, default: '' },
    senderName: { type: String, trim: true, default: '' },
    createdAt: { type: Date },
  },
  { _id: false }
);

const conversationSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['general', 'direct'], required: true },
    name: { type: String, trim: true, default: '' },
    participantEmails: { type: [String], default: [], lowercase: true, index: true },
    directKey: { type: String, unique: true, sparse: true, select: false },
    lastMessage: { type: lastMessageSchema, default: null },
    unreadCounts: { type: Map, of: Number, default: () => new Map() },
  },
  { timestamps: true }
);

conversationSchema.index(
  { type: 1 },
  { unique: true, partialFilterExpression: { type: 'general' } }
);

module.exports = mongoose.model('Conversation', conversationSchema);
