import { useEffect, useMemo, useState } from 'react';
import { countUseOnDevice } from '../../lib/lifeUsage';
import './life.css';
import { useLife } from './LifeContext';
import { LoadNotice, PendingTray, Skeleton } from './LifeShared';
import { firebaseBackend } from '../../lib/backend';
import { cleanItem, listSavePayload, listToPlainText, type LifeRecord, type ListCategory, type ListData, type ListItem } from '../../lib/lifeApi';

const CATEGORIES: Array<[ListCategory, string]> = [['grocery', 'Groceries'], ['shopping', 'Shopping'], ['materials', 'Materials'], ['other', 'Other']];

function parseQuick(text: string): Pick<ListItem, 'label' | 'quantity' | 'unit'> {
  const match = text.trim().match(/^(\d+(?:[.,]\d+)?)\s*(kg|g|lb|lbs|oz|l|ml|m|ft|in|pcs|pc|x|boxes|box|bags|bag|packs|pack|sheets|sheet|lengths|length|gal|cans|can)?\s+(.+)$/i);
  if (!match) return { label: text.trim(), quantity: null, unit: '' };
  return { quantity: Number(match[1].replace(',', '.')), unit: (match[2] || '').toLowerCase().replace(/^x$/, ''), label: match[3].trim() };
}

function emptyItem(order: number): ListItem { return { label: '', quantity: null, unit: '', note: '', section: '', checked: false, order }; }

