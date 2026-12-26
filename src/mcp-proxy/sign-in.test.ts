import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createSignedInFetch, login, SignInRequiredError } from './sign-in.ts';
import { readSignIn, tokenFilePath, withFileLock, writeSignIn } from './token-file.ts';

const ORIGIN = 'http://git.invalid';
const DECLARATION = 'my-app';
const NOW = 1_000_000_000_000;

interface Seen {
  readonly url: URL;
  readonly init: RequestInit;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function tokenPair(n: number): Response {
  return json(200, { access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: 3600, token_type: 'Bearer' });
}

/** A server that records every request and answers from `route`. */
function fakeServer(route: (seen: Seen, count: number) => Response | Promise<Response>): { readonly fetch: typeof fetch; readonly seen: Seen[] } {
  const seen: Seen[] = [];
  return {
    seen,
    fetch: (async (input: string | URL, init: RequestInit = {}) => {
      const request = { url: new URL(input), init };
      seen.push(request);
      return route(request, seen.length);
    }) as typeof fetch,
  };
}

async function withFile(fn: (file: string) => Promise<void>): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), 'szg-proxy-'));
  try {
    await fn(join(directory, 'sign-in.json'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function signedIn(file: string, expiresInMs: number): void {
  writeSignIn(file, { origin: ORIGIN, declarationId: DECLARATION, clientId: 'client-1', accessToken: 'access-0', refreshToken: 'refresh-0', expiresAt: NOW + expiresInMs });
}

const tokenCalls = (seen: readonly Seen[]): readonly Seen[] => seen.filter((s) => s.url.pathname === '/oauth/token');
const bearer = (s: Seen): string | null => new Headers(s.init.headers).get('authorization');
const authorized = (file: string, server: { readonly fetch: typeof fetch }): typeof fetch =>
  createSignedInFetch({ origin: ORIGIN, declarationId: DECLARATION, tokenFile: file, fetch: server.fetch, now: () => NOW });

test('the token file is per server and repository, in the user configuration folder', () => {
  const windows = tokenFilePath({ APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }, ORIGIN, DECLARATION, 'win32', 'C:\\Users\\a');
  assert.ok(windows.startsWith(join('C:\\Users\\a\\AppData\\Roaming', 'subzerodev-git')), windows);
  const xdg = tokenFilePath({ XDG_CONFIG_HOME: '/x' }, ORIGIN, DECLARATION, 'linux', '/home/a');
  assert.ok(xdg.startsWith(join('/x', 'subzerodev-git')), xdg);
  const home = tokenFilePath({}, ORIGIN, DECLARATION, 'linux', '/home/a');
  assert.ok(home.startsWith(join('/home/a', '.config', 'subzerodev-git')), home);
  assert.notEqual(tokenFilePath({}, 'http://other.invalid', DECLARATION, 'linux', '/home/a'), home);
  assert.notEqual(tokenFilePath({}, ORIGIN, 'other', 'linux', '/home/a'), home);
  assert.equal(tokenFilePath({ SZG_TOKEN_FILE: '/y/t.json' }, ORIGIN, DECLARATION, 'linux', '/home/a'), '/y/t.json');
});

test('a stored sign-in is read back only for the server and repository it was issued for', () =>
  withFile(async (file) => {
    assert.equal(readSignIn(file, ORIGIN, DECLARATION), null);
    signedIn(file, 3_600_000);
    assert.equal(readSignIn(file, ORIGIN, DECLARATION)?.accessToken, 'access-0');
    assert.equal(readSignIn(file, 'http://other.invalid', DECLARATION), null);
    assert.equal(readSignIn(file, ORIGIN, 'other'), null);
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
    writeFileSync(file, 'not json');
    assert.equal(readSignIn(file, ORIGIN, DECLARATION), null);
  }));

test('a token with time left is used as it is; one with under a minute left is refreshed first and saved', () =>
  withFile(async (file) => {
    const server = fakeServer((s) => (s.url.pathname === '/oauth/token' ? tokenPair(1) : json(200, {})));
    signedIn(file, 61_000);
    await authorized(file, server)(`${ORIGIN}/mcp/${DECLARATION}`, { method: 'POST' });
    assert.equal(tokenCalls(server.seen).length, 0);
    assert.equal(bearer(server.seen[0]!), 'Bearer access-0');

    signedIn(file, 59_000);
    await authorized(file, server)(`${ORIGIN}/mcp/${DECLARATION}`, { method: 'POST' });
    const [refresh] = tokenCalls(server.seen);
    assert.equal(String(refresh!.init.body), 'grant_type=refresh_token&refresh_token=refresh-0&client_id=client-1');
    assert.equal(refresh!.init.redirect, 'error', 'a refresh token is never carried to wherever a redirect points');
    assert.equal(bearer(server.seen.at(-1)!), 'Bearer access-1');
    assert.equal(readSignIn(file, ORIGIN, DECLARATION)?.refreshToken, 'refresh-1');
  }));

test('a 401 is answered with one refresh and one retry, and a second 401 asks for a new sign-in', () =>
  withFile(async (file) => {
    signedIn(file, 3_600_000);
    const server = fakeServer((s) => {
      if (s.url.pathname === '/oauth/token') return tokenPair(1);
      return bearer(s) === 'Bearer access-1' ? json(200, { ok: true }) : json(401, {});
    });
    assert.equal((await authorized(file, server)(`${ORIGIN}/mcp/${DECLARATION}`, { method: 'POST', body: '{}' })).status, 200);
    assert.equal(tokenCalls(server.seen).length, 1);
    assert.equal(server.seen.at(-1)!.init.body, '{}');

    signedIn(file, 3_600_000);
    const refusing = fakeServer((s) => (s.url.pathname === '/oauth/token' ? tokenPair(2) : json(401, {})));
    await assert.rejects(authorized(file, refusing)(`${ORIGIN}/mcp/${DECLARATION}`), SignInRequiredError);
    assert.equal(tokenCalls(refusing.seen).length, 1);
    assert.equal(refusing.seen.length, 3, 'request, refresh, retry, and no more');
  }));

test('requests that find the token stale together spend the refresh token once, within a process and across two', () =>
  withFile(async (file) => {
    signedIn(file, 1_000);
    const server = fakeServer(async (s) => {
      if (s.url.pathname !== '/oauth/token') return json(200, {});
      await new Promise((resolve) => setTimeout(resolve, 100));
      return tokenPair(1);
    });
    // Two independent fetches share nothing but the file, as two processes do.
    const first = authorized(file, server);
    const second = authorized(file, server);
    await Promise.all([first(`${ORIGIN}/a`), first(`${ORIGIN}/b`), second(`${ORIGIN}/c`)]);
    assert.equal(tokenCalls(server.seen).length, 1);
    assert.deepEqual(
      server.seen.filter((s) => s.url.pathname !== '/oauth/token').map(bearer),
      ['Bearer access-1', 'Bearer access-1', 'Bearer access-1'],
    );
    assert.deepEqual(readdirSync(join(file, '..')), ['sign-in.json'], 'no lock or temporary file is left behind');
  }));

test('a lock left by a process that died is taken over', () =>
  withFile(async (file) => {
    signedIn(file, 1_000);
    writeFileSync(`${file}.lock`, '');
    const old = new Date(Date.now() - 5 * 60_000);
    utimesSync(`${file}.lock`, old, old);
    const server = fakeServer((s) => (s.url.pathname === '/oauth/token' ? tokenPair(1) : json(200, {})));
    await authorized(file, server)(`${ORIGIN}/a`);
    assert.equal(tokenCalls(server.seen).length, 1);
  }));

test('a refused refresh asks for a new sign-in; an outage keeps the tokens', () =>
  withFile(async (file) => {
    signedIn(file, -1);
    const refused = fakeServer((s) => (s.url.pathname === '/oauth/token' ? json(400, { error: 'invalid_grant' }) : json(200, {})));
    await assert.rejects(authorized(file, refused)(`${ORIGIN}/a`), (error: Error) => error instanceof SignInRequiredError && error.message.includes('login'));
    assert.equal(refused.seen.length, 1, 'the dead token is not sent to the repository endpoint');

    // The server answers a busy store with 503 and the same `invalid_grant` code.
    const busy = fakeServer((s) => (s.url.pathname === '/oauth/token' ? json(503, { error: 'invalid_grant' }) : json(200, {})));
    await assert.rejects(authorized(file, busy)(`${ORIGIN}/a`), (error: Error) => !(error instanceof SignInRequiredError));
    const down = fakeServer(() => {
      throw new TypeError('fetch failed');
    });
    await assert.rejects(authorized(file, down)(`${ORIGIN}/a`), (error: Error) => !(error instanceof SignInRequiredError));
    assert.equal(readSignIn(file, ORIGIN, DECLARATION)?.refreshToken, 'refresh-0');

    signedIn(file, 30_000);
    const stillValid = fakeServer((s) => (s.url.pathname === '/oauth/token' ? json(503, {}) : json(200, {})));
    await authorized(file, stillValid)(`${ORIGIN}/a`);
    assert.equal(bearer(stillValid.seen.at(-1)!), 'Bearer access-0', 'a token that has not expired yet is still used when the refresh cannot be made');
  }));

test('nothing is sent when there is no sign-in', () =>
  withFile(async (file) => {
    const server = fakeServer(() => json(200, {}));
    await assert.rejects(authorized(file, server)(`${ORIGIN}/a`), SignInRequiredError);
    assert.equal(server.seen.length, 0);
  }));

/** The OAuth endpoints `login` calls, issuing `client-<n>` on each registration. */
function authorizationServer(knownClient: () => string): ReturnType<typeof fakeServer> & { registrations: () => number } {
  let registrations = 0;
  const server = fakeServer((s) => {
    if (s.url.pathname === '/oauth/register') return json(201, { client_id: `client-${(registrations += 1)}` });
    if (s.url.pathname === '/oauth/authorize') {
      if (s.url.searchParams.get('scope')!.includes(',')) return new Response('<p>Invalid resource or scope.</p>', { status: 400 });
      if (s.url.searchParams.get('client_id') === knownClient()) return json(200, {});
      return new Response('<p>redirect_uri is not registered for this client.</p>', { status: 400 });
    }
    return tokenPair(1);
  });
  return { ...server, registrations: () => registrations };
}

test('login registers once, checks state and PKCE, and saves the tokens', () =>
  withFile(async (file) => {
    const server = authorizationServer(() => 'client-1');
    const printed: string[] = [];
    let approval: URL | undefined;
    const run = (): Promise<void> =>
      login({
        origin: ORIGIN,
        declarationId: DECLARATION,
        tokenFile: file,
        scope: 'read write',
        fetch: server.fetch,
        now: () => NOW,
        print: (line) => void printed.push(line),
        openUrl: (url) => {
          approval = new URL(url);
          const callback = new URL(approval.searchParams.get('redirect_uri')!);
          void (async () => {
            callback.search = '?code=the-code&state=someone-else';
            assert.equal((await fetch(callback)).status, 400);
            callback.search = `?code=the-code&state=${approval.searchParams.get('state')}`;
            assert.equal((await fetch(callback)).status, 200);
          })();
        },
      });
    await run();

    assert.equal(approval!.origin, ORIGIN);
    assert.equal(approval!.searchParams.get('resource'), `/mcp/${DECLARATION}`);
    assert.equal(approval!.searchParams.get('scope'), 'read write');
    assert.match(approval!.searchParams.get('redirect_uri')!, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    const exchange = new URLSearchParams(String(tokenCalls(server.seen)[0]!.init.body));
    assert.equal(exchange.get('code'), 'the-code');
    assert.equal(exchange.get('redirect_uri'), approval!.searchParams.get('redirect_uri'));
    assert.equal(createHash('sha256').update(exchange.get('code_verifier')!).digest('base64url'), approval!.searchParams.get('code_challenge'));
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
      origin: ORIGIN,
      declarationId: DECLARATION,
      clientId: 'client-1',
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      expiresAt: NOW + 3_600_000,
    });
    assert.ok(printed.some((line) => line.includes(approval!.toString())), 'the approval address is printed for a browser that did not open');
    assert.ok(!printed.join('\n').includes('access-1') && !printed.join('\n').includes('refresh-1'), 'no token is printed');

    await run();
    assert.equal(server.registrations(), 1, 'a second sign-in reuses the client');
  }));

test('login registers again when the server no longer knows the client, and accepts a pasted redirect', () =>
  withFile(async (file) => {
    writeSignIn(file, { origin: ORIGIN, declarationId: DECLARATION, clientId: 'client-gone' });
    const server = authorizationServer(() => 'client-1');
    let approval: URL | undefined;
    let paste: (line: string) => void = () => {};
    await login({
      origin: ORIGIN,
      declarationId: DECLARATION,
      tokenFile: file,
      scope: 'read',
      fetch: server.fetch,
      print: () => {},
      pasted: (accept) => {
        paste = accept;
        return () => {};
      },
      openUrl: (url) => {
        approval = new URL(url);
        setImmediate(() => {
          paste('not a url');
          paste(`${approval!.searchParams.get('redirect_uri')}?code=c&state=${approval!.searchParams.get('state')}`);
        });
      },
    });
    assert.equal(server.registrations(), 1);
    assert.equal(readSignIn(file, ORIGIN, DECLARATION)?.clientId, 'client-1');
  }));

test('login gives up when nobody approves', () =>
  withFile(async (file) => {
    const server = authorizationServer(() => 'client-1');
    await assert.rejects(
      login({ origin: ORIGIN, declarationId: DECLARATION, tokenFile: file, scope: 'read', fetch: server.fetch, print: () => {}, openUrl: () => {}, timeoutMs: 50 }),
      /not approved/,
    );
    assert.equal(readSignIn(file, ORIGIN, DECLARATION)?.accessToken, undefined);
  }));

test('a saved token pair survives a rename another reader is briefly blocking', () =>
  withFile(async (file) => {
    signedIn(file, 1_000);
    let attempts = 0;
    const blocked = (from: string, to: string): void => {
      attempts += 1;
      if (attempts < 3) throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
      renameSync(from, to);
    };
    writeSignIn(file, { origin: ORIGIN, declarationId: DECLARATION, clientId: 'client-1', refreshToken: 'refresh-9' }, blocked);
    assert.equal(attempts, 3);
    assert.equal(readSignIn(file, ORIGIN, DECLARATION)?.refreshToken, 'refresh-9');
    assert.throws(() => writeSignIn(file, { origin: ORIGIN, declarationId: DECLARATION, clientId: 'client-1' }, () => {
      throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
    }), /no space/);
  }));

test('only one waiter at a time takes over a stale lock', () =>
  withFile(async (file) => {
    writeFileSync(`${file}.lock`, '');
    const old = new Date(Date.now() - 5 * 60_000);
    utimesSync(`${file}.lock`, old, old);
    writeFileSync(`${file}.lock.break`, '');
    let ran = false;
    const waiting = withFileLock(file, async () => {
      ran = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(ran, false, 'another waiter is taking the lock over, so this one leaves it alone');
    assert.ok(existsSync(`${file}.lock`));
    rmSync(`${file}.lock.break`);
    await waiting;
    assert.equal(ran, true);
  }));

test('a request the server refuses is not taken for an unknown client, and saved tokens are kept', () =>
  withFile(async (file) => {
    signedIn(file, 3_600_000);
    const server = authorizationServer(() => 'client-1');
    const before = readFileSync(file, 'utf8');
    await assert.rejects(
      login({ origin: ORIGIN, declarationId: DECLARATION, tokenFile: file, scope: 'read,write', fetch: server.fetch, print: () => {}, openUrl: () => {}, timeoutMs: 50 }),
      /SZG_SCOPE/,
    );
    assert.equal(server.registrations(), 0);
    assert.equal(readFileSync(file, 'utf8'), before);
  }));

test('saved tokens are replaced only by new ones, not by a new client that was never approved', () =>
  withFile(async (file) => {
    signedIn(file, 3_600_000);
    const server = authorizationServer(() => 'client-none');
    const before = readFileSync(file, 'utf8');
    await assert.rejects(
      login({ origin: ORIGIN, declarationId: DECLARATION, tokenFile: file, scope: 'read', fetch: server.fetch, print: () => {}, openUrl: () => {}, timeoutMs: 50 }),
      /not approved/,
    );
    assert.equal(server.registrations(), 1);
    assert.equal(readFileSync(file, 'utf8'), before);
  }));

test('a request to the callback port that is not a path does not end the sign-in', () =>
  withFile(async (file) => {
    const server = authorizationServer(() => 'client-1');
    await login({
      origin: ORIGIN,
      declarationId: DECLARATION,
      tokenFile: file,
      scope: 'read',
      fetch: server.fetch,
      print: () => {},
      openUrl: (url) => {
        const approval = new URL(url);
        const callback = new URL(approval.searchParams.get('redirect_uri')!);
        void (async () => {
          assert.equal((await fetch(`${callback.origin}//`)).status, 400);
          callback.search = `?code=c&state=${approval.searchParams.get('state')}`;
          await fetch(callback);
        })();
      },
      timeoutMs: 5_000,
    });
    assert.equal(readSignIn(file, ORIGIN, DECLARATION)?.accessToken, 'access-1');
  }));

test('login warns that tokens to another machine over http are not encrypted', () =>
  withFile(async (file) => {
    const warned = async (origin: string): Promise<boolean> => {
      const printed: string[] = [];
      const server = authorizationServer(() => 'client-1');
      await assert.rejects(
        login({ origin, declarationId: DECLARATION, tokenFile: file, scope: 'read', fetch: server.fetch, print: (line) => void printed.push(line), openUrl: () => {}, timeoutMs: 10 }),
        /not approved/,
      );
      return printed.some((line) => line.includes('not encrypted'));
    };
    assert.equal(await warned('http://git.invalid'), true);
    for (const origin of ['https://git.invalid', 'http://localhost:8080', 'http://127.0.0.1:8080', 'http://[::1]:8080']) {
      assert.equal(await warned(origin), false, origin);
    }
  }));
