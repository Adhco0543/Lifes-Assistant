import { type ReactNode } from 'react';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { ErrorBoundary } from '@/components/error-boundary';
import HomePage from '@/app/page';
import PublicDemoPage from '@/app/demo/page';
import DashboardPage from '@/app/dashboard/page';
import OnboardingPage from '@/app/onboarding/page';
import TestPage from '@/app/test/page';
import NotFound from '@/app/not-found';
import AppError from '@/app/error';
import type { ErrorFallbackProps } from '@/components/error-boundary';
import { ManagedAuth, Show } from "@/components/ManagedAuth";
import AuthForm from "@/components/AuthForm";
import { Redirect } from "wouter";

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
        <Route path="/test" component={TestPage} />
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
      <SessionRoutes />
    </WouterRouter>
  );
}
function SessionRoutes() {
  const [location] = useLocation();
  // Public fictional data must not initialize auth, sweep a workspace or poll APIs.
  return /^\/demo\/?$/.test(location) ? <PublicDemoPage /> : <ManagedAuth><Router /></ManagedAuth>;
}

export default App;
