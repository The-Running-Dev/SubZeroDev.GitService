import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  declarationId as validateDeclarationId,
  declarationIdFromResource,
  mcpResourceUri,
  type BearerToken,
  type ClientId,
  type DeclarationId,
  type McpResourceUri,
  type Subject,
} from '../shared/brands.ts';
import type { Session } from '../shared/session.ts';
import type { McpScope } from '../contract/capabilities.ts';
import { matchesRedirectUri, type Authorization } from '../authorization/authorization.ts';
import type { Declarations } from '../declarations/declarations.ts';
import type { DispatchPipeline } from '../dispatch/dispatch-pipeline.ts';
import { authorization as authorizationResult, isError } from '../result/envelope.ts';
import { requireSession, csrfOk, csrfCookieValue, type ConsoleAuthDependencies } from './console-auth-routes.ts';
import { readBoundedBody, readJsonBody, sendJson } from './http-json.ts';

const SUPPORTED_SCOPES: readonly McpScope[] = ['read', 'write', 'raw', 'schedule'];
const AUTHORIZATION_REQUEST_TTL_MS = 10 * 60 * 1000;
const AUTHORIZATION_CODE_TTL_MS = 5 * 60 * 1000;
/** Client registration and JSON-RPC bodies. */
const MAX_JSON_BODY_BYTES = 65_536;
/** The form-encoded consent, token and revocation bodies. */
const MAX_FORM_BODY_BYTES = 16_384;
/**
 * The one truly unbounded-memory risk in this file: `/oauth/register` and
 * `/oauth/authorize` (`GET`) are unauthenticated by transport (registration
 * and starting a login flow have no token yet), so without a cap a remote
 * caller could grow this process-local `Map` without bound. `oauth_client`
 * rows have their own cap (below); `grant` rows are bounded by disk, since
 * only an approved consent — an authenticated operator action — writes one.
 */
const MAX_PENDING_AUTHORIZATIONS = 500;
/**
 * `registerClient`'s durable-store counterpart to the cap above — declared
 * and enforced in `authorization.ts` (`MAX_REGISTERED_CLIENTS_DEFAULT`),
 * since only that module holds the `oauth_client` row count. Named here too
 * so the two unauthenticated-registration risks in this file stay
 * discoverable together.
 */

/**
 * Unlike `pendingAuthorizations`/`issuedCodes`, a `Session` carries no
 * `expiresAt` of its own — its liveness is checked lazily against the
 * underlying grant on every call (`resolveLiveSession`). Without a cap, a
 * client that reconnects and re-`initialize`s repeatedly (ordinary behaviour
 * after any network blip) grows this `Map` without bound. Evicting the
 * oldest entry on overflow keeps it bounded the same way the other two maps
 * are, without needing a TTL concept `Session` does not have.
 */
const MAX_SESSIONS = 1000;

/**
 * `20-contract.md` § OAuth endpoints and the MCP transport: open `GET`
 * streams under one grant. Over it, a new stream is refused rather than an
 * old one evicted — eviction would let any holder of the grant silence
 * every other.
 */
export const MAX_STREAMS_PER_GRANT = 8;

/**
 * How often, while any stream is open, each streamed session is re-checked
 * against the store. A narrowing or a revocation is a store write that may
 * come from a connection this surface does not share, so there is no
 * in-process event to wait on; this bounds how late a notification is.
 */
export const MCP_STREAM_SWEEP_INTERVAL_MS = 500;

const LIST_CHANGED_EVENT = `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })}\n\n`;

interface PendingAuthorization {
  readonly clientId: ClientId;
  readonly redirectUri: string;
  readonly state: string | null;
  readonly scopes: readonly McpScope[];
  readonly codeChallenge: string;
  readonly resource: McpResourceUri;
  readonly declarationId: DeclarationId;
  readonly expiresAt: number;
}

interface IssuedCode {
  readonly clientId: ClientId;
  /** The operator whose consent `POST` minted this code — the grant's subject. */
  readonly approvedBy: Subject;
  readonly redirectUri: string;
  readonly scopes: readonly McpScope[];
  readonly codeChallenge: string;
  readonly resource: McpResourceUri;
  readonly declarationId: DeclarationId;
  readonly expiresAt: number;
}

/**
 * The three pieces of process-local state this surface owns. Constructed
 * once by the composition root and threaded through as part of
 * `McpRoutesDependencies` — not module-level `Map`s, so a test file
 * constructing more than one server never leaks state between them.
 */
export interface McpRoutesState {
  readonly sessions: Map<string, Session>;
  readonly pendingAuthorizations: Map<string, PendingAuthorization>;
  readonly issuedCodes: Map<string, IssuedCode>;
  /** Open server-to-client `GET` streams, keyed by the session id each is bound to. */
  readonly streams: Map<string, Set<ServerResponse>>;
  /** The store sweep, armed only while `streams` is non-empty. */
  readonly sweep: { timer: ReturnType<typeof setInterval> | null; running: boolean };
}

