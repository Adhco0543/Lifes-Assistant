import { GET as runRadar } from "../imported/app/api/cron/life-radar/route";
import { logger } from "./logger";

// Preserve the original daily 07:00 UTC schedule for an always-on server.
// The protected HTTP endpoint remains available to external schedulers.
export function startRadarSchedule(): void {
  const scheduleNext = () => {
    const now = new Date();
    const next = new Date(now);
    next.setUTCHours(7, 0, 0, 0);
    if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
    const timer = setTimeout(async () => {
      try {
        if (process.env.CRON_SECRET && process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
          const response = await runRadar(new Request("http://internal/api/cron/life-radar", {
            headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
          }));
          logger.info({ status: response.status }, "Scheduled Life Radar sweep finished");
        }
      } catch (error) {
        logger.error({ err: error }, "Scheduled Life Radar sweep failed");
      } finally {
        scheduleNext();
      }
    }, next.getTime() - now.getTime());
    timer.unref();
  };
  scheduleNext();
}
