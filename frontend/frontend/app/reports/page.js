"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Download,
  Search,
  TrendingDown,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import { ApiError, apiRequest } from "../../lib/api";
import { useWorkspaceUpdates } from "../../lib/realtime";
import { useAuth } from "../../components/AuthContext";

const STATUS_META = {
  top_performer: { label: "Top Performer", className: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  on_track: { label: "On Track", className: "border-sky-200 bg-sky-50 text-sky-700" },
  needs_attention: { label: "Needs Attention", className: "border-rose-200 bg-rose-50 text-rose-700" },
};

const currentDate = new Date();
const CURRENT_MONTH = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, "0")}`;

function initials(name = "") {
  return name.trim().split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase() || "EM";
}

function percent(value) {
  return `${Number(value || 0).toFixed(1).replace(/\.0$/, "")}%`;
}

function dateLabel(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(`${value}T00:00:00`));
}

function timeLabel(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

function quoteCsv(value) {
  let text = String(value ?? "");
  if (/^[=+@-]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function MetricCard({ label, value, detail, icon: Icon, color }) {
  return (
    <article className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm shadow-slate-200/40 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium text-slate-500">{label}</p>
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${color}`}><Icon aria-hidden="true" className="h-4 w-4" /></span>
      </div>
      <div className="mt-5"><p className="text-3xl font-semibold tracking-tight text-slate-950">{value}</p><p className="mt-1 text-xs text-slate-500">{detail}</p></div>
    </article>
  );
}

