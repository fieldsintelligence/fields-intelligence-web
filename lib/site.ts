export const site = {
  name: "Fields",
  legalName: "Fields Intelligence LLC",
  domain: "fieldsintelligence.com",
  url: "https://fieldsintelligence.com",
  blogHost: "blog.fieldsintelligence.com",
  blogUrl: "https://blog.fieldsintelligence.com",
  tagline: "Sovereign AI for NPI",
  description:
    "Sovereign AI for NPI from Fields Intelligence: agents that run inside your trust boundary, inference on Fields Intelligence infrastructure, and no prompt or response logs.",
  email: "hello@fieldsintelligence.com",
  founder: {
    shortName: "Zak Fields",
    legalName: "Zachary J. Fields",
    location: "Cassville, Missouri",
  },
  jurisdiction: "Missouri",
} as const;

export const nav = [
  { href: `${site.url}/#problem`, label: "The problem" },
  { href: `${site.url}/#sovereign`, label: "How it works" },
  { href: `${site.url}/#use-cases`, label: "Industry fit" },
  // Homepage Blog section. Absolute apex, so the tab works from the blog host too.
  { href: `${site.url}/#blog`, label: "Blog" },
  { href: `${site.url}/#founder`, label: "Founder" },
  // Absolute apex, so the tab works from the blog host too.
  { href: `${site.url}/tools`, label: "Tools" },
] as const;

// Footer "On this site" links. Homepage anchors reuse the same absolute
// site.url form as nav. Page links and the blog index are absolute so they
// leave the blog host and skip the /blog CSP-blocked prefetch redirect.
export const footerNav = [
  { href: `${site.url}/#sovereign`, label: "Trust boundary" },
  { href: `${site.url}/#use-cases`, label: "Industry fit" },
  { href: `${site.url}/how-it-works`, label: "How it works" },
  { href: `${site.url}/tools`, label: "Tools" },
  { href: site.blogUrl, label: "Blog" },
  { href: `${site.url}/contact`, label: "Contact" },
  { href: `${site.url}/status`, label: "Status" },
] as const;
