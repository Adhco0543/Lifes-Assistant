let refreshSession: (() => Promise<void>) | undefined;
let refreshing: Promise<void> | undefined;
let sessionIdentity: string | null = null;
let generation = 0;
export function setSessionRefresher(callback?: () => Promise<void>, identity: string | null = null): void {
  if (identity !== sessionIdentity) generation++;
  sessionIdentity = identity; refreshSession = callback;
}

/** Cookie transport only. Refresh once on an actual 401, never on an AI/DB 503. */
export async function authenticatedFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const accountGeneration = generation;
  let account: string | null = null;
  try { account = window.localStorage.getItem("life-session-signed-out"); } catch { /* Storage may be disabled. */ }
  const options: RequestInit = { credentials: "same-origin", ...init };
  if (typeof input === "string" && input.startsWith("/api/")) input = import.meta.env.BASE_URL.replace(/\/$/, "") + input;
  let response = await fetch(input, options);
  if (response.status === 401 && refreshSession) {
    refreshing ??= refreshSession().finally(() => { refreshing = undefined; });
    try { await refreshing; } catch { return response; }
    if (accountGeneration !== generation) return response;
    try { if (window.localStorage.getItem("life-session-signed-out") !== account) return response; } catch { /* Identity generation still guards account changes. */ }
    response = await fetch(input, options);
  }
  return response;
}
