import { useCallback, useEffect, useState } from 'react';
import { firebaseBackend } from '../../../lib/backend';

export type OwnTask = { id: string; title: string; done: boolean; dueDate: string; projectId: string };

/** Reads the signed-in user's own task records. Errors are surfaced, never treated as "no tasks". */
export function useOwnTasks() {
  const [tasks, setTasks] = useState<OwnTask[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const load = useCallback(async () => {
    try {
      const records = await firebaseBackend.getRecentBusinessRecords(300);
      setTasks(records.filter((r) => r.kind === 'task').map((r) => {
        const d = (r.data || {}) as Record<string, unknown>;
        return { id: String(r.id), title: String(d.title || 'Untitled task'), done: d.status === 'done' || d.done === true, dueDate: typeof d.dueDate === 'string' ? d.dueDate : '', projectId: typeof d.projectId === 'string' ? d.projectId : '' };
      }));
      setState('ready');
    } catch { setState('error'); }
  }, []);
  useEffect(() => {
    void load();
    const onChange = () => { void load(); };
    window.addEventListener('life-workspace-changed', onChange);
    return () => window.removeEventListener('life-workspace-changed', onChange);
  }, [load]);
  return { tasks, state, reload: load };
}

export function taskOverdue(t: OwnTask, now = Date.now()) {
  if (t.done || !t.dueDate) return false;
  const due = new Date(t.dueDate.length <= 10 ? `${t.dueDate}T23:59` : t.dueDate).getTime();
  return Number.isFinite(due) && due < now;
}