export default function ListsView() {
  const { uid, snapshot, status, run } = useLife();
  const [overrides, setOverrides] = useState<Record<string, LifeRecord>>({});
  const lists = useMemo(() => (snapshot?.records.list || []).map((r) => {
    const o = overrides[r.id];
    return o && o.version >= r.version ? o : r;
  }).sort((a, b) => b.updatedAt - a.updatedAt) as LifeRecord<ListData>[], [snapshot, overrides]);
  const [selected, setSelected] = useState<string>(() => { try { return sessionStorage.getItem(`life-list-selected:${uid}`) || ''; } catch { return ''; } });
  const active = lists.find((l) => l.id === selected) || lists[0];
  useEffect(() => { try { if (active) sessionStorage.setItem(`life-list-selected:${uid}`, active.id); } catch { /* optional */ } }, [active, uid]);

  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState<ListCategory>('grocery');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const keep = (record?: LifeRecord) => { if (record) setOverrides((m) => ({ ...m, [record.id]: record })); };

  const createList = async () => {
    if (!newTitle.trim()) return;
    setBusy(true);
    const result = await run('list.save', { title: newTitle.trim(), category: newCategory, items: [], isEstimate: false, assumptions: [] }, `Create list "${newTitle.trim()}"`);
    setBusy(false);
    if (result?.record) { keep(result.record); setSelected(result.record.id); setNewTitle(''); setCreating(false); }
  };

  return (
    <div className="lf-page">
      <div className="lf-inner">
        <header className="lf-head">
          <span className="lf-eyebrow">Lists</span>
          <h1>Everything you need to pick up, in the order you walk the aisle.</h1>
          <p>Groceries, shopping and job materials. Lists are saved to your account. Bella does not place orders or take payment.</p>
        </header>
        <LoadNotice />
        <PendingTray filter={(a) => a.startsWith('list.')} />
        {message && <div className="lf-notice info" role="status"><span>{message}</span><button type="button" className="lf-btn ghost small" onClick={() => setMessage('')}>Dismiss</button></div>}
        {status === 'loading' && !snapshot ? <Skeleton rows={6} /> : (
          <div className="lf-split">
            <aside className="lf-card" aria-label="Your lists">
              <div className="lf-row-actions" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <h2 style={{ margin: 0 }}>Your lists</h2>
                <button type="button" className="lf-btn small" aria-expanded={creating} onClick={() => setCreating((v) => !v)}>{creating ? 'Close' : 'New list'}</button>
              </div>
              {creating && (
                <form className="lf-stack" style={{ marginBottom: 12 }} onSubmit={(e) => { e.preventDefault(); void createList(); }}>
                  <label className="lf-field">Name<input value={newTitle} maxLength={120} onChange={(e) => setNewTitle(e.target.value)} placeholder="Saturday shop" autoFocus /></label>
                  <label className="lf-field">Kind<select value={newCategory} onChange={(e) => setNewCategory(e.target.value as ListCategory)}>{CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                  <button type="submit" className="lf-btn" disabled={!newTitle.trim() || busy}>{busy ? 'Saving…' : 'Create list'}</button>
                </form>
              )}
              {lists.length === 0 ? <p className="lf-muted">No lists yet. Start one here, or ask Bella in chat.</p> : (
                <div className="lf-nav-list">
                  {lists.map((l) => {
                    const open = l.data.items?.filter((i) => !i.checked).length || 0;
                    return (
                      <button key={l.id} type="button" aria-current={active?.id === l.id} onClick={() => setSelected(l.id)}>
                        <span>{l.data.title || 'Untitled list'}</span>
                        <small>{CATEGORIES.find(([v]) => v === l.data.category)?.[1] || 'Other'} · {open} to get{l.data.isEstimate ? ' · estimate' : ''}</small>
                      </button>
                    );
                  })}
                </div>
              )}
            </aside>
            <div>
              {active ? <ListDetail key={active.id} uid={uid} record={active} onSaved={keep} onMessage={setMessage} /> : (
                <div className="lf-empty"><strong>Nothing on a list yet</strong><span>Create a list for this week's food, a gift run or the next job's materials.</span><button type="button" className="lf-btn" onClick={() => setCreating(true)}>Start a list</button></div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function ListDetail({ uid, record, onSaved, onMessage }: { uid: string; record: LifeRecord<ListData>; onSaved: (r?: LifeRecord) => void; onMessage: (m: string) => void }) {
  useEffect(() => countUseOnDevice(uid, record.id), [uid, record.id]);
  const { run } = useLife();
  const list = record.data;
  const items = useMemo(() => [...(list.items || [])].sort((a, b) => a.order - b.order), [list.items]);
  const draftKey = `life-list-draft:${uid}:${record.id}`;
  const [quick, setQuick] = useState('');
  const [section, setSection] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [metaOpen, setMetaOpen] = useState(false);
  const [meta, setMeta] = useState(() => {
    try { const raw = localStorage.getItem(draftKey); if (raw) return JSON.parse(raw); } catch { /* ignore */ }
    return null as null | { title: string; category: ListCategory; projectId: string; isEstimate: boolean; assumptions: string };
  });
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [clientName, setClientName] = useState('');
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [showChecked, setShowChecked] = useState(false);

  useEffect(() => {
    let alive = true;
    firebaseBackend.getRecentBusinessRecords(150).then((records) => {
      if (!alive) return;
      setProjects(records.filter((r) => r.kind === 'project').map((r) => ({ id: String(r.id), name: String((r.data as any)?.name || '').trim() })).filter((p) => p.id && p.name));
    }).catch(() => { /* project linking stays optional */ });
    return () => { alive = false; };
  }, []);

  useEffect(() => { try { if (meta) localStorage.setItem(draftKey, JSON.stringify(meta)); else localStorage.removeItem(draftKey); } catch { /* optional */ } }, [meta, draftKey]);

  const sections = useMemo(() => {
    const map = new Map<string, ListItem[]>();
    items.filter((i) => !i.checked).forEach((i) => { const k = i.section || ''; map.set(k, [...(map.get(k) || []), i]); });
    return [...map.entries()];
  }, [items]);
  const checked = items.filter((i) => i.checked);
  const knownSections = [...new Set(items.map((i) => i.section).filter(Boolean))];

  const upsert = async (item: ListItem, label: string) => {
    const result = await run('list.item.upsert', { listId: record.id, version: record.version, item: cleanItem(item) }, label);
    if (result?.record?.data.kind === 'list') onSaved(result.record);
    return result;
  };

  const addQuick = async () => {
    if (!quick.trim()) return;
    const parsed = parseQuick(quick);
    const order = items.length ? Math.max(...items.map((i) => i.order)) + 1 : 0;
    const result = await upsert({ ...emptyItem(order), ...parsed, section: section.trim() }, `Add "${parsed.label}" to ${list.title}`);
    if (result) setQuick('');
  };

  const move = async (item: ListItem, delta: number) => {
    const open = items.filter((i) => !i.checked);
    const index = open.findIndex((i) => i.id === item.id);
    const target = open[index + delta];
    if (!target) return;
    const next = items.map((i) => i.id === item.id ? { ...i, order: target.order } : i.id === target.id ? { ...i, order: item.order } : i);
    const result = await run('list.save', listSavePayload(record.id, record.version, { ...list, items: next }), `Reorder ${list.title}`);
    onSaved(result?.record);
  };

  const saveMeta = async () => {
    if (!meta) return;
    const result = await run('list.save', listSavePayload(record.id, record.version, {
      ...list, title: meta.title.trim() || list.title, category: meta.category,
      projectId: meta.projectId || undefined, isEstimate: meta.isEstimate,
      assumptions: meta.assumptions.split('\n').map((a: string) => a.trim()).filter(Boolean),
    }), `Update ${list.title}`);
    if (result) { onSaved(result.record); setMeta(null); setMetaOpen(false); }
  };

  const copy = async () => {
    try { await navigator.clipboard.writeText(listToPlainText(list)); onMessage('List copied as plain text.'); }
    catch { onMessage('The browser blocked clipboard access. Select the text manually.'); }
  };
  const share = async () => {
    const text = listToPlainText(list);
    if (navigator.share) { try { await navigator.share({ title: list.title, text }); return; } catch { return; } }
    await copy();
  };

  const toQuote = async () => {
    if (!clientName.trim()) return;
    const result = await run('list.toQuote', { listId: record.id, clientName: clientName.trim() }, `Create quote draft from ${list.title}`);
    if (result) {
      setQuoteOpen(false); setClientName('');
      onMessage('Quote draft created with unpriced lines. Add your prices in the quote builder before sharing.');
      window.dispatchEvent(new CustomEvent('open-quote-builder', { detail: { quoteId: result.result?.quoteId } }));
    }
  };

  const projectName = projects.find((p) => p.id === list.projectId)?.name;

  return (
    <div>
      <section className="lf-card">
        <div className="lf-row-actions" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div style={{ minWidth: 0 }}>
            <span className="lf-eyebrow">{CATEGORIES.find(([v]) => v === list.category)?.[1]}</span>
            <h2 style={{ fontSize: '1.4rem', margin: '4px 0 6px' }}>{list.title}</h2>
            <div className="lf-chip-row">
              {list.isEstimate && <span className="lf-chip amber">Estimate, check before buying</span>}
              {projectName && <span className="lf-chip mint">Project: {projectName}</span>}
              {list.quoteId && <button type="button" className="lf-chip mint" style={{ cursor: 'pointer', minHeight: 44 }} onClick={() => window.dispatchEvent(new CustomEvent('open-quote-builder', { detail: { quoteId: list.quoteId } }))}>Linked quote, open builder</button>}
              {meta && <span className="lf-chip amber">Unsaved edits on this device</span>}
            </div>
          </div>
          <div className="lf-row-actions">
            <button type="button" className="lf-btn ghost small" onClick={() => void copy()}>Copy text</button>
            <button type="button" className="lf-btn ghost small" onClick={() => void share()}>Share</button>
            <button type="button" className="lf-btn ghost small" aria-expanded={metaOpen} onClick={() => { setMetaOpen((v) => !v); if (!meta) setMeta({ title: list.title, category: list.category, projectId: list.projectId || '', isEstimate: list.isEstimate, assumptions: (list.assumptions || []).join('\n') }); }}>Details</button>
          </div>
        </div>
        {list.isEstimate && (list.assumptions || []).length > 0 && (
          <div className="lf-notice warn" style={{ marginTop: 12, display: 'block' }}>
            <strong>Estimate assumptions</strong>
            <ul style={{ margin: '6px 0 0 18px' }}>{list.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
          </div>
        )}
        {metaOpen && meta && (
          <form className="lf-stack" style={{ marginTop: 14 }} onSubmit={(e) => { e.preventDefault(); void saveMeta(); }}>
            <div className="lf-grid2">
              <label className="lf-field">Name<input value={meta.title} maxLength={120} onChange={(e) => setMeta({ ...meta, title: e.target.value })} /></label>
              <label className="lf-field">Kind<select value={meta.category} onChange={(e) => setMeta({ ...meta, category: e.target.value as ListCategory })}>{CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            </div>
            <label className="lf-field">Linked project<select value={meta.projectId} onChange={(e) => setMeta({ ...meta, projectId: e.target.value })}><option value="">No project</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label className="lf-toggle-row"><input type="checkbox" checked={meta.isEstimate} onChange={(e) => setMeta({ ...meta, isEstimate: e.target.checked })} /> Quantities are an estimate</label>
            {meta.isEstimate && <label className="lf-field">Assumptions<small>One per line, for example "10% waste allowance".</small><textarea value={meta.assumptions} onChange={(e) => setMeta({ ...meta, assumptions: e.target.value })} /></label>}
            <div className="lf-row-actions">
              <button type="submit" className="lf-btn">Save details</button>
              <button type="button" className="lf-btn ghost" onClick={() => { setMeta(null); setMetaOpen(false); }}>Discard edits</button>
            </div>
          </form>
        )}

        <form className="lf-quickadd" onSubmit={(e) => { e.preventDefault(); void addQuick(); }}>
          <label className="lf-field" style={{ gridColumn: '1 / -1' }}>
            Quick add
            <small>Try "2 kg potatoes" or "12 lengths 2x4". Quantity and unit are picked out for you.</small>
          </label>
          <input className="lf-input" value={quick} onChange={(e) => setQuick(e.target.value)} placeholder="Add an item" aria-label="Quick add item" />
          <button type="submit" className="lf-btn" disabled={!quick.trim()}>Add</button>
          <input className="lf-input" list={`sections-${record.id}`} value={section} onChange={(e) => setSection(e.target.value)} placeholder="Section (optional), e.g. Produce" aria-label="Section for new item" style={{ gridColumn: '1 / -1' }} />
          <datalist id={`sections-${record.id}`}>{knownSections.map((s) => <option key={s} value={s} />)}</datalist>
        </form>

        {items.filter((i) => !i.checked).length === 0 && <div className="lf-empty"><strong>{checked.length ? 'All picked up' : 'This list is empty'}</strong><span>{checked.length ? 'Clear the checked items when you are done.' : 'Add the first item above.'}</span></div>}
        {sections.map(([name, rows]) => (
          <div key={name || 'none'}>
            {sections.length > 1 || name ? <div className="lf-section-title">{name || 'Unsorted'}</div> : null}
            {rows.map((item) => <ItemRow key={item.id || item.label} item={item} editing={editing === item.id} sections={knownSections}
              onToggle={() => void upsert({ ...item, checked: !item.checked }, `${item.checked ? 'Uncheck' : 'Check'} "${item.label}"`)}
              onEdit={() => setEditing(editing === item.id ? null : item.id || null)}
              onSave={async (next) => { const r = await upsert(next, `Edit "${item.label}"`); if (r) setEditing(null); }}
              onRemove={async () => { const r = await run('list.item.remove', { listId: record.id, version: record.version, itemId: item.id }, `Remove "${item.label}"`); onSaved(r?.record); }}
              onUp={() => void move(item, -1)} onDown={() => void move(item, 1)} />)}
          </div>
        ))}

        {checked.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <div className="lf-row-actions" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <button type="button" className="lf-btn ghost small" aria-expanded={showChecked} onClick={() => setShowChecked((v) => !v)}>{showChecked ? 'Hide' : 'Show'} {checked.length} checked</button>
              <button type="button" className="lf-btn danger small" onClick={async () => { if (!window.confirm(`Remove ${checked.length} checked item${checked.length === 1 ? '' : 's'}?`)) return; const r = await run('list.clearChecked', { listId: record.id, version: record.version }, `Clear checked in ${list.title}`); onSaved(r?.record); }}>Clear checked</button>
            </div>
            {showChecked && checked.map((item) => <ItemRow key={item.id || item.label} item={item} editing={false} sections={knownSections}
              onToggle={() => void upsert({ ...item, checked: false }, `Uncheck "${item.label}"`)} />)}
          </div>
        )}
      </section>

      {list.category === 'materials' && (
        <section className="lf-card">
          <h3>Turn this into a quote</h3>
          <p className="lf-muted">Creates a quote draft with every line unpriced. You enter prices in the quote builder. Nothing is sent to the client.</p>
          {quoteOpen ? (
            <form className="lf-quickadd" onSubmit={(e) => { e.preventDefault(); void toQuote(); }}>
              <input className="lf-input" value={clientName} onChange={(e) => setClientName(e.target.value)} placeholder="Client name" aria-label="Client name" autoFocus />
              <button type="submit" className="lf-btn" disabled={!clientName.trim()}>Create draft</button>
            </form>
          ) : <button type="button" className="lf-btn" style={{ marginTop: 10 }} onClick={() => setQuoteOpen(true)}>Create quote draft</button>}
        </section>
      )}
    </div>
  );
}

function ItemRow({ item, editing, sections, onToggle, onEdit, onSave, onRemove, onUp, onDown }: {
  item: ListItem; editing: boolean; sections: string[]; onToggle: () => void; onEdit?: () => void;
  onSave?: (item: ListItem) => Promise<void>; onRemove?: () => Promise<void>; onUp?: () => void; onDown?: () => void;
}) {
  const [draft, setDraft] = useState(item);
  useEffect(() => { if (editing) setDraft(item); }, [editing, item]);
  return (
    <div className={item.checked ? 'lf-item checked' : 'lf-item'}>
      <button type="button" role="checkbox" aria-checked={item.checked} className="lf-check" onClick={onToggle} aria-label={`${item.checked ? 'Uncheck' : 'Check'} ${item.label}`}>{item.checked ? '✓' : ''}</button>
      <div className="lf-item-label">
        <span>{item.quantity !== null && item.quantity !== undefined && <span className="lf-qty">{item.quantity}{item.unit ? ' ' + item.unit : ''}</span>}{item.label}</span>
        {item.note && <small>{item.note}</small>}
      </div>
      {onEdit && (
        <div className="lf-row-actions">
          <button type="button" className="lf-btn ghost small" onClick={onUp} aria-label={`Move ${item.label} up`}>Up</button>
          <button type="button" className="lf-btn ghost small" onClick={onDown} aria-label={`Move ${item.label} down`}>Down</button>
          <button type="button" className="lf-btn ghost small" aria-expanded={editing} onClick={onEdit}>Edit</button>
        </div>
      )}
      {editing && onSave && (
        <form className="lf-editor" onSubmit={(e) => { e.preventDefault(); void onSave({ ...draft, label: draft.label.trim() || item.label }); }}>
          <label className="lf-field">Item<input value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} /></label>
          <div className="lf-grid3">
            <label className="lf-field">Quantity<input type="number" inputMode="decimal" step="any" min="0" value={draft.quantity ?? ''} onChange={(e) => setDraft({ ...draft, quantity: e.target.value === '' ? null : Number(e.target.value) })} /></label>
            <label className="lf-field">Unit<input value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value })} placeholder="kg, box, lengths" /></label>
            <label className="lf-field">Section<input list="lf-sections-edit" value={draft.section} onChange={(e) => setDraft({ ...draft, section: e.target.value })} /></label>
            <datalist id="lf-sections-edit">{sections.map((s) => <option key={s} value={s} />)}</datalist>
          </div>
          <label className="lf-field">Note<input value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder="Brand, size, store" /></label>
          <div className="lf-row-actions">
            <button type="submit" className="lf-btn">Save item</button>
            <button type="button" className="lf-btn ghost" onClick={onEdit}>Cancel</button>
            <button type="button" className="lf-btn danger" onClick={() => { if (window.confirm(`Remove ${item.label}?`)) void onRemove?.(); }}>Remove</button>
          </div>
        </form>
      )}
    </div>
  );
}
