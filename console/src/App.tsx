import { createElement, useEffect, useState } from 'react';
import { api, type DeclarationListRow, type SessionEnvelope } from './api.ts';
import { Enrol } from './Enrol.tsx';
import { Login } from './Login.tsx';
import { Landing } from './Landing.tsx';
import { TotpReenrol } from './TotpReenrol.tsx';
import { Grants } from './Grants.tsx';
import { Audit } from './Audit.tsx';
import { Health } from './Health.tsx';
import { ParkedOperations } from './ParkedOperations.tsx';
import { RepositoryDashboard } from './RepositoryDashboard.tsx';
import type { ConsoleViewRegistration } from './view-registry.ts';

type BuiltinScreen = 'loading' | 'enrol' | 'login' | 'totp-reenrol' | 'landing' | 'grants' | 'audit' | 'health' | 'parked-operations';

/**
 * A registered view is addressed by id rather than joining the `Screen`
 * union with one member per view — the union would have to grow every time
 * a consumer registers a new one, which is exactly the coupling S19.5's "no
 * registered view names a declaration it belongs to" is designed to avoid
 * one level up.
 */
interface RegisteredViewScreen {
  readonly kind: 'registered-view';
  readonly viewId: string;
  readonly declarationId: string;
}

type Screen = BuiltinScreen | RegisteredViewScreen | { readonly kind: 'dashboard'; readonly row: DeclarationListRow };

export interface AppProps {
  readonly views?: readonly ConsoleViewRegistration[];
}

/**
 * S18.12's "shows the enrolment screen and no other" without a new
 * unauthenticated field on `LivenessReport` (which S18.9 forbids widening to
 * carry operator state): `loginLocal` already answers `not-provisioned`
 * before it ever compares a password (`operator-identity.ts`) — no store
 * write, no audit line, no lockout counter on that branch. Probing it with
 * empty credentials on mount is a safe, side-effect-free read of exactly the
 * fact this screen needs, through the one route the contract already fixes
 * for it, rather than inventing a second one.
 */
async function resolveInitialScreen(): Promise<Screen> {
  const session = await api.get<SessionEnvelope>('/auth/session');
  if (session.ok) return session.body.totpReenrolRequired ? 'totp-reenrol' : 'landing';

  const probe = await api.post<{ readonly error: string }>('/auth/login', { subject: '', password: '', totpCode: '' });
  if (!probe.ok && probe.body.error === 'not-provisioned') return 'enrol';
  return 'login';
}

export function App({ views = [] }: AppProps) {
  const [screen, setScreen] = useState<Screen>('loading');
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    resolveInitialScreen().then(
      (next) => { if (!cancelled) setScreen(next); },
      () => { if (!cancelled) setLoadFailed(true); },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  if (loadFailed) return (
    <main className="console-page">
      <h1>Could not load GitService</h1>
      <button type="button" onClick={() => window.location.reload()}>Reload console</button>
    </main>
  );
  if (screen === 'loading') return <p className="console-page" role="status">Loading…</p>;
  if (screen === 'enrol') return <Enrol onEnrolled={() => setScreen('login')} />;
  if (screen === 'login') {
    return <Login onSignedIn={(session) => setScreen(session.totpReenrolRequired ? 'totp-reenrol' : 'landing')} />;
  }
  if (screen === 'totp-reenrol') return <TotpReenrol onCompleted={() => setScreen('landing')} />;
  if (screen === 'grants') {
    return <Grants onSignedOut={() => setScreen('login')} onBack={() => setScreen('landing')} />;
  }
  if (screen === 'audit') {
    return <Audit onSignedOut={() => setScreen('login')} onBack={() => setScreen('landing')} />;
  }
  if (screen === 'health') {
    return <Health onSignedOut={() => setScreen('login')} onBack={() => setScreen('landing')} />;
  }
  if (screen === 'parked-operations') {
    return <ParkedOperations onSignedOut={() => setScreen('login')} onBack={() => setScreen('landing')} />;
  }
  if (typeof screen === 'object' && screen.kind === 'dashboard') {
    return <RepositoryDashboard key={screen.row.declaration.id} row={screen.row} onBack={() => setScreen('landing')} onSignedOut={() => setScreen('login')} />;
  }
  if (typeof screen === 'object' && screen.kind === 'registered-view') {
    const view = views.find((v) => v.id === screen.viewId);
    // Unreachable through `onNavigateView`, which only ever names a view
    // `Landing` just filtered from this same `views` array — kept as a
    // typed fallback rather than a non-null assertion.
    if (!view) return <p role="alert">unknown view: {screen.viewId}</p>;
    return (
      <>
        <button type="button" data-testid="registered-view-back" onClick={() => setScreen('landing')}>
          Back
        </button>
        {createElement(view.render, { key: `${screen.viewId}:${screen.declarationId}`, declarationId: screen.declarationId })}
      </>
    );
  }
  return (
    <Landing
      views={views}
      onSignedOut={() => setScreen('login')}
      onNavigateGrants={() => setScreen('grants')}
      onNavigateAudit={() => setScreen('audit')}
      onNavigateHealth={() => setScreen('health')}
      onNavigateParkedOperations={() => setScreen('parked-operations')}
      onNavigateDashboard={(row) => setScreen({ kind: 'dashboard', row })}
      onNavigateView={(viewId, declarationId) => setScreen({ kind: 'registered-view', viewId, declarationId })}
    />
  );
}
