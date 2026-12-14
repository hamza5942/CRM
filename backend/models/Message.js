const mongoose = require('mongoose');

const attachmentSchema = new mongoose.Schema(
  {
    url: { type: String, required: true },
    originalName: { type: String, required: true, trim: true },
    mimeType: { type: String, required: true, trim: true },
    size: { type: Number, required: true, min: 0 },
    category: { type: String, enum: ['image', 'pdf', 'document', 'archive'], required: true },
  },
  { _id: false }
);

const messageSchema = new mongoose.Schema(
  {
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true, index: true },
    senderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    senderEmail: { type: String, required: true, lowercase: true, trim: true },
    senderName: { type: String, required: true, trim: true },
    text: { type: String, trim: true, maxlength: 5000, default: '' },
    attachment: { type: attachmentSchema, default: null },
    readByEmails: { type: [String], default: [], lowercase: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

messageSchema.index({ conversationId: 1, createdAt: -1 });

module.exports = mongoose.model('Message', messageSchema);
