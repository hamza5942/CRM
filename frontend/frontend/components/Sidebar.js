"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ChevronRight, Download, Laptop, LogOut, PanelLeftClose, X } from "lucide-react";
import CompanyLogo from "./CompanyLogo";
import { useAuth } from "./AuthContext";
import { apiRequest } from "../lib/api";
import { useRealtimeStatus, useWorkspaceUpdates } from "../lib/realtime";

const DEFAULT_DOWNLOAD_URL =
  process.env.NEXT_PUBLIC_TRACKER_DOWNLOAD_URL ||
  "https://github.com/hamza5942/CRM/releases/download/v1.0.0/Employee.Tracker.Setup.1.0.0.exe";

const navigation = [
  { label: "Dashboard", href: "/", icon: "grid" },
  { label: "CRM Pipelines", href: "/crm", icon: "pipeline" },
  { label: "Attendance", href: "/attendance", icon: "clock" },
  { label: "Task Sheets", href: "/tasks", icon: "check" },
  { label: "Employees", href: "/employees", icon: "users" },
  { label: "Team Chat", href: "/team-chat", icon: "chat", unread: true },
  { label: "Reports", href: "/reports", icon: "reports" },
  { label: "Doc Vault", href: "/doc-vault", icon: "vault", count: true },
  { label: "Codex Suite", href: "/suite", icon: "suite", badge: "Suite" },
];

function NavIcon({ name }) {
  const paths = {
    grid: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </>
    ),
    pipeline: (
      <>
        <path d="M4 5h16M7 12h10m-7 7h4" />
        <circle cx="4" cy="5" r="1" />
        <circle cx="20" cy="5" r="1" />
        <circle cx="7" cy="12" r="1" />
        <circle cx="17" cy="12" r="1" />
        <circle cx="10" cy="19" r="1" />
        <circle cx="14" cy="19" r="1" />
      </>
    ),
    clock: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
    check: (
      <>
        <rect x="4" y="4" width="16" height="17" rx="2" />
        <path d="M8 3v3m8-3v3M4 9h16m-11 5 2 2 4-4" />
      </>
    ),
    users: (
      <>
        <path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
        <circle cx="10" cy="7" r="4" />
        <path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
      </>
    ),
    chat: (
      <>
        <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H7l-3.5 2v-5.2A7.5 7.5 0 1 1 20 11.5Z" />
        <path d="M8 11h8M8 14h5" />
      </>
    ),
    suite: (
      <>
        <rect x="3" y="3" width="8" height="8" rx="2" />
        <rect x="13" y="3" width="8" height="8" rx="2" />
        <rect x="3" y="13" width="8" height="8" rx="2" />
        <path d="M17 13v8M13 17h8" />
      </>
    ),
    reports: (
      <>
        <path d="M5 3h10l4 4v14H5z" />
        <path d="M14 3v5h5M8 12h8M8 16h8" />
      </>
    ),
    vault: (
      <>
        <path d="M12 3 20 6v5c0 5-3.4 8.2-8 10-4.6-1.8-8-5-8-10V6l8-3Z" />
        <path d="M9 9h6v7H9zM10.5 12h3" />
      </>
    ),
  };

  return (
    <svg
      aria-hidden="true"
      className="h-5 w-5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.7"
      viewBox="0 0 24 24"
    >
      {paths[name]}
    </svg>
  );
}

