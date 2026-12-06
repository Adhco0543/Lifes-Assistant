type InstallPrompt = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> };
let installPrompt: InstallPrompt | null = null;
window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault(); installPrompt = event as InstallPrompt; window.dispatchEvent(new Event("life-install-ready"));
});
export const hasInstallPrompt = () => installPrompt !== null;
export async function promptInstall(): Promise<void> {
  if (!installPrompt) return;
  await installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  window.dispatchEvent(new Event("life-install-ready"));
}
