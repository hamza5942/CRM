const express = require('express');

const Attendance = require('../models/Attendance');
const Leave = require('../models/Leave');
const Task = require('../models/Task');
const User = require('../models/User');
const { authMiddleware, isAdmin } = require('../middleware/authMiddleware');

const router = express.Router();
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const START_TIME = process.env.REPORT_WORKDAY_START || '09:00';
const END_TIME = process.env.REPORT_WORKDAY_END || '17:00';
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

function safeAttendanceMinutes(checkInValue, checkOutValue, dateKey, now = new Date()) {
  if (!checkInValue || !dateKey) return 0;
  const checkIn = new Date(checkInValue);
  const checkOut = checkOutValue ? new Date(checkOutValue) : new Date(now);
  if (Number.isNaN(checkIn.getTime()) || Number.isNaN(checkOut.getTime())) return 0;
  if (karachiDateKey(checkIn) !== dateKey || karachiDateKey(checkOut) !== dateKey) return 0;
  const diffMs = checkOut.getTime() - checkIn.getTime();
  if (diffMs < 0 || diffMs > 24 * 60 * 60 * 1000) return 0;
  return Math.floor(diffMs / 60_000);
}

function utcDate(year, month, day = 1) {
  return new Date(Date.UTC(year, month - 1, day));
}

function isWeekday(date) {
  const day = date.getUTCDay();
  return day !== 0 && day !== 6;
}

function workingDates(start, end) {
  const dates = [];
  for (let date = new Date(start); date < end; date.setUTCDate(date.getUTCDate() + 1)) {
    if (isWeekday(date)) dates.push(date.toISOString().slice(0, 10));
  }
  return dates;
}

function timeMinutes(value, fallback) {
  const match = /^(\d{2}):(\d{2})$/.exec(value || '');
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return fallback;
  return Number(match[1]) * 60 + Number(match[2]);
}

function utcMinuteOfDay(value) {
  const date = new Date(value);
  return date.getUTCHours() * 60 + date.getUTCMinutes();
}

function scoreFor(attendance, tasks) {
  const taskCompletionRate = tasks.total ? (tasks.completed / tasks.total) * 100 : 0;
  const attendanceRate = attendance.workingDays
    ? (attendance.presentDays / attendance.workingDays) * 100
    : 0;
  const punctualityRate = attendance.presentDays
    ? ((attendance.presentDays - attendance.lateArrivals) / attendance.presentDays) * 100
    : 0;
  // Monthly score = 60% task completion + 40% attendance/punctuality (equal split).
  const attendancePunctualityRate = (attendanceRate + punctualityRate) / 2;
  return {
    taskCompletionRate,
    attendanceRate,
    punctualityRate,
    attendancePunctualityRate,
    score: Math.round((taskCompletionRate * 0.6 + attendancePunctualityRate * 0.4) * 10) / 10,
  };
}

function performanceStatus(score) {
  if (score >= 85) return 'top_performer';
  if (score < 60) return 'needs_attention';
  return 'on_track';
}

function buildAttendance(records, leaveDates, dates, startMinutes, endMinutes) {
  const byDate = new Map(records.map((record) => [new Date(record.date).toISOString().slice(0, 10), record]));
  const eligibleDates = dates.filter((date) => !leaveDates.has(date));
  let presentDays = 0;
  let lateArrivals = 0;
  let earlyLeaves = 0;
  let totalMinutes = 0;
  const dayRecords = dates.map((date) => {
    const record = byDate.get(date);
    if (leaveDates.has(date)) return { date, status: 'leave', checkIn: null, checkOut: null, hoursWorked: 0 };
    if (!record || !record.checkIn) return { date, status: 'absent', checkIn: null, checkOut: null, hoursWorked: 0 };

    presentDays += 1;
    const isLate = utcMinuteOfDay(record.checkIn) > startMinutes;
    const isEarly = Boolean(record.checkOut && utcMinuteOfDay(record.checkOut) < endMinutes);
    if (isLate) lateArrivals += 1;
    if (isEarly) earlyLeaves += 1;
    const currentDateKey = karachiDateKey(new Date());
    const clockEnd = record.checkOut || (date === currentDateKey ? new Date() : null);
    const workedMinutes = clockEnd
      ? safeAttendanceMinutes(record.checkIn, record.checkOut || clockEnd, date)
      : 0;
    totalMinutes += workedMinutes;
    return {
      date,
      status: isLate ? 'late' : 'present',
      checkIn: record.checkIn,
      checkOut: record.checkOut || null,
      hoursWorked: Math.round((workedMinutes / 60) * 100) / 100,
      earlyLeave: isEarly,
    };
  });

  return {
    workingDays: eligibleDates.length,
    presentDays,
    absentDays: Math.max(0, eligibleDates.length - presentDays),
    lateArrivals,
    earlyLeaves,
    totalHoursWorked: Math.round((totalMinutes / 60) * 100) / 100,
    dayRecords,
  };
}

