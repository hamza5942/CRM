const express = require('express');
const mongoose = require('mongoose');
const crypto = require('node:crypto');

const Attendance = require('../models/Attendance');
const Heartbeat = require('../models/Heartbeat');
const User = require('../models/User');
const { authMiddleware, isEmployee } = require('../middleware/authMiddleware');
const { publishWorkspaceChange } = require('../realtime');

const router = express.Router();
const HEARTBEAT_TIMEOUT_MS = 2 * 60 * 1000;
const AUTO_CLOCKOUT_MINUTES = Math.max(5, Number(process.env.AUTO_CLOCKOUT_MINUTES || 15));
const AUTO_CLOCKOUT_MS = AUTO_CLOCKOUT_MINUTES * 60 * 1000;
const KARACHI_TIME_ZONE = 'Asia/Karachi';
const KARACHI_DAY_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: KARACHI_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const KARACHI_TIME_PARTS_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: KARACHI_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function utcDayStart(date = new Date()) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function karachiDateKey(date) {
  const parts = Object.fromEntries(KARACHI_DAY_FORMATTER.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function parseBiometricRecordTime(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const raw = value.trim();
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  if (hasZone) {
    const timestamp = new Date(raw);
    return Number.isNaN(timestamp.getTime()) ? null : { timestamp, dateKey: karachiDateKey(timestamp) };
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(raw);
  if (!match) return null;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText = '0', millisecondText = '0'] = match;
  const [year, month, day, hour, minute, second] = [yearText, monthText, dayText, hourText, minuteText, secondText].map(Number);
  const millisecond = Number(millisecondText.padEnd(3, '0'));
  const localWallTime = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
  const check = new Date(localWallTime);
  if (
    check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day ||
    check.getUTCHours() !== hour || check.getUTCMinutes() !== minute || check.getUTCSeconds() !== second
  ) return null;

  // ZKTeco's timezone-less device timestamps are office-local PKT (UTC+05:00).
  return { timestamp: new Date(localWallTime - 5 * 60 * 60 * 1000), dateKey: `${yearText}-${monthText}-${dayText}` };
}

function karachiMinuteOfDay(date) {
  const parts = Object.fromEntries(KARACHI_TIME_PARTS_FORMATTER.formatToParts(date).map(({ type, value }) => [type, value]));
  return Number(parts.hour) * 60 + Number(parts.minute);
}

function startOfStoredDay(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function getAttendanceDateKey(record) {
  return record?.dateKey || (record?.date ? karachiDateKey(new Date(record.date)) : null);
}

function getSafeAttendanceDuration(checkInValue, checkOutValue, expectedDateKey, now = new Date()) {
  if (!checkInValue || !expectedDateKey) return null;
  const checkIn = new Date(checkInValue);
  const checkOut = checkOutValue ? new Date(checkOutValue) : new Date(now);
  if (Number.isNaN(checkIn.getTime()) || Number.isNaN(checkOut.getTime())) return null;
  if (karachiDateKey(checkIn) !== expectedDateKey || karachiDateKey(checkOut) !== expectedDateKey) return null;

  const diffMs = checkOut.getTime() - checkIn.getTime();
  if (diffMs < 0 || diffMs > 24 * 60 * 60 * 1000) return null;
  const totalMinutes = Math.floor(diffMs / 60_000);
  return {
    diffMs,
    totalMinutes,
    totalHours: Number((diffMs / 3_600_000).toFixed(2)),
  };
}

function isBiometricAttendance(record) {
  return record?.lastHeartbeatSource === 'biometric' || Boolean(record?.biometricPunches?.length);
}

function attendanceDateFilter(dateKey) {
  return {
    $or: [
      { dateKey },
      { dateKey: { $exists: false }, date: startOfStoredDay(dateKey) },
    ],
  };
}

function parseOfficeStartMinutes() {
  const value = process.env.OFFICE_START_TIME || '09:00';
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return 9 * 60;
  return Number(match[1]) * 60 + Number(match[2]);
}

async function calculateAttendanceMinutes(userId, startTime, endTime = new Date()) {
  if (karachiDateKey(new Date(startTime)) !== karachiDateKey(new Date(endTime))) {
    return { totalActiveMinutes: 0, totalIdleMinutes: 0 };
  }

  const totals = await Heartbeat.aggregate([
    {
      $match: {
        userId: new mongoose.Types.ObjectId(userId),
        timestamp: { $gte: startTime, $lte: endTime },
        status: { $in: ['active', 'idle'] },
      },
    },
    {
      $group: {
        _id: {
          $dateToString: { format: '%Y-%m-%d %H:%M', date: '$timestamp' },
        },
        hasActive: { $max: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } },
      },
    },
    {
      $group: {
        _id: null,
        totalActiveMinutes: { $sum: '$hasActive' },
        totalIdleMinutes: { $sum: { $cond: [{ $eq: ['$hasActive', 1] }, 0, 1] } },
      },
    },
  ]);
  const summary = totals[0] || { totalActiveMinutes: 0, totalIdleMinutes: 0 };
  return {
    totalActiveMinutes: summary.totalActiveMinutes || 0,
    totalIdleMinutes: summary.totalIdleMinutes || 0,
  };
}

router.post('/biometric-sync', async (req, res) => {
  const expectedSecret = process.env.BIOMETRIC_BRIDGE_SECRET;
  if (!expectedSecret) {
    return res.status(503).json({ error: 'Biometric bridge sync is not configured.' });
  }
  const providedSecret = req.get('x-bridge-secret') || '';
  const expectedBuffer = Buffer.from(expectedSecret);
  const providedBuffer = Buffer.from(providedSecret);
  if (expectedBuffer.length !== providedBuffer.length || !crypto.timingSafeEqual(expectedBuffer, providedBuffer)) {
    return res.status(401).json({ error: 'Unauthorized biometric bridge request.' });
  }

  const { deviceIp, logs } = req.body || {};
  if (typeof deviceIp !== 'string' || !deviceIp.trim() || !Array.isArray(logs) || logs.length > 10000) {
    return res.status(400).json({ error: 'deviceIp and a logs array of at most 10000 records are required.' });
  }

  const parsedLogs = [];
  let invalidLogs = 0;
  for (const log of logs) {
    if (!log || (typeof log.deviceUserId !== 'string' && typeof log.deviceUserId !== 'number')) {
      invalidLogs += 1;
      continue;
    }
    const pin = String(log.deviceUserId).trim();
    const parsedTime = parseBiometricRecordTime(log.recordTime);
    if (!pin || !parsedTime) {
      invalidLogs += 1;
      continue;
    }
    parsedLogs.push({ pin, ...parsedTime });
  }

  const pins = [...new Set(parsedLogs.map((log) => log.pin))];
  const employees = pins.length
    ? await User.find({ biometricPin: { $in: pins }, role: 'employee', isActive: { $ne: false } })
        .select('_id biometricPin fullName')
        .lean()
    : [];
  const employeesByPin = new Map(employees.map((employee) => [employee.biometricPin, employee]));
  const groups = new Map();
  let unmappedPins = 0;

  for (const log of parsedLogs) {
    const employee = employeesByPin.get(log.pin);
    if (!employee) {
      unmappedPins += 1;
      continue;
    }
    const key = `${employee._id.toString()}|${log.dateKey}`;
    if (!groups.has(key)) {
      groups.set(key, {
        userId: employee._id,
        employeeName: employee.fullName || 'Employee',
        dateKey: log.dateKey,
        punches: [],
      });
    }
    groups.get(key).punches.push(log.timestamp);
  }

  const groupValues = [...groups.values()];
  const userIds = [...new Map(groupValues.map((group) => [group.userId.toString(), group.userId])).values()];
  const dateKeys = [...new Set(groupValues.map((group) => group.dateKey))];
  const dates = dateKeys.map(startOfStoredDay);
  const existingRecords = userIds.length
    ? await Attendance.find({
        userId: { $in: userIds },
        $or: [
          { dateKey: { $in: dateKeys } },
          { dateKey: { $exists: false }, date: { $in: dates } },
        ],
      })
    : [];
  const attendanceByKey = new Map(existingRecords.map((record) => [
    `${record.userId.toString()}|${getAttendanceDateKey(record)}`,
    record,
  ]));

  let syncedCount = 0;
  let skippedDuplicates = 0;
  const syncedPunches = [];
  const duplicateWindowMs = 2 * 60 * 1000;
  const minimumShiftMs = 5 * 60 * 1000;
  const officeStartMinutes = parseOfficeStartMinutes();

  for (const group of groupValues) {
    group.punches.sort((left, right) => left - right);
    const key = `${group.userId.toString()}|${group.dateKey}`;
    let attendance = attendanceByKey.get(key) || null;
    const knownPunches = attendance
      ? (attendance.biometricPunches || [])
          .map((time) => new Date(time))
          .filter((time) => !Number.isNaN(time.getTime()) && karachiDateKey(time) === group.dateKey)
      : [];
    const accepted = [];

    for (const punch of group.punches) {
      const duplicate = [...knownPunches, ...accepted].some((known) => Math.abs(known.getTime() - punch.getTime()) < duplicateWindowMs);
      if (duplicate) skippedDuplicates += 1;
      else accepted.push(punch);
    }
    if (!accepted.length) continue;

    const applyPunches = (record, acceptedPunches) => {
      const allBiometricPunches = [
        ...(record.biometricPunches || []).map((time) => new Date(time)),
        ...acceptedPunches,
      ]
        .filter((time) => !Number.isNaN(time.getTime()) && karachiDateKey(time) === group.dateKey)
        .sort((left, right) => left.getTime() - right.getTime())
        .reduce((uniquePunches, punch) => {
          const previous = uniquePunches[uniquePunches.length - 1];
          if (!previous || punch.getTime() - previous.getTime() >= duplicateWindowMs) uniquePunches.push(punch);
          return uniquePunches;
        }, []);
      const checkIn = allBiometricPunches[0] || null;
      const checkOut = checkIn
        ? allBiometricPunches
            .filter((time) => time.getTime() - checkIn.getTime() >= minimumShiftMs)
            .reduce((latest, time) => !latest || time > latest ? time : latest, null)
        : null;
      const duration = checkOut ? getSafeAttendanceDuration(checkIn, checkOut, group.dateKey) : null;
      record.userId = group.userId;
      record.date = startOfStoredDay(group.dateKey);
      record.dateKey = group.dateKey;
      record.checkIn = checkIn;
      record.checkOut = checkOut;
      record.biometricPunches = allBiometricPunches;
      record.totalMinutes = duration?.totalMinutes || 0;
      record.totalActiveMinutes = duration?.totalMinutes || 0;
      record.totalIdleMinutes = 0;
      record.totalHours = duration?.totalHours || 0;
      record.attendanceStatus = checkIn && karachiMinuteOfDay(checkIn) > officeStartMinutes ? 'Late' : 'Present';
      record.lastHeartbeatAt = allBiometricPunches.reduce((latest, time) => !latest || time > latest ? time : latest, null);
      record.lastHeartbeatSource = 'biometric';
      record.autoClockedOut = false;
      record.autoClockedOutReason = undefined;
      return record;
    };

    if (!attendance) attendance = new Attendance();
    applyPunches(attendance, accepted);
    try {
      await attendance.save();
      syncedCount += accepted.length;
      syncedPunches.push(...accepted.map((punch) => ({
        employeeName: group.employeeName,
        action: punch.getTime() === attendance.checkIn.getTime()
          ? 'check-in'
          : attendance.checkOut && punch.getTime() === attendance.checkOut.getTime()
            ? 'check-out'
            : 'punch',
        recordTime: punch.toISOString(),
      })));
      attendanceByKey.set(key, attendance);
      try {
        publishWorkspaceChange(req, 'attendance', {
          action: 'biometric-sync',
          userId: group.userId.toString(),
          attendance,
          deviceIp: deviceIp.trim(),
        });
      } catch (_) {}
    } catch (error) {
      if (error.code !== 11000) throw error;
      // Another bridge request created this employee/day concurrently; reload and merge idempotently.
      const racedRecord = await Attendance.findOne({
        userId: group.userId,
        $or: [
          { dateKey: group.dateKey },
          { dateKey: { $exists: false }, date: startOfStoredDay(group.dateKey) },
        ],
      });
      if (!racedRecord) throw error;
      const racedPunches = accepted.filter((punch) => {
        const known = [
          ...(racedRecord.biometricPunches || []).map((time) => new Date(time)),
        ].filter((time) => !Number.isNaN(time.getTime()) && karachiDateKey(time) === group.dateKey);
        const duplicate = known.some((time) => Math.abs(time.getTime() - punch.getTime()) < duplicateWindowMs);
        if (duplicate) skippedDuplicates += 1;
        return !duplicate;
      });
      if (!racedPunches.length) continue;
      applyPunches(racedRecord, racedPunches);
      await racedRecord.save();
      syncedCount += racedPunches.length;
      syncedPunches.push(...racedPunches.map((punch) => ({
        employeeName: group.employeeName,
        action: punch.getTime() === racedRecord.checkIn.getTime()
          ? 'check-in'
          : racedRecord.checkOut && punch.getTime() === racedRecord.checkOut.getTime()
            ? 'check-out'
            : 'punch',
        recordTime: punch.toISOString(),
      })));
      attendanceByKey.set(key, racedRecord);
      try {
        publishWorkspaceChange(req, 'attendance', {
          action: 'biometric-sync',
          userId: group.userId.toString(),
          attendance: racedRecord,
          deviceIp: deviceIp.trim(),
        });
      } catch (_) {}
    }
  }

  return res.json({ success: true, syncedCount, skippedDuplicates, unmappedPins, invalidLogs, punches: syncedPunches });
});

/**
 * Reconciles open attendance sessions where the user's PC was shut off, slept,
 * or lost network without a clean clock-out.
 *
 * If no heartbeat has arrived for >= AUTO_CLOCKOUT_MS (default 15 minutes)
 * or if the session belongs to a previous day, this automatically clocks the user out.
 * The checkout time is backdated to the exact second of their last known heartbeat,
 * ensuring no phantom hours are accrued while the PC was off.
 */
async function autoCloseStaleAttendance(targetUserId = null, req = null) {
  try {
    const now = new Date();
    const todayKey = karachiDateKey(now);

    const filter = {
      checkIn: { $ne: null },
      checkOut: null,
    };
    if (targetUserId) {
      filter.userId = new mongoose.Types.ObjectId(targetUserId);
    }

    const openRecords = await Attendance.find(filter).lean();
    if (!openRecords.length) return [];

    const closedRecords = [];

    for (const record of openRecords) {
      const latestHeartbeat = await Heartbeat.findOne({
        userId: record.userId,
        timestamp: { $gte: record.checkIn },
      })
        .sort({ timestamp: -1 })
        .lean();

      const lastActivityTime = latestHeartbeat?.timestamp
        ? new Date(latestHeartbeat.timestamp)
        : record.lastHeartbeatAt
        ? new Date(record.lastHeartbeatAt)
        : new Date(record.checkIn);

      const msSinceActivity = now.getTime() - lastActivityTime.getTime();
      const isPastDay = getAttendanceDateKey(record) !== todayKey;
      const isStale = msSinceActivity >= AUTO_CLOCKOUT_MS;

      if (isStale || isPastDay) {
        const checkOut = new Date(Math.max(lastActivityTime.getTime(), new Date(record.checkIn).getTime()));
        const summary = await calculateAttendanceMinutes(record.userId, record.checkIn, checkOut);

        const updated = await Attendance.findOneAndUpdate(
          { _id: record._id, checkOut: null },
          {
            $set: {
              checkOut,
              totalActiveMinutes: summary.totalActiveMinutes,
              totalIdleMinutes: summary.totalIdleMinutes,
              totalMinutes: getSafeAttendanceDuration(record.checkIn, checkOut, getAttendanceDateKey(record))?.totalMinutes || 0,
              totalHours: getSafeAttendanceDuration(record.checkIn, checkOut, getAttendanceDateKey(record))?.totalHours || 0,
              autoClockedOut: true,
              autoClockedOutReason: isPastDay ? 'day_ended' : 'inactivity_timeout',
            },
          },
          { new: true }
        );

        if (updated) {
          await Heartbeat.create({
            userId: record.userId,
            status: 'offline',
            source: 'system',
            timestamp: checkOut,
          });

          try {
            publishWorkspaceChange(req, 'attendance', {
              action: 'clock-out',
              userId: record.userId.toString(),
              checkOut,
              status: 'offline',
              summary,
              autoClockedOut: true,
              reason: isPastDay ? 'day_ended' : 'inactivity_timeout',
            });
          } catch (_) {}

          closedRecords.push(updated);
        }
      }
    }

    return closedRecords;
  } catch (error) {
    console.error('Error auto-closing stale attendance:', error.message);
    return [];
  }
}

// Background sweep for environments with long-lived processes (e.g. VPS, local dev, Docker)
setInterval(() => {
  autoCloseStaleAttendance().catch((err) => {
    console.error('Background auto-clockout sweep failed:', err.message);
  });
}, 2 * 60 * 1000);

router.post('/clock-in', authMiddleware, isEmployee, async (req, res) => {
  const date = utcDayStart();
  const checkInTime = new Date();

  // Check if today's record already exists
  let attendance = await Attendance.findOne({ userId: req.user.id, date });

  if (attendance) {
    if (!attendance.checkOut) {
      // Already clocked in and currently active
      return res.json({ attendance, message: 'Already clocked in.' });
    }

    // Previously clocked out today; resume the day's attendance
    attendance.checkOut = null;
    attendance.autoClockedOut = false;
    attendance.autoClockedOutReason = undefined;
    attendance.lastHeartbeatAt = checkInTime;
    attendance.lastHeartbeatSource = 'desktop';
    await attendance.save();

    await Heartbeat.create({
      userId: req.user.id,
      status: 'active',
      source: 'desktop',
      timestamp: checkInTime,
    });

    publishWorkspaceChange(req, 'attendance', {
      action: 'clock-in',
      userId: req.user.id,
      checkIn: attendance.checkIn || checkInTime,
      status: 'active',
    });

    return res.json({ attendance, message: 'Resumed attendance for today.' });
  }

  try {
    attendance = await Attendance.create({
      userId: req.user.id,
      date,
      checkIn: checkInTime,
      lastHeartbeatAt: checkInTime,
      lastHeartbeatSource: 'desktop',
      autoClockedOut: false,
    });

    // Create an immediate active heartbeat so the status shows 'active' immediately
    await Heartbeat.create({
      userId: req.user.id,
      status: 'active',
      source: 'desktop',
      timestamp: checkInTime,
    });

    publishWorkspaceChange(req, 'attendance', {
      action: 'clock-in',
      userId: req.user.id,
      checkIn: checkInTime,
      status: 'active',
    });

    return res.status(201).json({ attendance });
  } catch (error) {
    if (error.code === 11000) {
      const existing = await Attendance.findOne({ userId: req.user.id, date });
      return res.json({ attendance: existing });
    }
    throw error;
  }
});

router.post('/clock-out', authMiddleware, isEmployee, async (req, res) => {
  const date = utcDayStart();
  const attendance = await Attendance.findOne({
    userId: req.user.id,
    date,
    checkOut: null,
    checkIn: { $ne: null },
  });

  if (!attendance) {
    return res.status(409).json({ error: 'There is no open attendance record for today.' });
  }

  const checkOut = new Date();
  const summary = await calculateAttendanceMinutes(req.user.id, attendance.checkIn, checkOut);

  const updated = await Attendance.findOneAndUpdate(
    { _id: attendance._id, checkOut: null },
    {
      $set: {
        checkOut,
        ...summary,
        autoClockedOut: false,
        autoClockedOutReason: null,
      },
    },
    { new: true, runValidators: true }
  );
  if (!updated) {
    return res.status(409).json({ error: 'Attendance has already been checked out.' });
  }

  // Create an immediate offline heartbeat
  await Heartbeat.create({
    userId: req.user.id,
    status: 'offline',
    source: 'desktop',
    timestamp: checkOut,
  });

  publishWorkspaceChange(req, 'attendance', {
    action: 'clock-out',
    userId: req.user.id,
    checkOut,
    status: 'offline',
    summary,
  });

  return res.json({ attendance: updated, summary });
});

router.post('/heartbeat', authMiddleware, isEmployee, async (req, res) => {
  const { status, source = 'desktop' } = req.body || {};
  if (!['active', 'idle', 'offline'].includes(status)) {
    return res.status(400).json({ error: 'Status must be active, idle, or offline.' });
  }

  const attendance = await Attendance.findOne({
    userId: req.user.id,
    date: utcDayStart(),
    checkIn: { $ne: null },
    checkOut: null,
  });
  if (!attendance) {
    return res.status(409).json({ error: 'Clock in before sending a heartbeat.' });
  }

  const now = new Date();

  // Desktop precedence check:
  // If desktop app is actively running (sent a heartbeat within last 90s), ignore browser tab heartbeats
  // so browser doesn't override desktop OS idle detection or duplicate pulses.
  const hasRecentDesktop =
    attendance.lastHeartbeatSource === 'desktop' &&
    attendance.lastHeartbeatAt &&
    now.getTime() - new Date(attendance.lastHeartbeatAt).getTime() < 90000;

  if (source === 'web' && hasRecentDesktop) {
    return res.json({ message: 'Desktop tracker active, web pulse bypassed.' });
  }

  const heartbeat = await Heartbeat.create({
    userId: req.user.id,
    status,
    source,
    timestamp: now,
  });

  // Deduplication check: only increment minutes if >= 45s since last counted heartbeat
  const timeSinceLast = attendance.lastHeartbeatAt
    ? now.getTime() - new Date(attendance.lastHeartbeatAt).getTime()
    : Infinity;

  const updateDoc = {
    $set: {
      lastHeartbeatAt: now,
      lastHeartbeatSource: source,
    },
  };

  if (timeSinceLast >= 45000) {
    if (status === 'active') {
      updateDoc.$inc = { totalActiveMinutes: 1 };
    } else if (status === 'idle') {
      updateDoc.$inc = { totalIdleMinutes: 1 };
    }
  }

  await Attendance.updateOne({ _id: attendance._id }, updateDoc);

  publishWorkspaceChange(req, 'attendance', {
    action: 'heartbeat',
    userId: req.user.id,
    status,
    source,
    timestamp: heartbeat.timestamp,
  });

  return res.status(201).json({ heartbeat });
});

router.get('/today', authMiddleware, async (req, res) => {
  await autoCloseStaleAttendance(req.user.id, req);

  const dateKey = karachiDateKey(new Date());

  const attendance = await Attendance.findOne({
    userId: req.user.id,
    ...attendanceDateFilter(dateKey),
  }).lean();

  if (attendance?.checkIn) {
    const duration = getSafeAttendanceDuration(
      attendance.checkIn,
      attendance.checkOut || null,
      getAttendanceDateKey(attendance)
    );
    attendance.totalMinutes = duration?.totalMinutes || 0;
    attendance.totalHours = duration?.totalHours || 0;
    attendance.totalActiveMinutes = duration?.totalMinutes || 0;
    if (!attendance.checkOut) attendance.totalIdleMinutes = 0;
  }

  return res.json({ attendance });
});

/**
 * Personal Attendance History:
 * - Employees can access ONLY their own attendance history across all days.
 * - Admins can optionally pass ?userId=... to see an employee's history.
 */
router.get('/history', authMiddleware, async (req, res) => {
  const isUserAdmin = req.user.role === 'admin';
  const targetUserId = isUserAdmin && req.query.userId ? req.query.userId : req.user.id;

  if (!mongoose.isValidObjectId(targetUserId)) {
    return res.status(400).json({ error: 'The specified user ID is invalid.' });
  }

  await autoCloseStaleAttendance(targetUserId, req);

  const filter = { userId: new mongoose.Types.ObjectId(targetUserId) };

  if (req.query.startDate || req.query.endDate) {
    filter.date = {};
    if (req.query.startDate) {
      filter.date.$gte = utcDayStart(new Date(req.query.startDate));
    }
    if (req.query.endDate) {
      filter.date.$lte = utcDayStart(new Date(req.query.endDate));
    }
  }

  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));

  const [records, total] = await Promise.all([
    Attendance.find(filter)
      .sort({ date: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Attendance.countDocuments(filter),
  ]);

  const todayKey = karachiDateKey(new Date());
  const cutoff = new Date(Date.now() - HEARTBEAT_TIMEOUT_MS);

  // If today's attendance is ongoing, calculate live active/idle minutes
  const formattedRecords = await Promise.all(
    records.map(async (record) => {
      const recordDateKey = getAttendanceDateKey(record);
      const isToday = recordDateKey === todayKey;
      const duration = record.checkIn
        ? getSafeAttendanceDuration(record.checkIn, record.checkOut || null, recordDateKey)
        : null;
      let activeMinutes = duration?.totalMinutes || 0;
      let idleMinutes = record.checkOut ? record.totalIdleMinutes || 0 : 0;
      let status = record.checkOut ? 'completed' : record.checkIn ? 'in_progress' : 'absent';

      if (isToday && !record.checkOut && record.checkIn) {
        const latestHeartbeat = await Heartbeat.findOne({
          userId: targetUserId,
          timestamp: { $gte: record.checkIn },
        })
          .sort({ timestamp: -1 })
          .lean();

        const isFresh = latestHeartbeat && latestHeartbeat.timestamp >= cutoff;
        status = isFresh ? latestHeartbeat.status : 'in_progress';

      }

      return {
        _id: record._id,
        date: record.date,
        checkIn: record.checkIn || null,
        checkOut: record.checkOut || null,
        activeMinutes,
        idleMinutes,
        totalMinutes: duration?.totalMinutes || 0,
        status,
        autoClockedOut: Boolean(record.autoClockedOut),
        autoClockedOutReason: record.autoClockedOutReason || null,
      };
    })
  );

  // Aggregate overview statistics for this employee
  const allUserRecords = await Attendance.find({ userId: targetUserId })
    .select('date dateKey totalMinutes totalActiveMinutes totalIdleMinutes checkIn checkOut')
    .lean();

  const totalActiveMinutes = allUserRecords.reduce((sum, record) => {
    const dateKey = getAttendanceDateKey(record);
    const duration = record.checkIn
      ? getSafeAttendanceDuration(record.checkIn, record.checkOut || null, dateKey)
      : null;
    return sum + (duration?.totalMinutes || 0);
  }, 0);
  const totalIdleMinutes = allUserRecords.reduce((sum, r) => sum + (r.totalIdleMinutes || 0), 0);
  const completedDays = allUserRecords.filter((r) => r.checkIn && r.checkOut).length;

  return res.json({
    records: formattedRecords,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    },
    summary: {
      totalDaysPresent: total,
      completedDays,
      totalActiveMinutes,
      totalIdleMinutes,
      averageActiveMinutes: total > 0 ? Math.round(totalActiveMinutes / total) : 0,
    },
  });
});

/**
 * Daily Attendance:
 * - Admin: lists all registered employees for the specified date.
 * - Employee: securely lists ONLY their own attendance for that date.
 */
router.get('/daily', authMiddleware, async (req, res) => {
  let dateKey = karachiDateKey(new Date());
  if (req.query.date) {
    const requestedDate = String(req.query.date).trim();
    const parsed = new Date(requestedDate);
    if (!Number.isNaN(parsed.getTime())) {
      dateKey = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
        ? requestedDate
        : karachiDateKey(parsed);
    }
  }
  const date = startOfStoredDay(dateKey);

  if (req.user.role === 'employee') {
    await autoCloseStaleAttendance(req.user.id, req);
  } else {
    await autoCloseStaleAttendance(null, req);
  }

  const cutoff = new Date(Date.now() - HEARTBEAT_TIMEOUT_MS);

  // When called by an employee, return ONLY their own record
  if (req.user.role === 'employee') {
    const employeeId = new mongoose.Types.ObjectId(req.user.id);
    const [attendanceRecord, latestHeartbeat] = await Promise.all([
      Attendance.findOne({ userId: employeeId, ...attendanceDateFilter(dateKey) }).lean(),
      Heartbeat.findOne({ userId: employeeId, timestamp: { $gte: date } })
        .sort({ timestamp: -1 })
        .lean(),
    ]);

    const clockedIn = Boolean(attendanceRecord?.checkIn && !attendanceRecord.checkOut);
    const isFresh = clockedIn && latestHeartbeat && latestHeartbeat.timestamp >= cutoff;
    const status = isFresh ? latestHeartbeat.status : 'offline';

    const duration = attendanceRecord?.checkIn
      ? getSafeAttendanceDuration(attendanceRecord.checkIn, attendanceRecord.checkOut || null, dateKey)
      : null;
    const activeMinutes = duration?.totalMinutes || 0;
    const idleMinutes = clockedIn ? 0 : attendanceRecord?.totalIdleMinutes || 0;

    const record = {
      user: {
        _id: req.user.id,
        fullName: req.user.fullName,
        email: req.user.email,
        designation: req.user.designation || '',
      },
      status,
      clockedIn,
      checkIn: attendanceRecord?.checkIn || null,
      checkOut: attendanceRecord?.checkOut || null,
      activeMinutes,
      idleMinutes,
      totalMinutes: activeMinutes + idleMinutes,
      lastHeartbeatAt: latestHeartbeat?.timestamp || null,
      autoClockedOut: Boolean(attendanceRecord?.autoClockedOut),
    };

    return res.json({ date, employees: [record], total: 1 });
  }

  // When called by an admin, return all active employees
  const employees = await User.find({ role: 'employee', isActive: { $ne: false } })
    .select('_id fullName email designation')
    .sort({ fullName: 1 })
    .lean();
  const employeeIds = employees.map((employee) => employee._id);

  const [attendanceRecords, heartbeatStats] = await Promise.all([
    Attendance.find({ userId: { $in: employeeIds }, ...attendanceDateFilter(dateKey) })
      .select('userId dateKey checkIn checkOut totalMinutes totalHours totalActiveMinutes totalIdleMinutes lastHeartbeatSource biometricPunches autoClockedOut')
      .lean(),
    employeeIds.length
      ? Heartbeat.aggregate([
          { $match: { userId: { $in: employeeIds }, timestamp: { $gte: date } } },
          { $sort: { timestamp: -1 } },
          {
            $group: {
              _id: {
                userId: '$userId',
                minute: { $dateToString: { format: '%Y-%m-%d %H:%M', date: '$timestamp' } },
              },
              status: { $first: '$status' },
              timestamp: { $first: '$timestamp' },
              hasActive: { $max: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } },
            },
          },
          { $sort: { timestamp: -1 } },
          {
            $group: {
              _id: '$_id.userId',
              status: { $first: '$status' },
              timestamp: { $first: '$timestamp' },
              activeSamples: { $sum: '$hasActive' },
              idleSamples: { $sum: { $cond: [{ $eq: ['$hasActive', 1] }, 0, 1] } },
            },
          },
        ])
      : [],
  ]);

  const attendanceByUser = new Map(attendanceRecords.map((record) => [record.userId.toString(), record]));
  const heartbeatByUser = new Map(heartbeatStats.map((heartbeat) => [heartbeat._id.toString(), heartbeat]));
  const records = employees.map((employee) => {
    const attendance = attendanceByUser.get(employee._id.toString());
    const heartbeat = heartbeatByUser.get(employee._id.toString());
    const clockedIn = Boolean(attendance?.checkIn && !attendance.checkOut);
    const isFresh = clockedIn && heartbeat && heartbeat.timestamp >= cutoff;
    const duration = attendance?.checkIn
      ? getSafeAttendanceDuration(attendance.checkIn, attendance.checkOut || null, getAttendanceDateKey(attendance) || dateKey)
      : null;
    const activeMinutes = duration?.totalMinutes || 0;
    const idleMinutes = clockedIn ? 0 : attendance?.totalIdleMinutes || 0;
    return {
      user: employee,
      status: isFresh ? heartbeat.status : 'offline',
      clockedIn,
      checkIn: attendance?.checkIn || null,
      checkOut: attendance?.checkOut || null,
      activeMinutes,
      idleMinutes,
      lastHeartbeatAt: heartbeat?.timestamp || null,
      autoClockedOut: Boolean(attendance?.autoClockedOut),
    };
  });

  return res.json({ date, employees: records, total: records.length });
});

