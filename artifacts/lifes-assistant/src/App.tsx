import { lazy, Suspense, useState, type ReactNode } from 'react';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { ErrorBoundary } from '@/components/error-boundary';
import LoadingSkeleton from '@/components/LoadingSkeleton';
import { OfflineBanner, OfflineShell } from '@/components/Connectivity';
import NotFound from '@/app/not-found';
import AppError from '@/app/error';
import type { ErrorFallbackProps } from '@/components/error-boundary';
import { ManagedAuth, Show } from "@/components/ManagedAuth";
import AuthForm from "@/components/AuthForm";
import { Redirect } from "wouter";
const HomePage = lazy(() => import('@/app/page'));
const PublicDemoPage = lazy(() => import('@/app/demo/page'));
const DashboardPage = lazy(() => import('@/app/dashboard/page'));
const OnboardingPage = lazy(() => import('@/app/onboarding/page'));
const LegalPage = lazy(() => import('@/app/LegalPage'));

function RouteErrorFallback({ error, resetError }: ErrorFallbackProps) {
  return <AppError error={error} reset={resetError} />;
}

function Router() {
  return (
    <RoutedErrorBoundary>
      <Switch>
        <Route path="/">
          <Show when="signed-in"><Redirect to="/dashboard" /></Show>
          <Show when="signed-out"><HomePage /></Show>
        </Route>
        <Route path="/sign-in/*?"><AuthForm /></Route>
        <Route path="/sign-up/*?"><AuthForm /></Route>
        <Route path="/demo" component={PublicDemoPage} />
        <Route path="/dashboard" component={DashboardPage} />
        <Route path="/onboarding" component={OnboardingPage} />
        <Route component={NotFound} />
      </Switch>
    </RoutedErrorBoundary>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location} FallbackComponent={RouteErrorFallback}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
      <Suspense fallback={<LoadingSkeleton />}><SessionRoutes /></Suspense>
    </WouterRouter>
  );
}
function SessionRoutes() {
  const [location] = useLocation();
  const [startedOffline] = useState(!navigator.onLine);
  if (startedOffline) return <OfflineShell />;
  if (/^\/(privacy|terms)\/?$/.test(location)) return <LegalPage kind={location.includes("privacy") ? "privacy" : "terms"} />;
  // Public fictional data must not initialize auth, sweep a workspace or poll APIs.
  return <><OfflineBanner />{/^\/demo\/?$/.test(location) ? <PublicDemoPage /> : <ManagedAuth><Router /></ManagedAuth>}</>;
}

export default App;
