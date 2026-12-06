/** Prepared only. No job is created; explicit owner configuration is required to run. */
const enabled = process.env.RUN_REMINDER_JOB === "true";
const endpoint = process.env.REMINDER_SWEEP_URL;
const secret = process.env.CRON_SECRET;
if (!enabled || !endpoint || !secret) {
  throw new Error("Prepared reminder job is disabled. Approve scheduling, then configure RUN_REMINDER_JOB, REMINDER_SWEEP_URL and CRON_SECRET securely.");
}
const url = new URL(endpoint);
if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/api/cron/life-radar" || url.search !== "?scope=reminders") {
  throw new Error("Use the approved published HTTPS reminders-sweep endpoint without credentials or extra query parameters.");
}
const response = await fetch(url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(55000), headers: { Authorization: `Bearer ${secret}` } });
if (!response.ok) throw new Error(`Reminder job failed with HTTP ${response.status}. No response body or credentials logged.`);
// Intentionally no body or header output: reminder data and credentials stay private.
export {};
