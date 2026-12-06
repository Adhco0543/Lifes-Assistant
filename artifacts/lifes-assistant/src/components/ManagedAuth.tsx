import { useEffect, useRef, useState, type ReactNode } from "react";
import { ClerkProvider, Show, useClerk, useUser } from "@clerk/react";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { dark } from "@clerk/themes";
import { useLocation } from "wouter";
import { backend } from "../lib/backend";
import { setSessionRefresher } from "../lib/authenticatedFetch";
import PrivacyControls from "./PrivacyControls";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath) ? path.slice(basePath.length) || "/" : path;
}
function SessionBridge({ children }: { children: ReactNode }) {
  const { user, isLoaded } = useUser();
  const { signOut, session } = useClerk();
  useEffect(() => {
    setSessionRefresher(session ? async () => { await session.reload(); } : undefined, session?.user.id ?? null);
    return () => setSessionRefresher(undefined);
  }, [session]);
  const previous = useRef<string | null | undefined>(undefined);
  const [readyFor, setReadyFor] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState("");
  const [removalPending, setRemovalPending] = useState(false);
  useEffect(() => {
    const pending = () => setRemovalPending(true);
    window.addEventListener("life-account-removal-pending", pending);
    return () => window.removeEventListener("life-account-removal-pending", pending);
  }, []);
  useEffect(() => () => backend.setAuthUser(null), []);
  useEffect(() => {
    if (!isLoaded) return;
    let active = true;
    void backend.initialize().then(() => {
      if (!active) return;
      if (backend.getCurrentUser()?.deletionPending) {
        backend.setAuthUser(backend.getCurrentUser(), async () => { await signOut({ redirectUrl: basePath || "/" }); });
        setRemovalPending(true); setReadyFor(user?.id ?? null); return;
      }
      // The signed server test cookie is deliberately separate from Clerk accounts.
      const testUser = import.meta.env.DEV && backend.getCurrentUser()?.uid.startsWith("test_");
      if (!user && testUser && previous.current === undefined) { setReadyFor(null); return; }
      backend.setAuthUser(user ? {
        uid: user.id, email: user.primaryEmailAddress?.emailAddress ?? null,
        displayName: user.fullName ?? user.firstName ?? null, photoURL: user.imageUrl,
      } : null, async () => { await signOut({ redirectUrl: basePath || "/" }); });
      previous.current = user?.id ?? null;
      setReadyFor(user?.id ?? null);
    }).catch(() => { if (active) setError("Your session could not be verified. Please retry."); });
    return () => { active = false; };
  }, [isLoaded, user, signOut]);
  useEffect(() => {
    if (isLoaded) return;
    const timer = setTimeout(() => setError("Sign-in is temporarily unavailable. You can still explore the isolated demo."), 15000);
    return () => clearTimeout(timer);
  }, [isLoaded]);
  if (removalPending) return <main className="viewport-scroll" style={{ padding: 24, maxWidth: 700, margin: "auto", color: "#eee" }}><h1>Account removal</h1><PrivacyControls pending /><button type="button" onClick={() => void backend.logout().finally(() => window.location.assign(import.meta.env.BASE_URL))}>Sign out</button></main>;
  if (error) return <main className="viewport-scroll" style={{ padding: 32, background: "#212121", color: "#f4f4f4" }}>
    <p role="alert">{error}</p><button onClick={() => window.location.reload()}>Retry sign-in</button>{" "}
    <a style={{ color: "#fbefd2" }} href={`${basePath}/demo`}>Explore the demo</a>
  </main>;
  if (!isLoaded || readyFor !== (user?.id ?? null)) return <main className="viewport-scroll" aria-live="polite" style={{ padding: 32, background: "#212121", color: "#f4f4f4" }}>Checking your session…</main>;
  return <>{children}</>;
}
const appearance = {
  theme: dark,
  options: {
    logoPlacement: "inside" as const,
    logoLinkUrl: basePath || "/",
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
  variables: {
    colorPrimary: "#f4f4f4", colorForeground: "#f3f4f6", colorMutedForeground: "#c2c2c2",
    colorDanger: "#fda4af", colorBackground: "#2b2b2b", colorInput: "#242424",
    colorInputForeground: "#ffffff", colorNeutral: "#f3f4f6",
    fontFamily: "Inter, system-ui, sans-serif", borderRadius: "12px",
  },
  elements: {
    rootBox: { width: "100%", display: "flex", justifyContent: "center" },
    cardBox: { background: "#2b2b2b", width: "400px", maxWidth: "100%", borderRadius: "16px", overflow: "hidden" },
    card: { boxShadow: "none", border: 0, background: "transparent" },
    footer: { boxShadow: "none", border: 0, background: "transparent" },
    headerTitle: { color: "#f3f4f6" }, headerSubtitle: { color: "#b6b5c3" },
    socialButtonsBlockButtonText: { color: "#f3f4f6" }, formFieldLabel: { color: "#f3f4f6" },
    footerActionLink: { color: "#c4b5fd" }, footerActionText: { color: "#b6b5c3" },
    dividerText: { color: "#b6b5c3" }, identityPreviewEditButton: { color: "#c4b5fd" },
    formFieldSuccessText: { color: "#86efac" }, alertText: { color: "#fecdd3" },
    formFieldInput: { color: "#f0f0f0", background: "#242424" },
    formButtonPrimary: { background: "#f4f4f4", color: "#111" },
    socialButtonsBlockButton: { background: "#242424", borderColor: "#555555" },
  },
};
export function ManagedAuth({ children }: { children: ReactNode }) {
  const [, setLocation] = useLocation();
  return (
    <ClerkProvider publishableKey={clerkPubKey} proxyUrl={clerkProxyUrl}
      appearance={appearance}
      signInUrl={`${basePath}/sign-in`} signUpUrl={`${basePath}/sign-up`}
      signInFallbackRedirectUrl={`${basePath}/dashboard`}
      signUpFallbackRedirectUrl={`${basePath}/dashboard`}
      localization={{
        signIn: { start: { title: "Welcome Back", subtitle: "Continue your conversations, memory, tasks, and workspace" } },
        signUp: { start: { title: "Create Account", subtitle: "One workspace for life, work, ideas, and everything in between" } },
      }}
      routerPush={to => setLocation(stripBase(to))}
      routerReplace={to => setLocation(stripBase(to), { replace: true })}>
      <SessionBridge>{children}</SessionBridge>
    </ClerkProvider>
  );
}
export { Show };
