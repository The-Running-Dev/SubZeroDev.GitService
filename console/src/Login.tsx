import { useState, type FormEvent } from 'react';
import { api, type SessionEnvelope } from './api.ts';

interface Props {
  readonly onSignedIn: (session: SessionEnvelope) => void;
}

const methods = {
  password: { label: 'Authenticator', path: '/auth/login', button: 'Sign in' },
  'recovery-code': { label: 'Recovery code', path: '/auth/login/recovery-code', button: 'Sign in with recovery code' },
  'break-glass': { label: 'Break-glass', path: '/auth/login/break-glass', button: 'Sign in with break-glass token' },
} as const;
type Mode = keyof typeof methods;
const modes = Object.keys(methods) as Mode[];

const errors: Readonly<Record<string, string>> = {
  'credentials-invalid': 'Check your operator username and password, then try again.',
  'totp-invalid': 'Enter the current 6-digit code from your authenticator app.',
  'recovery-code-invalid': 'Check your recovery code and try again.',
  'recovery-code-used': 'This recovery code was already used. Try an unused code.',
  'break-glass-invalid': 'Check your break-glass token and try again.',
  'csrf-check-failed': 'Reload this page before trying again.',
  'oidc-unavailable': 'Single sign-on is unavailable. Try again or use a local operator account.',
  'subject-not-allowlisted': 'This identity-provider account is not authorized for this console.',
};

function readProviderError(): string | null {
  return new URLSearchParams(window.location.search).get('oidcError');
}

export function Login({ onSignedIn }: Props) {
  const [mode, setMode] = useState<Mode>('password');
  const [subject, setSubject] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(readProviderError);
  const [pending, setPending] = useState(false);

  function clearError() {
    setError(null);
    const url = new URL(window.location.href);
    if (url.searchParams.has('oidcError')) {
      url.searchParams.delete('oidcError');
      window.history.replaceState(window.history.state, '', url);
    }
  }

  function changeMode(next: Mode) {
    if (next === mode) return;
    setMode(next);
    setCode('');
    clearError();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    clearError();
    setPending(true);
    const body = mode === 'password' ? { subject, password, totpCode: code }
      : mode === 'recovery-code' ? { subject, password, code }
      : { token: code };
    try {
      const response = await api.post<SessionEnvelope | { readonly error: string }>(methods[mode].path, body);
      if (response.ok && 'subject' in response.body) {
        onSignedIn(response.body);
        return;
      }
      setError('error' in response.body ? response.body.error : 'unknown');
    } catch {
      setError('connection');
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="console-sign-in">
      <section className="console-sign-in__card" aria-labelledby="sign-in-title">
        <h1 id="sign-in-title">Sign in</h1>
        <a className="console-primary" href="/auth/login/oidc" data-testid="sso-link">
          Continue with your identity provider
        </a>
        <h2>Local operator sign-in</h2>
        <nav className="console-sign-in__methods" aria-label="Local sign-in methods">
          {modes.map((option) => (
            <button key={option} type="button" data-testid={`tab-${option}`} disabled={pending}
              aria-pressed={mode === option} onClick={() => changeMode(option)}>
              {methods[option].label}
            </button>
          ))}
        </nav>
        <form onSubmit={submit} aria-busy={pending}>
          <fieldset disabled={pending}>
            {mode !== 'break-glass' && (
              <>
                <label>
                  Operator username
                  <input type="text" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required
                    value={subject} onChange={(event) => setSubject(event.target.value)}
                    data-testid={mode === 'password' ? 'login-subject' : 'recovery-subject'} />
                </label>
                <label>
                  Password
                  <input type="password" name="password" autoComplete="current-password" required
                    value={password} onChange={(event) => setPassword(event.target.value)}
                    data-testid={mode === 'password' ? 'login-password' : 'recovery-password'} />
                </label>
              </>
            )}
            {mode === 'password' && (
              <label>
                Authenticator code
                <input type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required
                  placeholder="6-digit code" data-testid="login-totp" value={code}
                  onChange={(event) => setCode(event.target.value)} />
              </label>
            )}
            {mode === 'recovery-code' && (
              <label>
                Recovery code
                <input type="text" autoComplete="off" spellCheck={false} required data-testid="recovery-code"
                  value={code} onChange={(event) => setCode(event.target.value)} />
              </label>
            )}
            {mode === 'break-glass' && (
              <label>
                Break-glass token
                <input type="password" autoComplete="off" required data-testid="break-glass-token"
                  value={code} onChange={(event) => setCode(event.target.value)} />
              </label>
            )}
            {error && <p className="console-error" role="alert">
              {error === 'connection' ? 'Could not reach GitService. Reload the page and try again.'
                : Object.hasOwn(errors, error) ? errors[error] : 'Sign-in failed. Try again.'}
            </p>}
            <button type="submit">{pending ? 'Signing in…' : methods[mode].button}</button>
          </fieldset>
        </form>
      </section>
    </main>
  );
}
