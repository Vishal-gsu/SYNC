const API = () => process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";

/** Pull Teams/Outlook into Sync SQLite. Do not await this before first paint — Graph is slow. */
export async function syncWithTeams(): Promise<void> {
  try {
    await fetch(`${API()}/sync-calendar`, { credentials: "include" });
  } catch {
    /* Graph may be unavailable; local rows still render */
  }
}

export function meetingsListUrl(userEmail?: string | null) {
  const base = API();
  return userEmail
    ? `${base}/meetings?email=${encodeURIComponent(userEmail)}`
    : `${base}/meetings`;
}

/** Reload on interval, tab focus, and when the tab becomes visible again. */
export function bindLiveReload(load: () => void, intervalMs = 20000) {
  load();
  const timer = window.setInterval(load, intervalMs);
  const onWake = () => {
    if (typeof document !== "undefined" && document.hidden) return;
    load();
  };
  document.addEventListener("visibilitychange", onWake);
  window.addEventListener("focus", onWake);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onWake);
    window.removeEventListener("focus", onWake);
  };
}
