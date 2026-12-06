export const viewportScenarios = [
  { width: 390, height: 560, touch: true },
  { width: 360, height: 520, touch: true },
  { width: 844, height: 390, touch: true },
  { width: 1280, height: 560, touch: false },
  { width: 1024, height: 600, touch: false },
  { width: 390, height: 844, touch: true, textZoom: true },
];
export const scenarioLabel = scenario => `${scenario.width}x${scenario.height}${scenario.textZoom ? " text200%" : ""}`;

// Text-only zoom, not a transform of the page (which would shrink its hit targets).
// Snapshot computed sizes before changing any element, then freeze each at 2x.
// New content gets a fresh snapshot after each navigation/question.
export async function doubleText(page) {
  await page.evaluate(() => {
    for (const element of document.querySelectorAll("[data-text-zoom]")) {
      element.style.setProperty("font-size", element.dataset.textZoom, element.dataset.textZoomPriority || "");
      delete element.dataset.textZoom;
      delete element.dataset.textZoomPriority;
    }
    const snapshot = [...document.querySelectorAll("body *")].filter(element =>
      element instanceof HTMLElement && !["STYLE", "SCRIPT"].includes(element.tagName)
    ).map(element => [element, element.style.fontSize, parseFloat(getComputedStyle(element).fontSize), element.style.getPropertyPriority("font-size")]);
    for (const [element, previous, size, priority] of snapshot) {
      element.dataset.textZoom = previous;
      element.dataset.textZoomPriority = priority;
      element.style.setProperty("font-size", `${size * 2}px`, "important");
    }
  });
}

export async function assertReachable(locator, { scroll = false } = {}) {
  await locator.waitFor({ state: "visible" });
  if (scroll) await locator.scrollIntoViewIfNeeded();
  const result = await locator.evaluate(element => {
    const rect = element.getBoundingClientRect(), viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0, left = viewport?.offsetLeft ?? 0;
    const width = viewport?.width ?? innerWidth, height = viewport?.height ?? innerHeight;
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return {
      inside: rect.width > 0 && rect.height > 0 && rect.left >= left - 1 && rect.top >= top - 1 &&
        rect.right <= left + width + 1 && rect.bottom <= top + height + 1,
      uncovered: hit === element || element.contains(hit),
      box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, viewport: { width, height, top, left },
    };
  });
  if (!result.inside || !result.uncovered) throw new Error(`Unreachable ${await locator.textContent()}: ${JSON.stringify(result)}`);
}
