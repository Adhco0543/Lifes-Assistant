export function usageOnDevice(uid: string): Record<string, number> {
  try {
    const value = JSON.parse(localStorage.getItem(`life-usage:${uid}`) || '{}');
    return Object.fromEntries(Object.entries(value).filter(([key, count]) => /^[A-Za-z0-9_@.:-]{1,120}$/.test(key) && typeof count === 'number' && Number.isFinite(count)).slice(-200)) as Record<string, number>;
  } catch { return {}; }
}
export function countUseOnDevice(uid: string, id: string) {
  const counts = usageOnDevice(uid);
  delete counts[id];
  counts[id] = Math.min(1000000, (usageOnDevice(uid)[id] || 0) + 1);
  try { localStorage.setItem(`life-usage:${uid}`, JSON.stringify(Object.fromEntries(Object.entries(counts).slice(-200)))); } catch { /* Optional navigation metadata, never an unsaved content change. */ }
}
