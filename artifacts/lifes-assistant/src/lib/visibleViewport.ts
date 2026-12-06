// Dynamic viewport units account for browser bars. The Visual Viewport also
// shrinks when a software keyboard overlays the layout viewport.
function updateVisibleViewport() {
  const height = window.visualViewport?.height ?? window.innerHeight;
  document.documentElement.style.setProperty("--app-viewport-height", `${height}px`);
}
updateVisibleViewport();
window.addEventListener("resize", updateVisibleViewport);
window.visualViewport?.addEventListener("resize", updateVisibleViewport);
if (import.meta.hot) import.meta.hot.dispose(() => {
  window.removeEventListener("resize", updateVisibleViewport);
  window.visualViewport?.removeEventListener("resize", updateVisibleViewport);
});