export function createMcpRoutesState(): McpRoutesState {
  return { sessions: new Map(), pendingAuthorizations: new Map(), issuedCodes: new Map(), streams: new Map(), sweep: { timer: null, running: false } };
}

/**
 * Ends every open stream and disarms the sweep. Shutdown calls this before
 * `server.close()`, which would otherwise wait on the streams for ever.
 */
export function closeMcpStreams(state: McpRoutesState): void {
  for (const sessionId of [...state.streams.keys()]) endStreams(state, sessionId);
}

function endStreams(state: McpRoutesState, sessionId: string): void {
  const open = state.streams.get(sessionId);
  state.streams.delete(sessionId);
  for (const res of open ?? []) res.end();
  if (state.streams.size === 0 && state.sweep.timer !== null) {
    clearInterval(state.sweep.timer);
    state.sweep.timer = null;
  }
}

/** A closed session takes its streams with it; nothing reopens them, since a reconnect finds no session. */
function closeSession(state: McpRoutesState, sessionId: string): void {
  state.sessions.delete(sessionId);
  endStreams(state, sessionId);
}

function notifyListChanged(state: McpRoutesState, sessionId: string): void {
  for (const res of state.streams.get(sessionId) ?? []) res.write(LIST_CHANGED_EVENT);
}

export interface McpRoutesDependencies extends ConsoleAuthDependencies {
  readonly authorization: Pick<Authorization, 'registerClient' | 'getClient' | 'issueMcpGrant' | 'establishMcpSession' | 'refresh' | 'recomputeSessionGrant' | 'grantIsLive' | 'revokeBearerToken'>;
  readonly declarations: Pick<Declarations, 'get'>;
  readonly dispatchPipeline: Pick<DispatchPipeline, 'dispatch' | 'visibleTools'>;
  readonly mcpState: McpRoutesState;
  /** This instance's public origin, e.g. `https://git.example.com` — no trailing slash. Needed for absolute metadata URLs and the `resource_metadata` challenge. */
  readonly origin: string;
}

function pruneExpired<T extends { readonly expiresAt: number }>(items: Map<string, T>, now: number): void {
  for (const [key, value] of items) {
    if (value.expiresAt <= now) items.delete(key);
  }
}

/** Every OAuth and MCP response here is `no-store`: it carries tokens, codes or session state. */
function sendNoStoreJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  sendJson(res, status, body, { 'Cache-Control': 'no-store', ...headers });
}

function sendAccepted(res: ServerResponse): void {
  res.writeHead(202, { 'Cache-Control': 'no-store' });
  res.end();
}

function sendHtml(res: ServerResponse, status: number, body: string, redirectSource?: string): void {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'${redirectSource ? ` ${redirectSource}` : ''}; base-uri 'none'; frame-ancestors 'none'`,
  });
  res.end(body);
}

/**
 * `20-contract.md` § L5 — surfaces: the first nine `AuthorizationError`
 * variants are transport-level `401` with this challenge, never a
 * `ToolResult`. One place builds the header, so the resource-metadata URL
 * it points at can never drift from `wellKnownPath` below.
 */
function unauthorized(res: ServerResponse, origin: string, declarationIdValue: string, summary: string): void {
  const metadataUrl = `${origin}/.well-known/oauth-protected-resource/mcp/${declarationIdValue}`;
  sendNoStoreJson(res, 401, { error: 'invalid_token', error_description: summary }, { 'WWW-Authenticate': `Bearer realm="subzerodev-git", resource_metadata="${metadataUrl}"` });
}

async function readFormBody(req: IncomingMessage): Promise<URLSearchParams | null> {
  const raw = await readBoundedBody(req, MAX_FORM_BODY_BYTES);
  if (raw === null) return null;
  try {
    return new URLSearchParams(raw.toString('utf8'));
  } catch {
    return null;
  }
}

function randomOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

function isValidVerifier(verifier: string): boolean {
  return /^[A-Za-z0-9\-._~]{43,128}$/.test(verifier);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character] as string);
}

function bearerFrom(req: IncomingMessage): BearerToken | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length) as BearerToken;
}

type SessionCheck = { readonly ok: true; readonly session: Session; readonly moved: boolean } | { readonly ok: false; readonly summary: string };

/**
 * `10-design.md` § Agent completes a change, step 5: re-intersect the declaration's
 * `grantEpoch` against the one the session froze at, and check the grant
 * itself is still live. A failure closes the session (and its streams)
 * rather than refusing one call — a revoked or orphaned resource does not
 * get re-checked next time, it is gone. A moved epoch notifies the
 * session's open streams from here, the one recomputation a `POST` and the
 * stream sweep share, so neither can consume a move the other then misses.
 */
