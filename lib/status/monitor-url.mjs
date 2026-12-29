// Match monitors by URL after lowercasing the scheme and host and ignoring a
// trailing slash. Path case stays as written.
export function normalizeMonitorUrl(value) {
  if (typeof value !== "string" || value.length === 0) return "";
  try {
    const parsed = new URL(value);
    const protocol = parsed.protocol.toLowerCase();
    const host = parsed.host.toLowerCase();
    let path = parsed.pathname;
    while (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
    if (path === "/") path = "";
    return `${protocol}//${host}${path}${parsed.search}${parsed.hash}`;
  } catch {
    const trimmed = value.trim();
    return trimmed.endsWith("/") ? trimmed.slice(0, -1) : trimmed;
  }
}
