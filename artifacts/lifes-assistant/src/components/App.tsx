
import React, { lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type AppUser as User } from '../lib/backend';
const AdvancedConversationalChat = lazy(() => import('./AdvancedConversationalChat'));
const MaterialEstimator = lazy(() => import('./MaterialEstimator'));
import Progressiveonboarding from './Progressiveonboarding';
import AuthForm from './AuthForm';
import { businessProfileManager } from '../lib/businessProfile';
import { firebaseBackend } from '../lib/backend';
import { getUserProfile } from '../lib/profile';
import { AIQuoteBuilder } from './AIQuoteBuilder';
import { AINoteEditor } from './AINoteEditor';
import { AIEmailComposer } from './AIEmailComposer';
import { SettingsHub } from './SettingsHub';
import { TasksView } from './TasksView';
import LifeAssistantHome from './LifeAssistantHome';
import SystemCheck from './SystemCheck';
import ActionLedger from './ActionLedger';
import MemoryCenter from './MemoryCenter';
import FocusBrief from './FocusBrief';
import WorkspaceSearch from './WorkspaceSearch';
import PeopleCenter from './PeopleCenter';
import ProjectsCenter from './ProjectsCenter';
import GlobalRadarScanner from './GlobalRadarScanner';
import RadarCenter from './RadarCenter';
import ConnectionsHub from './ConnectionsHub';
import { LifeProvider } from './life/LifeContext';
import { ReminderBanner } from './life/LifeShared';
const ListsView = lazy(() => import('./life/ListsView'));
const RemindersView = lazy(() => import('./life/RemindersView'));
const TrackersView = lazy(() => import('./life/TrackersView'));
const SituationsView = lazy(() => import('./life/stage4/SituationsView'));
const ResearchView = lazy(() => import('./life/stage4/ResearchView'));
const InventoryView = lazy(() => import('./life/stage4/InventoryView'));
const HouseholdView = lazy(() => import('./life/stage4/HouseholdView'));
import type { OpenLoop } from '../lib/backend';
import { STAGE4_PREVIEW, toolShipped } from '../lib/featureFlags';

type ViewType =
  | 'home'
  | 'radar'
  | 'connections'
  | 'chat'
  | 'tasks'
  | 'quotes'
  | 'notes'
  | 'email'
  | 'materials'
  | 'settings'
  | 'system'
  | 'receipts'
  | 'memory'
  | 'brief'
  | 'search'
  | 'people'
  | 'projects'
  | 'lists'
  | 'reminders'
  | 'trackers'
  | 'situations'
  | 'research'
  | 'inventory'
  | 'household'
  | 'appointments'
  | 'onboarding';

 const ASSISTANT_ITEMS: Array<{ id: ViewType; label: string; icon: string }> = ([
  { id: 'home', label: 'Home', icon: '⌂' },
  { id: 'radar', label: 'Life Radar', icon: '◌' },
  { id: 'connections', label: 'Connections', icon: '⌘' },
  { id: 'situations', label: 'Something came up', icon: '!' },
  { id: 'search', label: 'Search', icon: '⌕' },
  { id: 'people', label: 'People', icon: '◎' },
  { id: 'projects', label: 'Projects', icon: '▦' },
  { id: 'brief', label: 'Focus Brief', icon: '◈' },
  { id: 'chat', label: 'Chat', icon: '✦' },
  { id: 'memory', label: 'Memory', icon: '◉' },
  { id: 'tasks', label: 'Tasks', icon: '✓' },
  { id: 'lists', label: 'Lists', icon: '☰' },
  { id: 'reminders', label: 'Reminders', icon: '◷' },
  { id: 'trackers', label: 'Trackers', icon: '▥' },
  { id: 'household', label: 'Household', icon: '⌂' },
  { id: 'research', label: 'Look it up', icon: '?' },
  { id: 'receipts', label: 'Action Ledger', icon: '≡' },
] as Array<{ id: ViewType; label: string; icon: string }>).filter((item) => toolShipped(item.id));

