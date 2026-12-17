const express = require('express');
const mongoose = require('mongoose');

const TrackedDocument = require('../models/TrackedDocument');
const User = require('../models/User');
const { authMiddleware } = require('../middleware/authMiddleware');
const { sendWhatsAppMessage } = require('../utils/whatsappBot');
const { publishWorkspaceChange } = require('../realtime');

const router = express.Router();
const DEFAULT_REMINDER_DAYS = [30, 15, 7, 3, 1];
const PKT_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit',
});
const EXPIRY_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Karachi', day: '2-digit', month: 'short', year: 'numeric',
});
let reminderRunActive = false;

router.use(authMiddleware);

function pktDateKey(value) {
  const parts = Object.fromEntries(PKT_FORMATTER.formatToParts(new Date(value)).map(({ type, value: part }) => [type, part]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function dayDistance(expiryDate, today = new Date()) {
  const expiry = Date.parse(`${pktDateKey(expiryDate)}T00:00:00Z`);
  const current = Date.parse(`${pktDateKey(today)}T00:00:00Z`);
  return Math.round((expiry - current) / 86400000);
}

function documentStatus(doc, daysRemaining = dayDistance(doc.expiryDate)) {
  if (doc.status === 'Renewed') return 'Renewed';
  if (daysRemaining < 0) return 'Expired';
  if (daysRemaining <= 30) return 'Expiring Soon';
  return 'Active';
}

function normalizePakistanPhone(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  let digits = value.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = `92${digits.slice(1)}`;
  else if (digits.startsWith('3') && digits.length === 10) digits = `92${digits}`;
  return /^923\d{9}$/.test(digits) ? digits : null;
}

function parseDate(value, field) {
  const isCalendarDate = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = isCalendarDate ? new Date(`${value}T00:00:00.000Z`) : new Date(value);
  if (!value || Number.isNaN(date.getTime())) throw new Error(`${field} must be a valid date.`);
  if (isCalendarDate && date.toISOString().slice(0, 10) !== value) throw new Error(`${field} must be a valid calendar date.`);
  return date;
}

function makeReminderMessage(doc, daysRemaining) {
  const reference = doc.referenceNumber ? ` (${doc.referenceNumber})` : '';
  const when = daysRemaining === 0 ? 'Expires TODAY' : `in ${daysRemaining} day(s)`;
  return `⚠️ *Doc Vault Expiry Reminder*\n*Document:* ${doc.title}${reference}\n*Entity:* ${doc.entityName || 'N/A'}\n*Expiry Date:* ${EXPIRY_FORMATTER.format(new Date(doc.expiryDate))} (${when})\nPlease renew this document before expiration.`;
}

function serializeDocument(doc) {
  const daysRemaining = dayDistance(doc.expiryDate);
  const employee = doc.assignedEmployeeId && typeof doc.assignedEmployeeId === 'object'
    ? {
      id: doc.assignedEmployeeId._id?.toString(),
      fullName: doc.assignedEmployeeId.fullName,
      email: doc.assignedEmployeeId.email,
      phone: doc.assignedEmployeeId.phone || '',
      whatsappNumber: doc.assignedEmployeeId.whatsappNumber || '',
    }
    : null;
  return {
    ...doc,
    assignedEmployee: employee,
    assignedEmployeeId: employee?.id || doc.assignedEmployeeId?.toString(),
    daysRemaining,
    status: documentStatus(doc, daysRemaining),
  };
}

function validateDocumentBody(body, { creating = false } = {}) {
  const fields = ['title', 'category', 'referenceNumber', 'entityName', 'registrationDate', 'expiryDate', 'reminderDaysBefore', 'assignedEmployeeId', 'recipientPhone', 'notes', 'status'];
  const updates = {};
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(body, field)) updates[field] = body[field];
  }
  if (creating && (!updates.title || typeof updates.title !== 'string' || !updates.title.trim())) {
    throw new Error('A document title is required.');
  }
  for (const field of ['title', 'category', 'referenceNumber', 'entityName', 'recipientPhone', 'notes']) {
    if (updates[field] !== undefined && typeof updates[field] !== 'string') throw new Error(`${field} must be a string.`);
  }
  if (updates.title !== undefined && !updates.title.trim()) throw new Error('A document title is required.');
  if (updates.status !== undefined && !['Active', 'Expiring Soon', 'Expired', 'Renewed'].includes(updates.status)) {
    throw new Error('The document status is invalid.');
  }
  if (updates.reminderDaysBefore !== undefined) {
    if (!Array.isArray(updates.reminderDaysBefore) || updates.reminderDaysBefore.some((day) => !Number.isInteger(day) || day < 0 || day > 3650)) {
      throw new Error('Reminder days must be a list of whole numbers from 0 to 3650.');
    }
    updates.reminderDaysBefore = [...new Set(updates.reminderDaysBefore)].sort((a, b) => b - a);
  }
  for (const field of ['registrationDate', 'expiryDate']) {
    if (updates[field] !== undefined) updates[field] = parseDate(updates[field], field);
  }
  return updates;
}

async function populateDocument(query) {
  return query.populate('assignedEmployeeId', '_id fullName email phone whatsappNumber').lean();
}

async function resolveRecipient(employeeId, override, existingRecipient = '', previousEmployeeId = '') {
  if (!mongoose.isValidObjectId(employeeId)) throw new Error('Select a valid assigned employee.');
  const employee = await User.findOne({ _id: employeeId, role: 'employee', isActive: { $ne: false } })
    .select('_id phone whatsappNumber');
  if (!employee) throw new Error('The assigned employee must be an active employee.');
  const source = (typeof override === 'string' && override.trim())
    || employee.whatsappNumber
    || employee.phone
    || (String(employee._id) === String(previousEmployeeId) ? existingRecipient : '');
  const normalized = normalizePakistanPhone(source);
  if (source && normalized === null) throw new Error('WhatsApp number must be in Pakistan international format, for example 923001234567.');
  return normalized || '';
}

router.get('/', async (_req, res) => {
  const docs = await populateDocument(TrackedDocument.find({}).sort({ expiryDate: 1, title: 1 }));
  const documents = docs.map(serializeDocument);
  const summary = {
    total: documents.length,
    active: documents.filter((doc) => doc.status === 'Active').length,
    expiringSoon: documents.filter((doc) => doc.status === 'Expiring Soon').length,
    expired: documents.filter((doc) => doc.status === 'Expired').length,
  };
  return res.json({ documents, summary });
});

router.get('/employees', async (_req, res) => {
  const employees = await User.find({ role: 'employee', isActive: { $ne: false } })
    .select('_id fullName email phone whatsappNumber')
    .sort({ fullName: 1 })
    .lean();
  return res.json({ employees: employees.map((employee) => ({
    id: employee._id.toString(),
    fullName: employee.fullName,
    email: employee.email,
    phone: employee.phone || '',
    whatsappNumber: employee.whatsappNumber || '',
  })) });
});

router.post('/', async (req, res) => {
  let fields;
  try {
    fields = validateDocumentBody(req.body || {}, { creating: true });
    if (!fields.registrationDate || !fields.expiryDate || !fields.assignedEmployeeId) {
      throw new Error('Registration date, expiry date, and assigned employee are required.');
    }
    if (pktDateKey(fields.expiryDate) < pktDateKey(fields.registrationDate)) {
      throw new Error('Expiry date must be on or after registration date.');
    }
    fields.recipientPhone = await resolveRecipient(fields.assignedEmployeeId, fields.recipientPhone);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
  const document = await TrackedDocument.create({
    ...fields,
    reminderDaysBefore: fields.reminderDaysBefore ?? DEFAULT_REMINDER_DAYS,
    createdBy: req.user.id,
  });
  publishWorkspaceChange(req, 'docVault', { action: 'create', documentId: document._id.toString() });
  return res.status(201).json({ document: serializeDocument(await populateDocument(TrackedDocument.findById(document._id))) });
});

router.put('/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'The document ID is invalid.' });
  const existing = await TrackedDocument.findById(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Document not found.' });
  let updates;
  try {
    updates = validateDocumentBody(req.body || {});
    const nextRegistration = updates.registrationDate || existing.registrationDate;
    const nextExpiry = updates.expiryDate || existing.expiryDate;
    if (pktDateKey(nextExpiry) < pktDateKey(nextRegistration)) throw new Error('Expiry date must be on or after registration date.');
    if (updates.assignedEmployeeId !== undefined || updates.recipientPhone !== undefined) {
      updates.recipientPhone = await resolveRecipient(
        updates.assignedEmployeeId || existing.assignedEmployeeId.toString(),
        updates.recipientPhone,
        existing.recipientPhone,
        existing.assignedEmployeeId.toString()
      );
    }
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  const expiryChanged = updates.expiryDate && pktDateKey(updates.expiryDate) !== pktDateKey(existing.expiryDate);
  if (expiryChanged) {
    updates.sentReminders = [];
    if (existing.status === 'Renewed') updates.status = 'Active';
  }
  const document = await TrackedDocument.findByIdAndUpdate(req.params.id, { $set: updates }, {
    new: true, runValidators: true,
  });
  publishWorkspaceChange(req, 'docVault', { action: 'update', documentId: document._id.toString() });
  return res.json({ document: serializeDocument(await populateDocument(TrackedDocument.findById(document._id))) });
});

router.delete('/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'The document ID is invalid.' });
  const deleted = await TrackedDocument.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ error: 'Document not found.' });
  publishWorkspaceChange(req, 'docVault', { action: 'delete', documentId: deleted._id.toString() });
  return res.json({ message: 'Document deleted.' });
});

