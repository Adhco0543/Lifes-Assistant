/**
 * Household routines, weekly meal plans and the appointments view are not shipped in Stage 4.
 * They stay off unless BELLA_STAGE4_PREVIEW is exactly "true" (development verification only).
 */
export const HOUSEHOLD_PREVIEW_TOOLS = ["manage_routine", "manage_meal_plan"] as const;
export function stage4PreviewEnabled() { return process.env.BELLA_STAGE4_PREVIEW === "true"; }
export function householdActionAllowed(action: string) { return stage4PreviewEnabled() || !/^(routine|meal)\./.test(action); }
