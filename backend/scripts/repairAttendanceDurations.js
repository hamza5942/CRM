const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { connectToDatabase } = require('../db');
const Attendance = require('../models/Attendance');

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

function getValidDuration(checkInValue, checkOutValue) {
  if (!checkInValue || !checkOutValue) return null;
  const checkIn = new Date(checkInValue);
  const checkOut = new Date(checkOutValue);
  if (Number.isNaN(checkIn.getTime()) || Number.isNaN(checkOut.getTime())) return null;
  if (karachiDateKey(checkIn) !== karachiDateKey(checkOut)) return null;

  const diffMs = checkOut.getTime() - checkIn.getTime();
  if (diffMs < 0 || diffMs > 24 * 60 * 60 * 1000) return null;
  return {
    totalMinutes: Math.floor(diffMs / 60_000),
    totalHours: Number((diffMs / 3_600_000).toFixed(2)),
  };
}

async function main() {
  await connectToDatabase();
  const filter = {
    $or: [
      { totalMinutes: { $gt: 1440 } },
      { totalActiveMinutes: { $gt: 1440 } },
      { totalIdleMinutes: { $gt: 1440 } },
      { totalHours: { $gt: 24 } },
    ],
  };
  const records = await Attendance.find(filter)
    .select('_id date dateKey checkIn checkOut totalMinutes totalActiveMinutes totalIdleMinutes totalHours')
    .lean();

  if (!process.argv.includes('--apply')) {
    console.log(`Found ${records.length} attendance record(s) with duration values over 24 hours. No records changed.`);
    console.log('Run with --apply to recompute valid same-day durations and reset invalid durations to zero.');
    return;
  }

  let repaired = 0;
  for (const record of records) {
    const duration = getValidDuration(record.checkIn, record.checkOut);
    const dateKey = record.checkIn
      ? karachiDateKey(record.checkIn)
      : record.dateKey || karachiDateKey(record.date);
    const values = duration
      ? {
          dateKey,
          totalMinutes: duration.totalMinutes,
          totalActiveMinutes: duration.totalMinutes,
          totalIdleMinutes: 0,
          totalHours: duration.totalHours,
        }
      : {
          dateKey,
          totalMinutes: 0,
          totalActiveMinutes: 0,
          totalIdleMinutes: 0,
          totalHours: 0,
        };

    await Attendance.updateOne({ _id: record._id }, { $set: values });
    repaired += 1;
  }

  console.log(`Repaired ${repaired} attendance record(s).`);
}

main()
  .catch((error) => {
    console.error('Attendance duration repair failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    const mongoose = require('mongoose');
    await mongoose.disconnect().catch(() => {});
  });
