"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle, CalendarDays, Check, ChevronDown, FilePlus2, FileText, LoaderCircle,
  MessageCircle, Pencil, Search, ShieldCheck, Trash2, X,
} from "lucide-react";
import { ApiError, apiRequest } from "../../lib/api";
import { useAuth } from "../../components/AuthContext";

const REMINDER_OPTIONS = [30, 15, 7, 3, 1];
const CATEGORIES = ["Company Registration", "License / Permit", "Domain / Hosting", "Client Contract", "Employee ID", "Other"];
const inputClass = "h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50";
const emptyForm = {
  title: "", category: "Company Registration", referenceNumber: "", entityName: "",
  registrationDate: "", expiryDate: "", reminderDaysBefore: [...REMINDER_OPTIONS],
  assignedEmployeeId: "", recipientPhone: "", notes: "", status: "Active",
};

function dateInputValue(value) {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(new Date(value));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function formatDate(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Karachi" }).format(new Date(value));
}

function daysBadgeClass(days) {
  if (days < 0) return "border-rose-200 bg-rose-50 text-rose-700";
  if (days <= 30) return "border-amber-200 bg-amber-50 text-amber-800";
  return "border-emerald-200 bg-emerald-50 text-emerald-700";
}

function statusClass(status) {
  if (status === "Expired") return "bg-rose-50 text-rose-700";
  if (status === "Expiring Soon") return "bg-amber-50 text-amber-800";
  if (status === "Renewed") return "bg-sky-50 text-sky-700";
  return "bg-emerald-50 text-emerald-700";
}

function KpiCard({ label, value, detail, icon: Icon, tone }) {
  const tones = {
    indigo: "bg-indigo-50 text-indigo-600",
    emerald: "bg-emerald-50 text-emerald-700",
    amber: "bg-amber-50 text-amber-700",
    rose: "bg-rose-50 text-rose-700",
  };
  return (
    <article className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm shadow-slate-200/40">
      <div className="flex items-start justify-between gap-4">
        <div><p className="text-sm font-medium text-slate-500">{label}</p><p className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">{value}</p><p className="mt-1 text-xs text-slate-400">{detail}</p></div>
        <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${tones[tone]}`}><Icon className="h-5 w-5" /></span>
      </div>
    </article>
  );
}

export default function DocVaultPage() {
  const { session, logout } = useAuth();
  const [documents, setDocuments] = useState([]);
  const [summary, setSummary] = useState({ total: 0, active: 0, expiringSoon: 0, expired: 0 });
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);

  const loadData = useCallback(async () => {
    try {
      const [vaultData, employeeData] = await Promise.all([
        apiRequest("doc-vault", { token: session.token }),
        apiRequest("auth/users", { token: session.token }),
      ]);
      setDocuments(Array.isArray(vaultData.documents) ? vaultData.documents : []);
      setSummary(vaultData.summary || { total: 0, active: 0, expiringSoon: 0, expired: 0 });
      setEmployees(Array.isArray(employeeData.users) ? employeeData.users.filter((person) => person.isActive !== false) : []);
      setError("");
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) logout("Your sign-in session has expired. Please sign in again.");
      else setError(requestError instanceof Error ? requestError.message : "Could not load Doc Vault.");
    } finally {
      setLoading(false);
    }
  }, [logout, session.token]);

  useEffect(() => { void loadData(); }, [loadData]);

  const categories = useMemo(() => [...new Set(documents.map((doc) => doc.category).filter(Boolean))].sort(), [documents]);
  const filteredDocuments = useMemo(() => {
    const term = search.trim().toLowerCase();
    return documents.filter((doc) => {
      const matchesTerm = !term || [doc.title, doc.referenceNumber, doc.entityName].some((value) => String(value || "").toLowerCase().includes(term));
      const matchesStatus = statusFilter === "All" || doc.status === statusFilter;
      const matchesCategory = categoryFilter === "All" || doc.category === categoryFilter;
      return matchesTerm && matchesStatus && matchesCategory;
    });
  }, [documents, search, statusFilter, categoryFilter]);

  const openCreate = () => {
    setEditing(null);
    setForm({ ...emptyForm, registrationDate: dateInputValue(new Date()), assignedEmployeeId: employees[0]?.id || "" });
    const first = employees[0];
    if (first) setForm((current) => ({ ...current, recipientPhone: first.whatsappNumber || first.phone || "" }));
    setError(""); setNotice(""); setModalOpen(true);
  };

  const openEdit = (doc) => {
    setEditing(doc);
    setForm({
      title: doc.title || "", category: doc.category || "Other", referenceNumber: doc.referenceNumber || "",
      entityName: doc.entityName || "", registrationDate: dateInputValue(doc.registrationDate),
      expiryDate: dateInputValue(doc.expiryDate), reminderDaysBefore: doc.reminderDaysBefore || [],
      assignedEmployeeId: doc.assignedEmployeeId || doc.assignedEmployee?.id || "", recipientPhone: doc.recipientPhone || "",
      notes: doc.notes || "", status: doc.status === "Renewed" ? "Renewed" : "Active",
    });
    setError(""); setNotice(""); setModalOpen(true);
  };

  const setField = (field, value) => setForm((current) => ({ ...current, [field]: value }));
  const setEmployee = (id) => {
    const employee = employees.find((person) => person.id === id);
    setForm((current) => ({ ...current, assignedEmployeeId: id, recipientPhone: employee?.whatsappNumber || employee?.phone || "" }));
  };
  const toggleReminder = (days) => setForm((current) => ({
    ...current,
    reminderDaysBefore: current.reminderDaysBefore.includes(days)
      ? current.reminderDaysBefore.filter((item) => item !== days)
      : [...current.reminderDaysBefore, days].sort((a, b) => b - a),
  }));

  const saveDocument = async (event) => {
    event.preventDefault(); setPending(true); setError(""); setNotice("");
    try {
      const body = {
        ...form,
        reminderDaysBefore: form.reminderDaysBefore.map(Number),
        recipientPhone: form.recipientPhone.trim(),
      };
      const result = await apiRequest(editing ? `doc-vault/${editing._id}` : "doc-vault", {
        method: editing ? "PUT" : "POST", token: session.token, body: JSON.stringify(body),
      });
      setNotice(editing ? "Document updated." : "Document registered.");
      setModalOpen(false); setEditing(null); setForm(emptyForm); await loadData();
      if (result.document) setNotice(editing ? "Document updated." : "Document registered.");
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) logout("Your sign-in session has expired. Please sign in again.");
      else setError(requestError instanceof Error ? requestError.message : "Could not save this document.");
    } finally { setPending(false); }
  };

  const deleteDocument = async (doc) => {
    if (!window.confirm(`Delete ${doc.title}? This cannot be undone.`)) return;
    setPending(true); setError(""); setNotice("");
    try { await apiRequest(`doc-vault/${doc._id}`, { method: "DELETE", token: session.token }); setNotice("Document deleted."); await loadData(); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Could not delete this document."); }
    finally { setPending(false); }
  };

  const testAlert = async (doc) => {
    setPending(true); setError(""); setNotice("");
    try { const result = await apiRequest(`doc-vault/${doc._id}/test-alert`, { method: "POST", token: session.token }); setNotice(result.message || "WhatsApp test alert sent."); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Could not send the WhatsApp alert."); }
    finally { setPending(false); }
  };

  return (
    <div className="mx-auto w-full max-w-[1500px] pb-10">
      <header className="mb-7 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="mb-2 text-xs font-semibold tracking-[0.16em] text-indigo-600 uppercase">Compliance & renewals</p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">Doc Vault — Document &amp; Expiry Tracker</h1>
          <p className="mt-2 text-sm text-slate-500">Keep registrations, contracts, and permits on schedule with WhatsApp renewal reminders.</p>
        </div>
        <button className="inline-flex h-10 items-center justify-center gap-2 self-start rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 sm:self-auto" onClick={openCreate} type="button"><FilePlus2 className="h-4 w-4" />Register document</button>
      </header>

      {error && !modalOpen && <p className="mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700" role="alert">{error}</p>}
      {notice && !modalOpen && <p className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">{notice}</p>}

      <section aria-label="Document summary" className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard detail="Across all categories" icon={FileText} label="Total Documents" tone="indigo" value={summary.total} />
        <KpiCard detail="More than 30 days remaining" icon={ShieldCheck} label="Active" tone="emerald" value={summary.active} />
        <KpiCard detail="Due within 30 days" icon={CalendarDays} label="Expiring Soon" tone="amber" value={summary.expiringSoon} />
        <KpiCard detail="Past the expiry date" icon={AlertTriangle} label="Expired" tone="rose" value={summary.expired} />
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm shadow-slate-200/40">
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:px-5">
          <label className="relative min-w-0 flex-1"><Search aria-hidden="true" className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" /><input aria-label="Search documents" className={`${inputClass} pl-9`} onChange={(event) => setSearch(event.target.value)} placeholder="Search title, reference, or entity" value={search} /></label>
          <label className="relative"><span className="sr-only">Filter by status</span><select className={`${inputClass} appearance-none pr-9 sm:w-44`} onChange={(event) => setStatusFilter(event.target.value)} value={statusFilter}>{["All", "Expiring Soon", "Expired", "Active", "Renewed"].map((status) => <option key={status}>{status}</option>)}</select><ChevronDown className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-slate-400" /></label>
          <label className="relative"><span className="sr-only">Filter by category</span><select className={`${inputClass} appearance-none pr-9 sm:w-52`} onChange={(event) => setCategoryFilter(event.target.value)} value={categoryFilter}><option>All</option>{categories.map((category) => <option key={category}>{category}</option>)}</select><ChevronDown className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-slate-400" /></label>
        </div>

        {loading ? <div className="flex items-center justify-center gap-2 px-6 py-16 text-sm text-slate-500"><LoaderCircle className="h-4 w-4 animate-spin" />Loading documents…</div> : filteredDocuments.length === 0 ? (
          <div className="px-6 py-16 text-center"><span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600"><FileText className="h-6 w-6" /></span><p className="mt-4 text-sm font-semibold text-slate-800">{documents.length ? "No matching documents" : "Your vault is empty"}</p><p className="mt-1 text-sm text-slate-500">{documents.length ? "Try another search or filter." : "Register a document to start tracking renewal dates."}</p></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] text-left text-sm">
              <thead className="bg-slate-50/80 text-[11px] font-semibold tracking-wide text-slate-500 uppercase"><tr><th className="px-5 py-3">Document</th><th className="px-4 py-3">Category / Entity</th><th className="px-4 py-3">Registered</th><th className="px-4 py-3">Expiry / Days left</th><th className="px-4 py-3">Assigned employee</th><th className="px-4 py-3">Status</th><th className="px-5 py-3 text-right">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDocuments.map((doc) => (
                  <tr className="align-top transition hover:bg-slate-50/60" key={doc._id}>
                    <td className="px-5 py-4"><p className="max-w-52 font-semibold text-slate-900">{doc.title}</p><p className="mt-1 text-xs text-slate-500">{doc.referenceNumber ? `Ref: ${doc.referenceNumber}` : "No reference number"}</p></td>
                    <td className="px-4 py-4"><p className="font-medium text-slate-700">{doc.category}</p><p className="mt-1 text-xs text-slate-500">{doc.entityName || "No entity listed"}</p></td>
                    <td className="whitespace-nowrap px-4 py-4 text-slate-600">{formatDate(doc.registrationDate)}</td>
                    <td className="px-4 py-4"><p className="whitespace-nowrap font-medium text-slate-800">{formatDate(doc.expiryDate)}</p><span className={`mt-1.5 inline-flex rounded-full border px-2.5 py-1 text-[11px] font-semibold ${daysBadgeClass(doc.daysRemaining)}`}>{doc.daysRemaining < 0 ? `${Math.abs(doc.daysRemaining)}d overdue` : doc.daysRemaining === 0 ? "Expires today" : `${doc.daysRemaining}d left`}</span></td>
                    <td className="px-4 py-4"><p className="font-medium text-slate-700">{doc.assignedEmployee?.fullName || "Employee unavailable"}</p><p className="mt-1 text-xs text-slate-500">{doc.recipientPhone || doc.assignedEmployee?.whatsappNumber || doc.assignedEmployee?.phone || "No WhatsApp number"}</p></td>
                    <td className="px-4 py-4"><span className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold ${statusClass(doc.status)}`}>{doc.status}</span></td>
                    <td className="px-5 py-4"><div className="flex justify-end gap-1.5">
                      <button aria-label={`Edit or renew ${doc.title}`} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50" disabled={pending} onClick={() => openEdit(doc)} type="button"><Pencil className="h-3.5 w-3.5" /><span>Renew / Edit</span></button>
                      <button aria-label={`Send WhatsApp alert for ${doc.title}`} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-200 px-2.5 text-xs font-medium text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-50" disabled={pending || !doc.recipientPhone} onClick={() => testAlert(doc)} title={doc.recipientPhone ? "Send WhatsApp alert now" : "Add a WhatsApp number to send an alert"} type="button"><MessageCircle className="h-3.5 w-3.5" /><span>Send Alert</span></button>
                      <button aria-label={`Delete ${doc.title}`} className="flex h-9 w-9 items-center justify-center rounded-lg border border-rose-200 text-rose-700 transition hover:bg-rose-50 disabled:opacity-50" disabled={pending} onClick={() => deleteDocument(doc)} title="Delete document" type="button"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="border-t border-slate-100 px-5 py-3 text-xs text-slate-400">Showing {filteredDocuments.length} of {documents.length} documents · dates shown in Pakistan time</div>
      </section>

      {modalOpen && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/50 p-0 backdrop-blur-sm sm:items-center sm:p-5" onMouseDown={(event) => { if (event.target === event.currentTarget) setModalOpen(false); }}>
          <section aria-labelledby="doc-vault-modal-title" aria-modal="true" className="max-h-[95vh] w-full max-w-3xl overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl sm:p-7" role="dialog">
            <div className="mb-6 flex items-start justify-between gap-4"><div><p className="text-xs font-semibold tracking-[0.15em] text-indigo-600 uppercase">Document record</p><h2 className="mt-1 text-xl font-semibold text-slate-950" id="doc-vault-modal-title">{editing ? "Renew / edit document" : "Register a document"}</h2><p className="mt-1 text-sm text-slate-500">Set the renewal owner and expiry milestones for WhatsApp alerts.</p></div><button aria-label="Close dialog" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700" onClick={() => setModalOpen(false)} type="button"><X className="h-4 w-4" /></button></div>
            {error && <p className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-700" role="alert">{error}</p>}
            <form className="grid gap-4 sm:grid-cols-2" onSubmit={saveDocument}>
              <label className="text-sm font-medium text-slate-700 sm:col-span-2">Document title<input autoFocus className={`${inputClass} mt-1.5`} onChange={(event) => setField("title", event.target.value)} placeholder="e.g. SECP Filing, Domain SSL, Client Contract" required value={form.title} /></label>
              <label className="text-sm font-medium text-slate-700">Category<input className={`${inputClass} mt-1.5`} list="doc-vault-categories" onChange={(event) => setField("category", event.target.value)} required value={form.category} /><datalist id="doc-vault-categories">{CATEGORIES.map((category) => <option key={category} value={category} />)}</datalist></label>
              <label className="text-sm font-medium text-slate-700">Reference number<input className={`${inputClass} mt-1.5`} onChange={(event) => setField("referenceNumber", event.target.value)} placeholder="Registration or document ID" value={form.referenceNumber} /></label>
              <label className="text-sm font-medium text-slate-700">Company, client, or holder<input className={`${inputClass} mt-1.5`} onChange={(event) => setField("entityName", event.target.value)} placeholder="Entity name" value={form.entityName} /></label>
              <label className="text-sm font-medium text-slate-700">Status<select className={`${inputClass} mt-1.5`} onChange={(event) => setField("status", event.target.value)} value={form.status}><option value="Active">Active (automatic)</option><option value="Renewed">Marked renewed</option></select></label>
              <label className="text-sm font-medium text-slate-700">Registration date<input className={`${inputClass} mt-1.5`} onChange={(event) => setField("registrationDate", event.target.value)} required type="date" value={form.registrationDate} /></label>
              <label className="text-sm font-medium text-slate-700">Expiry date<input className={`${inputClass} mt-1.5`} onChange={(event) => setField("expiryDate", event.target.value)} required type="date" value={form.expiryDate} /></label>
              <fieldset className="sm:col-span-2"><legend className="text-sm font-medium text-slate-700">WhatsApp reminder milestones</legend><div className="mt-2 flex flex-wrap gap-2">{REMINDER_OPTIONS.map((days) => { const checked = form.reminderDaysBefore.includes(days); return <label className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm transition ${checked ? "border-indigo-200 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-500 hover:bg-slate-50"}`} key={days}><input checked={checked} className="sr-only" onChange={() => toggleReminder(days)} type="checkbox" /><span className={`flex h-4 w-4 items-center justify-center rounded border ${checked ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300 bg-white"}`}>{checked && <Check className="h-3 w-3" />}</span>{days} days</label>; })}</div><p className="mt-1.5 text-xs text-slate-400">A same-day alert is always sent when a document expires today.</p></fieldset>
              <label className="text-sm font-medium text-slate-700">Assigned active employee<select className={`${inputClass} mt-1.5`} onChange={(event) => setEmployee(event.target.value)} required value={form.assignedEmployeeId}><option value="">Choose employee</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName} · {employee.email}</option>)}</select></label>
              <label className="text-sm font-medium text-slate-700">WhatsApp number<input className={`${inputClass} mt-1.5`} onChange={(event) => setField("recipientPhone", event.target.value)} placeholder="923001234567" value={form.recipientPhone} /><span className="mt-1 block text-xs font-normal text-slate-400">Auto-filled from the employee profile; you can override it.</span></label>
              <label className="text-sm font-medium text-slate-700 sm:col-span-2">Notes<textarea className="mt-1.5 min-h-24 w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm text-slate-900 outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50" onChange={(event) => setField("notes", event.target.value)} placeholder="Optional renewal notes" value={form.notes} /></label>
              <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:col-span-2 sm:flex-row sm:justify-end"><button className="inline-flex h-11 items-center justify-center rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50" onClick={() => setModalOpen(false)} type="button">Cancel</button><button className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-wait disabled:opacity-60" disabled={pending || employees.length === 0} type="submit">{pending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <FilePlus2 className="h-4 w-4" />}{pending ? "Saving…" : editing ? "Save document" : "Register document"}</button></div>
              {employees.length === 0 && <p className="text-xs text-amber-700 sm:col-span-2">Add an active employee before registering a document.</p>}
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