const WORKSPACE_ITEMS: Array<{ id: ViewType; label: string; icon: string }> = ([
  { id: 'quotes', label: 'Quotes', icon: '▤' },
  { id: 'materials', label: 'Materials', icon: '▦' },
  { id: 'inventory', label: 'Inventory', icon: '#' },
  { id: 'notes', label: 'Notes', icon: '✎' },
  { id: 'email', label: 'Email drafts', icon: '↗' },
] as Array<{ id: ViewType; label: string; icon: string }>).filter((item) => toolShipped(item.id));

const VIEW_LABELS: Partial<Record<ViewType, string>> = {
  radar: 'Life Radar',
  connections: 'Connections',
  chat: 'Conversation',
  tasks: 'Task center',
  quotes: 'Quote builder',
  notes: 'Notes',
  email: 'Email drafts',
  materials: 'Materials',
  receipts: 'Action ledger',
  memory: 'Memory',
  brief: 'Focus brief',
  search: 'Workspace search',
  people: 'People',
  projects: 'Projects',
  lists: 'Lists',
  reminders: 'Reminders',
  trackers: 'Trackers',
  situations: 'Something came up',
  research: 'Look it up',
  inventory: 'Inventory',
  household: 'Household',
  appointments: 'Appointments',
};

function detectDevice(): 'desktop' | 'tablet' | 'phone' | 'unknown' {
  if (typeof window === 'undefined') return 'unknown';

  const width = window.innerWidth;
  if (width <= 640) return 'phone';
  if (width <= 1024) return 'tablet';
  return 'desktop';
}

