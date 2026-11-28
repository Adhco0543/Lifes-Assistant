
import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { onAuthStateChanged } from "firebase/auth";
import { firebaseBackend } from "@/lib/firebaseBackend";
import EnhancedApp from "@/components/EnhancedApp";

export default function DashboardPage() {
  const [, navigate] = useLocation();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const [userId, setUserId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;

    const subscribeToAuth = async () => {
      try {
        await firebaseBackend.initialize();

        const auth = firebaseBackend.getAuth();
        if (!auth) {
          if (!cancelled) {
            setIsLoading(false);
            navigateRef.current("/", { replace: true });
          }
          return;
        }

        unsubscribe = onAuthStateChanged(auth, (user) => {
          if (cancelled) return;

          if (user) {
            setUserId(user.uid);
            setIsLoading(false);
          } else {
            setUserId(null);
            setIsLoading(false);
            navigateRef.current("/", { replace: true });
          }
        });
      } catch (error) {
        console.error("Error checking auth:", error);
        if (!cancelled) {
          setIsLoading(false);
          navigateRef.current("/", { replace: true });
        }
      }
    };

    subscribeToAuth();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  if (isLoading) {
    return (
      <div className="loading">
        <p>Loading Life&apos;s Assistant...</p>
      </div>
    );
  }

  if (!userId) {
    return null;
  }

  return <EnhancedApp />;
}
