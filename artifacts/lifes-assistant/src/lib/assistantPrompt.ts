// A user-scoped handoff must also work when browser storage is unavailable.
const pending = new Map<string, string>();
export function queueAssistantPrompt(userId: string, prompt: string): void {
  if (!userId || !prompt.trim()) return;
  pending.set(userId, prompt);
  try { localStorage.setItem('assistant_launch_prompt:' + userId, prompt); } catch { /* In-memory handoff remains available. */ }
}
export function consumeAssistantPrompt(userId: string): string | null {
  let prompt = pending.get(userId) || null;
  try {
    prompt = prompt || localStorage.getItem('assistant_launch_prompt:' + userId);
    localStorage.removeItem('assistant_launch_prompt:' + userId);
  } catch { /* Storage is optional for an in-session handoff. */ }
  pending.delete(userId);
  return prompt;
}