router.post('/:id/test-alert', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'The document ID is invalid.' });
  const doc = await populateDocument(TrackedDocument.findById(req.params.id));
  if (!doc) return res.status(404).json({ error: 'Document not found.' });
  if (!doc.recipientPhone) return res.status(400).json({ error: 'Add a valid employee WhatsApp number before sending an alert.' });
  try {
    await sendWhatsAppMessage(doc.recipientPhone, makeReminderMessage(doc, dayDistance(doc.expiryDate)));
    return res.json({ message: `WhatsApp alert sent to ${doc.recipientPhone}.` });
  } catch (error) {
    return res.status(502).json({ error: error.message || 'The WhatsApp alert could not be sent.' });
  }
});

async function runDocVaultReminderCheck() {
  if (reminderRunActive) return;
  reminderRunActive = true;
  try {
    const docs = await TrackedDocument.find({ status: { $ne: 'Renewed' } }).lean();
    for (const doc of docs) {
      const daysRemaining = dayDistance(doc.expiryDate);
      if (daysRemaining < 0) continue;
      const milestones = [...new Set([...(doc.reminderDaysBefore || DEFAULT_REMINDER_DAYS), 0])]
        .filter((daysBefore) => daysRemaining <= daysBefore)
        .sort((a, b) => b - a);
      for (const daysBefore of milestones) {
        const alreadySent = (doc.sentReminders || []).some((entry) =>
          entry.daysBefore === daysBefore && pktDateKey(entry.forExpiryDate) === pktDateKey(doc.expiryDate));
        if (alreadySent) continue;
        const recipient = normalizePakistanPhone(doc.recipientPhone);
        if (!recipient) {
          console.warn(`Doc Vault reminder skipped for document ${doc._id}: recipient WhatsApp number is missing or invalid.`);
          continue;
        }
        try {
          await sendWhatsAppMessage(recipient, makeReminderMessage(doc, daysRemaining));
          await TrackedDocument.updateOne(
            {
              _id: doc._id,
              expiryDate: doc.expiryDate,
              status: { $ne: 'Renewed' },
              sentReminders: { $not: { $elemMatch: { daysBefore, forExpiryDate: doc.expiryDate } } },
            },
            { $push: { sentReminders: { daysBefore, sentAt: new Date(), forExpiryDate: doc.expiryDate } } }
          );
          doc.sentReminders = [...(doc.sentReminders || []), { daysBefore, forExpiryDate: doc.expiryDate }];
        } catch (error) {
          console.error(`Doc Vault reminder failed for document ${doc._id} (${daysBefore} days):`, error.message);
        }
      }
    }
  } catch (error) {
    console.error('Doc Vault reminder check failed:', error.message);
  } finally {
    reminderRunActive = false;
  }
}

function startDocVaultReminderWorker() {
  void runDocVaultReminderCheck();
  const now = new Date();
  const todayKey = pktDateKey(now);
  const todayAtTen = new Date(`${todayKey}T10:00:00+05:00`);
  const nextRun = todayAtTen > now ? todayAtTen : new Date(todayAtTen.getTime() + 86400000);
  setTimeout(() => {
    void runDocVaultReminderCheck();
    setInterval(() => void runDocVaultReminderCheck(), 86400000);
  }, nextRun.getTime() - now.getTime()).unref?.();
}

module.exports = router;
module.exports.startDocVaultReminderWorker = startDocVaultReminderWorker;