async function checkSession(deps: McpRoutesDependencies, sessionId: string, session: Session): Promise<SessionCheck> {
  if (session.actorRef.grantId && !(await deps.authorization.grantIsLive(session.actorRef.grantId))) {
    closeSession(deps.mcpState, sessionId);
    return { ok: false, summary: 'the grant behind this session was revoked' };
  }
  const declaration = session.repositoryBinding ? await deps.declarations.get(session.repositoryBinding) : null;
  if (!declaration || declaration.state === 'orphaned') {
    closeSession(deps.mcpState, sessionId);
    return { ok: false, summary: 'the declaration behind this session is gone or orphaned' };
  }
  if (session.frozenAtEpoch === declaration.grantEpoch) return { ok: true, session, moved: false };

  const recomputed = deps.authorization.recomputeSessionGrant(session, declaration);
  if (!recomputed.ok) {
    closeSession(deps.mcpState, sessionId);
    return { ok: false, summary: recomputed.error.summary };
  }
  // A session closed while this check awaited the store stays closed.
  if (!deps.mcpState.sessions.has(sessionId)) return { ok: false, summary: 'no such MCP session — reconnect and re-initialize' };
  deps.mcpState.sessions.set(sessionId, recomputed.value);
  notifyListChanged(deps.mcpState, sessionId);
  return { ok: true, session: recomputed.value, moved: true };
}

/** Resolves the caller's live, current `Session` from the `Mcp-Session-Id` header, answering the `401` itself on failure. */
async function resolveLiveSession(
  deps: McpRoutesDependencies,
  req: IncomingMessage,
  res: ServerResponse,
  declarationIdValue: string,
): Promise<Session | null> {
  const sessionId = sessionIdFrom(req);
  const session = sessionId ? deps.mcpState.sessions.get(sessionId) : undefined;
  if (!sessionId || !session) {
    unauthorized(res, deps.origin, declarationIdValue, 'no such MCP session — reconnect and re-initialize');
    return null;
  }
  const checked = await checkSession(deps, sessionId, session);
  if (!checked.ok) {
    unauthorized(res, deps.origin, declarationIdValue, checked.summary);
    return null;
  }
  return checked.session;
}

function sessionIdFrom(req: IncomingMessage): string | undefined {
  const header = req.headers['mcp-session-id'];
  return Array.isArray(header) ? header[0] : header;
}

/** One pass over every streamed session. Never overlaps itself, and never rejects — it runs outside any request. */
async function sweepStreams(deps: McpRoutesDependencies): Promise<void> {
  const { sweep } = deps.mcpState;
  if (sweep.running) return;
  sweep.running = true;
  try {
    for (const sessionId of [...deps.mcpState.streams.keys()]) {
      const session = deps.mcpState.sessions.get(sessionId);
      if (!session) {
        endStreams(deps.mcpState, sessionId);
        continue;
      }
      await checkSession(deps, sessionId, session).catch(() => undefined);
    }
  } finally {
    sweep.running = false;
  }
}

function openStreamsUnderGrant(state: McpRoutesState, grantId: string | null): number {
  let count = 0;
  for (const [sessionId, open] of state.streams) {
    if (state.sessions.get(sessionId)?.actorRef.grantId === grantId) count += open.size;
  }
  return count;
}

/**
 * The Streamable HTTP server-to-client stream — `20-contract.md` § OAuth
 * endpoints and the MCP transport. Authenticated as `initialize` is (the
 * bearer, audience-checked against this resource) and bound to a live
 * session minted under that bearer's grant; every refusal opens nothing.
 */
async function handleMcpStream(deps: McpRoutesDependencies, req: IncomingMessage, res: ServerResponse, declarationIdValue: DeclarationId, resource: McpResourceUri): Promise<void> {
  if (!(req.headers.accept ?? '').includes('text/event-stream')) {
    sendNoStoreJson(res, 405, { error: 'method_not_allowed' });
    return;
  }
  const bearer = bearerFrom(req);
  if (!bearer) {
    unauthorized(res, deps.origin, declarationIdValue, 'no bearer token presented');
    return;
  }
  const sessionId = sessionIdFrom(req);
  const session = sessionId ? deps.mcpState.sessions.get(sessionId) : undefined;
  if (!sessionId || !session) {
    unauthorized(res, deps.origin, declarationIdValue, 'no such MCP session — reconnect and re-initialize');
    return;
  }
  const established = await deps.authorization.establishMcpSession(bearer, resource);
  if (!established.ok) {
    unauthorized(res, deps.origin, declarationIdValue, established.error.summary);
    return;
  }
  if (established.value.actorRef.grantId !== session.actorRef.grantId) {
    unauthorized(res, deps.origin, declarationIdValue, 'this MCP session was not minted under the presented bearer token');
    return;
  }
  const checked = await checkSession(deps, sessionId, session);
  if (!checked.ok) {
    unauthorized(res, deps.origin, declarationIdValue, checked.summary);
    return;
  }
  // No await from here to the stream being registered, so two concurrent
  // opens cannot both pass the cap.
  if (openStreamsUnderGrant(deps.mcpState, session.actorRef.grantId) >= MAX_STREAMS_PER_GRANT) {
    sendNoStoreJson(res, 429, { error: 'too_many_streams' });
    return;
  }

  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  res.flushHeaders();
  const open = deps.mcpState.streams.get(sessionId) ?? new Set<ServerResponse>();
  deps.mcpState.streams.set(sessionId, open);
  open.add(res);
  res.on('close', () => {
    const current = deps.mcpState.streams.get(sessionId);
    if (!current) return;
    current.delete(res);
    if (current.size === 0) endStreams(deps.mcpState, sessionId);
  });
  // The check above recomputed a move made before this stream existed; it is
  // this stream's news too.
  if (checked.moved) res.write(LIST_CHANGED_EVENT);

  if (deps.mcpState.sweep.timer === null) {
    deps.mcpState.sweep.timer = setInterval(() => void sweepStreams(deps), MCP_STREAM_SWEEP_INTERVAL_MS);
    deps.mcpState.sweep.timer.unref();
  }
}

