
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { firebaseBackend } from '@/lib/firebaseBackend';
import { getUserProfile } from '@/lib/profile';
import ProgressiveOnboarding from '@/components/Progressiveonboarding';

export default function OnboardingPage() {
  const [, navigate] = useLocation();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const [uid, setUid] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function checkProfile() {
      try {
        await firebaseBackend.initialize();
        const user = await firebaseBackend.waitForCurrentUser();
        if (!active) return;
        if (!user) { navigateRef.current('/', { replace: true }); return; }
        const profile = await getUserProfile(user.uid);
        if (!active) return;
        if (profile?.mode === 'everyday' || profile?.mode === 'business' || profile?.mode === 'mix') {
          navigateRef.current('/', { replace: true });
        } else {
          setUid(user.uid);
        }
      } catch {
        if (active) setError('Could not load your profile. Please retry.');
      }
    }
    void checkProfile();
    return () => { active = false; };
  }, []);

  if (error) return <main role="alert" style={{ padding: 32 }}>{error}<button type="button" onClick={() => window.location.reload()}>Retry</button></main>;
  if (!uid) return <main style={{ padding: 32 }}>Checking your profile…</main>;
  return <ProgressiveOnboarding userId={uid} onComplete={() => navigateRef.current('/', { replace: true })} />;
}
