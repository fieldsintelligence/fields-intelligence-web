export type MonitorSpec = {
  name: string;
  url: string;
  followRedirections: boolean;
  standbyCapable: boolean;
};

// Spec table from issue #104. Chat accepts 200 or a 307 without following it.
// Installer checks follow the GitHub redirect and require the final 200.
export const STATUS_MONITORS: readonly MonitorSpec[] = [
  {
    name: "Public site",
    url: "https://fieldsintelligence.com/",
    followRedirections: true,
    standbyCapable: false,
  },
  {
    name: "Fields Chat",
    url: "https://chat.fieldsintelligence.com/",
    followRedirections: false,
    standbyCapable: false,
  },
  {
    name: "fi-auth installer (sh)",
    url: "https://fieldsintelligence.com/install/fi-auth.sh",
    followRedirections: true,
    standbyCapable: false,
  },
  {
    name: "fi-auth installer (ps1)",
    url: "https://fieldsintelligence.com/install/fi-auth.ps1",
    followRedirections: true,
    standbyCapable: false,
  },
  {
    name: "Gateway",
    url: "https://ai.fieldsintelligence.com/status/gateway",
    followRedirections: true,
    standbyCapable: false,
  },
  {
    name: "fields-core",
    url: "https://ai.fieldsintelligence.com/status/fields-core",
    followRedirections: true,
    standbyCapable: true,
  },
  {
    name: "fields-sec",
    url: "https://ai.fieldsintelligence.com/status/fields-sec",
    followRedirections: true,
    standbyCapable: true,
  },
  {
    name: "fields-aux",
    url: "https://ai.fieldsintelligence.com/status/fields-aux",
    followRedirections: true,
    standbyCapable: true,
  },
];

export const HISTORY_DAYS = 90;
export const CHECK_INTERVAL_SECONDS = 300;
export const STATUS_CACHE_MS = 300_000;
