// Real-provider smoke is not a throughput benchmark. Leave room for each
// tool round and automatic Radar extraction within the integration's quota.
let previousStart = Date.now();
export async function paceAiSmoke() {
  const wait = Math.max(0, previousStart + 30_000 - Date.now());
  if (wait) await new Promise(resolve => setTimeout(resolve, wait));
  previousStart = Date.now();
}