/**
 * Live Attendance:
 * - Admin: lists all employees live status.
 * - Employee: lists only their own live status.
 */
router.get('/live', authMiddleware, async (req, res) => {
  if (req.user.role === 'employee') {
    await autoCloseStaleAttendance(req.user.id, req);
  } else {
    await autoCloseStaleAttendance(null, req);
  }

  const cutoff = new Date(Date.now() - HEARTBEAT_TIMEOUT_MS);
  const dateKey = karachiDateKey(new Date());

  if (req.user.role === 'employee') {
    const employeeId = new mongoose.Types.ObjectId(req.user.id);
    const [latestHeartbeat, openAttendance] = await Promise.all([
      Heartbeat.findOne({ userId: employeeId }).sort({ timestamp: -1 }).lean(),
      Attendance.findOne({
        userId: employeeId,
        ...attendanceDateFilter(dateKey),
        checkIn: { $ne: null },
        checkOut: null,
      }).lean(),
    ]);

    const clockedIn = Boolean(openAttendance);
    const isFresh = clockedIn && latestHeartbeat && latestHeartbeat.timestamp >= cutoff;
    return res.json({
      employees: [
        {
          user: {
            _id: req.user.id,
            fullName: req.user.fullName,
            email: req.user.email,
            designation: req.user.designation || '',
          },
          status: isFresh ? latestHeartbeat.status : 'offline',
          clockedIn,
          checkIn: openAttendance?.checkIn || null,
          checkOut: openAttendance?.checkOut || null,
          activeMinutes: openAttendance?.checkIn
            ? getSafeAttendanceDuration(openAttendance.checkIn, null, getAttendanceDateKey(openAttendance) || dateKey)?.totalMinutes || 0
            : 0,
          lastHeartbeatAt: latestHeartbeat ? latestHeartbeat.timestamp : null,
        },
      ],
    });
  }

  const employees = await User.find({ role: 'employee', isActive: { $ne: false } })
    .select('_id fullName email designation')
    .sort({ fullName: 1 })
    .lean();
  const employeeIds = employees.map((employee) => employee._id);
  const [latestHeartbeats, openAttendance] = await Promise.all([
    employeeIds.length
      ? Heartbeat.aggregate([
          { $match: { userId: { $in: employeeIds } } },
          { $sort: { userId: 1, timestamp: -1 } },
          {
            $group: {
              _id: '$userId',
              status: { $first: '$status' },
              timestamp: { $first: '$timestamp' },
            },
          },
        ])
      : [],
    employeeIds.length
      ? Attendance.find({
          userId: { $in: employeeIds },
          ...attendanceDateFilter(dateKey),
          checkIn: { $ne: null },
          checkOut: null,
        }).select('userId date dateKey checkIn checkOut totalMinutes totalActiveMinutes totalIdleMinutes').lean()
      : [],
  ]);

  const latestByUser = new Map(latestHeartbeats.map((heartbeat) => [heartbeat._id.toString(), heartbeat]));
  const attendanceByUser = new Map(openAttendance.map((record) => [record.userId.toString(), record]));
  const live = employees.map((employee) => {
    const heartbeat = latestByUser.get(employee._id.toString());
    const attendance = attendanceByUser.get(employee._id.toString());
    const clockedIn = Boolean(attendance);
    const isFresh = clockedIn && heartbeat && heartbeat.timestamp >= cutoff;
    const duration = attendance?.checkIn
      ? getSafeAttendanceDuration(attendance.checkIn, null, getAttendanceDateKey(attendance) || dateKey)
      : null;
    return {
      user: employee,
      status: isFresh ? heartbeat.status : 'offline',
      clockedIn,
      checkIn: attendance?.checkIn || null,
      checkOut: attendance?.checkOut || null,
      activeMinutes: duration?.totalMinutes || 0,
      lastHeartbeatAt: heartbeat ? heartbeat.timestamp : null,
    };
  });
  return res.json({ employees: live });
});