function toolResultStatus(kind: string): number {
  if (kind === 'success') return 200;
  if (kind === 'validation' || kind === 'precondition') return 400;
  if (kind === 'authorization') return 403;
  if (kind === 'conflict') return 409;
  if (kind === 'timeout') return 504;
  if (kind === 'upstream') return 502;
  return 500;
}

/** `origin` in the form a client's own URL parser gives it, with no trailing slash. */
function publicBase(origin: string): string {
  return new URL(origin).href.replace(/\/+$/, '');
}

/**
 * The resource a client named: `/mcp/{declarationId}`, or the same as a full
 * URL on this deployment's own origin, which is what RFC 8707 and the official
 * SDK send. Either is stored in the short form; any other origin is refused.
 */
function resourceFromParameter(origin: string, raw: string): ReturnType<typeof mcpResourceUri> {
  const prefix = `${publicBase(origin)}/`;
  return mcpResourceUri(raw.startsWith(prefix) ? raw.slice(prefix.length - 1) : raw);
}

/**
 * The consent form's `302` leaves for the client's callback, and a browser
 * holds that redirect to `form-action` too. A CSP source cannot name an IPv6
 * literal or an unusual host, so those fall back to the scheme.
 */
function formActionSource(redirectUri: string): string {
  const url = new URL(redirectUri);
  return /^[a-z0-9.-]+$/.test(url.hostname) ? url.origin : url.protocol;
}

