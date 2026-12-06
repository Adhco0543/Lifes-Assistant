
import React, { useEffect, useState } from 'react';
import PrivacyControls from './PrivacyControls';
import InstallHint from './InstallHint';
import { firebaseBackend } from '../lib/backend';
import AutonomySettingsPanel from './AutonomySettingsPanel';
import TailoringSettings from './life/TailoringSettings';
import { normalizeLifePreferences, PRIMARY_SLIPS, ALL_MODE_TOOL_IDS, type LifeMode, type CapturePreference } from '../lib/lifePreferences';

type SettingCategory = 'general' | 'tailoring' | 'assistant' | 'autonomy' | 'appearance' | 'privacy' | 'integrations';

interface SettingsHubProps {
  userId: string;
  onOpenSystem?: () => void;
}

type Preferences = {
  assistantName: string;
  tone: 'concise' | 'balanced' | 'detailed';
  memoryEnabled: boolean;
  compactMode: boolean;
  timezone: string;
  mode: LifeMode;
  primary_slips: string[];
  capture_pref: CapturePreference;
  tool_overrides: { pinned: string[]; hidden: string[] };
};

const CATEGORIES: Array<{ id: SettingCategory; label: string; icon: string; note: string }> = [
  { id: 'general', label: 'General', icon: '⚙', note: 'Workspace basics' },
  { id: 'tailoring', label: 'How Bella works for me', icon: '◇', note: 'Role, tools, reminders' },
  { id: 'assistant', label: 'Assistant', icon: '✦', note: 'Name, tone & memory' },
  { id: 'autonomy', label: 'Autonomy', icon: '⟡', note: 'What it may do alone' },
  { id: 'appearance', label: 'Appearance', icon: '◐', note: 'Interface preferences' },
  { id: 'privacy', label: 'Privacy', icon: '◇', note: 'What is stored where' },
  { id: 'integrations', label: 'Integrations', icon: '↗', note: 'External services' },
];

const normalizeAssistantName = (value: unknown): string => {
  const name = typeof value === 'string' ? value.trim() : '';
  return !name || name === "Life's Assistant" ? 'Bella' : name;
};

const DEFAULTS: Preferences = {
  assistantName: 'Bella',
  tone: 'balanced',
  memoryEnabled: true,
  compactMode: false,
  timezone: 'America/New_York',
  mode: 'mix',
  primary_slips: [],
  capture_pref: '',
  tool_overrides: { pinned: [], hidden: [] },
};