export const App: React.FC = () => {
  const [currentView, setCurrentView] = useState<ViewType>('home');
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [businessType, setBusinessType] = useState('business');
  const [businessName, setBusinessName] = useState('My Workspace');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [mobileNavigation, setMobileNavigation] = useState(() => window.matchMedia("(max-width: 820px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 820px)");
    const update = () => { setMobileNavigation(media.matches); if (!media.matches) setSidebarOpen(false); };
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const [syncError, setSyncError] = useState("");
  useEffect(() => {
    const failed = (event: Event) => setSyncError(String((event as CustomEvent).detail || "Workspace refresh failed.").slice(0, 240));
    window.addEventListener("life-workspace-read-error", failed);
    return () => window.removeEventListener("life-workspace-read-error", failed);
  }, []);
  useEffect(() => {
    if (!sidebarOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const drawer = document.getElementById('workspace-navigation');
    const focusable = () => Array.from(drawer?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled)') || []);
    focusable()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setSidebarOpen(false); }
      if (event.key !== 'Tab') return;
      const items = focusable();
      const target = event.shiftKey ? items.at(-1) : items[0];
      if ((event.shiftKey && document.activeElement === items[0]) || (!event.shiftKey && document.activeElement === items.at(-1))) {
        event.preventDefault();
        target?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus(); };
  }, [sidebarOpen]);
  const [workspaceOpen, setWorkspaceOpen] = useState(true);
  const [radarCount, setRadarCount] = useState<number | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);

  const loadProfile = useCallback(async (targetUserId: string) => {
    try {
      const userPreferences = await getUserProfile(targetUserId);
      if (firebaseBackend.getCurrentUser()?.uid !== targetUserId) return;
      if (!userPreferences || (userPreferences.mode !== 'everyday' && userPreferences.mode !== 'business' && userPreferences.mode !== 'mix')) {
        window.history.replaceState(null, '', '/onboarding');
        setCurrentView('onboarding');
        return;
      }

      // A valid account profile completes onboarding even when the
      // optional workspace draft has never been created.
      if (window.location.pathname === '/onboarding') window.history.replaceState(null, '', '/');
      setBusinessType(userPreferences.mode === 'everyday' ? 'personal' : userPreferences.mode);
      setBusinessName('My Life');
      setCurrentView('home');

      const cloudProfile = await firebaseBackend.getLatestDraft('workspace-profile');
      if (firebaseBackend.getCurrentUser()?.uid !== targetUserId) return;
      if (cloudProfile?.businessName) {
        const nextBusinessName = String(cloudProfile.businessName);
        const nextBusinessType = String(cloudProfile.businessType || 'business');

        setBusinessType(nextBusinessType);
        setBusinessName(nextBusinessName);

        const localProfile = businessProfileManager.loadProfile(targetUserId);
        if (localProfile) {
          businessProfileManager.updateProfile(targetUserId, {
            businessName: nextBusinessName,
            businessType: nextBusinessType as any,
          });
        } else {
          businessProfileManager.createProfile(
            targetUserId,
            nextBusinessName,
            nextBusinessType as any,
            firebaseBackend.getCurrentUser()?.email || 'owner@business.local'
          );
        }

        setCurrentView('home');
        return;
      }
    } catch (error) {
      console.warn('Cloud workspace profile unavailable, checking local fallback:', error);
    }

    if (firebaseBackend.getCurrentUser()?.uid !== targetUserId) return;
    const profile = businessProfileManager.loadProfile(targetUserId);
    if (!profile) {
      // A read error is not evidence that onboarding is incomplete.
      // Stay on the signed-in home screen instead of trapping users in setup.
      setCurrentView('home');
      return;
    }

    setBusinessType(profile.businessType || 'business');
    setBusinessName(profile.businessName || 'My Workspace');
    setCurrentView('home');
  }, []);

  useEffect(() => {
    let active = true;
    let generation = 0;
    let unsubscribe = () => {};
    void firebaseBackend.initialize().then(() => {
      if (!active) return;
      const auth = firebaseBackend.getAuth();
      if (!auth) {
        setIsAuthenticated(false);
        setIsLoading(false);
        return;
      }
      unsubscribe = onAuthStateChanged(auth, async (user) => {
        const current = ++generation;
        if (!active) return;
        setCurrentUser(user);
        setSyncError("");
        setRadarCount(null);
        setSidebarOpen(false);
        setBusinessName('My Workspace');
        setBusinessType('business');
        setIsAuthenticated(Boolean(user));
        setIsLoading(Boolean(user));
        if (!user) { setCurrentView('home'); return; }
        try { await loadProfile(user.uid); }
        finally {
          if (active && current === generation) setIsLoading(false);
        }
      }, () => {
        if (!active) return;
        setCurrentUser(null);
        setIsAuthenticated(false);
        setIsLoading(false);
      });
    }).catch(() => {
      if (active) { setIsAuthenticated(false); setIsLoading(false); }
    });
    return () => { active = false; generation++; unsubscribe(); };
  }, [loadProfile]);

  useEffect(() => {
    if (!isAuthenticated) {
      setRadarCount(null);
      return;
    }

    let mounted = true;
    let unsubscribe = () => {};

    const updateCount = (loops: OpenLoop[]) => {
      if (!mounted) return;
      const now = Date.now();
      setRadarCount(
        loops.filter((loop) => {
          if (loop.archived || loop.status === 'resolved') return false;
          if (
            loop.status === 'snoozed' &&
            loop.snoozedUntil &&
            loop.snoozedUntil > now
          ) {
            return false;
          }
          return true;
        }).length
      );
    };

    const connect = async () => {
      try {
        await firebaseBackend.initialize();
        const loops = await firebaseBackend.getOpenLoops(50);
        if (!mounted) return;
        updateCount(loops);
        unsubscribe = firebaseBackend.onOpenLoopsChange(updateCount, () => {
          if (mounted) setRadarCount(null);
        });
      } catch (error) {
        console.warn('Could not subscribe to Life Radar count:', error);
      }
    };

    void connect();

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [isAuthenticated, currentUser?.uid]);

  // The auth observer owns hydration, including sign-out from another tab.
  const handleAuthSuccess = useCallback(async () => {}, []);

  const navigate = useCallback((view: string) => {
    const nextView = view as ViewType;
    setCurrentView(nextView);
    setSidebarOpen(false);

    const label = VIEW_LABELS[nextView];
    if (label) {
      void firebaseBackend
        .saveContinuityState({
          view: nextView,
          label,
          device: detectDevice(),
        })
        .catch((error) => {
          console.warn('Could not sync continuity state:', error);
        });
    }
  }, []);

  useEffect(() => {
    const openQuote = () => navigate('quotes');
    const openEmail = () => navigate('email');
    const openTasks = () => navigate('tasks');
    const openConnections = () => navigate('connections');
    // Deep links from assistant action receipts.
    const openRadar = () => navigate('radar');
    const openPeople = () => navigate('people');
    const openProjects = () => navigate('projects');
    const openNotes = () => navigate('notes');
    const openMemory = () => navigate('memory');
    const openSettings = () => navigate('settings');
    const openLists = () => navigate('lists');
    const openReminders = () => navigate('reminders');
    const openTrackers = () => navigate('trackers');
    const openResearch = () => navigate('research');
    const openSituations = () => navigate('situations');
    const onWorkerMessage = (event: MessageEvent) => {
      if (event.data && typeof event.data === 'object' && (event.data as { type?: unknown }).type === 'bella-open-reminders') navigate('reminders');
    };
    navigator.serviceWorker?.addEventListener('message', onWorkerMessage);
    window.addEventListener('open-settings', openSettings);
    window.addEventListener('open-lists', openLists);
    window.addEventListener('open-reminders', openReminders);
    window.addEventListener('open-trackers', openTrackers);
    window.addEventListener('open-research', openResearch);
    window.addEventListener('open-situations', openSituations);

    window.addEventListener('open-quote-builder', openQuote);
    window.addEventListener('open-email', openEmail);
    window.addEventListener('open-tasks', openTasks);
    window.addEventListener('open-connections', openConnections);
    window.addEventListener('open-life-radar', openRadar);
    window.addEventListener('open-people', openPeople);
    window.addEventListener('open-projects', openProjects);
    window.addEventListener('open-notes', openNotes);
    window.addEventListener('open-memory', openMemory);

    return () => {
      window.removeEventListener('open-quote-builder', openQuote);
      window.removeEventListener('open-email', openEmail);
      window.removeEventListener('open-tasks', openTasks);
      window.removeEventListener('open-connections', openConnections);
      window.removeEventListener('open-life-radar', openRadar);
      window.removeEventListener('open-people', openPeople);
      window.removeEventListener('open-projects', openProjects);
      window.removeEventListener('open-notes', openNotes);
      window.removeEventListener('open-memory', openMemory);
      navigator.serviceWorker?.removeEventListener('message', onWorkerMessage);
      window.removeEventListener('open-settings', openSettings);
      window.removeEventListener('open-lists', openLists);
      window.removeEventListener('open-reminders', openReminders);
      window.removeEventListener('open-trackers', openTrackers);
      window.removeEventListener('open-research', openResearch);
      window.removeEventListener('open-situations', openSituations);
    };
  }, [navigate]);

  const handleOnboardingComplete = useCallback(
    async (data: any) => {
      const targetUserId = firebaseBackend.getCurrentUser()?.uid;
      if (!targetUserId) return;
      const nextBusinessName =
        data?.businessName || data?.responses?.businessName || data?.responses?.[1] || 'My Workspace';
      const nextBusinessType =
        data?.businessType || data?.responses?.businessType || data?.responses?.[2] || 'business';

      try {
        const existingProfile = businessProfileManager.loadProfile(targetUserId);
        if (existingProfile) {
          businessProfileManager.updateProfile(targetUserId, {
            businessName: nextBusinessName,
            businessType: nextBusinessType as any,
          });
        } else {
          businessProfileManager.createProfile(
            targetUserId,
            nextBusinessName,
            nextBusinessType as any,
            data?.email || 'owner@business.local'
          );
        }
      } catch (error) {
        console.error('Error saving local profile:', error);
      }

      // Leave onboarding as soon as the required preferences are saved.
      // The workspace draft is a compatibility copy and must not block the transition.
      setBusinessType(nextBusinessType);
      setBusinessName(nextBusinessName);
      setCurrentView('home');

      void firebaseBackend.saveDraft('workspace-profile', {
        businessName: nextBusinessName,
        businessType: nextBusinessType,
        updatedAt: Date.now(),
      }).catch((error) => {
        console.warn('Could not sync workspace profile to cloud:', error);
      });
    },
    []
  );

  const handleLogout = async () => {
    try {
      await firebaseBackend.logout();
    } finally {
      window.location.href = '/';
    }
  };

  const activeLabel = useMemo(() => {
    return [...ASSISTANT_ITEMS, ...WORKSPACE_ITEMS, { id: 'settings' as ViewType, label: 'Settings', icon: '⚙' }]
      .find((item) => item.id === currentView)?.label || VIEW_LABELS[currentView] || "Life's Assistant";
  }, [currentView]);

  if (isLoading || isAuthenticated === null) {
    return (
      <div className="boot-screen">
        <div className="boot-mark">✦</div>
        <div className="boot-text">Life&apos;s Assistant</div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <AuthForm onSuccess={handleAuthSuccess} />;
  }

  // Never derive a workspace identity from a caller-supplied or shared ID.
  // Verified managed sign-in is the source of the active user's namespace.
  const effectiveUserId = firebaseBackend.getCurrentUser()?.uid;
  if (!effectiveUserId) {
    return <div className="loading"><p>Checking your account...</p></div>;
  }

  if (currentView === 'onboarding') {
    return (
      <Progressiveonboarding
        userId={effectiveUserId}
        onComplete={handleOnboardingComplete}
      />
    );
  }

  return (
    <LifeProvider key={effectiveUserId} uid={effectiveUserId}>
      <GlobalRadarScanner userId={effectiveUserId} />
      <a href="#workspace-main" className="skip-workspace">Skip to workspace</a>
      <div className="shell">
      <aside id="workspace-navigation" aria-label="Workspace navigation" inert={mobileNavigation && !sidebarOpen ? true : undefined} role={sidebarOpen ? 'dialog' : undefined} aria-modal={sidebarOpen ? true : undefined} className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <button className="brand" onClick={() => navigate('home')} aria-label="Life's Assistant home">
          <div className="brand-mark">✦</div>
          <div className="brand-copy">
            <div className="brand-title">Life&apos;s Assistant</div>
            <div className="brand-subtitle">Personal AI workspace</div>
          </div>
        </button>

        <button
          className="new-chat"
          onClick={() => {
            navigate('chat');
            window.setTimeout(() => window.dispatchEvent(new CustomEvent('new-conversation')), 0);
          }}
        >
          <span className="new-chat-icon">＋</span>
          <span>New conversation</span>
        </button>

        <div className="nav-section">
          <div className="section-label">ASSISTANT</div>
          {ASSISTANT_ITEMS.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${currentView === item.id ? 'active' : ''}`}
              aria-current={currentView === item.id ? "page" : undefined}
              onClick={() => navigate(item.id)}
            >
              <span className="nav-icon" aria-hidden="true">{item.icon}</span>
              <span>{item.label}</span>
              {item.id === 'radar' && radarCount !== null && radarCount > 0 && (
                <span className="radar-badge">{radarCount > 99 ? '99+' : radarCount}</span>
              )}
            </button>
          ))}
        </div>

        <div className="nav-section">
          <button className="section-toggle" aria-expanded={workspaceOpen} onClick={() => setWorkspaceOpen((open) => !open)}>
            <span>WORKSPACE</span>
            <span className={`chevron ${workspaceOpen ? 'open' : ''}`}>›</span>
          </button>
          {workspaceOpen && (
            <div className="submenu">
              {WORKSPACE_ITEMS.map((item) => (
                <button
                  key={item.id}
                  className={`nav-item submenu-item ${currentView === item.id ? 'active' : ''}`}
                  aria-current={currentView === item.id ? "page" : undefined}
                  onClick={() => navigate(item.id)}
                >
                  <span className="nav-icon" aria-hidden="true">{item.icon}</span>
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="sidebar-spacer" />

        <div className="nav-section account-section">
          <button
            className={`nav-item ${currentView === 'settings' ? 'active' : ''}`}
            onClick={() => navigate('settings')}
          >
            <span className="nav-icon">⚙</span>
            <span>Settings</span>
          </button>
        </div>

        <div className="account-card">
          <div className="account-avatar">
            {(currentUser?.displayName || currentUser?.email || 'U').charAt(0).toUpperCase()}
          </div>
          <div className="account-copy">
            <div className="account-name">{currentUser?.displayName || 'Your account'}</div>
            <div className="account-email">{currentUser?.email || ''}</div>
          </div>
          <span className="account-state" title="Signed in" />
        </div>

        <button className="logout-btn" onClick={handleLogout}>Sign out</button>
      </aside>

      {sidebarOpen && (
        <button className="scrim" onClick={() => setSidebarOpen(false)} aria-label="Close menu" />
      )}

      <main id="workspace-main" tabIndex={-1} className="main" inert={sidebarOpen ? true : undefined}>
        <header className="topbar">
          {currentView === 'chat' && (
            <button
              type="button"
              className="chat-exit-topbar"
              onClick={() => navigate('home')}
              aria-label="Exit chat and return to dashboard"
            >
              <span aria-hidden="true">←</span> Dashboard
            </button>
          )}
          <button className="menu-btn" onClick={() => setSidebarOpen(true)} aria-label="Open menu" aria-expanded={sidebarOpen} aria-controls="workspace-navigation">☰</button>
          <div className="topbar-copy">
            <div className="topbar-title">{activeLabel}</div>
            <div className="topbar-subtitle">{businessName}</div>
          </div>
          <div className="beta-pill"><span /> {effectiveUserId.startsWith("test_") ? "Fictional test workspace" : "Release candidate"}</div>
        </header>

        {syncError && <div role="alert" style={{ padding: "10px 20px", background: "#3d3324", color: "#fbefd2", fontSize: 13 }}>
          {syncError} Your saved data has not been cleared.{" "}
          <button type="button" style={{ color: "#fff", background: "transparent", border: "1px solid #b19b76", borderRadius: 6, padding: "5px 10px" }}
            onClick={() => {
              void Promise.all([firebaseBackend.getConversations(), firebaseBackend.getOpenLoops(), firebaseBackend.getContinuityState()])
                .then(() => { setSyncError(""); window.dispatchEvent(new CustomEvent("life-workspace-changed", { detail: {} })); })
                .catch(error => setSyncError(error instanceof Error ? error.message : "Workspace is still unavailable."));
            }}>Retry connection</button>
        </div>}
        <ReminderBanner onOpen={() => navigate('reminders')} />
        <section className="content" key={effectiveUserId}>
          {currentView === 'home' && (
            <LifeAssistantHome
              displayName={currentUser?.displayName || undefined}
              businessName={businessName}
              userId={effectiveUserId}
              onNavigate={navigate}
            />
          )}
          {currentView === 'radar' && (
            <RadarCenter userId={effectiveUserId} onNavigate={navigate} />
          )}
          {currentView === 'connections' && (
            <ConnectionsHub userId={effectiveUserId} />
          )}
          {currentView === 'chat' && (
            <AdvancedConversationalChat
              userId={effectiveUserId}
              fullScreen
              onClose={() => navigate('home')}
              businessContext={`${businessName} · ${businessType}`}
            />
          )}
          {currentView === 'tasks' && <TasksView userId={effectiveUserId} />}
          {currentView === 'quotes' && <AIQuoteBuilder userId={effectiveUserId} />}
          {currentView === 'notes' && <AINoteEditor userId={effectiveUserId} />}
          {currentView === 'email' && <AIEmailComposer userId={effectiveUserId} />}
          {currentView === 'materials' && <MaterialEstimator userId={effectiveUserId} />}
          {currentView === 'settings' && <SettingsHub userId={effectiveUserId} onOpenSystem={() => navigate('system')} />}
          {currentView === 'system' && <SystemCheck />}
          {currentView === 'receipts' && <ActionLedger />}
          {currentView === 'memory' && <MemoryCenter />}
          {currentView === 'brief' && <FocusBrief />}
          {currentView === 'search' && <WorkspaceSearch onNavigate={navigate} />}
          {currentView === 'people' && <PeopleCenter />}
          {currentView === 'projects' && <ProjectsCenter />}
          {currentView === 'lists' && <React.Suspense fallback={<div className="loading" role="status">Loading lists…</div>}><ListsView /></React.Suspense>}
          {currentView === 'reminders' && <React.Suspense fallback={<div className="loading" role="status">Loading reminders…</div>}><RemindersView /></React.Suspense>}
          {currentView === 'trackers' && <React.Suspense fallback={<div className="loading" role="status">Loading trackers…</div>}><TrackersView /></React.Suspense>}
          {currentView === 'situations' && <React.Suspense fallback={<div className="loading" role="status">Loading situations…</div>}><SituationsView /></React.Suspense>}
          {currentView === 'research' && <React.Suspense fallback={<div className="loading" role="status">Loading lookups…</div>}><ResearchView /></React.Suspense>}
          {currentView === 'inventory' && <React.Suspense fallback={<div className="loading" role="status">Loading inventory…</div>}><InventoryView /></React.Suspense>}
          {STAGE4_PREVIEW && (currentView === 'household' || currentView === 'appointments') && <React.Suspense fallback={<div className="loading" role="status">Loading household…</div>}><HouseholdView key={currentView} initialTab={currentView === 'appointments' ? 'appointments' : 'routines'} /></React.Suspense>}
        </section>
      </main>

      <style jsx>{`
        .boot-screen {
          height: 100vh;
          height: 100dvh;
          height: var(--app-viewport-height, 100dvh);
          overflow-y: auto;
          display: grid;
          place-content: center;
          gap: .75rem;
          text-align: center;
          background: #202020;
          color: #f4f4f4;
        }
        .boot-mark { font-size: 2rem; }
        .boot-text { font-size: .92rem; color: #b4b4b4; }
        .shell {
          min-height: 0;
          height: 100vh;
          height: 100dvh;
          height: var(--app-viewport-height, 100dvh);
          display: flex;
          background: #212121;
          color: #ececec;
        }
        .sidebar {
          width: 270px;
          min-width: 270px;
          height: 100vh;
          height: 100dvh;
          height: var(--app-viewport-height, 100dvh);
          background: #171717;
          border-right: 1px solid #2a2a2a;
          display: flex;
          flex-direction: column;
          padding: 10px 10px calc(10px + env(safe-area-inset-bottom));
          overflow-y: auto;
          overscroll-behavior-y: contain;
          -webkit-overflow-scrolling: touch;
          position: relative;
          z-index: 30;
        }
        .brand {
          border: 0;
          background: transparent;
          color: inherit;
          width: 100%;
          display: flex;
          gap: 10px;
          align-items: center;
          padding: 8px 7px 14px;
          text-align: left;
          cursor: pointer;
        }
        .brand-mark {
          width: 36px;
          height: 36px;
          border-radius: 11px;
          display: grid;
          place-items: center;
          background: #efefef;
          color: #111;
          font-size: 1rem;
          box-shadow: 0 6px 18px rgba(0,0,0,.18);
        }
        .brand-copy { min-width: 0; }
        .brand-title { font-weight: 680; font-size: .92rem; color: #f5f5f5; }
        .brand-subtitle { color: #a3a3a3; font-size: .69rem; margin-top: 2px; }
        .new-chat, .nav-item, .logout-btn, .section-toggle {
          width: 100%;
          border: 0;
          background: transparent;
          color: #cfcfcf;
          border-radius: 9px;
          cursor: pointer;
          text-align: left;
        }
        .new-chat {
          min-height: 46px;
          display: flex;
          align-items: center;
          gap: 9px;
          padding: 0 10px;
          border: 1px solid #303030;
          margin-bottom: 13px;
          background: #202020;
          font-size: .82rem;
        }
        .new-chat-icon {
          width: 22px;
          height: 22px;
          border-radius: 7px;
          display: grid;
          place-items: center;
          background: #2d2d2d;
          color: #d8d8d8;
        }
        .new-chat:hover, .nav-item:hover, .logout-btn:hover { background: #252525; }
        .nav-section { margin-top: 5px; }
        .section-label, .section-toggle {
          min-height: 28px;
          display: flex;
          align-items: center;
          padding: 0 8px;
          color: #9a9a9a;
          letter-spacing: .11em;
          font-size: .66rem;
          font-weight: 700;
        }
        .section-toggle { justify-content: space-between; }
        .chevron { font-size: 1rem; transform: rotate(0deg); transition: transform .15s ease; }
        .chevron.open { transform: rotate(90deg); }
        .submenu { display: grid; gap: 1px; }
        .nav-item {
          min-height: 44px;
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 0 10px;
          font-size: .86rem;
        }
        .nav-item.active { background: #2c2c2c; color: #fff; box-shadow: inset 2px 0 0 #e8e8e8; }
        .submenu-item { color: #c4c4c4; }
        .nav-icon {
          width: 21px;
          display: inline-grid;
          place-items: center;
          color: #a8a8a8;
          font-size: .8rem;
        }
        .nav-item.active .nav-icon { color: #e8e8e8; }
        .radar-badge {
          margin-left: auto;
          min-width: 19px;
          height: 19px;
          padding: 0 5px;
          border-radius: 999px;
          display: inline-grid;
          place-items: center;
          background: #5d4932;
          color: #ead7ae;
          font-size: .64rem;
          font-weight: 800;
        }
        .sidebar-spacer { flex: 1; }
        .account-section { border-top: 1px solid #292929; padding-top: 6px; }
        .account-card {
          display: grid;
          grid-template-columns: 34px minmax(0, 1fr) 8px;
          align-items: center;
          gap: 9px;
          padding: 9px 7px 5px;
          margin-top: 5px;
        }
        .account-avatar {
          width: 34px;
          height: 34px;
          border-radius: 50%;
          display: grid;
          place-items: center;
          background: #353535;
          font-size: .8rem;
          font-weight: 700;
        }
        .account-copy { min-width: 0; }
        .account-name { font-size: .78rem; color: #e1e1e1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .account-email { font-size: .7rem; color: #a0a0a0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .account-state { width: 7px; height: 7px; border-radius: 50%; background: #63d297; }
        .logout-btn { min-height: 44px; padding: 0 10px; color: #b4b4b4; font-size: .8rem; }
        .section-toggle { min-height: 44px; }
        .brand:focus-visible, .new-chat:focus-visible, .nav-item:focus-visible, .logout-btn:focus-visible,
        .section-toggle:focus-visible, .chat-exit-topbar:focus-visible, .menu-btn:focus-visible {
          outline: 2px solid #f0f0f0; outline-offset: -2px;
        }
        .scrim:focus-visible { outline: none; }
        .main {
          min-width: 0;
          flex: 1;
          height: 100vh;
          height: 100dvh;
          height: var(--app-viewport-height, 100dvh);
          display: flex;
          flex-direction: column;
          background: #212121;
        }
        .topbar {
          height: 60px;
          flex-shrink: 0;
          display: flex;
          align-items: center;
          padding: 0 16px;
          border-bottom: 1px solid #2e2e2e;
          background: rgba(33,33,33,.96);
          backdrop-filter: blur(14px);
          gap: 10px;
        }
        .chat-exit-topbar {
          flex-shrink: 0;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          min-height: 44px;
          padding: 0 12px;
          border: 1px solid #505050;
          border-radius: 9px;
          background: #343434;
          color: #fff;
          font-weight: 700;
          font-size: .78rem;
          cursor: pointer;
        }
        .chat-exit-topbar:hover { background: #414141; }
        .menu-btn {
          display: none;
          border: 0;
          background: transparent;
          color: #d6d6d6;
          font-size: 1rem;
          width: 44px;
          height: 44px;
          border-radius: 9px;
          cursor: pointer;
        }
        .topbar-copy { min-width: 0; }
        .topbar-title { font-size: .92rem; font-weight: 650; color: #f2f2f2; }
        .topbar-subtitle { color: #a3a3a3; font-size: .72rem; margin-top: 1px; }
        .beta-pill {
          margin-left: auto;
          display: flex;
          align-items: center;
          gap: 6px;
          padding: 4px 8px;
          border-radius: 999px;
          border: 1px solid #363636;
          color: #b8b8b8;
          font-size: .7rem;
        }
        .beta-pill span { width: 6px; height: 6px; border-radius: 50%; background: #63d297; }
        .content { flex: 1; min-height: 0; overflow: hidden; position: relative; }
        .scrim { display: none; }
        @media (prefers-reduced-motion: reduce) {
          .sidebar, .chevron { transition: none !important; }
        }
        @media (max-width: 480px) {
          .topbar { padding: 0 10px; gap: 8px; }
          .beta-pill { display: none; }
        }
        @media (max-width: 820px) {
          .sidebar {
            position: fixed;
            left: 0;
            width: min(270px, calc(100vw - 24px));
            min-width: 0;
            top: 0;
            visibility: hidden;
            transform: translateX(-101%);
            transition: transform 180ms ease;
            box-shadow: 12px 0 30px rgba(0,0,0,.4);
          }
          .sidebar.open { visibility: visible; transform: translateX(0); }
          .menu-btn { display: grid; place-items: center; }
          .scrim {
            display: block;
            position: fixed;
            inset: 0;
            border: 0;
            background: rgba(0,0,0,.55);
            z-index: 20;
          }
        }
      `}</style>
      </div>
    </LifeProvider>
  );
};

export default App;
