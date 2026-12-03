"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Eye,
  Layers,
  Lock,
  Mic,
  Radar,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Sparkles,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { CODEX_SUITE_APPS, getCodexSuiteApp } from "../../config/codexSuite";
import { useAuth } from "../../components/AuthContext";

const FILTER_TABS = [
  { id: "all", label: "All Apps" },
  { id: "active", label: "Active" },
  { id: "addon", label: "Add-Ons" },
];

const APP_ICONS = {
  "ai-business-leads": Radar,
  voicescribe: Mic,
  "llc-formation": Building2,
  "tabletalk-ai": UtensilsCrossed,
};

function SuiteAppIcon({ app, className = "h-5 w-5" }) {
  const Icon = APP_ICONS[app.id] || Layers;
  return <Icon aria-hidden="true" className={className} />;
}

function StatusBadge({ status, activated = false }) {
  if (status === "active" || activated) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
        {activated && status === "addon" ? "Activated" : "Active"}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-amber-200/80 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
      <Lock aria-hidden="true" className="h-3 w-3" />
      Add-On
    </span>
  );
}

function EmbeddedSkeleton({ app }) {
  return (
    <div
      aria-busy="true"
      aria-label={`Connecting to ${app.name}`}
      className="absolute inset-0 z-10 flex flex-col bg-[#f3f7f9] p-5 sm:p-7"
    >
      {/* Centered connection pill */}
      <div className="mb-6 flex items-center justify-between rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-sm">
        <div className="flex items-center gap-3">
          <span
            className="flex h-9 w-9 items-center justify-center rounded-xl border"
            style={{
              backgroundColor: `${app.accentColor}14`,
              borderColor: `${app.accentColor}30`,
              color: app.accentColor,
            }}
          >
            <SuiteAppIcon app={app} className="h-4 w-4 animate-pulse" />
          </span>
          <div>
            <p className="text-sm font-semibold text-slate-900">Connecting to {app.name}...</p>
            <p className="text-xs text-slate-500">Establishing secure workspace session</p>
          </div>
        </div>
        <div className="flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700">
          <RefreshCw aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
          Loading
        </div>
      </div>

      {/* Native skeleton layout shimmer */}
      <div className="grid flex-1 gap-5 md:grid-cols-4">
        <div className="hidden rounded-2xl border border-slate-200/70 bg-white p-4 md:block">
          <div className="h-4 w-24 animate-pulse rounded-md bg-slate-200/80" />
          <div className="mt-5 space-y-3">
            <div className="h-9 animate-pulse rounded-xl bg-slate-100" />
            <div className="h-9 animate-pulse rounded-xl bg-slate-100" />
            <div className="h-9 animate-pulse rounded-xl bg-slate-100" />
            <div className="h-9 w-4/5 animate-pulse rounded-xl bg-slate-100" />
          </div>
        </div>
        <div className="flex flex-col gap-5 md:col-span-3">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="h-28 animate-pulse rounded-2xl border border-slate-200/70 bg-white p-4">
              <div className="h-3 w-20 rounded bg-slate-200/80" />
              <div className="mt-4 h-7 w-16 rounded bg-slate-200/90" />
            </div>
            <div className="h-28 animate-pulse rounded-2xl border border-slate-200/70 bg-white p-4">
              <div className="h-3 w-24 rounded bg-slate-200/80" />
              <div className="mt-4 h-7 w-20 rounded bg-slate-200/90" />
            </div>
            <div className="h-28 animate-pulse rounded-2xl border border-slate-200/70 bg-white p-4">
              <div className="h-3 w-20 rounded bg-slate-200/80" />
              <div className="mt-4 h-7 w-24 rounded bg-slate-200/90" />
            </div>
          </div>
          <div className="flex-1 animate-pulse rounded-2xl border border-slate-200/70 bg-white p-5">
            <div className="h-4 w-48 rounded bg-slate-200/80" />
            <div className="mt-4 space-y-3">
              <div className="h-12 rounded-xl bg-slate-100" />
              <div className="h-12 rounded-xl bg-slate-100" />
              <div className="h-12 rounded-xl bg-slate-100" />
              <div className="h-12 w-3/4 rounded-xl bg-slate-100" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function AddonUpsellSplitScreen({ app, onActivate, onPreviewLive }) {
  return (
    <div className="flex h-full items-center justify-center overflow-y-auto bg-[#f3f7f9] p-4 sm:p-6 lg:p-10">
      <div className="grid w-full max-w-5xl overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm shadow-slate-200/50 lg:grid-cols-2">
        {/* Left Column: Business value + CTAs */}
        <div className="flex flex-col justify-between p-6 sm:p-8 lg:p-10">
          <div>
            <div className="mb-5 flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
                {app.category}
              </span>
              <StatusBadge status={app.status} />
            </div>

            <div className="flex items-start gap-3.5">
              <span
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border"
                style={{
                  backgroundColor: `${app.accentColor}14`,
                  borderColor: `${app.accentColor}30`,
                  color: app.accentColor,
                }}
              >
                <SuiteAppIcon app={app} className="h-6 w-6" />
              </span>
              <div>
                <h1 className="text-2xl font-semibold tracking-tight text-slate-950">{app.name}</h1>
                <p className="mt-1 text-sm font-medium text-slate-500">{app.tagline}</p>
              </div>
            </div>

            <p className="mt-5 text-sm leading-relaxed text-slate-600">{app.description}</p>

            <div className="mt-6 space-y-3 border-t border-slate-100 pt-5">
              <p className="text-xs font-semibold tracking-[0.14em] text-slate-400 uppercase">
                Included capabilities
              </p>
              <ul className="space-y-2.5">
                {(app.highlights || []).map((point) => (
                  <li className="flex items-start gap-2.5 text-sm text-slate-700" key={point}>
                    <CheckCircle2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-6">
            <button
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
              onClick={onActivate}
              type="button"
            >
              <Sparkles aria-hidden="true" className="h-4 w-4" />
              Activate in Workspace
            </button>
            <button
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950"
              onClick={onPreviewLive}
              type="button"
            >
              <Eye aria-hidden="true" className="h-4 w-4" />
              Preview Live App
            </button>
          </div>
        </div>

        {/* Right Column: Visual Module Showcase */}
        <div className="relative flex flex-col justify-between overflow-hidden bg-[#031d30] p-6 text-white sm:p-8 lg:p-10">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full opacity-20 blur-3xl"
            style={{ backgroundColor: app.accentColor }}
          />
          <div className="relative">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-medium text-indigo-200">
              <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />
              Codex Add-On Module
            </div>
            <h2 className="mt-4 text-lg font-semibold tracking-tight text-white">
              Seamless Embedded Integration
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              Runs inside your CRM workspace with zero external tab switching—ideal for team operations and live client demonstrations.
            </p>
          </div>

          <div className="relative my-6 rounded-2xl border border-white/10 bg-white/5 p-5 backdrop-blur-sm">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div className="flex items-center gap-2">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: app.accentColor }}
                />
                <span className="font-mono text-[11px] text-slate-300">
                  {app.url.replace("https://", "")}
                </span>
              </div>
              <span className="rounded-md bg-white/10 px-2 py-0.5 text-[10px] font-medium text-slate-200">
                ?embed=true
              </span>
            </div>
            <div className="mt-4 space-y-2.5">
              <div className="flex items-center justify-between rounded-xl bg-white/5 px-3 py-2 text-xs">
                <span className="text-slate-300">Workspace Access</span>
                <span className="font-medium text-amber-300">Add-On Required</span>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-white/5 px-3 py-2 text-xs">
                <span className="text-slate-300">Demo Preview</span>
                <span className="font-medium text-emerald-300">Ready to Launch</span>
              </div>
            </div>
          </div>

          <div className="relative flex items-center justify-between gap-3 border-t border-white/10 pt-5 text-xs text-slate-300">
            <span>Showcasing to a client?</span>
            <button
              className="inline-flex items-center gap-1.5 font-semibold text-indigo-300 transition hover:text-white"
              onClick={onPreviewLive}
              type="button"
            >
              Switch to live preview
              <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function EmbeddedWorkspaceView({
  app,
  isActivated,
  isPreviewMode,
  onBackToHub,
  onSelectApp,
  onActivate,
  onEnablePreview,
}) {
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [loadedKey, setLoadedKey] = useState("");
  const [timedOutKey, setTimedOutKey] = useState("");
  const [bannerDismissedKey, setBannerDismissedKey] = useState("");
  const [activationNotice, setActivationNotice] = useState("");
  const switcherRef = useRef(null);

  const showUpsell = app.status === "addon" && !isActivated && !isPreviewMode;
  const frameKey = `${app.id}-${reloadNonce}`;
  const isIframeLoading = !showUpsell && loadedKey !== frameKey;
  const showFallbackBanner = !showUpsell && timedOutKey === frameKey && bannerDismissedKey !== frameKey;
  const embedUrl = `${app.url}?embed=true`;

  useEffect(() => {
    if (!switcherOpen) return;
    const handleClickOutside = (event) => {
      if (switcherRef.current && !switcherRef.current.contains(event.target)) {
        setSwitcherOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === "Escape") setSwitcherOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [switcherOpen]);

  useEffect(() => {
    if (showUpsell || loadedKey === frameKey) return;
    const timer = setTimeout(() => {
      setTimedOutKey(frameKey);
    }, 8000);
    return () => clearTimeout(timer);
  }, [frameKey, loadedKey, showUpsell]);

  const handleReload = () => {
    setReloadNonce((n) => n + 1);
  };

  const handleActivate = () => {
    onActivate(app.id);
    setActivationNotice(`${app.name} activated for this workspace session.`);
    setTimeout(() => setActivationNotice(""), 4500);
  };

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col bg-[#f3f7f9] md:h-screen">
      {/* Compact Workspace Top Bar (48px height) */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <button
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-100 hover:text-slate-950"
            onClick={onBackToHub}
            type="button"
          >
            <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
            <span>All Apps</span>
          </button>

          <span aria-hidden="true" className="h-4 w-px bg-slate-200" />

          {/* Quick App Switcher Dropdown */}
          <div className="relative min-w-0" ref={switcherRef}>
            <button
              aria-expanded={switcherOpen}
              aria-haspopup="listbox"
              className="inline-flex h-8 max-w-full items-center gap-2 rounded-lg px-2 text-xs font-semibold text-slate-900 transition hover:bg-slate-100"
              onClick={() => setSwitcherOpen((open) => !open)}
              type="button"
            >
              <span
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md"
                style={{ backgroundColor: `${app.accentColor}18`, color: app.accentColor }}
              >
                <SuiteAppIcon app={app} className="h-3.5 w-3.5" />
              </span>
              <span className="truncate">{app.name}</span>
              <ChevronDown
                aria-hidden="true"
                className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
                  switcherOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {switcherOpen && (
              <div
                aria-label="Switch Codex Suite application"
                className="absolute left-0 z-50 mt-1.5 w-72 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl shadow-slate-900/10"
                role="listbox"
              >
                {CODEX_SUITE_APPS.map((item) => {
                  const selected = item.id === app.id;
                  return (
                    <button
                      aria-selected={selected}
                      className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition ${
                        selected ? "bg-indigo-50/90 text-slate-950" : "hover:bg-slate-50 text-slate-700"
                      }`}
                      key={item.id}
                      onClick={() => {
                        setSwitcherOpen(false);
                        onSelectApp(item);
                      }}
                      role="option"
                      type="button"
                    >
                      <span
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border"
                        style={{
                          backgroundColor: `${item.accentColor}14`,
                          borderColor: `${item.accentColor}2e`,
                          color: item.accentColor,
                        }}
                      >
                        <SuiteAppIcon app={item} className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-semibold">{item.name}</span>
                          {item.status === "addon" && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-semibold text-amber-800">
                              Add-On
                            </span>
                          )}
                        </div>
                        <p className="truncate text-[11px] text-slate-500">{item.category}</p>
                      </div>
                      {selected && <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-indigo-600" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="hidden sm:block">
            {isPreviewMode && app.status === "addon" && !isActivated ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                <Eye aria-hidden="true" className="h-3 w-3" />
                Live Demo Preview
              </span>
            ) : (
              <StatusBadge activated={isActivated} status={app.status} />
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isPreviewMode && app.status === "addon" && !isActivated && (
            <button
              className="hidden h-8 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white transition hover:bg-indigo-700 sm:inline-flex"
              onClick={handleActivate}
              type="button"
            >
              <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
              Activate
            </button>
          )}
          {!showUpsell && (
            <button
              aria-label={`Reload ${app.name}`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-950"
              onClick={handleReload}
              title="Reload workspace"
              type="button"
            >
              <RotateCw aria-hidden="true" className={`h-3.5 w-3.5 ${isIframeLoading ? "animate-spin" : ""}`} />
            </button>
          )}
          <a
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950"
            href={app.url}
            rel="noopener noreferrer"
            target="_blank"
          >
            <span className="hidden sm:inline">Open in New Tab</span>
            <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
          </a>
        </div>
      </header>

      {/* Optional activation feedback banner */}
      {activationNotice && (
        <div
          className="flex items-center justify-between border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-800"
          role="status"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-emerald-600" />
            {activationNotice}
          </span>
          <button
            className="text-emerald-700 underline hover:text-emerald-900"
            onClick={() => setActivationNotice("")}
            type="button"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Content Area: Locked Upsell OR Full-Height Iframe */}
      <div className="relative flex-1 overflow-hidden">
        {showUpsell ? (
          <AddonUpsellSplitScreen
            app={app}
            onActivate={handleActivate}
            onPreviewLive={onEnablePreview}
          />
        ) : (
          <>
            {/* 8-Second / Blocked Framing Fallback Banner */}
            {showFallbackBanner && (
              <div
                className="absolute inset-x-4 top-4 z-20 mx-auto flex max-w-2xl flex-col items-start justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/95 p-4 text-amber-950 shadow-lg backdrop-blur-sm sm:flex-row sm:items-center"
                role="alert"
              >
                <div className="flex items-start gap-3">
                  <AlertTriangle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                  <div>
                    <p className="text-xs font-semibold text-amber-950">
                      {app.name} is taking longer than expected or blocks embedded framing.
                    </p>
                    <p className="mt-0.5 text-[11px] text-amber-800">
                      Open it directly in a new browser tab or retry loading inside the workspace.
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                  <button
                    className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-amber-900 transition hover:bg-amber-100"
                    onClick={handleReload}
                    type="button"
                  >
                    Retry
                  </button>
                  <a
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-800"
                    href={app.url}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    Open Directly
                    <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
                  </a>
                  <button
                    aria-label="Dismiss framing notice"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-amber-800 transition hover:bg-amber-200/70"
                    onClick={() => setBannerDismissedKey(frameKey)}
                    type="button"
                  >
                    <X aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {isIframeLoading && <EmbeddedSkeleton app={app} />}

            <iframe
              allow="microphone; camera; clipboard-read; clipboard-write"
              className="h-[calc(100vh-112px)] min-h-full w-full border-0 bg-white md:h-full"
              key={frameKey}
              onLoad={() => setLoadedKey(frameKey)}
              src={embedUrl}
              title={`${app.name} Embedded Workspace`}
            />
          </>
        )}
      </div>
    </div>
  );
}

function CodexSuiteContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { setSidebarCollapsed, setImmersiveWorkspace } = useAuth();

  const [activeFilter, setActiveFilter] = useState("all");
  const [activatedAddonIds, setActivatedAddonIds] = useState([]);

  const selectedAppId = searchParams.get("app");
  const isPreviewParam = searchParams.get("preview") === "true";
  const selectedApp = useMemo(() => getCodexSuiteApp(selectedAppId), [selectedAppId]);

  useEffect(() => {
    if (selectedApp) {
      setSidebarCollapsed(true);
      setImmersiveWorkspace(true);
    } else {
      setSidebarCollapsed(false);
      setImmersiveWorkspace(false);
    }
  }, [selectedApp, setImmersiveWorkspace, setSidebarCollapsed]);

  useEffect(() => {
    return () => {
      setSidebarCollapsed(false);
      setImmersiveWorkspace(false);
    };
  }, [setImmersiveWorkspace, setSidebarCollapsed]);

  const openWorkspace = useCallback(
    (app, { preview = false } = {}) => {
      const params = new URLSearchParams();
      params.set("app", app.id);
      if (preview) params.set("preview", "true");
      router.push(`/suite?${params.toString()}`);
    },
    [router]
  );

  const returnToHub = useCallback(() => {
    router.push("/suite");
  }, [router]);

  const handleActivateAddon = useCallback((appId) => {
    setActivatedAddonIds((current) => (current.includes(appId) ? current : [...current, appId]));
  }, []);

  const filteredApps = useMemo(() => {
    if (activeFilter === "active") {
      return CODEX_SUITE_APPS.filter(
        (app) => app.status === "active" || activatedAddonIds.includes(app.id)
      );
    }
    if (activeFilter === "addon") {
      return CODEX_SUITE_APPS.filter(
        (app) => app.status === "addon" && !activatedAddonIds.includes(app.id)
      );
    }
    return CODEX_SUITE_APPS;
  }, [activeFilter, activatedAddonIds]);

  const counts = useMemo(
    () => ({
      all: CODEX_SUITE_APPS.length,
      active: CODEX_SUITE_APPS.filter(
        (app) => app.status === "active" || activatedAddonIds.includes(app.id)
      ).length,
      addon: CODEX_SUITE_APPS.filter(
        (app) => app.status === "addon" && !activatedAddonIds.includes(app.id)
      ).length,
    }),
    [activatedAddonIds]
  );

  if (selectedApp) {
    return (
      <EmbeddedWorkspaceView
        app={selectedApp}
        isActivated={activatedAddonIds.includes(selectedApp.id)}
        isPreviewMode={isPreviewParam}
        onActivate={handleActivateAddon}
        onBackToHub={returnToHub}
        onEnablePreview={() => openWorkspace(selectedApp, { preview: true })}
        onSelectApp={(nextApp) => openWorkspace(nextApp)}
      />
    );
  }

  return (
    <>
      <header className="mb-8 flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
        <div>
          <p className="mb-2 text-xs font-semibold tracking-[0.16em] text-indigo-600 uppercase">
            Connected Workspace
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">Codex Suite</h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-500">
            Launch your connected growth, AI, and company formation tools directly inside your workspace.
          </p>
        </div>

        {/* Filter Tabs */}
        <div
          aria-label="Filter Codex Suite apps"
          className="inline-flex self-start rounded-xl border border-slate-200/80 bg-white p-1 shadow-xs lg:self-auto"
          role="tablist"
        >
          {FILTER_TABS.map((tab) => {
            const active = activeFilter === tab.id;
            return (
              <button
                aria-selected={active}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                  active
                    ? "bg-[#031d30] text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-950"
                }`}
                key={tab.id}
                onClick={() => setActiveFilter(tab.id)}
                role="tab"
                type="button"
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                    active ? "bg-white/15 text-white" : "bg-slate-100 text-slate-500"
                  }`}
                >
                  {counts[tab.id]}
                </span>
              </button>
            );
          })}
        </div>
      </header>

      {filteredApps.length === 0 ? (
        <div className="rounded-2xl border border-slate-200/80 bg-white px-6 py-12 text-center shadow-sm">
          <p className="text-sm font-semibold text-slate-800">No applications in this filter</p>
          <p className="mt-1 text-xs text-slate-500">All add-on modules have been activated in your workspace.</p>
          <button
            className="mt-4 inline-flex h-9 items-center rounded-xl border border-slate-200 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            onClick={() => setActiveFilter("all")}
            type="button"
          >
            Show All Apps
          </button>
        </div>
      ) : (
        <section aria-label="Codex Suite applications" className="grid gap-5 md:grid-cols-2">
        {filteredApps.map((app) => {
          const isActivated = activatedAddonIds.includes(app.id);
          const isAddon = app.status === "addon" && !isActivated;
          return (
            <article
              className="group flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm shadow-slate-200/40 transition hover:border-slate-300/90 hover:shadow-md"
              key={app.id}
            >
              <div>
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <span
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border transition group-hover:scale-105"
                      style={{
                        backgroundColor: `${app.accentColor}14`,
                        borderColor: `${app.accentColor}30`,
                        color: app.accentColor,
                      }}
                    >
                      <SuiteAppIcon app={app} className="h-6 w-6" />
                    </span>
                    <div>
                      <span className="inline-flex items-center rounded-md border border-slate-200/80 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                        {app.category}
                      </span>
                      <h2 className="mt-1.5 text-lg font-semibold tracking-tight text-slate-950">{app.name}</h2>
                    </div>
                  </div>
                  <StatusBadge activated={isActivated} status={app.status} />
                </div>

                <p className="mt-4 text-xs font-semibold text-slate-700">{app.tagline}</p>
                <p className="mt-2 text-sm leading-relaxed text-slate-500">{app.description}</p>
              </div>

              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
                    onClick={() => openWorkspace(app)}
                    type="button"
                  >
                    <span>Launch Workspace</span>
                  </button>

                  {isAddon && (
                    <button
                      className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-xs font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-100 hover:text-slate-950"
                      onClick={() => openWorkspace(app, { preview: true })}
                      type="button"
                    >
                      <Eye aria-hidden="true" className="h-3.5 w-3.5" />
                      Preview Live Demo
                    </button>
                  )}
                </div>

                <a
                  aria-label={`Open ${app.name} in a new tab`}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-500 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
                  href={app.url}
                  rel="noopener noreferrer"
                  target="_blank"
                  title="Open in new tab"
                >
                  <ExternalLink aria-hidden="true" className="h-4 w-4" />
                </a>
              </div>
            </article>
          );
        })}
        </section>
      )}
    </>
  );
}

export default function CodexSuitePage() {
  return (
    <Suspense
      fallback={
        <div aria-label="Loading Codex Suite" className="h-64 animate-pulse rounded-2xl bg-white/70" />
      }
    >
      <CodexSuiteContent />
    </Suspense>
  );
}