async function handleWellKnown(deps: McpRoutesDependencies, req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  const resourceMatch = /^\/\.well-known\/oauth-protected-resource\/mcp\/([^/]+)$/.exec(url.pathname);
  if (resourceMatch) {
    if (req.method !== 'GET') {
      sendNoStoreJson(res, 405, { error: 'method_not_allowed' });
      return true;
    }
    const idResult = validateDeclarationId(decodeURIComponent(resourceMatch[1]!));
    if (!idResult.ok) {
      sendNoStoreJson(res, 404, { error: 'not_found' });
      return true;
    }
    sendNoStoreJson(res, 200, {
      resource: `${publicBase(deps.origin)}/mcp/${idResult.value}`,
      authorization_servers: [deps.origin],
      scopes_supported: SUPPORTED_SCOPES,
      bearer_methods_supported: ['header'],
    });
    return true;
  }

  if (url.pathname === '/.well-known/oauth-authorization-server') {
    if (req.method !== 'GET') {
      sendNoStoreJson(res, 405, { error: 'method_not_allowed' });
      return true;
    }
    sendNoStoreJson(res, 200, {
      issuer: deps.origin,
      authorization_endpoint: `${deps.origin}/oauth/authorize`,
      token_endpoint: `${deps.origin}/oauth/token`,
      registration_endpoint: `${deps.origin}/oauth/register`,
      revocation_endpoint: `${deps.origin}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: SUPPORTED_SCOPES,
    });
    return true;
  }

  return false;
}

async function handleRegister(deps: McpRoutesDependencies, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendNoStoreJson(res, 405, { error: 'method_not_allowed' });
    return;
  }
  const body = await readJsonBody(req, MAX_JSON_BODY_BYTES);
  if (!body) {
    sendNoStoreJson(res, 400, { error: 'invalid_client_metadata' });
    return;
  }
  const redirectUris = body.redirect_uris;
  if (!Array.isArray(redirectUris) || redirectUris.some((uri) => typeof uri !== 'string')) {
    sendNoStoreJson(res, 400, { error: 'invalid_redirect_uri' });
    return;
  }
  const clientName = typeof body.client_name === 'string' ? body.client_name : 'MCP client';
  const result = await deps.authorization.registerClient({ redirectUris: redirectUris as never, clientName });
  if (!result.ok) {
    sendNoStoreJson(res, result.error.code === 'store-failed' ? 503 : 400, { error: 'invalid_client_metadata', summary: result.error.summary });
    return;
  }
  sendNoStoreJson(res, 201, {
    client_id: result.value.clientId,
    client_name: clientName,
    redirect_uris: result.value.redirectUris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  });
}

function authorizationForm(requestId: string, pending: PendingAuthorization, csrfToken: string | null): string {
  return (
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>Authorize MCP client</title>` +
    `<style>body{font-family:system-ui,sans-serif;max-width:40rem;margin:3rem auto;padding:0 1rem;line-height:1.5}button{padding:.65rem 1rem;font:inherit}.warning{color:#9b1c1c}</style>` +
    `<main><h1>Authorize MCP client</h1>` +
    `<p>A client is requesting <strong>${escapeHtml(pending.scopes.join(', '))}</strong> access to <strong>${escapeHtml(pending.declarationId)}</strong>.</p>` +
    `<p>Approving sends the grant to <strong>${escapeHtml(new URL(pending.redirectUri).host)}</strong> (<code>${escapeHtml(new URL(pending.redirectUri).href)}</code>).</p>` +
    (csrfToken ? '' : `<p class="warning">Sign in to the console, then reload this page.</p>`) +
    `<form method="post" action="/oauth/authorize"><input type="hidden" name="request_id" value="${escapeHtml(requestId)}"><input type="hidden" name="action" value="approve">` +
    `<input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken ?? '')}">` +
    `<button type="submit">Authorize</button></form>` +
    `<p>Only continue if you started this connection in a client you trust.</p></main></html>`
  );
}

async function handleAuthorize(deps: McpRoutesDependencies, req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (req.method === 'GET') {
    const params = url.searchParams;
    const clientId = params.get('client_id');
    const redirectUri = params.get('redirect_uri');
    const responseType = params.get('response_type');
    const codeChallenge = params.get('code_challenge');
    const codeChallengeMethod = params.get('code_challenge_method');
    const resourceRaw = params.get('resource');
    const scopeParam = (params.get('scope') ?? 'read').split(' ').filter(Boolean);

    if (responseType !== 'code') {
      sendHtml(res, 400, '<!doctype html><title>Authorization error</title><p>Only response_type=code is supported.</p>');
      return;
    }
    if (!codeChallenge || codeChallengeMethod !== 'S256') {
      sendHtml(res, 400, '<!doctype html><title>Authorization error</title><p>PKCE with code_challenge_method=S256 is required.</p>');
      return;
    }
    if (!clientId || !redirectUri) {
      sendHtml(res, 400, '<!doctype html><title>Authorization error</title><p>Missing client_id or redirect_uri.</p>');
      return;
    }
    if (!resourceRaw) {
      sendHtml(res, 400, '<!doctype html><title>Authorization error</title><p>A resource parameter naming /mcp/{declarationId} is required.</p>');
      return;
    }
    const resourceResult = resourceFromParameter(deps.origin, resourceRaw);
    if (!resourceResult.ok || scopeParam.some((s) => !SUPPORTED_SCOPES.includes(s as McpScope))) {
      sendHtml(res, 400, '<!doctype html><title>Authorization error</title><p>Invalid resource or scope.</p>');
      return;
    }

    pruneExpired(deps.mcpState.pendingAuthorizations, Date.now());
    if (deps.mcpState.pendingAuthorizations.size >= MAX_PENDING_AUTHORIZATIONS) {
      sendHtml(res, 503, '<!doctype html><title>Server busy</title><p>Too many pending authorization requests. Try again shortly.</p>');
      return;
    }

    const client = await deps.authorization.getClient(clientId as ClientId);
    if (!client || client.revokedAt !== null || !matchesRedirectUri(client.redirectUris, redirectUri)) {
      sendHtml(res, 400, '<!doctype html><title>Authorization error</title><p>redirect_uri is not registered for this client.</p>');
      return;
    }

    const requestId = randomOpaqueToken();
    const pending: PendingAuthorization = {
      clientId: clientId as ClientId,
      redirectUri,
      state: params.get('state'),
      scopes: scopeParam as readonly McpScope[],
      codeChallenge,
      resource: resourceResult.value,
      declarationId: declarationIdFromResource(resourceResult.value),
      expiresAt: Date.now() + AUTHORIZATION_REQUEST_TTL_MS,
    };
    deps.mcpState.pendingAuthorizations.set(requestId, pending);
    sendHtml(res, 200, authorizationForm(requestId, pending, csrfCookieValue(req)), formActionSource(redirectUri));
    return;
  }

  if (req.method !== 'POST') {
    sendNoStoreJson(res, 405, { error: 'method_not_allowed' });
    return;
  }

  const operatorSession = await requireSession(deps, req, res);
  if (!operatorSession) return;
  const form = await readFormBody(req);
  if (!csrfOk(req, form?.get('csrf_token') ?? undefined)) {
    sendNoStoreJson(res, 403, { error: 'csrf-check-failed' });
    return;
  }
  if (!form) {
    sendNoStoreJson(res, 400, { error: 'invalid_request' });
    return;
  }
  const requestId = form.get('request_id') ?? '';
  const pending = deps.mcpState.pendingAuthorizations.get(requestId);
  if (!pending || pending.expiresAt <= Date.now()) {
    sendHtml(res, 400, '<!doctype html><title>Authorization expired</title><p>This authorization request expired. Return to your MCP client and try again.</p>');
    return;
  }
  deps.mcpState.pendingAuthorizations.delete(requestId);

  const code = randomOpaqueToken();
  deps.mcpState.issuedCodes.set(code, {
    clientId: pending.clientId,
    approvedBy: operatorSession.subject,
    redirectUri: pending.redirectUri,
    scopes: pending.scopes,
    codeChallenge: pending.codeChallenge,
    resource: pending.resource,
    declarationId: pending.declarationId,
    expiresAt: Date.now() + AUTHORIZATION_CODE_TTL_MS,
  });

  const redirect = new URL(pending.redirectUri);
  redirect.searchParams.set('code', code);
  if (pending.state) redirect.searchParams.set('state', pending.state);
  res.writeHead(302, { Location: redirect.toString(), 'Cache-Control': 'no-store' });
  res.end();
}

async function handleToken(deps: McpRoutesDependencies, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendNoStoreJson(res, 405, { error: 'method_not_allowed' });
    return;
  }
  const form = await readFormBody(req);
  if (!form) {
    sendNoStoreJson(res, 400, { error: 'invalid_request' });
    return;
  }
  const grantType = form.get('grant_type');

  if (grantType === 'authorization_code') {
    const code = form.get('code') ?? '';
    const record = deps.mcpState.issuedCodes.get(code);
    deps.mcpState.issuedCodes.delete(code); // single-use, even when verification below fails
    const verifier = form.get('code_verifier') ?? '';
    const clientId = form.get('client_id');
    const redirectUri = form.get('redirect_uri');
    if (
      !record ||
      record.expiresAt <= Date.now() ||
      record.clientId !== clientId ||
      record.redirectUri !== redirectUri ||
      !isValidVerifier(verifier) ||
      pkceChallenge(verifier) !== record.codeChallenge
    ) {
      sendNoStoreJson(res, 400, { error: 'invalid_grant' });
      return;
    }
    const declaration = await deps.declarations.get(record.declarationId);
    if (!declaration) {
      sendNoStoreJson(res, 400, { error: 'invalid_grant', summary: `declaration '${record.declarationId}' no longer exists` });
      return;
    }
    const issued = await deps.authorization.issueMcpGrant(
      {
        clientId: record.clientId,
        subject: record.approvedBy,
        resource: record.resource,
        declarationId: record.declarationId,
        generation: declaration.generation,
        scopes: record.scopes,
      },
      { kind: 'operator', subject: record.approvedBy, clientId: record.clientId, grantId: null },
    );
    if (!issued.ok) {
      sendNoStoreJson(res, issued.error.code === 'store-failed' ? 503 : 400, { error: 'invalid_grant', summary: issued.error.summary });
      return;
    }
    sendNoStoreJson(res, 200, {
      access_token: issued.value.access.value,
      token_type: 'Bearer',
      expires_in: Math.max(0, Math.round((new Date(issued.value.access.expiresAt).getTime() - Date.now()) / 1000)),
      refresh_token: issued.value.refresh.value,
      scope: record.scopes.join(' '),
    });
    return;
  }

  if (grantType === 'refresh_token') {
    const refreshToken = (form.get('refresh_token') ?? '') as BearerToken;
    const refreshed = await deps.authorization.refresh(refreshToken);
    if (!refreshed.ok) {
      sendNoStoreJson(res, refreshed.error.code === 'store-failed' ? 503 : 400, { error: 'invalid_grant', summary: refreshed.error.summary });
      return;
    }
    sendNoStoreJson(res, 200, {
      access_token: refreshed.value.access.value,
      token_type: 'Bearer',
      expires_in: Math.max(0, Math.round((new Date(refreshed.value.access.expiresAt).getTime() - Date.now()) / 1000)),
      refresh_token: refreshed.value.refresh.value,
    });
    return;
  }

  sendNoStoreJson(res, 400, { error: 'unsupported_grant_type' });
}

async function handleRevoke(deps: McpRoutesDependencies, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendNoStoreJson(res, 405, { error: 'method_not_allowed' });
    return;
  }
  const form = await readFormBody(req);
  const token = form?.get('token');
  if (!token) {
    sendNoStoreJson(res, 400, { error: 'invalid_request' });
    return;
  }
  // The actor here is never audited — `revokeBearerToken` derives the real
  // `kind: 'mcp'` actor from the revoked row itself (S40.7), only when a row
  // actually changes.
  await deps.authorization.revokeBearerToken(token as BearerToken, { kind: 'operator', subject: 'oauth-revoke' as Subject, clientId: null, grantId: null });
  // RFC 7009: the endpoint answers 200 whether or not the token was known,
  // so a client cannot use it to probe for valid tokens.
  sendNoStoreJson(res, 200, {});
}