function SidebarContents({
  pathname,
  closeMenu,
  role,
  email,
  fullName,
  designation,
  onLogout,
  collapsed = false,
  onToggleCollapse,
  chatUnread = 0,
  docVaultExpiringSoon = 0,
}) {
  const employeeView = role === "employee";
  const realtimeStatus = useRealtimeStatus();
  const [installed, setInstalled] = useState(true);

  useEffect(() => {
    try {
      const isInstalled = localStorage.getItem("crm.tracker.installed");
      if (isInstalled !== "true") {
        setInstalled(false);
      }
    } catch {}
  }, []);

  const handleDismiss = () => {
    setInstalled(true);
    try {
      localStorage.setItem("crm.tracker.installed", "true");
    } catch {}
  };

  const visibleNavigation = employeeView
    ? navigation.filter((item) => ["/attendance", "/tasks", "/suite", "/team-chat"].includes(item.href))
    : navigation;

  const isLive = realtimeStatus === "connected";

  return (
    <div className={`flex h-full flex-col py-5 ${collapsed ? "items-center px-2.5" : "px-4"}`}>
      {/* Top Header & Logo */}
      {collapsed ? (
        <div className="mb-6 flex flex-col items-center gap-3">
          <Link
            aria-label="Codex Solutions home"
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15 transition hover:bg-white/15"
            href={employeeView ? "/tasks" : "/"}
            onClick={closeMenu}
            title="Codex Solutions"
          >
            <Image alt="Codex Solutions" className="h-7 w-7 rounded-lg object-cover" height={28} src="/icon.png" width={28} />
          </Link>
          {onToggleCollapse && (
            <button
              aria-label="Expand sidebar"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/10 hover:text-white"
              onClick={onToggleCollapse}
              title="Expand sidebar"
              type="button"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          )}
        </div>
      ) : (
        <div className="mb-8 flex items-start justify-between gap-2 px-2">
          <Link
            aria-label="Codex Solutions home"
            className="flex flex-col items-start gap-2"
            href={employeeView ? "/tasks" : "/"}
            onClick={closeMenu}
          >
            <CompanyLogo className="h-12 w-44" />
            <span className="text-[11px] font-medium tracking-[0.16em] text-slate-400 uppercase">
              {employeeView ? "employee workspace" : "admin workspace"}
            </span>
          </Link>
          {onToggleCollapse && pathname === "/suite" && (
            <button
              aria-label="Collapse sidebar"
              className="mt-1 hidden h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/10 hover:text-white md:flex"
              onClick={onToggleCollapse}
              title="Collapse sidebar"
              type="button"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}
        </div>
      )}

      {/* Navigation */}
      {!collapsed && (
        <p className="mb-3 px-3 text-[10px] font-semibold tracking-[0.2em] text-slate-500 uppercase">
          {employeeView ? "My workspace" : "Workspace"}
        </p>
      )}
      <nav aria-label={employeeView ? "Employee navigation" : "Main navigation"} className={`space-y-1 ${collapsed ? "w-full" : ""}`}>
        {visibleNavigation.map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              aria-current={active ? "page" : undefined}
              className={`group relative flex items-center rounded-xl text-sm font-medium transition ${
                collapsed ? "justify-center px-0 py-2.5" : "gap-3 px-3 py-2.5"
              } ${
                active
                  ? "bg-white/10 text-white shadow-sm"
                  : "text-slate-400 hover:bg-white/5 hover:text-slate-100"
              }`}
              href={item.href}
              key={item.href}
              onClick={closeMenu}
              title={collapsed ? item.label : undefined}
            >
              <span className={active ? "text-indigo-300" : "text-slate-500 group-hover:text-slate-300"}>
                <NavIcon name={item.icon} />
              </span>
              {!collapsed && (
                <>
                  <span>{item.label}</span>
                  {item.unread ? (
                    chatUnread > 0 ? (
                      <span className="ml-auto inline-flex min-w-5 items-center justify-center rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                        {chatUnread > 99 ? "99+" : chatUnread}
                      </span>
                    ) : active ? <span className="ml-auto h-1.5 w-1.5 rounded-full bg-indigo-300" /> : null
                  ) : item.count ? (
                    docVaultExpiringSoon > 0 ? <span className="ml-auto inline-flex min-w-5 items-center justify-center rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-amber-950">{docVaultExpiringSoon > 99 ? "99+" : docVaultExpiringSoon}</span> : active ? <span className="ml-auto h-1.5 w-1.5 rounded-full bg-indigo-300" /> : null
                  ) : item.badge ? (
                    <span
                      className={`ml-auto inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide ${
                        active
                          ? "border-indigo-300/40 bg-indigo-400/25 text-indigo-100"
                          : "border-indigo-400/25 bg-indigo-500/15 text-indigo-200 group-hover:border-indigo-400/40"
                      }`}
                    >
                      {item.badge}
                    </span>
                  ) : (
                    active && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-indigo-300" />
                  )}
                </>
              )}
              {collapsed && item.unread && chatUnread > 0 && (
                <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-emerald-400 ring-2 ring-[#031d30]" />
              )}
              {collapsed && item.count && docVaultExpiringSoon > 0 && (
                <span className="absolute top-0 right-0 h-2 w-2 rounded-full bg-amber-400 ring-2 ring-[#031d30]" />
              )}
            </Link>
          );
        })}
      </nav>

      {/* Sleek Side Card for Desktop Tracker (Vanishes once installed or dismissed) */}
      {!installed && !collapsed && (
        <div className="my-3 rounded-2xl border border-indigo-400/20 bg-gradient-to-br from-indigo-500/10 to-indigo-500/5 p-3.5 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/20 text-indigo-300">
                <Laptop className="h-4 w-4" />
              </span>
              <span className="text-xs font-semibold text-slate-100">Desktop Tracker</span>
            </div>
            <button
              className="rounded-md p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
              onClick={handleDismiss}
              title="Already installed? Dismiss"
              type="button"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
            Auto-tracks your active & idle hours in the background.
          </p>
          <div className="mt-3 flex flex-col gap-1.5">
            <a
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-500"
              download="EmployeeTracker-Setup.exe"
              href={DEFAULT_DOWNLOAD_URL}
              onClick={handleDismiss}
            >
              <Download className="h-3.5 w-3.5" />
              Download (.exe)
            </a>
            <button
              className="py-0.5 text-center text-[10px] text-slate-400 transition hover:text-slate-200"
              onClick={handleDismiss}
              type="button"
            >
              Already installed? Hide
            </button>
          </div>
        </div>
      )}

      {/* Docked to the very bottom */}
      <div className={`mt-auto pt-4 ${collapsed ? "flex w-full flex-col items-center gap-2 border-t border-white/10" : "space-y-4"}`}>
        {/* User Profile & Logout at Bottom */}
        {collapsed ? (
          <>
            <div
              className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-400/20 text-xs font-semibold text-indigo-200"
              title={`${fullName}${designation ? ` · ${designation}` : ""}`}
            >
              {employeeView ? "EM" : "AD"}
            </div>
            <button
              aria-label="Sign out"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/10 hover:text-white"
              onClick={() => onLogout()}
              title="Sign out"
              type="button"
            >
              <LogOut aria-hidden="true" className="h-4 w-4" />
            </button>
          </>
        ) : (
          <div className="flex items-center gap-3 border-t border-white/10 px-2 pt-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-400/20 text-xs font-semibold text-indigo-200">
              {employeeView ? "EM" : "AD"}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-slate-100">{fullName}</p>
              {designation ? (
                <p className="truncate text-[11px] font-medium text-indigo-300">{designation}</p>
              ) : (
                <p className="truncate text-[11px] text-slate-400">{email}</p>
              )}
            </div>
            <a
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/10 hover:text-white"
              download="EmployeeTracker-Setup.exe"
              href={DEFAULT_DOWNLOAD_URL}
              title="Download desktop tracker (.exe)"
            >
              <Laptop aria-hidden="true" className="h-4 w-4" />
            </a>
            <button
              aria-label="Sign out"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/10 hover:text-white"
              onClick={() => onLogout()}
              title="Sign out"
              type="button"
            >
              <LogOut aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function Sidebar({ role, email, fullName, designation, onLogout, collapsed = false, onToggleCollapse }) {
  const pathname = usePathname();
  const { session } = useAuth();
  const employeeView = role === "employee";
  const [menuOpen, setMenuOpen] = useState(false);
  const [chatUnread, setChatUnread] = useState(0);
  const [docVaultExpiringSoon, setDocVaultExpiringSoon] = useState(0);
  const refreshChatUnread = useCallback(async () => {
    if (!session?.token) return;
    try {
      const data = await apiRequest("chat/conversations", { token: session.token });
      setChatUnread(Number(data.unreadCount) || 0);
    } catch {}
  }, [session?.token]);
  useEffect(() => {
    void refreshChatUnread();
  }, [refreshChatUnread]);
  const refreshDocVaultCount = useCallback(async () => {
    if (employeeView || !session?.token) return;
    try {
      const data = await apiRequest("doc-vault", { token: session.token });
      setDocVaultExpiringSoon(Number(data.summary?.expiringSoon) || 0);
    } catch {}
  }, [employeeView, session?.token]);
  useEffect(() => {
    void refreshDocVaultCount();
    const timer = window.setInterval(refreshDocVaultCount, 60_000);
    return () => window.clearInterval(timer);
  }, [refreshDocVaultCount]);
  useWorkspaceUpdates(session?.token, ["chat", "employees", "docVault"], (payload) => {
    if (payload.eventName === "chat:new_message" || payload.eventName === "chat:read" || payload.resource === "employees" || payload.resource === "docVault" || payload.isFallbackPoll) {
      void refreshChatUnread();
      void refreshDocVaultCount();
    }
  });
  const closeMenu = () => setMenuOpen(false);

  return (
    <>
      {/* Mobile Top Bar */}
      <div className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-white/10 bg-[#031d30] px-4 md:hidden">
        <Link className="flex items-center gap-2.5" href={employeeView ? "/tasks" : "/"}>
          <CompanyLogo className="h-10 w-40" />
          {employeeView && <span className="sr-only">Employee portal</span>}
        </Link>
        <button
          aria-expanded={menuOpen}
          aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"}
          className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white"
          onClick={() => setMenuOpen(!menuOpen)}
          type="button"
        >
          <svg aria-hidden="true" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
            {menuOpen ? <path d="m6 6 12 12M18 6 6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
          </svg>
        </button>
      </div>

      {/* Desktop Persistent Sidebar */}
      <aside className={`fixed inset-y-0 left-0 z-40 hidden bg-[#031d30] transition-all duration-200 md:block ${collapsed ? "w-20" : "w-64"}`}>
        <SidebarContents
          closeMenu={closeMenu}
          collapsed={collapsed}
          designation={designation}
          email={email}
          fullName={fullName}
          onLogout={onLogout}
          onToggleCollapse={onToggleCollapse}
          pathname={pathname}
          role={role}
          chatUnread={chatUnread}
          docVaultExpiringSoon={docVaultExpiringSoon}
        />
      </aside>

      {/* Mobile Drawer */}
      {menuOpen && (
        <button
          aria-label="Close navigation menu"
          className="fixed inset-0 z-40 bg-slate-950/40 md:hidden"
          onClick={closeMenu}
          type="button"
        />
      )}
      <aside
        aria-hidden={!menuOpen}
        aria-label="Mobile navigation"
        className={`fixed inset-y-0 left-0 z-50 w-72 bg-[#031d30] transition-transform duration-200 md:hidden ${
          menuOpen ? "translate-x-0" : "-translate-x-full"
        }`}
        inert={!menuOpen}
      >
        <SidebarContents
          closeMenu={closeMenu}
          designation={designation}
          email={email}
          fullName={fullName}
          onLogout={onLogout}
          pathname={pathname}
          role={role}
          chatUnread={chatUnread}
          docVaultExpiringSoon={docVaultExpiringSoon}
        />
      </aside>
    </>
  );
}
