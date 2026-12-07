import { useMemo, useState } from 'react';
import '../life.css';
import './stage4.css';
import { useLife } from '../LifeContext';
import { LoadNotice, PendingTray, Skeleton } from '../LifeShared';
import MailDraftReviewer from './MailDraftReviewer';
import { newId, type LifeRecord } from '../../../lib/lifeApi';
import { formatWhen, validRecipient, type EmailDraftData, type InventoryAdjustmentData, type InventoryData, type InventoryItem } from '../../../lib/stage4Api';

const blankItem = (): InventoryItem => ({ id: newId('inv'), label: '', onHand: 0, unit: '', reorderAt: 0, orderAmount: 0, supplier: '', cost: null, location: '' });
type Filter = 'all' | 'low' | 'ok';
type SaveState = Record<string, 'saving' | 'saved' | 'failed'>;

const num = (v: string, fallback = 0) => { const n = Number(v); return Number.isFinite(n) ? n : fallback; };

export default function InventoryView() {
  const { snapshot, status, run } = useLife();
  const inventories = useMemo(() => ((snapshot?.records.inventory || []) as LifeRecord<InventoryData>[]).slice().sort((a, b) => b.updatedAt - a.updatedAt), [snapshot]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id?: string; version?: string; title: string; items: InventoryItem[] } | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [saveState, setSaveState] = useState<SaveState>({});
  const [exact, setExact] = useState<Record<string, string>>({});
  const [supplier, setSupplier] = useState('');
  const [supplierTo, setSupplierTo] = useState('');
  const [msg, setMsg] = useState('');
  const selected = inventories.find((i) => i.id === selectedId) || inventories[0] || null;

  const history = useMemo(() => ((snapshot?.records.inventory_adjustment || []) as LifeRecord<InventoryAdjustmentData>[]).filter((h) => h.data.inventoryId === selected?.id).sort((a, b) => b.createdAt - a.createdAt).slice(0, 12), [snapshot, selected?.id]);
  // Keep handed-off drafts visible so the person can still mark them sent themselves.
  const drafts = useMemo(() => ((snapshot?.records.email_draft || []) as LifeRecord<EmailDraftData>[]).filter((d) => d.data.status !== 'marked_sent_by_user').sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 3), [snapshot]);

  const items = (selected?.data.items || []).filter((i) => filter === 'all' ? true : filter === 'low' ? i.onHand <= i.reorderAt : i.onHand > i.reorderAt);
  const lowCount = (selected?.data.items || []).filter((i) => i.onHand <= i.reorderAt).length;
  const suppliers = [...new Set((selected?.data.items || []).filter((i) => i.onHand <= i.reorderAt && i.supplier.trim()).map((i) => i.supplier.trim()))];

  const adjust = async (item: InventoryItem, change: { delta?: number; amount?: number }, reason: string) => {
    if (!selected) return;
    setSaveState((s) => ({ ...s, [item.id]: 'saving' }));
    const ok = await run('inventory.adjust', { inventoryId: selected.id, itemId: item.id, ...change, reason, version: selected.version }, `${item.label}: ${change.amount !== undefined ? `count ${change.amount}` : `${change.delta! > 0 ? '+' : ''}${change.delta}`}`);
    setSaveState((s) => ({ ...s, [item.id]: ok ? 'saved' : 'failed' }));
  };

  const saveInventory = async () => {
    if (!editing || !editing.title.trim()) return;
    const clean = editing.items.filter((i) => i.label.trim()).map((i) => ({ ...i, label: i.label.trim(), onHand: Number(i.onHand) || 0, reorderAt: Number(i.reorderAt) || 0, orderAmount: Number(i.orderAmount) || 0, cost: i.cost === null || Number.isNaN(Number(i.cost)) ? null : Number(i.cost) }));
    const ok = await run('inventory.save', { ...(editing.id ? { id: editing.id, version: editing.version } : {}), title: editing.title.trim(), items: clean }, `Save inventory "${editing.title.trim()}"`);
    if (ok) { setEditing(null); if (ok.record?.id) setSelectedId(ok.record.id); }
  };

  if (!snapshot && status !== 'error') return <div className="lf-page"><div className="lf-inner"><Skeleton rows={6} /></div></div>;

  return (
    <div className="lf-page">
      <div className="lf-inner">
        <header className="lf-head">
          <span className="lf-eyebrow">Inventory</span>
          <h1>Know what is running low before it runs out.</h1>
          <p>Count stock with big buttons, see what is at or below its reorder point, then build an order list or a supplier email draft. Bella never places orders.</p>
        </header>
        <LoadNotice />
        <PendingTray filter={(a) => a.startsWith('inventory.') || a.startsWith('email.')} />

        <div className="lf-split s4-split">
          <aside className="lf-card" aria-label="Inventories">
            <h2>Inventories</h2>
            <div className="lf-nav-list s4-scroll">
              {inventories.map((inv) => (
                <button key={inv.id} type="button" aria-current={selected?.id === inv.id && !editing} onClick={() => { setSelectedId(inv.id); setEditing(null); }} data-testid={`button-inventory-${inv.id}`}>
                  <b>{inv.data.title}</b><small>{inv.data.items.filter((i) => i.onHand <= i.reorderAt).length} low · {inv.data.items.length} items</small>
                </button>
              ))}
            </div>
            <button type="button" className="lf-btn" style={{ width: '100%', marginTop: 10 }} onClick={() => setEditing({ title: '', items: [blankItem()] })} data-testid="button-new-inventory">New inventory</button>
          </aside>

          <section className="lf-stack">
            {editing && (
              <div className="lf-card lf-stack" aria-label="Edit inventory">
                <label className="lf-field">Name<input value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} placeholder="Back room stock" data-testid="input-inventory-title" /></label>
                {editing.items.map((it, idx) => {
                  const set = (patch: Partial<InventoryItem>) => setEditing({ ...editing, items: editing.items.map((x, i) => i === idx ? { ...x, ...patch } : x) });
                  return (
                    <div key={it.id} className="s4-inline-edit">
                      <div className="lf-grid2">
                        <label className="lf-field">Item<input value={it.label} onChange={(e) => set({ label: e.target.value })} /></label>
                        <label className="lf-field">Unit<input value={it.unit} onChange={(e) => set({ unit: e.target.value })} placeholder="boxes" /></label>
                      </div>
                      <div className="lf-grid3">
                        <label className="lf-field">On hand<input type="number" inputMode="decimal" value={it.onHand} onChange={(e) => set({ onHand: num(e.target.value) })} /></label>
                        <label className="lf-field">Reorder at<input type="number" inputMode="decimal" value={it.reorderAt} onChange={(e) => set({ reorderAt: num(e.target.value) })} /></label>
                        <label className="lf-field">Order amount<input type="number" inputMode="decimal" value={it.orderAmount} onChange={(e) => set({ orderAmount: num(e.target.value) })} /></label>
                      </div>
                      <div className="lf-grid3">
                        <label className="lf-field">Supplier<input value={it.supplier} onChange={(e) => set({ supplier: e.target.value })} /></label>
                        <label className="lf-field">Unit cost<input type="number" inputMode="decimal" value={it.cost ?? ''} onChange={(e) => set({ cost: e.target.value === '' ? null : num(e.target.value) })} /></label>
                        <label className="lf-field">Location<input value={it.location} onChange={(e) => set({ location: e.target.value })} /></label>
                      </div>
                      <button type="button" className="lf-btn danger small" onClick={() => setEditing({ ...editing, items: editing.items.filter((_, i) => i !== idx) })}>Remove item</button>
                    </div>
                  );
                })}
                <div className="lf-row-actions">
                  <button type="button" className="lf-btn ghost" onClick={() => setEditing({ ...editing, items: [...editing.items, blankItem()] })}>Add item</button>
                  <button type="button" className="lf-btn" disabled={!editing.title.trim()} onClick={() => void saveInventory()} data-testid="button-save-inventory">Save inventory</button>
                  <button type="button" className="lf-btn ghost" onClick={() => setEditing(null)}>Cancel</button>
                </div>
              </div>
            )}

            {!editing && !selected && (
              <div className="lf-empty"><strong>No inventory yet.</strong><p className="lf-muted">Start with the five things you most often run out of. Set a reorder point for each.</p>
                <button type="button" className="lf-btn" onClick={() => setEditing({ title: '', items: [blankItem()] })}>Create an inventory</button></div>
            )}

            {!editing && selected && (<>
              <div className="lf-card lf-stack">
                <div className="lf-row-actions" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <h2 style={{ margin: 0 }}>{selected.data.title}</h2>
                  <button type="button" className="lf-btn ghost small" onClick={() => setEditing({ id: selected.id, version: selected.version, title: selected.data.title, items: selected.data.items.map((i) => ({ ...i })) })}>Edit items</button>
                </div>
                <div className="s4-tabs" role="tablist" aria-label="Filter stock">
                  {([['all', `All (${selected.data.items.length})`], ['low', `At or below reorder (${lowCount})`], ['ok', `Above reorder (${selected.data.items.length - lowCount})`]] as Array<[Filter, string]>).map(([f, l]) => (
                    <button key={f} type="button" role="tab" aria-selected={filter === f} onClick={() => setFilter(f)} data-testid={`tab-filter-${f}`}>{l}</button>
                  ))}
                </div>
                {!items.length && <p className="lf-muted">{filter === 'low' ? 'Nothing is at or below its reorder point.' : 'No items in this view.'}</p>}
                <div className="s4-inv-grid">
                  {items.map((it) => {
                    const low = it.onHand <= it.reorderAt;
                    const st = saveState[it.id];
                    return (
                      <div key={it.id} className={low ? 's4-inv-card low' : 's4-inv-card'} data-testid={`card-item-${it.id}`}>
                        <div><b>{it.label}</b><div className="s4-meta"><span>Reorder at {it.reorderAt}</span>{it.location && <span>{it.location}</span>}{it.supplier && <span>{it.supplier}</span>}</div></div>
                        <div className="s4-stepper">
                          <button type="button" aria-label={`Remove one ${it.label}`} disabled={st === 'saving'} onClick={() => void adjust(it, { delta: -1 }, 'Used')}>-</button>
                          <output aria-live="polite">{it.onHand} <small style={{ fontSize: '.7rem', color: '#a5a5a5' }}>{it.unit}</small></output>
                          <button type="button" aria-label={`Add one ${it.label}`} disabled={st === 'saving'} onClick={() => void adjust(it, { delta: 1 }, 'Received')}>+</button>
                        </div>
                        <div className="lf-quickadd" style={{ margin: 0 }}>
                          <input className="lf-input" type="number" inputMode="decimal" aria-label={`Exact count for ${it.label}`} placeholder="Exact count" value={exact[it.id] ?? ''} onChange={(e) => setExact({ ...exact, [it.id]: e.target.value })} />
                          <button type="button" className="lf-btn ghost small" disabled={exact[it.id] === undefined || exact[it.id] === '' || st === 'saving'} onClick={() => { const v = num(exact[it.id], NaN); if (Number.isFinite(v)) { void adjust(it, { amount: v }, 'Counted'); setExact({ ...exact, [it.id]: '' }); } }}>Set</button>
                        </div>
                        <div className={st === 'failed' ? 's4-save-state bad' : 's4-save-state'} role="status">
                          {st === 'saving' ? 'Saving…' : st === 'failed' ? 'Not saved. Use Retry in the panel above.' : st === 'saved' ? 'Saved' : low ? 'At or below reorder point' : ''}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="lf-card lf-stack">
                <h3>Reorder</h3>
                <p className="lf-muted">These build a list or a draft for you to review. No order is placed and no email is sent.</p>
                <button type="button" className="lf-btn" disabled={!lowCount} onClick={async () => { const ok = await run('inventory.order_list', { inventoryId: selected.id }, `Order list for ${selected.data.title}`); setMsg(ok ? 'Order list created in Lists.' : 'Order list not created yet. See the retry panel.'); }} data-testid="button-order-list">Build order list ({lowCount} low)</button>
                <div className="lf-grid2">
                  <label className="lf-field">Supplier<select value={supplier} onChange={(e) => setSupplier(e.target.value)}><option value="">Choose supplier</option>{suppliers.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
                  <label className="lf-field">Supplier email<input type="email" value={supplierTo} onChange={(e) => setSupplierTo(e.target.value.replace(/[\r\n]/g, ''))} placeholder="orders@supplier.example" /></label>
                </div>
                {!suppliers.length && <p className="lf-muted">Add a supplier to low items to draft an order email.</p>}
                <button type="button" className="lf-btn ghost" disabled={!supplier || !validRecipient(supplierTo)} onClick={async () => { const ok = await run('inventory.order_email', { inventoryId: selected.id, supplier, to: supplierTo.trim() }, `Draft order email to ${supplier}`); setMsg(ok ? 'Supplier email saved as a draft below. Review it before handing it to your mail app.' : 'Draft not created yet. See the retry panel.'); }} data-testid="button-order-email">Draft supplier email</button>
                {msg && <p className="lf-notice info" role="status" style={{ margin: 0 }}>{msg}</p>}
              </div>

              {drafts.map((d) => <div key={d.id} className="lf-card"><h3>Draft: {d.data.subject || 'Untitled'}</h3><MailDraftReviewer key={`${d.id}:${d.version}`} record={d} /></div>)}

              <div className="lf-card">
                <h3>Recent changes</h3>
                {!history.length && <p className="lf-muted">No count changes recorded yet.</p>}
                <div className="s4-scroll">
                  {history.map((h) => {
                    const it = selected.data.items.find((i) => i.id === h.data.itemId);
                    return <div key={h.id} className="s4-row"><div><b>{it?.label || 'Removed item'}</b><small>{h.data.before} to {h.data.after} ({h.data.delta > 0 ? '+' : ''}{h.data.delta}) · {h.data.reason}</small></div><small>{formatWhen(h.createdAt)}</small></div>;
                  })}
                </div>
              </div>
            </>)}
          </section>
        </div>
      </div>
    </div>
  );
}