/**
 * Biometric machine (ZKTeco K50) punch endpoint.
 * Called by the Desktop App K50 bridge when an employee scans their finger.
 */
router.post('/biometric-punch', async (req, res) => {
  try {
    const { biometricId, punchTime, secretKey } = req.body || {};
    const expectedSecret = process.env.BIOMETRIC_SYNC_SECRET || 'crm_biometric_sync_secret_2026';

    if (secretKey && secretKey !== expectedSecret) {
      return res.status(401).json({ error: 'Unauthorized biometric punch request.' });
    }

    const numericBiometricId = Number.parseInt(biometricId, 10);
    if (Number.isNaN(numericBiometricId)) {
      return res.status(400).json({ error: 'A valid numeric biometricId is required.' });
    }

    const user = await User.findOne({ biometricId: numericBiometricId, isActive: { $ne: false } });
    if (!user) {
      return res.status(404).json({
        error: `No active employee linked to biometric ID ${numericBiometricId}. Assign this ID in the Employees page.`,
      });
    }

    const punchDate = punchTime ? new Date(punchTime) : new Date();
    if (Number.isNaN(punchDate.getTime())) {
      return res.status(400).json({ error: 'Invalid punchTime format.' });
    }

    const date = utcDayStart(punchDate);

    // Look for existing attendance record for today
    let attendance = await Attendance.findOne({ userId: user._id, date });
    let action = 'clock-in';

    if (!attendance) {
      // First punch today -> Clock In
      attendance = await Attendance.create({
        userId: user._id,
        checkIn: punchDate,
        date,
        lastHeartbeatAt: punchDate,
        lastHeartbeatSource: 'biometric',
      });

      await Heartbeat.create({
        userId: user._id,
        status: 'active',
        source: 'biometric',
        timestamp: punchDate,
      });

      publishWorkspaceChange(req, 'attendance', {
        action: 'clock-in',
        userId: user._id.toString(),
        attendance,
        source: 'biometric',
      });
    } else {
      // Record already exists for today
      // Guard against duplicate scans within 60 seconds
      const lastActionTime = attendance.checkOut || attendance.checkIn;
      if (lastActionTime && Math.abs(punchDate.getTime() - new Date(lastActionTime).getTime()) < 60_000) {
        return res.json({
          success: true,
          message: 'Ignored duplicate punch within 60 seconds.',
          action: 'duplicate-ignored',
          employee: user.fullName,
          biometricId: numericBiometricId,
          attendance,
        });
      }

      if (!attendance.checkOut) {
        // Currently clocked in -> Clock Out
        action = 'clock-out';
        const summary = await calculateAttendanceMinutes(user._id, attendance.checkIn, punchDate);
        attendance.checkOut = punchDate;
        attendance.totalActiveMinutes = summary.totalActiveMinutes;
        attendance.totalIdleMinutes = summary.totalIdleMinutes;
        attendance.autoClockedOut = false;
        attendance.autoClockedOutReason = null;
        attendance.lastHeartbeatAt = punchDate;
        attendance.lastHeartbeatSource = 'biometric';
        await attendance.save();

        publishWorkspaceChange(req, 'attendance', {
          action: 'clock-out',
          userId: user._id.toString(),
          attendance,
          source: 'biometric',
        });
      } else {
        // Already clocked out earlier today -> Re-clock In (resume shift)
        action = 'clock-in';
        attendance.checkOut = null;
        attendance.autoClockedOut = false;
        attendance.autoClockedOutReason = null;
        attendance.lastHeartbeatAt = punchDate;
        attendance.lastHeartbeatSource = 'biometric';
        await attendance.save();

        await Heartbeat.create({
          userId: user._id,
          status: 'active',
          source: 'biometric',
          timestamp: punchDate,
        });

        publishWorkspaceChange(req, 'attendance', {
          action: 'clock-in',
          userId: user._id.toString(),
          attendance,
          source: 'biometric',
        });
      }
    }

    return res.json({
      success: true,
      action,
      employee: user.fullName,
      biometricId: numericBiometricId,
      time: punchDate.toISOString(),
      message: `${user.fullName} successfully clocked ${action === 'clock-in' ? 'IN' : 'OUT'} via K50`,
      attendance,
    });
  } catch (error) {
    console.error('Biometric punch error:', error);
    return res.status(500).json({ error: error.message || 'Failed to process biometric punch.' });
  }
});

module.exports = router;