export const SettingsHub: React.FC<SettingsHubProps> = ({ userId, onOpenSystem }) => {
  const storageKey = `lifes-assistant-preferences:${userId}`;
  const [active, setActive] = useState<SettingCategory>(() => {
    try {
      const requested = sessionStorage.getItem('settings-open-category');
      sessionStorage.removeItem('settings-open-category');
      if (requested === 'tailoring') return 'tailoring';
    } catch { /* optional */ }
    return 'general';
  });
  useEffect(() => {
    const open = (event: Event) => {
      if ((event as CustomEvent).detail === 'tailoring') {
        setActive('tailoring');
        try { sessionStorage.removeItem('settings-open-category'); } catch { /* optional */ }
      }
    };
    window.addEventListener('settings-category', open);
    return () => window.removeEventListener('settings-category', open);
  }, []);
  const [prefs, setPrefs] = useState<Preferences>(DEFAULTS);
  const [saved, setSaved] = useState(false);
  const [cloudSync, setCloudSync] = useState<'checking' | 'on' | 'off'>('checking');
  const [cloudCheckedAt, setCloudCheckedAt] = useState<number | null>(null);

  useEffect(() => {
    let active = true;

    const checkCloudSync = async () => {
      try {
        await firebaseBackend.testCloudSync();
        if (!active) return;
        setCloudSync('on');
        setCloudCheckedAt(Date.now());
      } catch {
        if (!active) return;
        setCloudSync('off');
        setCloudCheckedAt(Date.now());
      }
    };

    checkCloudSync();

    const load = async () => {
      let localPrefs = DEFAULTS;

      try {
        const stored = localStorage.getItem(storageKey);
        if (stored) {
          localPrefs = { ...DEFAULTS, ...JSON.parse(stored) };
          localPrefs.assistantName = normalizeAssistantName(localPrefs.assistantName);
        }
      } catch {
        localPrefs = DEFAULTS;
      }

      try {
        const [cloudPrefs, lifeProfile] = await Promise.all([
          firebaseBackend.getLatestDraft('assistant-preferences'),
          firebaseBackend.getUserProfile(userId),
        ]);
        if (!active) return;

        const lifeSource = lifeProfile || cloudPrefs;
        const life = lifeSource && ('mode' in lifeSource || 'primary_slips' in lifeSource || 'capture_pref' in lifeSource)
          ? normalizeLifePreferences(lifeSource)
          : normalizeLifePreferences(localPrefs);
        setPrefs({
          ...localPrefs,
          assistantName: normalizeAssistantName(cloudPrefs?.assistantName || localPrefs.assistantName),
          tone:
            cloudPrefs?.tone === 'concise' ||
            cloudPrefs?.tone === 'balanced' ||
            cloudPrefs?.tone === 'detailed'
              ? cloudPrefs.tone
              : localPrefs.tone,
          memoryEnabled:
            typeof cloudPrefs?.memoryEnabled === 'boolean'
              ? cloudPrefs.memoryEnabled
              : localPrefs.memoryEnabled,
          compactMode:
            typeof cloudPrefs?.compactMode === 'boolean'
              ? cloudPrefs.compactMode
              : localPrefs.compactMode,
          timezone:
            typeof cloudPrefs?.timezone === 'string' && cloudPrefs.timezone.trim()
              ? cloudPrefs.timezone
              : localPrefs.timezone,
          ...life,
        });
      } catch {
        if (active) setPrefs(localPrefs);
      }
    };

    load();
    return () => {
      active = false;
    };
  }, [storageKey, userId]);

  const update = <K extends keyof Preferences>(key: K, value: Preferences[K]) => {
    setPrefs((current) => ({ ...current, [key]: value }));
    setSaved(false);
  };

  const save = async () => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(prefs));
      localStorage.setItem('chatbot_name:' + userId, prefs.assistantName);

      await firebaseBackend.saveDraft('assistant-preferences', {
        assistantName: prefs.assistantName,
        tone: prefs.tone,
        memoryEnabled: prefs.memoryEnabled,
        compactMode: prefs.compactMode,
        timezone: prefs.timezone,
        mode: prefs.mode,
        primary_slips: prefs.primary_slips,
        capture_pref: prefs.capture_pref,
        tool_overrides: prefs.tool_overrides,
        updatedAt: Date.now(),
      });
      await firebaseBackend.updateUserProfile(userId, {
        mode: prefs.mode,
        primary_slips: prefs.primary_slips,
        capture_pref: prefs.capture_pref || null,
        tool_overrides: prefs.tool_overrides,
      });

      setSaved(true);
      window.setTimeout(() => setSaved(false), 1800);
    } catch {
      setSaved(false);
    }
  };

  const clearLocal = () => {
    localStorage.removeItem(storageKey);
    localStorage.removeItem('chatbot_name:' + userId);
    setPrefs(DEFAULTS);
    setSaved(false);
  };

  return (
    <div className="settings-page">
      <div className="settings-inner">
        <header>
          <span className="eyebrow">SETTINGS</span>
          <h1>Make the assistant yours.</h1>
          <p>Change your mode, priorities, tool pins, and privacy choices here.</p>
        </header>

        <div className="settings-grid">
          <aside className="category-list">
            {CATEGORIES.map((category) => (
              <button key={category.id} className={active === category.id ? 'active' : ''} onClick={() => setActive(category.id)}>
                <span className="category-icon">{category.icon}</span>
                <span><strong>{category.label}</strong><small>{category.note}</small></span>
              </button>
            ))}
          </aside>

          <section className="settings-card">
            {active === 'general' && (
              <div className="section-content">
                {onOpenSystem && <button type="button" className="save-button" onClick={onOpenSystem}>Open system status</button>}
                <div className="section-title"><span className="eyebrow">GENERAL</span><h2>Workspace basics</h2></div>
                <label className="field">
                  <span>Timezone</span>
                  <select value={prefs.timezone} onChange={(event) => update('timezone', event.target.value)}>
                    <option value="America/New_York">Eastern Time</option>
                    <option value="America/Chicago">Central Time</option>
                    <option value="America/Denver">Mountain Time</option>
                    <option value="America/Los_Angeles">Pacific Time</option>
                  </select>
                  <small>Used by future scheduling features.</small>
                </label>
                <div className={`truth-card ${cloudSync === 'on' ? 'good' : cloudSync === 'off' ? 'warning' : ''}`}>
                  <strong>Cloud sync: {cloudSync === 'checking' ? 'Checking…' : cloudSync === 'on' ? 'ON' : 'Needs attention'}</strong>
                  <p>
                    {cloudSync === 'on'
                      ? 'Your signed-in workspace can write to, read from, and clean up PostgreSQL successfully. Saved chats, tasks, notes, projects, people, quotes, estimates, memory, and receipts can follow your account across devices.'
                      : cloudSync === 'off'
                        ? 'The workspace is configured, but the live account-scoped PostgreSQL write test did not pass. Retry before relying on cross-device sync.'
                        : 'Running a live PostgreSQL write/read/delete check for this signed-in account.'}
                  </p>
                  {cloudCheckedAt && (
                    <small style={{ display: 'block', marginTop: 7, color: '#646464', fontSize: '.61rem' }}>
                      Last checked {new Date(cloudCheckedAt).toLocaleTimeString()}
                    </small>
                  )}
                </div>
                <div className="truth-card">
                  <strong>Account workspace</strong>
                  <p>Your sign-in is handled by Replit-managed Clerk. Each account has its own private workspace; end users do not need a Replit account.</p>
                </div>
              </div>
            )}

            {active === 'assistant' && (
              <div className="section-content">
                <div className="section-title"><span className="eyebrow">ASSISTANT</span><h2>How it should work with you</h2></div>
                <label className="field"><span>Mostly use it for</span><select value={prefs.mode} onChange={(event) => update('mode', event.target.value as LifeMode)}><option value="everyday">Everyday / Personal</option><option value="business">Business / Freelance / Contractor</option><option value="mix">Mix of both</option></select></label>
                <div className="field"><span>What tends to slip?</span><div className="preference-list">{PRIMARY_SLIPS.map((slip) => {
                  const selected = prefs.primary_slips.includes(slip.id);
                  const toggle = () => update('primary_slips', slip.id === 'unsure' ? selected ? [] : ['unsure'] : selected ? prefs.primary_slips.filter((item) => item !== slip.id && item !== 'unsure') : prefs.primary_slips.includes('unsure') ? [slip.id] : prefs.primary_slips.length >= 3 ? prefs.primary_slips : [...prefs.primary_slips, slip.id]);
                  return <button key={slip.id} type="button" className={selected ? 'preference-chip selected' : 'preference-chip'} aria-pressed={selected} onClick={toggle}>{slip.label}</button>;
                })}</div></div>
                <label className="field"><span>Capture preference</span><select value={prefs.capture_pref} onChange={(event) => update('capture_pref', event.target.value as CapturePreference)}><option value="">Not set</option><option value="chat">Chat / type</option><option value="voice">Voice</option><option value="forward">Forward emails or notes later</option></select></label>
                <div className="field"><span>Pin or hide tools</span><small>Pinned tools move to the top. Hidden tools leave the home grid.</small><div className="tool-overrides">{ALL_MODE_TOOL_IDS.map((tool) => {
                  const pinned = prefs.tool_overrides.pinned.includes(tool);
                  const hidden = prefs.tool_overrides.hidden.includes(tool);
                  const updateOverrides = (next: { pinned: string[]; hidden: string[] }) => update('tool_overrides', next);
                  return <div className="tool-override" key={tool}><strong>{tool === 'brief' ? 'Focus Brief' : tool === 'radar' ? 'Life Radar' : tool === 'email' ? 'Email drafts' : tool === 'materials' ? 'Materials' : tool[0].toUpperCase() + tool.slice(1)}</strong><button type="button" aria-pressed={pinned} onClick={() => updateOverrides({ ...prefs.tool_overrides, pinned: pinned ? prefs.tool_overrides.pinned.filter((item) => item !== tool) : [...prefs.tool_overrides.pinned, tool] })}>{pinned ? 'Unpin' : 'Pin'}</button><button type="button" aria-pressed={hidden} onClick={() => updateOverrides({ ...prefs.tool_overrides, hidden: hidden ? prefs.tool_overrides.hidden.filter((item) => item !== tool) : [...prefs.tool_overrides.hidden, tool] })}>{hidden ? 'Show' : 'Hide'}</button></div>;
                })}</div><button type="button" className="danger-button" onClick={() => update('tool_overrides', { pinned: [], hidden: [] })}>Reset to mode defaults</button></div>
                <label className="field">
                  <span>Assistant name</span>
                  <input value={prefs.assistantName} maxLength={30} onChange={(event) => update('assistantName', event.target.value)} />
                  <small>This name follows your signed-in account.</small>
                </label>
                <label className="field">
                  <span>Response style</span>
                  <select value={prefs.tone} onChange={(event) => update('tone', event.target.value as Preferences['tone'])}>
                    <option value="concise">Concise</option>
                    <option value="balanced">Balanced</option>
                    <option value="detailed">Detailed</option>
                  </select>
                  <small>Stored with your assistant workspace and used by the production behavior layer.</small>
                </label>
                <label className="switch-row">
                  <div><strong>Remember useful context</strong><small>Keep conversation history available for signed-in chat.</small></div>
                  <input type="checkbox" checked={prefs.memoryEnabled} onChange={(event) => update('memoryEnabled', event.target.checked)} />
                </label>
              </div>
            )}

            {active === 'autonomy' && <AutonomySettingsPanel userId={userId} />}

            {active === 'tailoring' && (
              <div className="section-content">
                <div className="section-title"><span className="eyebrow">HOW BELLA WORKS FOR ME</span><h2>Shape Bella around your day</h2></div>
                <TailoringSettings mode={prefs.mode} />
              </div>
            )}

            {active === 'appearance' && (
              <div className="section-content">
                <div className="section-title"><span className="eyebrow">APPEARANCE</span><h2>Clean by default</h2></div>
                <div className="truth-card"><strong>Dark workspace</strong><p>The release candidate uses one carefully tuned dark theme so every screen stays consistent before more themes are added.</p></div>
                <label className="switch-row">
                  <div><strong>Compact mode</strong><small>Preference is saved now; component density support will roll out screen by screen.</small></div>
                  <input type="checkbox" checked={prefs.compactMode} onChange={(event) => update('compactMode', event.target.checked)} />
                </label>
              </div>
            )}

            {active === 'privacy' && (
              <div className="section-content">
                <div className="section-title"><span className="eyebrow">PRIVACY</span><h2>Your privacy and your data</h2></div>
                <div className="truth-card good"><strong>Account-scoped conversations</strong><p>Conversations are stored in PostgreSQL and scoped to the verified server session, not an account ID supplied by the browser.</p></div>
                <div className="truth-card"><strong>Stored in this app on Replit</strong><p>Your saved data lives in this app’s own database on Replit. AI requests are processed through Replit’s AI service and its model providers. We do not sell your personal data. Device preferences and temporary drafts may also be stored in this browser.</p></div>
                <div className="truth-card warning"><strong>Review what you share</strong><p>This is not end-to-end encrypted messaging. Optional Google and GitHub connections can access only the features and scopes you authorize. External actions still require your approval.</p></div>
                <button className="danger-button" onClick={clearLocal}>Clear local interface preferences</button>
                <PrivacyControls />
                <InstallHint />
              </div>
            )}

            {active === 'integrations' && (
              <div className="section-content">
                <div className="section-title"><span className="eyebrow">INTEGRATIONS</span><h2>Connections have their own control center</h2></div>
                <div className="truth-card good">
                  <strong>Google connection foundation is installed</strong>
                  <p>Drive, Gmail, Calendar, and Google Photos permissions are managed from the Connections screen. Tokens are sealed server-side before the encrypted bundle is saved with your workspace.</p>
                </div>
                <button
                  className="danger-button"
                  style={{ borderColor: '#3d4a43', color: '#9bc8aa', background: '#253029' }}
                  onClick={() => window.dispatchEvent(new CustomEvent('open-connections'))}
                >
                  Open Connections
                </button>
                <div className="truth-card">
                  <strong>Permission rule</strong>
                  <p>Life&apos;s Assistant requests only the Google services you select. More providers can plug into the same connection layer later.</p>
                </div>
              </div>
            )}

            {active !== 'autonomy' && active !== 'tailoring' && (
              <div className="save-row"><span className={`saved ${saved ? 'show' : ''}`}>Saved</span><button onClick={save}>Save preferences</button></div>
            )}
          </section>
        </div>
      </div>

      <style jsx>{`
        .settings-page { height: 100%; overflow-y: auto; background: #212121; color: #ececec; }
        .settings-inner { width: min(1080px, calc(100% - 44px)); margin: 0 auto; padding: 42px 0 70px; }
        header { margin-bottom: 24px; }
        .eyebrow { color: #747474; font-size: .64rem; letter-spacing: .14em; font-weight: 750; }
        h1 { margin: 8px 0; font-size: clamp(1.8rem, 4vw, 3rem); letter-spacing: -.045em; font-weight: 650; }
        header p { color: #858585; max-width: 720px; line-height: 1.55; font-size: .8rem; margin: 0; }
        .settings-grid { display: grid; grid-template-columns: 230px minmax(0, 1fr); gap: 12px; }
        .category-list, .settings-card { border: 1px solid #343434; background: #262626; border-radius: 17px; }
        .category-list { padding: 8px; height: fit-content; }
        .category-list button { width: 100%; border: 0; background: transparent; color: #aaa; border-radius: 10px; min-height: 54px; display: grid; grid-template-columns: 30px 1fr; gap: 8px; align-items: center; padding: 7px 9px; text-align: left; cursor: pointer; }
        .category-list button:hover, .category-list button.active { background: #303030; color: #eee; }
        .category-icon { width: 28px; height: 28px; border-radius: 8px; display: grid; place-items: center; background: #343434; font-size: .72rem; }
        .category-list strong, .category-list small { display: block; }
        .category-list strong { font-size: .75rem; }
        .category-list small { color: #696969; font-size: .62rem; margin-top: 2px; }
        .settings-card { min-height: 520px; padding: 22px; display: flex; flex-direction: column; }
        .section-content { display: grid; gap: 14px; }
        .section-title { margin-bottom: 2px; }
        .section-title h2 { margin: 5px 0 0; font-size: 1.05rem; }
        .field { display: grid; gap: 7px; padding: 14px; background: #2b2b2b; border: 1px solid #353535; border-radius: 13px; }
        .field > span, .switch-row strong { font-size: .75rem; font-weight: 650; }
        .field input, .field select { min-height: 40px; border: 1px solid #414141; border-radius: 9px; background: #222; color: #e8e8e8; padding: 0 10px; outline: none; }
        .field small, .switch-row small { color: #6f6f6f; font-size: .64rem; line-height: 1.4; }
        .preference-list { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 4px; }
        .preference-chip { min-height: 34px; padding: 0 10px; border: 1px solid #3c3c3c; border-radius: 999px; color: #aaa; background: #242424; font: inherit; font-size: .66rem; cursor: pointer; }
        .preference-chip.selected { border-color: #5c7564; color: #cbe3d2; background: #253129; }
        .tool-overrides { display: grid; gap: 6px; margin-top: 4px; }
        .tool-override { display: grid; grid-template-columns: 1fr auto auto; align-items: center; gap: 6px; border-top: 1px solid #353535; padding-top: 6px; }
        .tool-override strong { color: #aaa; font-size: .65rem; }
        .tool-override button { min-height: 44px; padding: 0 9px; border: 1px solid #414141; border-radius: 8px; color: #aaa; background: #252525; font-size: .61rem; cursor: pointer; }
        .switch-row { min-height: 62px; display: flex; align-items: center; justify-content: space-between; gap: 18px; padding: 12px 14px; background: #2b2b2b; border: 1px solid #353535; border-radius: 13px; }
        .switch-row strong, .switch-row small { display: block; }
        .switch-row small { margin-top: 3px; }
        .switch-row input { width: 18px; height: 18px; accent-color: #efefef; }
        .truth-card { padding: 14px; border-radius: 13px; background: #2b2b2b; border: 1px solid #353535; }
        .truth-card.good { border-color: rgba(99,210,151,.28); }
        .truth-card.warning { border-color: rgba(225,191,115,.28); }
        .truth-card strong { font-size: .75rem; }
        .truth-card p { margin: 5px 0 0; color: #777; font-size: .68rem; line-height: 1.5; }
        .integration-row { min-height: 62px; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 14px; border: 1px solid #353535; background: #2b2b2b; border-radius: 13px; }
        .integration-row strong, .integration-row small { display: block; }
        .integration-row strong { font-size: .75rem; }
        .integration-row small { color: #6f6f6f; font-size: .64rem; margin-top: 3px; }
        .integration-row > span { color: #8c8c8c; background: #343434; border-radius: 999px; padding: 4px 8px; font-size: .62rem; }
        .danger-button { justify-self: start; min-height: 39px; padding: 0 12px; border-radius: 10px; border: 1px solid #4a3535; color: #cc8b8b; background: #302626; cursor: pointer; }
        .save-row { margin-top: auto; padding-top: 24px; display: flex; justify-content: flex-end; align-items: center; gap: 10px; }
        .save-row button { min-height: 40px; border: 0; border-radius: 10px; padding: 0 14px; background: #ededed; color: #111; font-weight: 650; cursor: pointer; }
        .saved { color: #72ce9c; font-size: .68rem; opacity: 0; transition: opacity .15s ease; }
        .saved.show { opacity: 1; }
        @media (max-width: 760px) {
          .settings-inner { width: calc(100% - 28px); padding-top: 24px; }
          .settings-grid { grid-template-columns: 1fr; }
          .category-list { display: flex; gap: 5px; overflow-x: auto; }
          .category-list button { min-width: 150px; min-height: 54px; grid-template-columns: 26px 1fr; }
          .settings-card { min-height: 470px; }
        }
      `}</style>
    </div>
  );
};

export default SettingsHub;
