const mongoose = require('mongoose');

const sentReminderSchema = new mongoose.Schema(
  {
    daysBefore: { type: Number, required: true, min: 0 },
    sentAt: { type: Date, required: true, default: Date.now },
    forExpiryDate: { type: Date, required: true },
  },
  { _id: false }
);

const trackedDocumentSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    category: { type: String, required: true, trim: true, default: 'Other' },
    referenceNumber: { type: String, trim: true, default: '' },
    entityName: { type: String, trim: true, default: '' },
    registrationDate: { type: Date, required: true },
    expiryDate: { type: Date, required: true, index: true },
    reminderDaysBefore: { type: [Number], default: [30, 15, 7, 3, 1] },
    assignedEmployeeId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    recipientPhone: { type: String, trim: true, default: '' },
    notes: { type: String, trim: true, default: '' },
    status: { type: String, enum: ['Active', 'Expiring Soon', 'Expired', 'Renewed'], default: 'Active' },
    sentReminders: { type: [sentReminderSchema], default: [] },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

trackedDocumentSchema.index({ expiryDate: 1, status: 1 });

module.exports = mongoose.model('TrackedDocument', trackedDocumentSchema);
