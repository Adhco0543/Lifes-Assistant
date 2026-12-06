import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { fetchLifeSnapshot, postCommand, sweepReminders, LifeApiError, type CommandResult, type LifeSnapshot } from '../../lib/lifeApi';

export type PendingCommand = {
  requestId: string; action: string; payload: unknown; label: string;
  error: string; conflict: boolean; offline: boolean; at: number;
};

type LifeState = {
  uid: string;
  snapshot: LifeSnapshot | null;
  status: 'loading' | 'ready' | 'error';
  error: string;
  reload: () => Promise<void>;
  sweepError: string;
  retrySweep: () => Promise<void>;
  run: (action: string, payload: unknown, label: string) => Promise<CommandResult | null>;
  pending: PendingCommand[];
  retry: (requestId: string) => Promise<CommandResult | null>;
  discard: (requestId: string) => void;
};

const Ctx = createContext<LifeState | null>(null);

export function useLife(): LifeState {
  const value = useContext(Ctx);
  if (!value) throw new Error('useLife must be inside LifeProvider');
  return value;
}

export function useOptionalLife(): LifeState | null { return useContext(Ctx); }

function makeId() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/** Remount with key={uid}: all state is owner-scoped. */
export function LifeProvider({ uid, children }: { uid: string; children: React.ReactNode }) {
  const pendingKey = `life-pending-commands:${uid}`;
  const [snapshot, setSnapshot] = useState<LifeSnapshot | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  // Persists until a sweep succeeds, even if record reloads succeed meanwhile.
  const [sweepError, setSweepError] = useState('');
  const [pending, setPending] = useState<PendingCommand[]>(() => {
    try { const raw = localStorage.getItem(pendingKey); return raw ? JSON.parse(raw) : []; } catch { return []; }
  });
  const seq = useRef(0);

  useEffect(() => {
    try { localStorage.setItem(pendingKey, JSON.stringify(pending)); } catch { /* storage optional; pending stays in memory */ }
  }, [pending, pendingKey]);

  const reload = useCallback(async () => {
    const current = ++seq.current;
    try {
      const next = await fetchLifeSnapshot();
      if (current !== seq.current) return;
      setSnapshot(next); setStatus('ready'); setError('');
    } catch (reason) {
      if (current !== seq.current) return;
      // Keep the last good snapshot visible; never replace with empty.
      setStatus('error');
      setError(reason instanceof Error ? reason.message : 'Could not load lists, reminders and trackers.');
    }
  }, []);

  useEffect(() => {
    if (!('serviceWorker' in navigator) || !crypto.subtle) return;
    let cancelled = false;
    const bind = async () => {
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(uid));
      const ownerTag = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
      const registration = await navigator.serviceWorker.ready;
      if (!cancelled) registration.active?.postMessage({ type: 'bella-notification-owner', ownerTag });
    };
    void bind();
    navigator.serviceWorker.addEventListener('controllerchange', bind);
    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener('controllerchange', bind);
      navigator.serviceWorker.controller?.postMessage({ type: 'bella-notification-owner', ownerTag: null });
    };
  }, [uid]);

  const runSweep = useCallback(async () => {
    try {
      await sweepReminders();
      setSweepError('');
    } catch (reason) {
      setSweepError(reason instanceof Error ? reason.message : 'Reminder check failed.');
    }
    await reload();
  }, [reload]);

  useEffect(() => {
    const sequence = seq;
    void reload();
    const visible = () => document.visibilityState === 'visible';
    const poll = window.setInterval(() => { if (visible()) void reload(); }, 20000);
    const sweep = async () => { if (visible()) await runSweep(); };
    void sweep();
    const sweepTimer = window.setInterval(() => { void sweep(); }, 30000);
    const onFocus = () => { void reload(); };
    const onVisible = () => { if (visible()) void reload(); };
    window.addEventListener('focus', onFocus);
    window.addEventListener('life-workspace-changed', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      sequence.current++;
      window.clearInterval(poll); window.clearInterval(sweepTimer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('life-workspace-changed', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reload, runSweep]);

  const execute = useCallback(async (command: Omit<PendingCommand, 'error' | 'conflict' | 'offline' | 'at'>) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setPending((list) => [...list.filter((p) => p.requestId !== command.requestId), { ...command, error: 'You are offline. This change was not sent. Keep this tab open until Retry confirms it.', conflict: false, offline: true, at: Date.now() }]);
      return null;
    }
    try {
      const result = await postCommand(command.requestId, command.action, command.payload);
      setPending((list) => list.filter((p) => p.requestId !== command.requestId));
      window.dispatchEvent(new CustomEvent('life-workspace-changed', { detail: { source: 'life', action: command.action } }));
      return result;
    } catch (reason) {
      const conflict = reason instanceof LifeApiError && reason.status === 409;
      const message = conflict
        ? 'Someone changed this on another device. Your edit was not applied and is kept here so you can compare and reapply it.'
        : reason instanceof LifeApiError ? reason.message : 'The connection did not confirm this change. It may already be saved. Retry checks it without repeating the action.';
      setPending((list) => [...list.filter((p) => p.requestId !== command.requestId), { ...command, error: message, conflict, offline: false, at: Date.now() }]);
      return null;
    }
  }, []);

  const run = useCallback((action: string, payload: unknown, label: string) => execute({ requestId: makeId(), action, payload, label }), [execute]);

  const retry = useCallback(async (requestId: string) => {
    const found = pending.find((p) => p.requestId === requestId);
    if (!found) return null;
    // A conflict replay with the same version would fail again; send a new request id without the stale version.
    if (found.conflict) {
      if (!window.confirm(`Overwrite the latest saved version with your change "${found.label}"? Changes made on the other device to this item will be replaced.`)) return null;
      const payload = { ...(found.payload as Record<string, unknown>) };
      delete payload.version;
      setPending((list) => list.filter((p) => p.requestId !== requestId));
      return execute({ requestId: makeId(), action: found.action, payload, label: found.label + ' (reapplied over latest)' });
    }
    return execute({ requestId: found.requestId, action: found.action, payload: found.payload, label: found.label });
  }, [pending, execute]);

  const discard = useCallback((requestId: string) => setPending((list) => list.filter((p) => p.requestId !== requestId)), []);

  const value = useMemo(() => ({ uid, snapshot, status, error, reload, sweepError, retrySweep: runSweep, run, pending, retry, discard }), [uid, snapshot, status, error, reload, sweepError, runSweep, run, pending, retry, discard]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
