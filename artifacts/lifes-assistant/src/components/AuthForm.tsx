
import React, { useState } from 'react';
import { useLocation } from 'wouter';
import { firebaseBackend } from '../lib/firebaseBackend';

interface AuthFormProps {
  onSuccess?: () => void;
  initialMode?: 'login' | 'signup';
}

export const AuthForm: React.FC<AuthFormProps> = ({ onSuccess, initialMode = 'login' }) => {
  const [, navigate] = useLocation();
  const [mode, setMode] = useState<'login' | 'signup'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const env = import.meta.env;
  const missingConfig = [
    ['VITE_FIREBASE_API_KEY', env.VITE_FIREBASE_API_KEY],
    ['VITE_FIREBASE_AUTH_DOMAIN', env.VITE_FIREBASE_AUTH_DOMAIN],
    ['VITE_FIREBASE_PROJECT_ID', env.VITE_FIREBASE_PROJECT_ID],
    ['VITE_FIREBASE_APP_ID', env.VITE_FIREBASE_APP_ID],
  ].filter(([, v]) => !v).map(([k]) => k as string);
  const firebaseMissing = missingConfig.length > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setIsLoading(true);

    try {
      if (mode === 'signup') {
        if (!displayName.trim()) {
          setError('Please enter your name');
          setIsLoading(false);
          return;
        }

        await firebaseBackend.initialize();
        const user = await firebaseBackend.signUp(email, password, displayName);

        if (user) {
          setSuccess('Account created. Opening your workspace…');
          setEmail('');
          setPassword('');
          setDisplayName('');

          if (onSuccess) {
            await onSuccess();
          } else {
            navigate('/dashboard');
          }
        } else {
          setError('Sign up failed');
        }
      } else {
        // Login
        await firebaseBackend.initialize();
        const user = await firebaseBackend.login(email, password);

        if (user) {
          setSuccess('Signed in. Opening your workspace…');
          setEmail('');
          setPassword('');

          if (onSuccess) {
            await onSuccess();
          } else {
            navigate('/dashboard');
          }
        } else {
          setError('Login failed');
        }
      }
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/invalid-credential' || code === 'auth/user-not-found' || code === 'auth/wrong-password') {
        setError("That email/password doesn't match an account. If this is your first time here, tap Sign up. If you already had an account, use Forgot password.");
      } else if (code === 'auth/email-already-in-use') {
        setError('An account already exists with this email. Sign in or use Forgot password.');
      } else if (code === 'auth/weak-password') {
        setError('Choose a password with at least 6 characters.');
      } else {
        setError(err instanceof Error ? err.message : 'An error occurred');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const toggleMode = () => {
    setMode(mode === 'login' ? 'signup' : 'login');
    setError('');
    setSuccess('');
    setEmail('');
    setPassword('');
    setDisplayName('');
  };

  const handleForgotPassword = async () => {
    setError('');
    setSuccess('');

    if (!email.trim()) {
      setError('Enter your email first, then tap Forgot password.');
      return;
    }

    try {
      setIsLoading(true);
      await firebaseBackend.initialize();
      await firebaseBackend.sendPasswordReset(email.trim());
      setSuccess('Password reset email sent. Check your inbox and spam folder.');
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/invalid-email') {
        setError('Enter a valid email address.');
      } else {
        setError('I could not send the reset email. Try again in a moment.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="auth-form-container">
      <div className="auth-form">
        {firebaseMissing && (
          <div className="config-notice" role="status">
            <strong>Sign-in isn't connected yet.</strong>
            <p>
              This copy of Life&apos;s Assistant has no Firebase project configured, so accounts can&apos;t be created or
              opened here. Nothing has been saved or sent. Missing: {missingConfig.join(', ')}.
            </p>
            <a className="demo-link" href="/demo">Explore the isolated demo instead →</a>
          </div>
        )}
        <h2>{mode === 'login' ? 'Welcome Back' : 'Create Account'}</h2>
        <p className="subtitle">
          {mode === 'login'
            ? 'Sign in to continue your conversations, memory, tasks, and workspace'
            : 'Create one workspace for life, work, ideas, and everything in between'}
        </p>

        <form onSubmit={handleSubmit}>
          {mode === 'signup' && (
            <div className="form-group">
              <label htmlFor="name">Your Name</label>
              <input
                id="name"
                type="text"
                placeholder="Maya Okafor"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                disabled={isLoading}
                autoComplete="name"
                required
              />
            </div>
          )}

          <div className="form-group">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={isLoading}
              autoComplete="email"
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="password">Password</label>
            <div className="password-wrap">
            <input
              id="password"
              type={showPassword ? 'text' : 'password'}
              aria-describedby="password-help"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={isLoading}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              minLength={6}
              required
            />
            <button
              type="button"
              className="reveal-btn"
              onClick={() => setShowPassword((v) => !v)}
              aria-pressed={showPassword}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
            </div>
            {mode === 'signup' && <p id="password-help" className="help-text">At least 6 characters</p>}
            {mode === 'login' && (
              <div className="password-help-row">
                <p id="password-help" className="help-text">At least 6 characters</p>
                <button
                  type="button"
                  onClick={handleForgotPassword}
                  className="link-btn forgot-btn"
                  disabled={isLoading}
                >
                  Forgot password?
                </button>
              </div>
            )}
          </div>

          <div aria-live="polite" className="live-region">
            {error && <div className="error-message" role="alert">{error}</div>}
            {success && <div className="success-message" role="status">{success}</div>}
          </div>

          <button type="submit" className="submit-btn" disabled={isLoading} aria-busy={isLoading}>
            {isLoading ? (
              <>
                <span className="spinner" aria-hidden="true"></span>
                {mode === 'login' ? 'Signing in...' : 'Creating account...'}
              </>
            ) : mode === 'login' ? (
              'Sign In'
            ) : (
              'Create Account'
            )}
          </button>
        </form>

        <div className="toggle-mode">
          {mode === 'login' ? (
            <>
              Don't have an account?{' '}
              <button type="button" onClick={toggleMode} className="link-btn">
                Sign up
              </button>
            </>
          ) : (
            <>
              Already have an account?{' '}
              <button type="button" onClick={toggleMode} className="link-btn">
                Sign in
              </button>
            </>
          )}
        </div>

        <div className="info-box">
          <p>
            <span aria-hidden="true">✦</span> <strong>One account:</strong> Your conversations, memory, saved work, and receipts can follow you across devices.
          </p>
        </div>
      </div>

      <style jsx>{`
        .auth-form-container {
          display: flex; flex-direction: column; align-items: center; justify-content: flex-start;
          width: 100%; height: 100vh; height: 100dvh; overflow-y: auto;
          overscroll-behavior-y: contain; -webkit-overflow-scrolling: touch;
          background: radial-gradient(120% 80% at 50% 0%, #2a2a2a 0%, #212121 60%);
          padding: max(1.25rem, env(safe-area-inset-top)) 1rem max(1.25rem, env(safe-area-inset-bottom));
        }
        .auth-form {
          background: #2b2b2b; border: 1px solid #3a3a3a; padding: 2.5rem 2.25rem;
          border-radius: 1.1rem; box-shadow: 0 20px 60px rgba(0,0,0,.45);
          width: 100%; max-width: 420px; margin: auto 0; flex: 0 0 auto;
        }
        .auth-form h2 { margin: 0 0 .5rem; color: #f4f4f4; font-size: 1.75rem; font-weight: 700; letter-spacing: -.015em; }
        .subtitle { margin: 0 0 1.75rem; color: #c2c2c2; font-size: .93rem; line-height: 1.5; }
        .config-notice {
          margin: 0 0 1.5rem; padding: .95rem 1rem; border-radius: .7rem;
          background: #2f2a22; border: 1px solid #5d4932; color: #ead7ae; font-size: .86rem; line-height: 1.5;
        }
        .config-notice strong { display: block; color: #f5e6c4; margin-bottom: .25rem; }
        .config-notice p { margin: 0 0 .6rem; color: #dccaa3; word-break: break-word; }
        .demo-link {
          display: inline-flex; align-items: center; min-height: 44px; padding: 0 .9rem;
          border-radius: .5rem; background: #3d3324; border: 1px solid #6e5638;
          color: #fbefd2; font-weight: 600; text-decoration: none;
        }
        .demo-link:hover { background: #4a3d2a; }
        form { display: flex; flex-direction: column; gap: 1.1rem; }
        .form-group { display: flex; flex-direction: column; gap: .45rem; }
        .form-group label { font-weight: 600; color: #e2e2e2; font-size: .9rem; }
        .form-group input {
          width: 100%; min-height: 46px; padding: .75rem .85rem;
          border: 1px solid #555; border-radius: .55rem; font-size: 1rem;
          background: #242424; color: #f0f0f0;
          transition: border-color .15s ease, background-color .15s ease; font-family: inherit;
        }
        .form-group input::placeholder { color: #8c8c8c; }
        .form-group input:focus { outline: none; border-color: #bdbdbd; background: #2f2f2f; }
        .form-group input:focus-visible { outline: 2px solid #f0f0f0; outline-offset: 2px; }
        .form-group input:disabled { background: #262626; color: #9a9a9a; }
        .password-wrap { position: relative; }
        .password-wrap input { padding-right: 4.5rem; }
        .reveal-btn {
          position: absolute; right: 4px; top: 50%; transform: translateY(-50%);
          min-width: 44px; min-height: 38px; padding: 0 .7rem; border: 0; border-radius: .4rem;
          background: transparent; color: #d6d6d6; font-weight: 600; font-size: .82rem; cursor: pointer;
        }
        .reveal-btn:hover { background: #383838; color: #fff; }
        .help-text { margin: 0; font-size: .8rem; color: #b0b0b0; }
        .password-help-row { display: flex; align-items: center; justify-content: space-between; gap: .75rem; }
        .forgot-btn { font-size: .85rem; white-space: nowrap; min-height: 44px; }
        .live-region:empty { display: none; }
        .error-message {
          padding: .8rem .9rem; background: #3a2323; border: 1px solid #7a3b3b; border-radius: .5rem;
          color: #ffc9c9; font-size: .9rem; line-height: 1.45;
        }
        .success-message {
          padding: .8rem .9rem; background: #1f3329; border: 1px solid #3f7a5a; border-radius: .5rem;
          color: #bdf0d2; font-size: .9rem; line-height: 1.45;
        }
        .submit-btn {
          padding: .75rem; background: #f4f4f4; color: #111; border: none; border-radius: .55rem;
          font-weight: 650; font-size: 1rem; cursor: pointer; transition: transform .15s ease, box-shadow .15s ease;
          display: flex; align-items: center; justify-content: center; gap: .5rem; min-height: 48px;
        }
        .submit-btn:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 8px 20px rgba(0,0,0,.25); }
        .submit-btn:active:not(:disabled) { transform: translateY(0); }
        .submit-btn:disabled { opacity: .7; cursor: progress; }
        .spinner {
          width: 16px; height: 16px; border: 2px solid rgba(17,17,17,.25); border-top-color: #111;
          border-radius: 50%; animation: spin .6s linear infinite;
        }
        @keyframes spin { to { transform: rotate(360deg); } }
        .toggle-mode { margin: 1.5rem 0 0; text-align: center; color: #c2c2c2; font-size: .92rem; }
        .link-btn {
          background: none; border: none; color: #f0f0f0; font-weight: 600; cursor: pointer;
          text-decoration: underline; text-decoration-color: #6a6a6a; text-underline-offset: 3px;
          padding: .5rem .25rem; min-height: 44px; font-size: inherit; border-radius: .35rem;
        }
        .link-btn:hover { color: #fff; text-decoration-color: currentColor; }
        .link-btn:disabled { opacity: .6; cursor: not-allowed; }
        .submit-btn:focus-visible, .link-btn:focus-visible, .reveal-btn:focus-visible, .demo-link:focus-visible {
          outline: 2px solid #f0f0f0; outline-offset: 2px;
        }
        .info-box { margin-top: 1.25rem; padding: 1rem; background: #242424; border-radius: .55rem; border-left: 3px solid #6a6a6a; }
        .info-box p { margin: 0; font-size: .86rem; color: #bdbdbd; line-height: 1.5; }
        .info-box strong { color: #e6e6e6; }
        @media (max-width: 480px) {
          .auth-form { padding: 1.5rem 1.25rem; border-radius: .9rem; }
          .auth-form h2 { font-size: 1.5rem; }
          .password-help-row { flex-wrap: wrap; }
        }
        @media (prefers-reduced-motion: reduce) {
          .spinner { animation-duration: 1.6s; }
          .submit-btn { transition: none; }
        }
      `}</style>
    </div>
  );
};

export default AuthForm;
