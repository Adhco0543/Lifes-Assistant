
import { useEffect } from 'react';
import { firebaseBackend } from '../lib/firebaseBackend';
import { syncWorkspaceRadar, type WorkspaceRadarStore } from '../lib/workspaceRadar';

interface GlobalRadarScannerProps {
  userId: string;
}

export default function GlobalRadarScanner({
  userId,
}: GlobalRadarScannerProps) {
  useEffect(() => {
    let cancelled = false;
    let changeTimer: number | undefined;
    let scanRunning = false;
    let rerunRequested = false;
    const owned = <T,>(operation: () => Promise<T>): Promise<T> => {
      if (cancelled || firebaseBackend.getCurrentUser()?.uid !== userId) {
        return Promise.reject(new Error('Workspace session changed.'));
      }
      return operation();
    };
    const ownedStore: WorkspaceRadarStore = {
      getRecentBusinessRecords: count => owned(() => firebaseBackend.getRecentBusinessRecords(count)),
      getLatestDraft: kind => owned(() => firebaseBackend.getLatestDraft(kind)),
      createOpenLoop: loop => owned(() => firebaseBackend.createOpenLoop(loop)),
      updateOpenLoop: (id, patch) => owned(() => firebaseBackend.updateOpenLoop(id, patch)),
      resolveOpenLoop: id => owned(() => firebaseBackend.resolveOpenLoop(id)),
    };

    const scan = async () => {
      if (cancelled) return;
      if (scanRunning) {
        rerunRequested = true;
        return;
      }
      scanRunning = true;

      try {
        await firebaseBackend.initialize();
        const current = await firebaseBackend.getOpenLoops(50);
        if (cancelled || firebaseBackend.getCurrentUser()?.uid !== userId) return;
        const changes = await syncWorkspaceRadar(current, ownedStore);

        if (!cancelled) {
          window.dispatchEvent(
            new CustomEvent('life-radar-scanned', {
              detail: { changes, scannedAt: Date.now() },
            })
          );
        }
      } catch (error) {
        console.warn('Background Life Radar scan skipped:', error);
        if (!cancelled) window.dispatchEvent(new CustomEvent('life-radar-scanned', {
          detail: { error: true, scannedAt: Date.now() },
        }));
      } finally {
        scanRunning = false;
        if (rerunRequested && !cancelled) {
          rerunRequested = false;
          void scan();
        }
      }
    };

    const scheduleWorkspaceScan = () => {
      if (changeTimer) window.clearTimeout(changeTimer);
      changeTimer = window.setTimeout(() => {
        void scan();
      }, 900);
    };

    const scanNow = () => {
      if (changeTimer) window.clearTimeout(changeTimer);
      void scan();
    };

    const onFocus = () => {
      void scan();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void scan();
      }
    };

    void scan();
    const timer = window.setInterval(() => {
      void scan();
    }, 5 * 60 * 1000);

    window.addEventListener('focus', onFocus);
    window.addEventListener('life-workspace-changed', scheduleWorkspaceScan);
    window.addEventListener('life-radar-scan', scanNow);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
      if (changeTimer) window.clearTimeout(changeTimer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('life-workspace-changed', scheduleWorkspaceScan);
      window.removeEventListener('life-radar-scan', scanNow);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [userId]);

  return null;
}