function buildTaskMetrics(tasks) {
  const completed = tasks.filter((task) => task.status === 'completed').length;
  const inProgress = tasks.filter((task) => task.status === 'in_progress').length;
  const pending = tasks.filter((task) => task.status === 'pending').length;
  return {
    total: tasks.length,
    completed,
    inProgress,
    pending,
    // Task has no dueDate field, so an overdue count cannot be derived reliably.
    overdue: null,
    completionRate: tasks.length ? Math.round((completed / tasks.length) * 1000) / 10 : 0,
    items: tasks.map((task) => ({
      id: task._id.toString(),
      title: task.taskTitle,
      status: task.status,
      date: task.date,
      updatedAt: task.updatedAt,
    })),
  };
}

router.get('/monthly', authMiddleware, isAdmin, async (req, res) => {
  const month = typeof req.query.month === 'string' ? req.query.month : '';
  if (!MONTH_PATTERN.test(month)) {
    return res.status(400).json({ error: 'month must use the YYYY-MM format.' });
  }
  const requestedMonth = month.split('-').map(Number);
  const now = new Date();
  if (requestedMonth[0] > now.getUTCFullYear() || (requestedMonth[0] === now.getUTCFullYear() && requestedMonth[1] > now.getUTCMonth() + 1)) {
    return res.status(400).json({ error: 'Reports are available for the current month and earlier months.' });
  }
  if (req.query.department) {
    return res.status(400).json({ error: 'Department filtering is unavailable because employee accounts do not have a department field.' });
  }

  const [year, monthNumber] = requestedMonth;
  const start = utcDate(year, monthNumber);
  const end = utcDate(year, monthNumber + 1);
  const previousStart = utcDate(year, monthNumber - 1);
  const today = now;
  const currentMonth = today.getUTCFullYear() === year && today.getUTCMonth() + 1 === monthNumber;
  const reportEnd = currentMonth
    ? utcDate(year, monthNumber, today.getUTCDate() + 1)
    : end;
  const previousReportEnd = currentMonth
    ? new Date(Math.min(start.getTime(), utcDate(year, monthNumber - 1, today.getUTCDate() + 1).getTime()))
    : start;
  const days = workingDates(start, reportEnd);
  const previousDays = workingDates(previousStart, previousReportEnd);
  const activeUsers = await User.find({ role: 'employee', isActive: { $ne: false } })
    .select('_id fullName email designation role')
    .sort({ fullName: 1 })
    .lean();
  const userIds = activeUsers.map((user) => user._id);

  const [attendanceRecords, previousAttendance, leaves, tasks, previousTasks] = userIds.length
    ? await Promise.all([
        Attendance.find({ userId: { $in: userIds }, date: { $gte: start, $lt: reportEnd } }).lean(),
        Attendance.find({ userId: { $in: userIds }, date: { $gte: previousStart, $lt: previousReportEnd } }).lean(),
        Leave.find({ userId: { $in: userIds }, status: 'approved', fromDate: { $lt: reportEnd }, toDate: { $gte: previousStart } })
          .select('userId fromDate toDate')
          .lean(),
        Task.find({ userId: { $in: userIds }, date: { $gte: start, $lt: reportEnd } }).lean(),
        Task.find({ userId: { $in: userIds }, date: { $gte: previousStart, $lt: previousReportEnd } }).lean(),
      ])
    : [[], [], [], [], []];

  const group = (items) => {
    const map = new Map();
    for (const item of items) {
      const key = item.userId.toString();
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(item);
    }
    return map;
  };
  const attendanceByUser = group(attendanceRecords);
  const previousAttendanceByUser = group(previousAttendance);
  const tasksByUser = group(tasks);
  const previousTasksByUser = group(previousTasks);
  const leaveDatesByUser = new Map();
  for (const leave of leaves) {
    const key = leave.userId.toString();
    if (!leaveDatesByUser.has(key)) leaveDatesByUser.set(key, new Set());
    const from = new Date(leave.fromDate).toISOString().slice(0, 10);
    const to = new Date(leave.toDate).toISOString().slice(0, 10);
    for (const day of [...days, ...previousDays]) {
      if (day >= from && day <= to) leaveDatesByUser.get(key).add(day);
    }
  }

  const startMinutes = timeMinutes(START_TIME, 9 * 60);
  const endMinutes = timeMinutes(END_TIME, 17 * 60);
  const priorMonth = `${String(monthNumber === 1 ? year - 1 : year).padStart(4, '0')}-${String(monthNumber === 1 ? 12 : monthNumber - 1).padStart(2, '0')}`;
  const employees = activeUsers.map((user) => {
    const id = user._id.toString();
    const employeeLeaveDates = leaveDatesByUser.get(id) || new Set();
    const attendance = buildAttendance(attendanceByUser.get(id) || [], employeeLeaveDates, days, startMinutes, endMinutes);
    attendance.calendarWorkingDays = workingDates(start, end).length;
    const taskMetrics = buildTaskMetrics(tasksByUser.get(id) || []);
    const score = scoreFor(attendance, taskMetrics);
    const previousMonthAttendance = buildAttendance(previousAttendanceByUser.get(id) || [], employeeLeaveDates, previousDays, startMinutes, endMinutes);
    const previousMonthScore = scoreFor(previousMonthAttendance, buildTaskMetrics(previousTasksByUser.get(id) || [])).score;
    return {
      id,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      designation: user.designation || '',
      attendance,
      tasks: taskMetrics,
      score: score.score,
      scoreBreakdown: score,
      previousMonthScore,
      progress: Math.round((score.score - previousMonthScore) * 10) / 10,
      status: performanceStatus(score.score),
    };
  });

  const aggregate = employees.reduce((summary, employee) => {
    summary.score += employee.score;
    summary.taskTotal += employee.tasks.total;
    summary.taskCompleted += employee.tasks.completed;
    summary.present += employee.attendance.presentDays;
    summary.working += employee.attendance.workingDays;
    return summary;
  }, { score: 0, taskTotal: 0, taskCompleted: 0, present: 0, working: 0 });

  return res.json({
    month,
    previousMonth: priorMonth,
    assumptions: {
      workingDays: 'Monday through Friday, excluding approved leave days; public holidays are not configured.',
      calendarWorkingDays: 'Full month Monday through Friday count; current-month attendance rates use elapsed weekdays to avoid counting future days as absent.',
      lateArrivalAfterUtc: START_TIME,
      earlyLeaveBeforeUtc: END_TIME,
      taskPeriod: 'Tasks are assigned to the month using Task.date; completion uses the task current status because no completion timestamp is stored.',
      progress: 'For the current month, progress compares month-to-date with the same number of calendar days in the previous month; closed months compare full months.',
      overdue: 'Overdue task count is unavailable because Task has no dueDate field; Task.date is used to group assignments into the month.',
      score: '60% task completion + 40% attendance/punctuality; attendance and punctuality each contribute half of the 40%.',
    },
    summary: {
      employeesEvaluated: employees.length,
      averageScore: employees.length ? Math.round((aggregate.score / employees.length) * 10) / 10 : 0,
      taskCompletionRate: aggregate.taskTotal ? Math.round((aggregate.taskCompleted / aggregate.taskTotal) * 1000) / 10 : 0,
      attendanceRate: aggregate.working ? Math.round((aggregate.present / aggregate.working) * 1000) / 10 : 0,
    },
    employees,
  });
});

module.exports = router;
