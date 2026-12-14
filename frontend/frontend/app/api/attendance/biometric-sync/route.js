const { connectToDatabase } = require('../../../../../../backend/db');
const User = require('../../../../../../backend/models/User');
const Attendance = require('../../../../../../backend/models/Attendance');

export const runtime = 'nodejs';

const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;
const DUPLICATE_WINDOW_MS = 60 * 1000;
const MIN_SHIFT_MS = 5 * 60 * 1000;

function pktDateKey(date) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function pktMidnight(dateKey) {
  return new Date(new Date(`${dateKey}T00:00:00.000Z`).getTime() - PKT_OFFSET_MS);
}

function officeStartMinutes() {
  const [hours, minutes] = (process.env.OFFICE_START_TIME || '09:00').split(':').map(Number);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return 9 * 60;
  return hours * 60 + minutes;
}

function attendanceStatus(checkIn) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Karachi',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(checkIn);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const punchMinutes = Number(values.hour) * 60 + Number(values.minute);
  return punchMinutes > officeStartMinutes() ? 'Late' : 'Present';
}

function json(data, status = 200) {
  return Response.json(data, { status });
}

export async function POST(request) {
  const expectedSecret = process.env.BIOMETRIC_BRIDGE_SECRET;
  if (!expectedSecret || request.headers.get('x-bridge-secret') !== expectedSecret) {
    return json({ success: false, message: 'Unauthorized' }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ success: false, message: 'Invalid JSON body' }, 400);
  }

  if (!Array.isArray(body?.logs)) {
    return json({ success: false, message: 'logs must be an array' }, 400);
  }

  try {
    await connectToDatabase();

    const pinValues = [...new Set(body.logs
      .map((log) => String(log?.deviceUserId ?? '').trim())
      .filter(Boolean))];
    const users = pinValues.length
      ? await User.find({ biometricPin: { $in: pinValues } }).select('_id biometricPin').lean()
      : [];
    const usersByPin = new Map(users.map((user) => [String(user.biometricPin).trim(), user]));

    const unmappedPins = [];
    const groupedLogs = new Map();
    let skippedDuplicates = 0;

    for (const log of body.logs) {
      const pin = String(log?.deviceUserId ?? '').trim();
      const user = usersByPin.get(pin);
      if (!user) {
        if (pin && !unmappedPins.includes(pin)) unmappedPins.push(pin);
        continue;
      }

      const recordTime = new Date(log?.recordTime);
      if (!log?.recordTime || Number.isNaN(recordTime.getTime())) continue;

      const date = pktDateKey(recordTime);
      const key = `${user._id}:${date}`;
      if (!groupedLogs.has(key)) groupedLogs.set(key, { user, date, punches: [] });
      groupedLogs.get(key).punches.push(recordTime);
    }

    let syncedCount = 0;
    for (const { user, date, punches } of groupedLogs.values()) {
      punches.sort((a, b) => a - b);

      const attendanceDate = pktMidnight(date);
      const nextAttendanceDate = new Date(attendanceDate.getTime() + 24 * 60 * 60 * 1000);
      let attendance = await Attendance.findOne({
        userId: user._id,
        date: { $gte: attendanceDate, $lt: nextAttendanceDate },
      });
      const existingPunches = (attendance?.biometricPunches || [])
        .map((punch) => new Date(punch))
        .filter((punch) => !Number.isNaN(punch.getTime()));
      const acceptedPunches = [...existingPunches];

      for (const punch of punches) {
        const duplicate = acceptedPunches.some(
          (seen) => Math.abs(seen.getTime() - punch.getTime()) <= DUPLICATE_WINDOW_MS
        );
        if (duplicate) {
          skippedDuplicates += 1;
        } else {
          acceptedPunches.push(punch);
        }
      }

      if (acceptedPunches.length === existingPunches.length) continue;

      acceptedPunches.sort((a, b) => a - b);
      const earliestPunch = acceptedPunches[0];
      const checkIn = attendance?.checkIn && attendance.checkIn < earliestPunch
        ? attendance.checkIn
        : earliestPunch;
      const latestPunch = acceptedPunches[acceptedPunches.length - 1];
      const hasCheckoutPunch = latestPunch.getTime() - checkIn.getTime() >= MIN_SHIFT_MS;
      const checkOut = hasCheckoutPunch
        ? (attendance?.checkOut && attendance.checkOut > latestPunch ? attendance.checkOut : latestPunch)
        : attendance?.checkOut;

      if (!attendance) {
        attendance = new Attendance({ userId: user._id, date: attendanceDate });
      }
      attendance.checkIn = checkIn;
      if (checkOut) {
        attendance.checkOut = checkOut;
        attendance.totalHours = Math.max(0, (checkOut.getTime() - checkIn.getTime()) / 3600000);
      }
      attendance.attendanceStatus = attendanceStatus(checkIn);
      attendance.biometricPunches = acceptedPunches;
      attendance.lastHeartbeatAt = latestPunch;
      attendance.lastHeartbeatSource = 'biometric';
      await attendance.save();
      syncedCount += 1;
    }

    return json({ success: true, syncedCount, skippedDuplicates, unmappedPins });
  } catch (error) {
    console.error('Biometric attendance sync failed:', error);
    return json({ success: false, message: 'Failed to sync attendance' }, 500);
  }
}
