type WorkspaceRecord = Record<string, unknown>;
type FocusLoop = { id: string; title: string; status: string; archived?: boolean; snoozedUntil?: number | null; nextAction?: string; sourceExcerpt?: string };

/** A useful, read-only daily brief when no AI service is connected. */
export function buildWorkspaceBrief(records: WorkspaceRecord[], loops: FocusLoop[], now = Date.now()): string {
  const active = loops.filter(loop => !loop.archived && loop.status !== "resolved" &&
    !(loop.status === "snoozed" && Number(loop.snoozedUntil) > now));
  const tasks = records.filter(record => record.kind === "task" &&
    String((record.data as WorkspaceRecord | undefined)?.status || "open") !== "done");
  const candidates = [
    ...active.map(loop => ({ title: loop.nextAction || loop.title, source: `Radar: ${loop.title}`, evidence: loop.sourceExcerpt })),
    ...tasks.map(record => {
      const data = (record.data || {}) as WorkspaceRecord;
      return { title: String(data.title || "Untitled task"), source: `Saved task · ${String(record.id || "")}`, evidence: "" };
    }),
  ];
  const unique = [...new Map(candidates.map(item => [item.title.toLowerCase().trim(), item])).values()].slice(0, 3);
  const date = new Date(now).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  return [
    `Daily focus · ${date}`,
    "",
    "What matters now",
    `${active.length} active Radar item${active.length === 1 ? "" : "s"} and ${tasks.length} open task${tasks.length === 1 ? "" : "s"} in the saved workspace items checked.`,
    "",
    "Next 3 actions",
    ...(unique.length ? unique.map((item, index) =>
      `${index + 1}. ${item.title}\n   Source: ${item.source}${item.evidence ? `\n   Evidence: ${item.evidence}` : ""}`
    ) : ["No actionable saved items were found. Capture a task or review your projects to choose a next step."]),
    "",
    "Follow-ups",
    ...active.filter(loop => loop.status === "waiting").slice(0, 3).map(loop => `• ${loop.title}`),
    ...(active.some(loop => loop.status === "waiting") ? [] : ["No waiting items in the Radar items checked."]),
    "",
    "This brief only uses saved workspace records and Radar items. It does not check live email, calendars, or bank feeds. Nothing was sent or changed.",
  ].join("\n");
}
