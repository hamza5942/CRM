const mongoose = require('mongoose');
const KARACHI_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Karachi',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function karachiDateKey(value) {
  const parts = Object.fromEntries(KARACHI_DATE_FORMATTER.formatToParts(new Date(value)).map(({ type, value: part }) => [type, part]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

const attendanceSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    checkIn: { type: Date },
    checkOut: { type: Date },
    date: { type: Date, default: Date.now },
    dateKey: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    totalMinutes: { type: Number, default: 0, min: 0 },
    totalActiveMinutes: { type: Number, default: 0, min: 0 },
    totalIdleMinutes: { type: Number, default: 0, min: 0 },
    totalHours: { type: Number, default: 0, min: 0 },
    attendanceStatus: { type: String, enum: ['Present', 'Late'], default: 'Present' },
    biometricPunches: { type: [Date], default: [] },
    lastHeartbeatAt: { type: Date },
    lastHeartbeatSource: { type: String, enum: ['desktop', 'web', 'biometric', 'manual'], default: 'desktop' },
    autoClockedOut: { type: Boolean, default: false },
    autoClockedOutReason: { type: String, trim: true },
  },
  { timestamps: true }
);

attendanceSchema.index({ userId: 1, date: 1 }, { unique: true });
attendanceSchema.index(
  { userId: 1, dateKey: 1 },
  { unique: true, partialFilterExpression: { dateKey: { $type: 'string' } } }
);

attendanceSchema.pre('validate', function setAttendanceDateKey() {
  if (!this.dateKey && this.date instanceof Date && !Number.isNaN(this.date.getTime())) {
    this.dateKey = karachiDateKey(this.date);
  }
});

module.exports = mongoose.model('Attendance', attendanceSchema);
