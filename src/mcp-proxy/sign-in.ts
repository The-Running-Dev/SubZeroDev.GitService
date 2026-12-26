/**
 * The stdio proxy's own sign-in: `login` gets a token pair through the service's
 * authorization-code flow (PKCE, loopback redirect, RFC 8252), and the fetch the
 * proxy hands its transport keeps that pair current. The operator's password is
 * only ever typed into the console in their browser.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readSignIn, withFileLock, writeSignIn, type StoredSignIn } from './token-file.ts';

/** Refresh before a request when the access token has less than this left. */
const REFRESH_MARGIN_MS = 60_000;
const TOKEN_REQUEST_TIMEOUT_MS = 30_000;
/** The server holds a pending approval this long. */
const APPROVAL_TIMEOUT_MS = 10 * 60_000;
/** The server's page for a client it cannot use; its other 400s are about the request itself. */
const UNKNOWN_CLIENT = 'redirect_uri is not registered for this client';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export class SignInRequiredError extends Error {
  constructor(declarationId: string) {
    super(`Not signed in to '${declarationId}'. Run the proxy's login command (node proxy.ts login) with the same SZG_ORIGIN and SZG_DECLARATION_ID, then try again.`);
    this.name = 'SignInRequiredError';
  }
}

export interface SignInTarget {
  readonly origin: string;
  readonly declarationId: string;
  readonly tokenFile: string;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
}

interface TokenResponse {
  readonly access_token?: unknown;
  readonly refresh_token?: unknown;
  readonly expires_in?: unknown;
  readonly error?: unknown;
}

/** `redirect: 'error'` — a code or a refresh token is never carried to wherever a redirect points. */
async function postToken(target: SignInTarget, form: Record<string, string>): Promise<{ readonly status: number; readonly body: TokenResponse }> {
  const response = await (target.fetch ?? fetch)(`${target.origin}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
    redirect: 'error',
    signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
  });
  const body = (await response.json().catch(() => ({}))) as TokenResponse;
  return { status: response.status, body };
}

function issuedSignIn(target: SignInTarget, clientId: string, body: TokenResponse): StoredSignIn {
  const { access_token: accessToken, refresh_token: refreshToken, expires_in: expiresIn } = body;
  if (typeof accessToken !== 'string' || typeof refreshToken !== 'string' || typeof expiresIn !== 'number') {
    throw new Error('the token endpoint answered without a complete token pair');
  }
  return { origin: target.origin, declarationId: target.declarationId, clientId, accessToken, refreshToken, expiresAt: (target.now ?? Date.now)() + expiresIn * 1000 };
}

export function createSignedInFetch(target: SignInTarget): typeof fetch {
  const now = target.now ?? Date.now;
  const send = target.fetch ?? fetch;
  const read = (): StoredSignIn | null => readSignIn(target.tokenFile, target.origin, target.declarationId);
  const fresh = (signIn: StoredSignIn): boolean => (signIn.expiresAt ?? 0) - now() >= REFRESH_MARGIN_MS;

  /** `stale` is the access token the caller found wanting; if the file already holds another, that one is the answer. */
  async function refresh(stale: string): Promise<StoredSignIn> {
    return withFileLock(target.tokenFile, async () => {
      const current = read();
      if (!current?.refreshToken) throw new SignInRequiredError(target.declarationId);
      if (current.accessToken !== stale && fresh(current)) return current;
      const { status, body } = await postToken(target, { grant_type: 'refresh_token', refresh_token: current.refreshToken, client_id: current.clientId });
      // Only a 400 says the grant is dead: a busy store answers 503 with the same error code.
      if (status === 400 && body.error === 'invalid_grant') throw new SignInRequiredError(target.declarationId);
      if (status !== 200) throw new Error(`could not refresh the sign-in: the token endpoint answered ${status}. The saved tokens are kept.`);
      const next = issuedSignIn(target, current.clientId, body);
      writeSignIn(target.tokenFile, next);
      return next;
    });
  }

  async function current(): Promise<string> {
    const signIn = read();
    if (!signIn?.accessToken) throw new SignInRequiredError(target.declarationId);
    if (fresh(signIn)) return signIn.accessToken;
    try {
      return (await refresh(signIn.accessToken)).accessToken!;
    } catch (error) {
      if (!(error instanceof SignInRequiredError) && (signIn.expiresAt ?? 0) > now()) return signIn.accessToken;
      throw error;
    }
  }

  return async (input, init = {}) => {
    const withBearer = (token: string): Promise<Response> => {
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${token}`);
      return send(input, { ...init, headers });
    };
    const token = await current();
    const response = await withBearer(token);
    if (response.status !== 401) return response;
    await response.body?.cancel();
    const retried = await withBearer((await refresh(token)).accessToken!);
    if (retried.status !== 401) return retried;
    await retried.body?.cancel();
    throw new SignInRequiredError(target.declarationId);
  };
}