function BreakdownDrawer({ employee, month, onClose }) {
  if (!employee) return null;
  const completedTasks = employee.tasks.items.filter((task) => task.status === "completed");
  const openTasks = employee.tasks.items.filter((task) => task.status !== "completed");
  const scoreParts = [
    { label: "Task completion", value: employee.scoreBreakdown.taskCompletionRate, weight: "60%" },
    { label: "Attendance", value: employee.scoreBreakdown.attendanceRate, weight: "20%" },
    { label: "Punctuality", value: employee.scoreBreakdown.punctualityRate, weight: "20%" },
  ];

  return (
    <div className="fixed inset-0 z-[70] flex justify-end bg-slate-950/35" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <aside aria-label={`${employee.fullName} monthly breakdown`} aria-modal="true" className="flex h-full w-full max-w-2xl flex-col overflow-hidden bg-white shadow-2xl" role="dialog">
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-5 sm:px-7">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-sm font-semibold text-indigo-700">{initials(employee.fullName)}</div>
            <div className="min-w-0"><p className="truncate text-lg font-semibold text-slate-950">{employee.fullName}</p><p className="truncate text-sm text-slate-500">{employee.designation || "Employee"} · {month}</p></div>
          </div>
          <button aria-label="Close breakdown" className="ml-3 rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700" onClick={onClose} type="button"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex-1 space-y-6 overflow-y-auto p-5 sm:p-7">
          <section className="rounded-2xl border border-indigo-100 bg-indigo-50/50 p-5">
            <div className="flex items-end justify-between gap-4"><div><p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Monthly score</p><p className="mt-1 text-4xl font-semibold tracking-tight text-slate-950">{percent(employee.score)}</p></div><span className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${STATUS_META[employee.status].className}`}>{STATUS_META[employee.status].label}</span></div>
            <div className="mt-5 space-y-3">{scoreParts.map((part) => <div key={part.label}><div className="mb-1.5 flex justify-between text-xs"><span className="font-medium text-slate-600">{part.label} <span className="text-slate-400">· {part.weight}</span></span><span className="font-semibold text-slate-800">{percent(part.value)}</span></div><div className="h-1.5 overflow-hidden rounded-full bg-white"><div className="h-full rounded-full bg-indigo-500" style={{ width: `${Math.min(100, Math.max(0, part.value))}%` }} /></div></div>)}</div>
            <p className="mt-4 text-xs text-slate-500">Compared with {employee.previousMonthScore.toFixed(1)}% last month: <span className={employee.progress >= 0 ? "font-semibold text-emerald-700" : "font-semibold text-rose-700"}>{employee.progress >= 0 ? "+" : ""}{employee.progress.toFixed(1)} pts</span></p>
          </section>

          <section>
            <div className="mb-3 flex items-center justify-between"><div><h2 className="text-sm font-semibold text-slate-900">Attendance by day</h2><p className="mt-1 text-xs text-slate-500">{employee.attendance.presentDays} present · {employee.attendance.absentDays} absent · {employee.attendance.lateArrivals} late</p></div><span className="text-xs font-semibold text-slate-600">{employee.attendance.totalHoursWorked.toFixed(1)} hrs total</span></div>
            {employee.attendance.dayRecords.length ? <div className="overflow-hidden rounded-xl border border-slate-200"><div className="max-h-72 divide-y divide-slate-100 overflow-y-auto">{employee.attendance.dayRecords.map((day) => <div className="grid grid-cols-[1fr_auto_auto] items-center gap-3 px-4 py-2.5 text-xs" key={day.date}><span className="font-medium text-slate-700">{dateLabel(day.date)}</span><span className={`rounded-full px-2 py-1 font-medium ${day.status === "leave" ? "bg-slate-100 text-slate-600" : day.status === "absent" ? "bg-rose-50 text-rose-700" : day.status === "late" ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}>{day.status === "late" ? "Late" : day.status === "present" ? "Present" : day.status === "leave" ? "Approved leave" : "Absent"}</span><span className="text-right tabular-nums text-slate-500">{day.checkIn ? `${timeLabel(day.checkIn)}${day.checkOut ? ` – ${timeLabel(day.checkOut)}` : ""} · ${day.hoursWorked.toFixed(1)}h` : "—"}</span></div>)}</div></div> : <p className="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-sm text-slate-500">No working days in this report period.</p>}
          </section>

          <section className="grid gap-4 sm:grid-cols-2">
            {[{ label: "Completed tasks", items: completedTasks, tone: "text-emerald-700", empty: "No tasks completed this month." }, { label: "Pending / in progress", items: openTasks, tone: "text-amber-700", empty: "No open tasks for this month." }].map((group) => <div className="rounded-xl border border-slate-200 p-4" key={group.label}><div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold text-slate-900">{group.label}</h2><span className={`text-xs font-semibold ${group.tone}`}>{group.items.length}</span></div>{group.items.length ? <ul className="max-h-52 space-y-2 overflow-y-auto">{group.items.map((task) => <li className="rounded-lg bg-slate-50 px-3 py-2" key={task.id}><p className="line-clamp-2 text-xs font-medium text-slate-700">{task.title}</p><p className="mt-1 text-[10px] capitalize text-slate-400">{task.status.replaceAll("_", " ")} · {dateLabel(String(task.date || "").slice(0, 10))}</p></li>)}</ul> : <p className="py-5 text-center text-xs text-slate-400">{group.empty}</p>}</div>)}
          </section>
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[{ label: "Assigned", value: employee.tasks.total }, { label: "In progress", value: employee.tasks.inProgress }, { label: "Pending", value: employee.tasks.pending }, { label: "Overdue", value: employee.tasks.overdue ?? "—" }].map((metric) => <div className="rounded-xl border border-slate-200 px-3 py-3" key={metric.label}><p className="text-[10px] font-semibold tracking-wide text-slate-400 uppercase">{metric.label}</p><p className="mt-1 text-lg font-semibold tabular-nums text-slate-800">{metric.value}</p></div>)}</section>
          <p className="text-[11px] leading-relaxed text-slate-400">Score formula: 60% task completion and 40% attendance/punctuality (20% each). Attendance days exclude approved leave.</p>
        </div>
      </aside>
    </div>
  );
}

