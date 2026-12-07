/**
 * Household routines, weekly meal plans, the appointments view and the gentle catch-up card
 * are not shipped. They stay hidden unless VITE_BELLA_STAGE4_PREVIEW is exactly "true".
 */
// import.meta.env is absent when backend contract tests load shared browser modules under plain Node.
export const STAGE4_PREVIEW = import.meta.env?.VITE_BELLA_STAGE4_PREVIEW === 'true';
const PREVIEW_TOOL_IDS = new Set(['household', 'appointments']);
export const toolShipped = (id: string) => STAGE4_PREVIEW || !PREVIEW_TOOL_IDS.has(id);
