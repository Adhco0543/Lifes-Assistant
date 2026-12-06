
import React, { useEffect, useState } from 'react';
import { firebaseBackend } from '../lib/backend';
import AssistantPreferences from './AssistantPreferences';

type MemoryItem = {
  id: string;
  text: string;
  category: string;
  createdAt: number;
};

const CATEGORIES = ['General', 'People', 'Preferences', 'Work', 'Routine'];
async function fetchMemoryPage(offset = 0): Promise<Array<Record<string, unknown>>> {
  const result = await firebaseBackend.request('/documents/query', { method: 'POST', body: JSON.stringify({
    collectionPath: 'records', filters: [{ field: 'kind', op: 'EQUAL', value: 'memory' }],
    limit: 100, offset, orderBy: { field: 'updatedAt', direction: 'DESCENDING' },
  }) });
  if (!Array.isArray(result.documents)) throw new Error('Invalid memory response.');
  return result.documents.map((record: { id: string; data: Record<string, unknown> }) => ({ ...record.data, id: record.id }));
}

export default function MemoryCenter() {
  const [items, setItems] = useState<MemoryItem[]>([]);
  const [text, setText] = useState('');
  const [category, setCategory] = useState('General');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmForget, setConfirmForget] = useState<string | null>(null);
  const [memoryEnabled, setMemoryEnabled] = useState<boolean | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const [records, settings] = await Promise.all([
        fetchMemoryPage(),
        firebaseBackend.getLatestDraft('assistant-preferences'),
      ]);
      setMemoryEnabled(settings?.memoryEnabled !== false);
      const memories = records
        .filter((record) => record.kind === 'memory')
        .map((record) => {
          const data = (record.data || {}) as Record<string, unknown>;
          return {
            id: String(record.id || ''),
            text: String(data.text || ''),
            category: String(data.category || 'General'),
            createdAt: Number(record.createdAt || record.updatedAt || Date.now()),
          };
        })
        .filter((item) => item.text)
        .sort((a, b) => b.createdAt - a.createdAt);

      setItems(memories);
      setStatus(memories.length ? 'Memory synced to your account.' : 'No saved memories yet.');
    } catch {
      setItems([]);
      setLoadError(true);
      setStatus('Cloud memory could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const save = async () => {
    if (busy) return;
    const value = text.trim();
    if (!value) return;

    setBusy(true);
    try {
      const id = editingId || await firebaseBackend.saveBusinessRecord('memory', { text: value, category });
      if (editingId) await firebaseBackend.updateBusinessRecord(editingId, { text: value, category });

      await firebaseBackend.trackEvent('memory.saved', {
        category,
        preview: value.slice(0, 120),
        recordId: id,
      }).catch(() => {});

      setItems((current) => [
        { id, text: value, category, createdAt: editingId ? current.find(item => item.id === id)?.createdAt || Date.now() : Date.now() },
        ...current.filter(item => item.id !== id),
      ]);
      setText('');
      setEditingId(null);
      setStatus('Saved. New chats can use this memory.');
    } catch {
      setStatus('Memory could not be saved to the cloud workspace.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await firebaseBackend.deleteBusinessRecord(id);
      setItems((current) => current.filter((item) => item.id !== id));
      setStatus('Memory removed.');
      setConfirmForget(null);
    } catch {
      setStatus('Could not remove that memory.');
    } finally {
      setBusy(false);
    }
  };

  const toggleMemory = async () => {
    if (busy || memoryEnabled === null) return;
    setBusy(true);
    try {
      const settings = await firebaseBackend.getLatestDraft('assistant-preferences');
      await firebaseBackend.saveDraft('assistant-preferences', { ...settings, memoryEnabled: !memoryEnabled });
      setMemoryEnabled(!memoryEnabled);
      setStatus(memoryEnabled
        ? 'Saved memory is paused for new chats. Your stored memories and conversations were not deleted.'
        : 'Saved memory is enabled for new chats.');
    } catch {
      setStatus('Could not change the memory setting. Your previous setting is unchanged.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="memory-page">
      <div className="memory-inner">
        <header>
          <span className="eyebrow">MEMORY</span>
          <h1>Teach the assistant what should survive the chat.</h1>
          <p>
            Save durable context on purpose. Life&apos;s Assistant can use these memories in future conversations, and you stay in control of the list.
          </p>
        </header>
        <AssistantPreferences />

        <section className="capture" aria-label="Memory controls">
          <label>
            <input type="checkbox" checked={memoryEnabled === true} onChange={() => void toggleMemory()} disabled={busy || memoryEnabled === null} />
            {' '}Use saved memory in new chats
          </label>
          <p>Pausing memory does not delete saved context. Forget removes the selected memory from future use; text already used in past conversations remains there.</p>
        </section>

        <section className="capture">
          <div className="capture-copy">
            <strong>{editingId ? 'Edit saved memory' : 'Always remember…'}</strong>
            <small>Save a person, preference, work rule, routine, or important fact.</small>
          </div>
          <textarea
            aria-label="Memory to save"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Example: Allen prefers short estimates with labor and materials broken out separately."
            maxLength={500}
          />
          <div className="capture-actions">
            <select aria-label="Memory category" value={category} onChange={(event) => setCategory(event.target.value)}>
              {CATEGORIES.map((item) => <option key={item}>{item}</option>)}
            </select>
            <button onClick={save} disabled={busy || !text.trim()}>{busy ? 'Saving…' : editingId ? 'Save memory changes' : 'Remember this'}</button>
            {editingId && <button disabled={busy} onClick={() => { setEditingId(null); setText(''); }}>Cancel edit</button>}
          </div>
        </section>

        <section className="memory-list">
          <div className="list-heading">
            <div>
              <span className="eyebrow">SAVED CONTEXT</span>
              <h2>{loading ? 'Loading…' : loadError ? 'Memory unavailable' : items.length + ' memories'}</h2>
            </div>
            <span role="status">{status}</span>
          </div>

          {loadError ? (
            <div className="empty" role="alert">
              <strong>Could not load saved memory. It has not been deleted.</strong>
              <button onClick={() => void load()}>Retry loading memory</button>
            </div>
          ) : items.length === 0 && !loading ? (
            <div className="empty">
              <div>◎</div>
              <strong>No persistent memories yet.</strong>
              <p>Add one above and it can follow you into future conversations.</p>
            </div>
          ) : (
            <div className="cards">
              {items.map((item) => (
                <article key={item.id}>
                  <div className="category">{item.category}</div>
                  <p>{item.text}</p>
                  <div className="meta">
                    <time>{new Date(item.createdAt).toLocaleString()}</time>
                    {confirmForget === item.id ? (
                      <span>
                        <button disabled={busy} onClick={() => void remove(item.id)}>Confirm forget</button>
                        <button disabled={busy} onClick={() => setConfirmForget(null)}>Cancel</button>
                      </span>
                    ) : <span><button disabled={busy} onClick={() => { setEditingId(item.id); setText(item.text); setCategory(item.category); }}>Edit</button>{' '}<button onClick={() => setConfirmForget(item.id)}>Forget</button></span>}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>

      <style jsx>{`
        .memory-page { height: 100%; overflow-y: auto; background: #212121; color: #ececec; }
        .memory-inner { width: min(980px, calc(100% - 44px)); margin: 0 auto; padding: 42px 0 70px; }
        header { margin-bottom: 20px; }
        .eyebrow { color: #747474; font-size: .64rem; letter-spacing: .14em; font-weight: 750; }
        h1 { margin: 8px 0; font-size: clamp(1.8rem, 4vw, 3rem); letter-spacing: -.045em; font-weight: 650; }
        header p { margin: 0; max-width: 740px; color: #858585; font-size: .8rem; line-height: 1.55; }
        .capture, .memory-list { background: #262626; border: 1px solid #343434; border-radius: 17px; padding: 18px; }
        .capture { display: grid; gap: 12px; }
        .capture-copy strong, .capture-copy small { display: block; }
        .capture-copy strong { font-size: .82rem; }
        .capture-copy small { margin-top: 3px; color: #707070; font-size: .66rem; }
        textarea { min-height: 105px; resize: vertical; width: 100%; padding: 12px; border: 1px solid #414141; border-radius: 11px; background: #1f1f1f; color: #efefef; outline: none; line-height: 1.5; }
        textarea:focus { border-color: #606060; }
        .capture-actions { display: flex; justify-content: flex-end; gap: 8px; }
        select, .capture-actions button { min-height: 40px; border-radius: 10px; padding: 0 12px; }
        select { border: 1px solid #414141; background: #242424; color: #ddd; }
        .capture-actions button { border: 0; background: #ededed; color: #111; font-weight: 650; cursor: pointer; }
        .capture-actions button:disabled { opacity: .35; cursor: default; }
        .memory-list { margin-top: 12px; }
        .list-heading { display: flex; justify-content: space-between; gap: 14px; align-items: end; margin-bottom: 12px; }
        .list-heading h2 { margin: 5px 0 0; font-size: 1rem; }
        .list-heading > span { color: #6f6f6f; font-size: .64rem; }
        .cards { display: grid; gap: 8px; }
        article { padding: 14px; border: 1px solid #343434; border-radius: 13px; background: #2b2b2b; }
        .category { display: inline-flex; padding: 3px 7px; border-radius: 999px; background: #343434; color: #909090; font-size: .56rem; letter-spacing: .08em; text-transform: uppercase; }
        article p { margin: 9px 0 12px; color: #d0d0d0; font-size: .76rem; line-height: 1.5; white-space: pre-wrap; }
        .meta { display: flex; justify-content: space-between; gap: 12px; align-items: center; }
        time { color: #606060; font-size: .6rem; }
        .meta button { min-height: 28px; border: 0; background: transparent; color: #9a7777; cursor: pointer; font-size: .65rem; }
        .empty { min-height: 180px; display: grid; place-content: center; text-align: center; color: #707070; }
        .empty > div { width: 40px; height: 40px; margin: 0 auto 9px; border-radius: 12px; display: grid; place-items: center; background: #303030; }
        .empty strong { color: #bcbcbc; font-size: .76rem; }
        .empty p { margin: 4px 0 0; font-size: .65rem; }
        @media (max-width: 620px) {
          .memory-inner { width: calc(100% - 28px); padding-top: 24px; }
          .capture-actions { flex-direction: column; }
          .list-heading { align-items: start; flex-direction: column; }
        }
      `}</style>
    </div>
  );
}