export default function MonthlyReportsPage() {
  const { session, logout } = useAuth();
  const [month, setMonth] = useState(CURRENT_MONTH);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sort, setSort] = useState({ key: "score", direction: "desc" });
  const [selectedEmployee, setSelectedEmployee] = useState(null);
  const requestSequence = useRef(0);

  const loadReport = useCallback(async () => {
    const requestId = ++requestSequence.current;
    setLoading(true);
    setReport(null);
    try {
      const result = await apiRequest(`admin/reports/monthly?month=${encodeURIComponent(month)}`, { token: session.token });
      if (requestId !== requestSequence.current) return;
      setReport(result);
      setError("");
    } catch (requestError) {
      if (requestId !== requestSequence.current) return;
      if (requestError instanceof ApiError && requestError.status === 401) {
        logout("Your sign-in session has expired. Please sign in again.");
      } else {
        setError(requestError instanceof Error ? requestError.message : "Could not load monthly reports.");
      }
    } finally {
      if (requestId === requestSequence.current) setLoading(false);
    }
  }, [logout, month, session.token]);

  useEffect(() => { void loadReport(); }, [loadReport]);
  useWorkspaceUpdates(session.token, ["attendance", "employees", "tasks"], loadReport);

  const visibleEmployees = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    const rows = (report?.employees || []).filter((employee) => {
      const matchesText = !normalizedSearch || `${employee.fullName} ${employee.designation} ${employee.role} ${employee.email}`.toLowerCase().includes(normalizedSearch);
      const matchesStatus = statusFilter === "all" || employee.status === statusFilter;
      return matchesText && matchesStatus;
    });
    const factor = sort.direction === "asc" ? 1 : -1;
    return rows.sort((a, b) => {
      const values = {
        name: [a.fullName, b.fullName],
        attendance: [a.attendance.presentDays, b.attendance.presentDays],
        tasks: [a.tasks.completionRate, b.tasks.completionRate],
        score: [a.score, b.score],
        progress: [a.progress, b.progress],
      };
      const [left, right] = values[sort.key] || values.score;
      if (typeof left === "string") return left.localeCompare(right) * factor;
      return ((Number(left) || 0) - (Number(right) || 0)) * factor;
    });
  }, [report, search, sort, statusFilter]);

  function changeSort(key) {
    setSort((current) => ({ key, direction: current.key === key && current.direction === "desc" ? "asc" : "desc" }));
  }

  function exportCsv() {
    const columns = ["Employee", "Designation", "Email", "Present Days", "Working Days", "Absent Days", "Late Arrivals", "Early Leaves", "Hours Worked", "Tasks Assigned", "Tasks Completed", "In Progress", "Pending", "Overdue", "Task Completion Rate", "Attendance Rate", "Monthly Score", "Previous Score", "Progress", "Status"];
    const rows = visibleEmployees.map((employee) => [employee.fullName, employee.designation, employee.email, employee.attendance.presentDays, employee.attendance.workingDays, employee.attendance.absentDays, employee.attendance.lateArrivals, employee.attendance.earlyLeaves, employee.attendance.totalHoursWorked, employee.tasks.total, employee.tasks.completed, employee.tasks.inProgress, employee.tasks.pending, employee.tasks.overdue ?? "", employee.tasks.completionRate, employee.scoreBreakdown.attendanceRate, employee.score, employee.previousMonthScore, employee.progress, STATUS_META[employee.status].label]);
    const content = [columns, ...rows].map((row) => row.map(quoteCsv).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([`\uFEFF${content}`], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `employee-monthly-report-${month}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  if (session?.role !== "admin") {
    return <div className="flex min-h-[300px] items-center justify-center text-sm text-slate-500">Admin access required.</div>;
  }

  const summary = report?.summary || { employeesEvaluated: 0, averageScore: 0, taskCompletionRate: 0, attendanceRate: 0 };

  return (
    <>
      <header className="mb-7 flex flex-col justify-between gap-5 xl:flex-row xl:items-end">
        <div><p className="mb-2 text-xs font-semibold tracking-[0.16em] text-indigo-600 uppercase">Team insights</p><h1 className="text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">Employee Monthly Reports</h1><p className="mt-2 text-sm text-slate-500">A monthly view of attendance, task delivery, and employee progress.</p></div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-500 shadow-sm"><CalendarDays aria-hidden="true" className="h-4 w-4 text-indigo-600" /><span className="sr-only">Report month</span><input aria-label="Report month" className="min-w-0 bg-transparent text-sm font-medium text-slate-700 outline-none" max={CURRENT_MONTH} onChange={(event) => setMonth(event.target.value)} type="month" value={month} /></label>
          <button className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50" disabled={!report || !visibleEmployees.length} onClick={exportCsv} type="button"><Download aria-hidden="true" className="h-4 w-4" />Export CSV</button>
        </div>
      </header>

      {error && <div className="mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">{error}</div>}

      <section aria-label="Monthly report summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard color="bg-indigo-50 text-indigo-600" detail={`${month || CURRENT_MONTH} active team members`} icon={Users} label="Employees evaluated" value={loading ? "—" : summary.employeesEvaluated} />
        <MetricCard color="bg-emerald-50 text-emerald-600" detail="Average weighted monthly score" icon={CheckCircle2} label="Team average score" value={loading ? "—" : percent(summary.averageScore)} />
        <MetricCard color="bg-sky-50 text-sky-600" detail="Completed tasks out of assigned tasks" icon={TrendingUp} label="Task completion" value={loading ? "—" : percent(summary.taskCompletionRate)} />
        <MetricCard color="bg-amber-50 text-amber-600" detail="Present days out of scheduled weekdays" icon={Clock3} label="Attendance rate" value={loading ? "—" : percent(summary.attendanceRate)} />
      </section>

      <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm shadow-slate-200/40">
        <div className="flex flex-col gap-4 border-b border-slate-100 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
          <div><h2 className="text-base font-semibold text-slate-900">All employees</h2><p className="mt-1 text-xs text-slate-500">{loading ? "Loading monthly performance…" : `${visibleEmployees.length} of ${report?.employees.length || 0} employees`}</p></div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <label className="relative min-w-0 sm:w-64"><Search aria-hidden="true" className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" /><span className="sr-only">Search employees</span><input className="h-10 w-full rounded-xl border border-slate-200 bg-white pr-3 pl-9 text-sm text-slate-700 outline-none placeholder:text-slate-400 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" onChange={(event) => setSearch(event.target.value)} placeholder="Search name or designation" value={search} /></label>
            <label className="sr-only" htmlFor="report-status">Filter by performance status</label><select className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" id="report-status" onChange={(event) => setStatusFilter(event.target.value)} value={statusFilter}><option value="all">All statuses</option><option value="top_performer">Top Performers</option><option value="needs_attention">Needs Attention</option><option value="on_track">On Track</option></select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[950px] text-left">
            <thead className="bg-slate-50/80"><tr className="text-[10px] font-bold tracking-[0.12em] text-slate-500 uppercase"><th className="px-5 py-3.5"><button className="inline-flex items-center gap-1 hover:text-slate-800" onClick={() => changeSort("name")} type="button">Employee {sort.key === "name" ? (sort.direction === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : <ArrowUpDown className="h-3 w-3" />}</button></th><th className="px-4 py-3.5"><button className="inline-flex items-center gap-1 hover:text-slate-800" onClick={() => changeSort("attendance")} type="button">Attendance {sort.key === "attendance" ? (sort.direction === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : <ArrowUpDown className="h-3 w-3" />}</button></th><th className="px-4 py-3.5"><button className="inline-flex items-center gap-1 hover:text-slate-800" onClick={() => changeSort("tasks")} type="button">Tasks {sort.key === "tasks" ? (sort.direction === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : <ArrowUpDown className="h-3 w-3" />}</button></th><th className="px-4 py-3.5"><button className="inline-flex items-center gap-1 hover:text-slate-800" onClick={() => changeSort("score")} type="button">Monthly score {sort.key === "score" ? (sort.direction === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : <ArrowUpDown className="h-3 w-3" />}</button></th><th className="px-4 py-3.5"><button className="inline-flex items-center gap-1 hover:text-slate-800" onClick={() => changeSort("progress")} type="button">Progress {sort.key === "progress" ? (sort.direction === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : <ArrowUpDown className="h-3 w-3" />}</button></th><th className="px-5 py-3.5 text-right">Action</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {!loading && visibleEmployees.map((employee) => {
                const meta = STATUS_META[employee.status] || STATUS_META.on_track;
                return <tr className="transition hover:bg-slate-50/70" key={employee.id}>
                  <td className="px-5 py-4"><div className="flex items-center gap-3"><div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-xs font-semibold text-indigo-700">{initials(employee.fullName)}</div><div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-800">{employee.fullName}</p><p className="mt-0.5 truncate text-xs text-slate-500">{employee.designation || employee.role}</p></div></div></td>
                  <td className="px-4 py-4"><p className="text-sm font-semibold tabular-nums text-slate-800">{employee.attendance.presentDays}<span className="font-normal text-slate-400"> / {employee.attendance.workingDays}</span></p><div className="mt-1.5 flex flex-wrap gap-1.5"><span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">{employee.attendance.lateArrivals} late</span><span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">{employee.attendance.earlyLeaves} early</span></div></td>
                  <td className="px-4 py-4"><p className="text-sm font-semibold tabular-nums text-slate-800">{employee.tasks.completed}<span className="font-normal text-slate-400"> / {employee.tasks.total}</span></p><div className="mt-2 h-1.5 w-28 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.min(100, employee.tasks.completionRate)}%` }} /></div><p className="mt-1 text-[10px] text-slate-400">{percent(employee.tasks.completionRate)} complete</p></td>
                  <td className="px-4 py-4"><div className="flex flex-col items-start gap-1.5"><span className="rounded-lg bg-indigo-50 px-2.5 py-1 text-base font-bold tabular-nums text-indigo-700">{percent(employee.score)}</span><span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.className}`}>{meta.label}</span></div></td>
                  <td className="px-4 py-4"><span className={`inline-flex items-center gap-1 text-sm font-semibold tabular-nums ${employee.progress >= 0 ? "text-emerald-700" : "text-rose-700"}`}>{employee.progress >= 0 ? <TrendingUp aria-hidden="true" className="h-4 w-4" /> : <TrendingDown aria-hidden="true" className="h-4 w-4" />}{employee.progress >= 0 ? "+" : ""}{employee.progress.toFixed(1)} pts</span><p className="mt-1 text-[10px] text-slate-400">vs. previous month</p></td>
                  <td className="px-5 py-4 text-right"><button className="rounded-lg border border-indigo-200 bg-indigo-50/60 px-3 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100" onClick={() => setSelectedEmployee(employee)} type="button">View Breakdown</button></td>
                </tr>;
              })}
              {!loading && visibleEmployees.length === 0 && <tr><td className="px-6 py-14 text-center" colSpan={6}><div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-400"><Search className="h-4 w-4" /></div><p className="mt-3 text-sm font-medium text-slate-700">{report?.employees.length ? "No employees match these filters" : "No active employees found"}</p><p className="mt-1 text-xs text-slate-500">{report?.employees.length ? "Try another name or status." : "Employee monthly results will appear here."}</p></td></tr>}
              {loading && <tr><td className="px-6 py-14 text-center text-sm text-slate-500" colSpan={6}>Loading employee reports…</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="flex flex-col gap-1 border-t border-slate-100 bg-slate-50/50 px-5 py-3 text-[11px] leading-relaxed text-slate-500"><div className="flex flex-col gap-1 sm:flex-row sm:justify-between"><span>Score = 60% task completion + 20% attendance + 20% punctuality.</span><span>{report?.assumptions?.workingDays || "Weekdays only; approved leave excluded."} Cutoffs use UTC.</span></div>{report?.assumptions && <><p>{report.assumptions.calendarWorkingDays}</p><p>{report.assumptions.taskPeriod} {report.assumptions.overdue}</p></>}</div>
      </section>
      <BreakdownDrawer employee={selectedEmployee} month={month} onClose={() => setSelectedEmployee(null)} />
    </>
  );
}