const JSONRPC_PARSE_ERROR = -32700;
/** The code the official SDK server answers a request that carries no session id with. */
const JSONRPC_SESSION_REQUIRED = -32000;
const JSONRPC_METHOD_NOT_FOUND = -32601;
const JSONRPC_INVALID_PARAMS = -32602;

function jsonRpcError(id: unknown, code: number, message: string): Record<string, unknown> {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function jsonRpcResult(id: unknown, result: unknown): Record<string, unknown> {
  return { jsonrpc: '2.0', id: id ?? null, result };
}

async function handleMcpTransport(deps: McpRoutesDependencies, req: IncomingMessage, res: ServerResponse, declarationIdRaw: string): Promise<void> {
  if (req.method !== 'POST' && req.method !== 'GET') {
    sendNoStoreJson(res, 405, { error: 'method_not_allowed' });
    return;
  }
  const idResult = validateDeclarationId(declarationIdRaw);
  if (!idResult.ok) {
    sendNoStoreJson(res, 404, { error: 'not_found' });
    return;
  }
  const declarationIdValue = idResult.value;
  const resource = `/mcp/${declarationIdValue}` as McpResourceUri;
  if (req.method === 'GET') {
    await handleMcpStream(deps, req, res, declarationIdValue, resource);
    return;
  }

  const body = await readJsonBody(req, MAX_JSON_BODY_BYTES);
  if (!body || typeof body.method !== 'string') {
    sendNoStoreJson(res, 400, jsonRpcError(body?.id, JSONRPC_PARSE_ERROR, 'invalid JSON-RPC request'));
    return;
  }
  const rpcId = body.id;
  const method = body.method;

  // JSON-RPC 2.0: a message with no `id` member is a notification and must
  // never receive a JSON-RPC response, `notifications/initialized` being the
  // one the MCP spec mandates every client send right after `initialize` — a
  // client SDK that gets an error reply here (as any method here would
  // otherwise produce) treats it as fatal and aborts the connection before
  // ever reaching `tools/list`. The answer is `202 Accepted` with no body,
  // which the MCP Streamable HTTP transport requires and which clients branch
  // on by that exact status; the accept itself is deliberately *below* the
  // session checks, so a notification is no more of an unauthenticated
  // entrypoint than any other method on this route.
  const isNotification = !('id' in body);

  if (method === 'initialize') {
    // `initialize` is a request, never a notification: accept and drop it
    // rather than minting a session whose result has no `id` to answer.
    if (isNotification) {
      sendAccepted(res);
      return;
    }
    const bearer = bearerFrom(req);
    if (!bearer) {
      unauthorized(res, deps.origin, declarationIdValue, 'no bearer token presented');
      return;
    }
    const established = await deps.authorization.establishMcpSession(bearer, resource);
    if (!established.ok) {
      unauthorized(res, deps.origin, declarationIdValue, established.error.summary);
      return;
    }
    if (deps.mcpState.sessions.size >= MAX_SESSIONS) {
      const oldest = deps.mcpState.sessions.keys().next().value;
      if (oldest !== undefined) closeSession(deps.mcpState, oldest);
    }
    const sessionId = randomUUID();
    deps.mcpState.sessions.set(sessionId, established.value);
    sendNoStoreJson(
      res,
      200,
      jsonRpcResult(rpcId, {
        protocolVersion: '2025-06-18',
        capabilities: { tools: { listChanged: true } },
        serverInfo: { name: 'subzerodev-git', version: '1' },
      }),
      { 'Mcp-Session-Id': sessionId },
    );
    return;
  }

  // No `Mcp-Session-Id` at all is a caller that has not initialized yet, not one
  // whose session was lost. A client probing for the stateless protocol sends
  // `server/discover` this way and falls back to `initialize` on a `400`, but
  // gives up on a `401`, which says its credential is bad. The bearer is still
  // checked first, so without a good one this is the same challenge as before.
  if (sessionIdFrom(req) === undefined) {
    const bearer = bearerFrom(req);
    if (!bearer) {
      unauthorized(res, deps.origin, declarationIdValue, 'no bearer token presented');
      return;
    }
    const verified = await deps.authorization.establishMcpSession(bearer, resource);
    if (!verified.ok) {
      unauthorized(res, deps.origin, declarationIdValue, verified.error.summary);
      return;
    }
    sendNoStoreJson(res, 400, jsonRpcError(rpcId, JSONRPC_SESSION_REQUIRED, 'Mcp-Session-Id header is required — initialize first'));
    return;
  }

  // Every request carries the bearer; the session id authenticates nothing.
  const bearer = bearerFrom(req);
  if (!bearer) {
    unauthorized(res, deps.origin, declarationIdValue, 'no bearer token presented');
    return;
  }
  const session = await resolveLiveSession(deps, req, res, declarationIdValue);
  if (!session) return; // response already sent

  // Audience is the session's own resource, not the path: a session crossed to
  // another repository's path is S14.2's authorization result, below, and a
  // path-audience check would turn it into a transport refusal.
  const presented = await deps.authorization.establishMcpSession(bearer, `/mcp/${session.repositoryBinding}` as McpResourceUri);
  if (!presented.ok) {
    // A store that cannot answer says nothing about the credential.
    if (presented.error.code === 'store-failed') sendNoStoreJson(res, 503, { error: 'store-failed' });
    else unauthorized(res, deps.origin, declarationIdValue, presented.error.summary);
    return;
  }
  if (presented.value.actorRef.grantId !== session.actorRef.grantId) {
    unauthorized(res, deps.origin, declarationIdValue, 'this MCP session was not minted under the presented bearer token');
    return;
  }

  // S14.2: a session established for one repository must not reach another
  // just because the same `Mcp-Session-Id` is replayed against a different
  // path — this is a per-call authorization refusal (a `ToolResult`, same
  // shape `dispatch()` itself returns for a missing capability), not a
  // transport-level `401`: the credential and the session are both good,
  // they are just being pointed at a resource neither was established for.
  if (session.repositoryBinding !== declarationIdValue) {
    const result = authorizationResult(`this session is bound to '${session.repositoryBinding}', not '${declarationIdValue}'`, []);
    sendNoStoreJson(res, 403, jsonRpcResult(rpcId, { content: [{ type: 'text', text: JSON.stringify(result) }], isError: isError(result.kind) }));
    return;
  }

  if (isNotification) {
    sendAccepted(res);
    return;
  }

  if (method === 'tools/list') {
    const declaration = await deps.declarations.get(declarationIdValue);
    const tools = deps.dispatchPipeline.visibleTools(session, declaration);
    sendNoStoreJson(
      res,
      200,
      jsonRpcResult(rpcId, {
        tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
      }),
    );
    return;
  }

  if (method === 'tools/call') {
    const params = body.params as Record<string, unknown> | undefined;
    const toolName = params?.name;
    if (typeof toolName !== 'string') {
      sendNoStoreJson(res, 400, jsonRpcError(rpcId, JSONRPC_INVALID_PARAMS, 'params.name is required'));
      return;
    }
    const controller = new AbortController();
    const result = await deps.dispatchPipeline.dispatch({
      toolName: toolName as never,
      input: (params?.arguments ?? {}) as never,
      session,
      declarationId: declarationIdValue,
      scheduledJobId: null,
      context: 'normal',
      signal: controller.signal,
    });
    sendNoStoreJson(
      res,
      toolResultStatus(result.kind),
      jsonRpcResult(rpcId, {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        // Invariant E2: a refusal the caller can correct (validation,
        // precondition, conflict, authorization) is an answer, not a tool
        // fault, so `!result.ok` over-reports it to every MCP client.
        isError: isError(result.kind),
      }),
    );
    return;
  }

  sendNoStoreJson(res, 404, jsonRpcError(rpcId, JSONRPC_METHOD_NOT_FOUND, `unknown method '${method}'`));
}

/**
 * `20-contract.md` § L5 — surfaces (resolves U5). Returns `true` once a
 * route under this file's namespace has been handled — success or a named
 * failure — `false` only when the path matches nothing here, so the caller
 * falls through to its own 404.
 */
export async function handleMcpRoute(deps: McpRoutesDependencies, req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  if (await handleWellKnown(deps, req, res, url)) return true;

  if (url.pathname === '/oauth/register') {
    await handleRegister(deps, req, res);
    return true;
  }
  if (url.pathname === '/oauth/authorize') {
    await handleAuthorize(deps, req, res, url);
    return true;
  }
  if (url.pathname === '/oauth/token') {
    await handleToken(deps, req, res);
    return true;
  }
  if (url.pathname === '/oauth/revoke') {
    await handleRevoke(deps, req, res);
    return true;
  }

  const mcpMatch = /^\/mcp\/([^/]+)$/.exec(url.pathname);
  if (mcpMatch) {
    await handleMcpTransport(deps, req, res, decodeURIComponent(mcpMatch[1]!));
    return true;
  }

  return false;
}
