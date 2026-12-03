export const CODEX_SUITE_APPS = [
  {
    id: "ai-business-leads",
    name: "AI Business Leads",
    tagline: "Google Maps lead scraper & live website auditor",
    description:
      "Harvest verified local businesses with missing or outdated websites, complete with audit scores and outreach angles.",
    url: "https://aibusinessleads.codexsolutions.pro",
    category: "Growth & Sales",
    status: "active", // 'active' | 'addon'
    accentColor: "#0284c7",
    highlights: [
      "Automated Google Maps discovery by niche and city",
      "Instant website health, SEO, and mobile audit scores",
      "Ready-to-send outreach angles for your CRM pipeline",
    ],
  },
  {
    id: "voicescribe",
    name: "VoiceScribe",
    tagline: "Multilingual AI speech-to-text & meeting notes",
    description:
      "Convert client calls, voice notes, and meetings into clean structured transcripts and action items.",
    url: "https://voiceai.codexsolutions.pro",
    category: "Productivity AI",
    status: "active", // 'active' | 'addon'
    accentColor: "#7c3aed",
    highlights: [
      "Accurate multilingual transcription across client calls",
      "Structured meeting summaries with clear action items",
      "Fast export into task sheets and client follow-ups",
    ],
  },
  {
    id: "llc-formation",
    name: "Codex Formation",
    tagline: "USA LLC, UK LTD, Canada & Pakistan registration",
    description:
      "End-to-end global business entity formation, EIN setup, and Stripe/Payoneer readiness for international founders.",
    url: "https://llcformation.codexsolutions.pro",
    category: "Legal & Ops",
    status: "addon", // 'active' | 'addon'
    accentColor: "#d97706",
    highlights: [
      "Multi-jurisdiction filings for USA, UK, Canada & Pakistan",
      "Guided EIN, registered agent, and compliance tracking",
      "Payment gateway readiness for Stripe, Wise & Payoneer",
    ],
  },
  {
    id: "tabletalk-ai",
    name: "TableTalk AI",
    tagline: "Smart restaurant ordering & hospitality assistant",
    description:
      "Interactive QR table ordering, menu management, and automated guest engagement for cafes and restaurants.",
    url: "https://tabletalkai.codexsolutions.pro",
    category: "Hospitality",
    status: "addon", // 'active' | 'addon'
    accentColor: "#059669",
    highlights: [
      "Contactless QR table menus with instant order sync",
      "Live menu availability, modifiers, and kitchen routing",
      "AI-assisted guest recommendations and repeat engagement",
    ],
  },
];

export function getCodexSuiteApp(appId) {
  return CODEX_SUITE_APPS.find((app) => app.id === appId) || null;
}
