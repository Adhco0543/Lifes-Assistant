import React from "react";
import { SignIn, SignUp } from "@clerk/react";
import { useLocation } from "wouter";
import { LegalLinks } from "./PrivacyControls";

interface AuthFormProps { onSuccess?: () => void; initialMode?: "login" | "signup" }
export const AuthForm: React.FC<AuthFormProps> = ({ initialMode = "login" }) => {
  const [location] = useLocation();
  const [testBusy, setTestBusy] = React.useState(false);
  const [testError, setTestError] = React.useState("");
  const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
  const signIn = location.startsWith("/sign-in");
  const signUp = location.startsWith("/sign-up");
  return (
    <div className="auth-form-container">
      <div className="auth-form">
        <LegalLinks />
        {signIn ? <SignIn routing="path" path={`${basePath}/sign-in`} signUpUrl={`${basePath}/sign-up`} />
          : signUp ? <SignUp routing="path" path={`${basePath}/sign-up`} signInUrl={`${basePath}/sign-in`} />
          : <>
            <h2>{initialMode === "signup" ? "Create Account" : "Welcome Back"}</h2>
            <p>Sign in to continue your conversations, memory, tasks, and workspace</p>
            <a className="submit-btn" href={`${basePath}/sign-in`}>Sign in</a>
            <a className="signup-link" href={`${basePath}/sign-up`}>New here? Create Account</a>
          </>}
        <a className="demo-link" href={`${basePath}/demo`}>Explore the isolated demo instead →</a>
        {import.meta.env.DEV && <div className="test-entry">
          <button type="button" disabled={testBusy} onClick={async () => {
            setTestBusy(true); setTestError("");
            try {
              const userId = sessionStorage.getItem("life-dev-test-user") || `test_preview_${crypto.randomUUID()}`;
              const response = await fetch(`${basePath}/api/dev/sign-in`, {
                method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ userId }),
              });
              if (!response.ok) throw new Error("Isolated test sign-in is not enabled in this environment.");
              sessionStorage.setItem("life-dev-test-user", userId);
              window.location.assign(`${basePath}/dashboard`);
            } catch (error) { setTestError(error instanceof Error ? error.message : "Test sign-in failed."); setTestBusy(false); }
          }}>{testBusy ? "Opening test workspace…" : "Open isolated test workspace"}</button>
          <small>Development only. Fictional account, real AI usage. Never enter private information.</small>
          {testError && <p role="alert">{testError}</p>}
        </div>}
        <p className="privacy-note">Your workspace is private. External actions always need your approval.</p>
      </div>
      <style jsx>{`
        .auth-form-container { display: flex; flex-direction: column; align-items: center; justify-content: flex-start;
          width: 100%; height: 100vh; height: 100dvh; overflow-y: auto; overscroll-behavior-y: contain;
          height: var(--app-viewport-height, 100dvh); -webkit-overflow-scrolling: touch;
          background: radial-gradient(120% 80% at 50% 0%, #2a2a2a 0%, #212121 60%); color: #f4f4f4;
          padding: max(1.25rem, env(safe-area-inset-top)) 1rem max(1.25rem, env(safe-area-inset-bottom)); }
        .auth-form { background: #2b2b2b; border: 1px solid #3a3a3a; padding: 2.5rem 2.25rem;
          border-radius: 1.1rem; box-shadow: 0 20px 60px rgba(0,0,0,.45);
          width: 100%; max-width: 480px; margin: auto 0; flex: 0 0 auto; text-align: center; }
        h2 { margin: 0 0 12px; font-size: 30px; font-weight: 700; }
        p { color: #c2c2c2; line-height: 1.6; margin: 0 0 24px; }
        .submit-btn { display: block; padding: 14px 20px; border-radius: .55rem; background: #f4f4f4;
          color: #111; font-weight: 650; text-decoration: none; }
        .signup-link { display: block; color: #f0f0f0; margin-top: 20px; line-height: 1.5; }
        .demo-link { display: inline-flex; align-items: center; min-height: 44px; padding: 0 .9rem; margin-top: 20px;
          border-radius: .5rem; background: #3d3324; border: 1px solid #6e5638; color: #fbefd2; text-decoration: none; }
        .privacy-note { margin-top: 24px; font-size: 12px; color: #b6b5c3; }
        .test-entry { margin-top: 22px; padding-top: 18px; border-top: 1px solid #555; }
        .test-entry button { background: #303030; color: #eee; border: 1px solid #777; border-radius: 6px; min-height: 44px; padding: 10px; cursor: pointer; }
        .test-entry small { display: block; color: #c2c2c2; line-height: 1.5; margin-top: 10px; }
        .test-entry button:focus-visible { outline: 2px solid #f4f4f4; outline-offset: 3px; }
        a:focus-visible { outline: 2px solid #f0f0f0; outline-offset: 3px; }
        @media(max-width: 480px) { .auth-form { padding: 1.5rem .9rem; } }
      `}</style>
    </div>
  );
};
export default AuthForm;