export interface LoginOptions extends SignInTarget {
  /** Space-separated OAuth scopes. */
  readonly scope: string;
  readonly openUrl: (url: string) => void;
  readonly print: (line: string) => void;
  /** Offers lines the user types, for a browser on another machine whose redirect cannot reach this one. Returns a stop function. */
  readonly pasted?: (accept: (line: string) => void) => () => void;
  readonly timeoutMs?: number;
}

async function register(options: LoginOptions): Promise<string> {
  const response = await (options.fetch ?? fetch)(`${options.origin}/oauth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // Registered without a port: a loopback redirect matches on any (RFC 8252 §7.3).
    body: JSON.stringify({ client_name: 'subzerodev-git-proxy', redirect_uris: ['http://127.0.0.1/callback'] }),
    redirect: 'error',
    signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
  });
  const body = (await response.json().catch(() => ({}))) as { client_id?: unknown };
  if (!response.ok || typeof body.client_id !== 'string') throw new Error(`client registration failed: ${options.origin} answered ${response.status}`);
  return body.client_id;
}

export async function login(options: LoginOptions): Promise<void> {
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');

  let settle: (code: string) => void;
  let fail: (error: Error) => void;
  const approved = new Promise<string>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  approved.catch(() => {}); // awaited below; this covers a failure that arrives first

  /** True when `url` is this request's own redirect, whether it arrived on the port or was pasted. */
  const accept = (url: URL): boolean => {
    if (url.searchParams.get('state') !== state) return false;
    const code = url.searchParams.get('code');
    if (code) settle(code);
    else fail(new Error(`the request was refused: ${url.searchParams.get('error') ?? 'no authorization code'}`));
    return true;
  };

  const origin = new URL(options.origin);
  if (origin.protocol === 'http:' && !LOOPBACK_HOSTS.has(origin.hostname)) {
    options.print(`Warning: ${options.origin} is not this machine and not https, so the sign-in and every token sent to it are not encrypted.`);
  }

  const listener = createServer((req, res) => {
    // Any local process can ask this port for anything, `//` included, which `URL` will not parse.
    const url = URL.parse(req.url ?? '/', 'http://127.0.0.1');
    const ours = url !== null && url.pathname === '/callback' && accept(url);
    res.writeHead(ours ? 200 : 400, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
    res.end(ours ? 'Signed in. You can close this tab.\n' : 'This is not the sign-in request that is waiting.\n');
  });
  await new Promise<void>((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });

  let stopPasted: (() => void) | undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    const redirectUri = `http://127.0.0.1:${(listener.address() as AddressInfo).port}/callback`;
    const authorizeUrl = (clientId: string): string => {
      const url = new URL(`${options.origin}/oauth/authorize`);
      url.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        resource: `/mcp/${options.declarationId}`,
        scope: options.scope,
        state,
      }).toString();
      return url.toString();
    };

    const saved = readSignIn(options.tokenFile, options.origin, options.declarationId);
    let clientId = saved?.clientId;
    if (clientId !== undefined) {
      // A client revoked in the console, or lost with the server's volume, would otherwise only fail in the browser.
      const probe = await (options.fetch ?? fetch)(authorizeUrl(clientId), { redirect: 'manual', signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS) });
      const answer = await probe.text();
      if (probe.status === 400) {
        if (!answer.includes(UNKNOWN_CLIENT)) throw new Error('the server refused the sign-in request. Check SZG_SCOPE and SZG_DECLARATION_ID.');
        clientId = undefined;
      }
    }
    if (clientId === undefined) {
      clientId = await register(options);
      // Kept so an abandoned sign-in does not register another; saved tokens wait for new ones.
      if (!saved?.refreshToken) writeSignIn(options.tokenFile, { origin: options.origin, declarationId: options.declarationId, clientId });
    }

    const approvalUrl = authorizeUrl(clientId);
    options.print(`Approve the request in your browser. Sign in to the console there first; if the page asks you to, reload it.\n\n  ${approvalUrl}\n`);
    stopPasted = options.pasted?.((line) => {
      if (URL.canParse(line.trim())) accept(new URL(line.trim()));
    });
    if (stopPasted) options.print('If the browser is on another machine, paste the address it was sent to here and press Enter.');
    timer = setTimeout(() => fail(new Error('the request was not approved in time; run login again')), options.timeoutMs ?? APPROVAL_TIMEOUT_MS);
    options.openUrl(approvalUrl);

    const code = await approved;
    const { status, body } = await postToken(options, { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId, redirect_uri: redirectUri });
    if (status !== 200) throw new Error(`the code exchange failed: the token endpoint answered ${status}`);
    const signIn = issuedSignIn(options, clientId, body);
    await withFileLock(options.tokenFile, async () => writeSignIn(options.tokenFile, signIn));
    options.print(`Signed in to '${options.declarationId}' on ${options.origin}. Tokens are saved in ${options.tokenFile}`);
  } finally {
    clearTimeout(timer);
    stopPasted?.();
    listener.close();
  }
}
