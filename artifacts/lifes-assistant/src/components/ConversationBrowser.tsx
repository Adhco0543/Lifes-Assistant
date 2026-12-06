import { useCallback, useEffect, useRef, useState } from "react";
import { backend, type Conversation } from "../lib/backend";

export default function ConversationBrowser({ currentId, busy, onOpen, onNew, onRemoved }: {
  currentId: string; busy: boolean; onOpen: (id: string, title: string) => void;
  onNew: () => void; onRemoved: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<Conversation[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState("");
  const [title, setTitle] = useState("");
  const [removing, setRemoving] = useState<Conversation | null>(null);
  const [saving, setSaving] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const sequence = useRef(0);
  const load = useCallback(async (offset = 0) => {
    const request = ++sequence.current;
    setLoading(true); setError("");
    try {
      const result = await backend.findConversations(search.trim(), offset);
      if (request !== sequence.current) return;
      setRows(previous => offset ? [...previous, ...result.conversations] : result.conversations);
      setNextOffset(result.nextOffset);
    } catch { if (request === sequence.current) setError("Saved conversations could not be loaded. Retry; this is not an empty history."); }
    finally { if (request === sequence.current) setLoading(false); }
  }, [search]);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 200);
    const requests = sequence;
    return () => { clearTimeout(timer); requests.current++; };
  }, [load]);
  useEffect(() => {
    const refresh = () => { if (!document.hidden) void load(); };
    window.addEventListener("life-workspace-changed", refresh);
    window.addEventListener("focus", refresh);
    const poll = setInterval(refresh, 20_000);
    return () => { window.removeEventListener("life-workspace-changed", refresh); window.removeEventListener("focus", refresh); clearInterval(poll); };
  }, [load]);
  useEffect(() => { if (removing) dialog.current?.showModal(); else dialog.current?.close(); }, [removing]);
  async function update(id: string, change: { title?: string; pinned?: boolean }) {
    setSaving(true); setError("");
    try { await backend.updateConversation(id, change); setEditing(""); await load(); }
    catch { setError("Conversation changes could not be saved. Please retry."); }
    finally { setSaving(false); }
  }
  return <section className="conversation-browser" aria-label="Saved conversations">
    <header><h3>Saved conversations</h3><button onClick={onNew} disabled={busy}>New chat</button></header>
    <label htmlFor="conversation-search">Search titles and saved messages</label>
    <input id="conversation-search" type="search" maxLength={200} value={search} onChange={event => setSearch(event.target.value)} placeholder="Search your conversations" />
    {loading && <p role="status">Loading conversations…</p>}
    {error && <p role="alert">{error} <button onClick={() => void load()}>Retry</button></p>}
    {!loading && !error && rows.length === 0 && <p>{search ? "No matching conversations." : "No saved conversations yet."}</p>}
    {rows.map(conversation => <article key={conversation.id} aria-label={conversation.title || "Untitled conversation"}>
      {editing === conversation.id ? <form onSubmit={event => { event.preventDefault(); void update(conversation.id, { title }); }}>
        <label htmlFor="rename-conversation">Conversation title</label><input id="rename-conversation" value={title} maxLength={100} onChange={event => setTitle(event.target.value)} />
        <button disabled={saving || !title.trim()}>Save title</button><button type="button" onClick={() => setEditing("")}>Cancel</button>
      </form> : <>
        <button className="conversation-open" disabled={busy} aria-current={currentId === conversation.id ? "true" : undefined} onClick={() => onOpen(conversation.id, conversation.title)}>
          <strong>{conversation.pinned ? "Pinned · " : ""}{conversation.title || "Untitled conversation"}</strong>
          <small>{new Date(conversation.updatedAt || conversation.createdAt).toLocaleDateString()} · {conversation.messageCount || 0} saved messages</small>
        </button>
        <div className="conversation-actions">
          <button disabled={busy || saving} onClick={() => { setEditing(conversation.id); setTitle(conversation.title); }}>Rename</button>
          <button disabled={busy || saving} aria-pressed={Boolean(conversation.pinned)} onClick={() => void update(conversation.id, { pinned: !conversation.pinned })}>{conversation.pinned ? "Unpin" : "Pin"}</button>
          <button disabled={busy || saving} onClick={() => setRemoving(conversation)}>Delete</button>
        </div>
      </>}
    </article>)}
    {nextOffset !== null && <button disabled={loading} onClick={() => void load(nextOffset)}>Load more conversations</button>}
    <dialog ref={dialog} aria-labelledby="delete-conversation-heading" onCancel={event => { if (saving) event.preventDefault(); else setRemoving(null); }}>
      <h3 id="delete-conversation-heading">Delete this conversation?</h3>
      <p>“{removing?.title}” and all its saved messages will be permanently removed. Existing Action Ledger receipts and tasks stay in your workspace.</p>
      {error && <p role="alert">{error}</p>}
      <button disabled={saving} onClick={() => {
        if (!removing || saving) return;
        setSaving(true); setError("");
        void backend.deleteConversation(removing.id).then(async () => {
          onRemoved(removing.id); setRemoving(null); await load();
        }).catch(() => setError("The conversation could not be deleted. Please retry.")).finally(() => setSaving(false));
      }}>{saving ? "Deleting…" : "Delete conversation"}</button>
      <button disabled={saving} onClick={() => setRemoving(null)}>Keep conversation</button>
    </dialog>
    <style jsx>{`
      .conversation-browser { overflow-y: auto; padding: 16px; color: #eee; min-height: 0; }
      header { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
      input { width: 100%; min-height: 44px; box-sizing: border-box; background: #262626; border: 1px solid #888; border-radius: 8px; color: white; padding: 10px; margin: 8px 0; font-size: 16px; }
      article { border: 1px solid #626262; border-radius: 12px; margin: 12px 0; padding: 10px; }
      button { min-height: 44px; padding: 8px 12px; border: 1px solid #777; border-radius: 8px; background: #303030; color: #eee; cursor: pointer; }
      button:disabled { opacity: .5; cursor: not-allowed; }
      .conversation-open { display: grid; width: 100%; text-align: left; gap: 8px; background: transparent; border: 0; }
      .conversation-open[aria-current] { background: #423952; }
      small { color: #bdbdbd; } strong { overflow-wrap: anywhere; }
      .conversation-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
      dialog { color: #eee; background: #292929; border: 1px solid #aaa; border-radius: 16px; max-width: min(480px,calc(100vw - 40px)); box-sizing: border-box; padding: 24px; }
      dialog::backdrop { background: #000a; } dialog p { line-height: 1.6; overflow-wrap: anywhere; } dialog button { margin: 4px; }
    `}</style>
  </section>;
}
