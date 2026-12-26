import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createServer as createNetServer, type AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { systemClock, type Clock } from '../clock/clock.ts';
import { createAudit } from '../audit/audit.ts';
import { createStructuredStore } from '../store/structured-store.ts';
import { withVolumeAsync } from '../store/volume-fixture.ts';
import { createOperatorIdentity, TOTP_SEALING_KEY_FILENAME, writeProvisioningSecret, type OperatorIdentity } from '../operator-identity/operator-identity.ts';
import { base32Decode, currentTotpCode } from '../operator-identity/totp.ts';
import { createAuthorization } from '../authorization/authorization.ts';
import { createDeclarations, type Declarations } from '../declarations/declarations.ts';
import { createDispatchPipeline } from '../dispatch/dispatch-pipeline.ts';
import { inertJournal } from '../journal/testing/inert-journal.ts';
import { createModuleAdapter } from '../module-adapter/module-adapter.ts';
import { fixtureTool, httpTarget } from '../contract/fixtures.ts';
import { isError, success, type ResultKind, type ToolResult } from '../result/envelope.ts';
import { createStubCloneStore } from '../clone/testing/stub-clone-store.ts';
import { createSurfacesServer, NO_CONSOLE_FINGERPRINT } from './http-server.ts';
import { closeMcpStreams, createMcpRoutesState, MAX_STREAMS_PER_GRANT, type McpRoutesState } from './mcp-routes.ts';
import { pkce, registerClient, exchangeCodeForTokens } from './testing/oauth-test-flow.ts';
import type { GitSha, RemoteHost, Sha256Hex } from '../shared/brands.ts';
import type { ContractCapabilitySet, DeploymentCeiling } from '../contract/capabilities.ts';
import type { HttpAdapter } from '../http/http-adapter.ts';
import type { JsonValue } from '../contract/json.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { OAuthProtectedResourceMetadataSchema, type OAuthClientInformationMixed, type OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createProxyServer } from '../mcp-proxy/proxy.ts';
import { login } from '../mcp-proxy/sign-in.ts';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';

/**
 * `scrubJson` is a required `DispatchPipelineDependencies` member (post-S36
 * reconciliation). These routes never carry a resolved secret, so an identity
 * scrub is correct here — stated, rather than inherited from an optional
 * dependency's silent fallback.
 */
const NO_SECRETS_TO_SCRUB = { scrubJson: (value: JsonValue): JsonValue => value };

const COMMIT_SHA = '0'.repeat(40) as GitSha;
const CONTRACT_FINGERPRINT = '1'.repeat(64) as Sha256Hex;
const PROVISIONING_SECRET = 'bootstrap-secret-value';
const SUBJECT = 'operator';
const PASSWORD = 'correct horse battery staple';
const GITHUB_ALLOWLIST = ['github.com'] as unknown as readonly RemoteHost[];
const CEILING = new Set(['repo.read', 'git.raw']) as unknown as ContractCapabilitySet;

const READ_TOOL = fixtureTool({ name: 'repo_status', capabilities: ['repo.read'], scopes: ['read'], executionClass: 'read', target: httpTarget('t.read') });
const RAW_TOOL = fixtureTool({ name: 'git_raw', capabilities: ['git.raw'], scopes: ['raw'], executionClass: 'read', target: httpTarget('t.raw') });

/** What the stubbed tool answers with. A test sets it before a call; the default is a success. */
let stubbedResult: ToolResult<JsonValue> = success('ok', {}, { operationId: null, declarationId: null, generation: null, durationMs: 0 });

const STUB_HTTP_ADAPTER: Pick<HttpAdapter, 'invoke'> = {
  async invoke() {
    return stubbedResult;
  },
};

interface ServerHandle {
  readonly baseUrl: string;
  readonly declarations: Declarations;
  readonly mcpState: McpRoutesState;
}

async function buildIdentity(volume: string): Promise<OperatorIdentity> {
  const credentialMount = path.join(volume, '_credential-mount');
  mkdirSync(credentialMount, { recursive: true });
  writeFileSync(path.join(credentialMount, TOTP_SEALING_KEY_FILENAME), randomBytes(32));

  const store = createStructuredStore({ volumeRoot: volume, clock: systemClock });
  await store.open();
  await store.migrate();
  await store.close();

  const audit = createAudit({ volumeRoot: volume, clock: systemClock });
  return createOperatorIdentity({ volumeRoot: volume, credentialMountRoot: credentialMount, clock: systemClock, audit });
}

async function freePort(): Promise<number> {
  const probe = createNetServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

async function withServer<T>(volume: string, fn: (handle: ServerHandle) => Promise<T>, options: { originIsBaseUrl?: boolean; authorizationClock?: Clock } = {}): Promise<T> {
  const port = options.originIsBaseUrl ? await freePort() : 0;
  const identity = await buildIdentity(volume);
  writeProvisioningSecret(volume, PROVISIONING_SECRET);

  const declarations = createDeclarations({
    volumeRoot: volume,
    clock: systemClock,
    remoteHostAllowlist: GITHUB_ALLOWLIST,
    ceiling: CEILING as unknown as DeploymentCeiling,
    cloneAdoptionCheck: () => ({ observedRemote: async () => ({ cloneExists: false }), isSafeToAdopt: async () => ({ safe: true }) }),
  });
  const authorization = createAuthorization({
    volumeRoot: volume,
    clock: options.authorizationClock ?? systemClock,
    contractCapabilitySet: CEILING,
    ceiling: CEILING as unknown as DeploymentCeiling,
    declarations,
    audit: createAudit({ volumeRoot: volume, clock: systemClock }),
  });
  const dispatchPipeline = createDispatchPipeline({
    journal: inertJournal(),
    exec: NO_SECRETS_TO_SCRUB,
    registry: { fingerprint: 'a'.repeat(64) as never, compiledAt: systemClock.now(), entries: [READ_TOOL, RAW_TOOL], contractCapabilitySet: CEILING as unknown as never },
    ceiling: CEILING as unknown as DeploymentCeiling,
    moduleAdapter: createModuleAdapter(),
    httpAdapter: STUB_HTTP_ADAPTER,
    declarations,
    cloneStore: createStubCloneStore(),
    locks: { pinActiveOperation: () => ({ release() {} }), acquireMutation: async () => ({ ok: true, value: { release() {} } }) } as never,
    audit: createAudit({ volumeRoot: volume, clock: systemClock }),
    clock: systemClock,
  });

  const mcpState = createMcpRoutesState();
  const server = createSurfacesServer({
    commitSha: COMMIT_SHA,
    contractFingerprint: CONTRACT_FINGERPRINT,
    consoleFingerprint: NO_CONSOLE_FINGERPRINT,
    ready: () => true,
    provisioningPending: async () => (await identity.provisioningState()) === 'pending',
    auditChain: async () => ({ verifiedThrough: null, headHash: null, mirroredHeadHash: null, retainedAnchors: [], chainBreak: null }),
    authorization,
    audit: createAudit({ volumeRoot: volume, clock: systemClock }),
    identity,
    sessionAbsoluteSeconds: 43_200,
    declarations,
    cloneStore: createStubCloneStore(),
    dispatchPipeline,
    contractCapabilitySet: CEILING,
    ceiling: CEILING as never,
    origin: options.originIsBaseUrl ? `http://127.0.0.1:${port}` : 'http://localhost',
    mcpState,
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  try {
    return await fn({ baseUrl: `http://127.0.0.1:${address.port}`, declarations, mcpState });
  } finally {
    closeMcpStreams(mcpState);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function cookieValue(setCookieHeaders: string[], name: string): string | null {
  for (const header of setCookieHeaders) {
    if (header.startsWith(`${name}=`)) return header.split(';')[0]!.slice(name.length + 1);
  }
  return null;
}

async function operatorCookie(baseUrl: string): Promise<string> {
  const enrolResponse = await fetch(`${baseUrl}/auth/enrol`, {
    method: 'POST',
    headers: { Origin: baseUrl },
    body: JSON.stringify({ provisioningSecret: PROVISIONING_SECRET, subject: SUBJECT, password: PASSWORD }),
  });
  assert.equal(enrolResponse.status, 200);
  const enrolBody = (await enrolResponse.json()) as { totpSecret: string };
  const code = currentTotpCode(base32Decode(enrolBody.totpSecret), Date.parse(systemClock.now()) / 1000);

  const loginResponse = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { Origin: baseUrl },
    body: JSON.stringify({ subject: SUBJECT, password: PASSWORD, totpCode: code }),
  });
  assert.equal(loginResponse.status, 200);
  const setCookies = loginResponse.headers.getSetCookie();
  const session = cookieValue(setCookies, 'szg_session');
  const csrf = cookieValue(setCookies, 'szg_csrf');
  return `szg_session=${session}; szg_csrf=${csrf}`;
}

const CLIENT_REDIRECT_URI = 'https://client.invalid/callback';

/**
 * Drives the `/oauth/authorize` `GET` → operator-approval `POST` half of the
 * S14.7 flow and returns the resulting authorization code, or `null` plus
 * the response that refused it — every mechanical step a real client and
 * operator perform, over real HTTP, against the real routes.
 */
async function obtainAuthorizationCode(
  baseUrl: string,
  clientId: string,
  declarationId: string,
  scopes: readonly string[],
  redirectUri: string = CLIENT_REDIRECT_URI,
  operatorSession?: string,
): Promise<{ code: string | null; verifier: string; getStatus: number; getBody: string; approveStatus?: number }> {
  const { verifier, challenge } = pkce();
  const authorizeUrl = new URL(`${baseUrl}/oauth/authorize`);
  authorizeUrl.searchParams.set('client_id', clientId);
  authorizeUrl.searchParams.set('redirect_uri', redirectUri);
  authorizeUrl.searchParams.set('response_type', 'code');
  authorizeUrl.searchParams.set('code_challenge', challenge);
  authorizeUrl.searchParams.set('code_challenge_method', 'S256');
  authorizeUrl.searchParams.set('resource', `/mcp/${declarationId}`);
  authorizeUrl.searchParams.set('scope', scopes.join(' '));

  const cookie = operatorSession ?? (await operatorCookie(baseUrl));
  const csrfToken = /szg_csrf=([^;]+)/.exec(cookie)?.[1];
  assert.ok(csrfToken, 'operatorCookie must carry the double-submit CSRF cookie');
  const getResponse = await fetch(authorizeUrl, { headers: { Cookie: cookie } });
  const html = await getResponse.text();
  if (getResponse.status !== 200) {
    return { code: null, verifier, getStatus: getResponse.status, getBody: html };
  }
  const requestId = /name="request_id" value="([^"]+)"/.exec(html)?.[1];
  assert.ok(requestId, 'the approval form must carry a request_id');

  const approveResponse = await fetch(`${baseUrl}/oauth/authorize`, {
    method: 'POST',
    redirect: 'manual',
    headers: { Cookie: cookie, Origin: baseUrl, 'X-CSRF-Token': csrfToken!, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ request_id: requestId!, action: 'approve' }),
  });
  if (approveResponse.status !== 302) {
    return { code: null, verifier, getStatus: getResponse.status, getBody: html, approveStatus: approveResponse.status };
  }
  const location = new URL(approveResponse.headers.get('Location')!);
  return { code: location.searchParams.get('code'), verifier, getStatus: getResponse.status, getBody: html, approveStatus: approveResponse.status };
}

/**
 * Drives the full S14.7 flow — dynamic client registration, PKCE
 * authorization, the code-for-token exchange — and returns the tokens a
 * real MCP client would end up holding. Every mechanical step an actual
 * client performs, over real HTTP, against the real routes.
 */
async function fullOAuthFlow(baseUrl: string, declarationId: string, scopes: readonly string[], operatorSession?: string): Promise<{ accessToken: string; refreshToken: string; clientId: string }> {
  const client = await registerClient(baseUrl);
  const { code, verifier } = await obtainAuthorizationCode(baseUrl, client.client_id, declarationId, scopes, CLIENT_REDIRECT_URI, operatorSession);
  assert.ok(code, 'the redirect must carry an authorization code');
  const { status, body } = await exchangeCodeForTokens(baseUrl, client.client_id, code!, verifier);
  assert.equal(status, 200, body);
  const tokens = JSON.parse(body) as { access_token: string; refresh_token: string };
  return { accessToken: tokens.access_token, refreshToken: tokens.refresh_token, clientId: client.client_id };
}

async function mcpInitialize(baseUrl: string, declarationId: string, accessToken: string): Promise<{ status: number; sessionId: string | null; wwwAuthenticate: string | null; body: Record<string, unknown> }> {
  const response = await fetch(`${baseUrl}/mcp/${declarationId}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
  });
  return {
    status: response.status,
    sessionId: response.headers.get('Mcp-Session-Id'),
    wwwAuthenticate: response.headers.get('WWW-Authenticate'),
    body: (await response.json()) as Record<string, unknown>,
  };
}

async function mcpCall(baseUrl: string, declarationId: string, sessionId: string, accessToken: string, method: string, params: unknown = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${baseUrl}/mcp/${declarationId}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Mcp-Session-Id': sessionId, 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method, params }),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function mcpNotify(baseUrl: string, declarationId: string, sessionId: string, accessToken: string, method: string, params: unknown = {}): Promise<{ status: number; bodyText: string }> {
  const response = await fetch(`${baseUrl}/mcp/${declarationId}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Mcp-Session-Id': sessionId, 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', method, params }),
  });
  return { status: response.status, bodyText: await response.text() };
}

async function declareRepo(declarations: Declarations, id: string, capabilityGrant: readonly string[]): Promise<void> {
  const declared = await declarations.declare(
    {
      id: id as never,
      cloneUrl: `https://github.com/acme/${id}.git` as never,
      host: 'generic',
      credentialRef: 'unused' as never,
      capabilityGrant: capabilityGrant as never,
      writablePathPrefixes: [],
      pinned: false,
      fileWatcher: null,
      identity: { gitUserName: 'fixture', gitUserEmail: 'fixture@example.com' },
    },
    { kind: 'operator', subject: 'ben' as never, clientId: null, grantId: null },
  );
  assert.equal(declared.ok, true, declared.ok ? '' : declared.error.summary);
}

test('S14.1 — a bearer token whose grant is for a different resource is refused 401 with a WWW-Authenticate resource-metadata challenge, not an envelope', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-a', ['repo.read']);
      await declareRepo(declarations, 'repo-b', ['repo.read']);
      const { accessToken } = await fullOAuthFlow(baseUrl, 'repo-a', ['read']);

      const wrong = await mcpInitialize(baseUrl, 'repo-b', accessToken);
      assert.equal(wrong.status, 401);
      assert.ok(wrong.wwwAuthenticate, 'a 401 on the MCP transport must carry a WWW-Authenticate challenge');
      assert.match(wrong.wwwAuthenticate!, /resource_metadata="[^"]*\/\.well-known\/oauth-protected-resource\/mcp\/repo-b"/);
      assert.equal('kind' in wrong.body, false, 'a 401 here is a transport-level challenge, never a ToolResult envelope');

      const right = await mcpInitialize(baseUrl, 'repo-a', accessToken);
      assert.equal(right.status, 200);
      assert.ok(right.sessionId);
    });
  });
});

test('a POST carrying no Mcp-Session-Id is refused 400 under a good bearer and 401 without one, so a client probing before initialize can fall back', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations, mcpState }) => {
      await declareRepo(declarations, 'repo-probe', ['repo.read']);
      await declareRepo(declarations, 'repo-elsewhere', ['repo.read']);
      const operator = await operatorCookie(baseUrl);
      const own = await fullOAuthFlow(baseUrl, 'repo-probe', ['read'], operator);
      const foreign = await fullOAuthFlow(baseUrl, 'repo-elsewhere', ['read'], operator);

      const post = (headers: Record<string, string>, message: Record<string, unknown>) =>
        fetch(`${baseUrl}/mcp/repo-probe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ jsonrpc: '2.0', ...message }),
        });
      const messages: Array<[string, Record<string, unknown>]> = [
        ['server/discover', { id: 7, method: 'server/discover' }],
        ['tools/list', { id: 8, method: 'tools/list' }],
        ['tools/call', { id: 9, method: 'tools/call', params: { name: 'repo_status', arguments: {} } }],
        ['a notification', { method: 'notifications/initialized' }],
      ];

      for (const [label, message] of messages) {
        const response = await post({ Authorization: `Bearer ${own.accessToken}` }, message);
        assert.equal(response.status, 400, label);
        assert.equal(response.headers.get('WWW-Authenticate'), null, `${label}: the credential is good, so there is no challenge`);
        assert.equal(response.headers.get('Mcp-Session-Id'), null, `${label}: no session is minted`);
        const body = (await response.json()) as { id: unknown; result?: unknown; error: { code: number; message: string } };
        assert.equal(body.id, message.id ?? null, label);
        assert.equal(body.result, undefined, label);
        assert.equal(body.error.code, -32000, label);
        assert.match(body.error.message, /Mcp-Session-Id/, label);
      }

      const refusals: Array<[string, Record<string, string>]> = [
        ['no bearer', {}],
        ['a garbage bearer', { Authorization: 'Bearer not-a-token' }],
        ["another resource's bearer", { Authorization: `Bearer ${foreign.accessToken}` }],
      ];
      for (const [who, headers] of refusals) {
        for (const [label, message] of messages) {
          const response = await post(headers, message);
          assert.equal(response.status, 401, `${who}, ${label}`);
          assert.match(response.headers.get('WWW-Authenticate') ?? '', /resource_metadata=/, `${who}, ${label}`);
        }
      }

      // A session id that names nothing is still a lost session, not a missing one.
      const unknown = await post({ Authorization: `Bearer ${own.accessToken}`, 'Mcp-Session-Id': 'not-a-session' }, { id: 10, method: 'tools/list' });
      assert.equal(unknown.status, 401);
      assert.equal(mcpState.sessions.size, 0, 'nothing above established a session');
    });
  });
});

test('S14.2 — a session bound to repository A calling with repository B\'s id in the path returns authorization, not a transport error', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-a2', ['repo.read']);
      await declareRepo(declarations, 'repo-b2', ['repo.read']);
      const { accessToken } = await fullOAuthFlow(baseUrl, 'repo-a2', ['read']);
      const init = await mcpInitialize(baseUrl, 'repo-a2', accessToken);
      assert.equal(init.status, 200);

      const crossed = await mcpCall(baseUrl, 'repo-b2', init.sessionId!, accessToken, 'tools/list');
      assert.equal(crossed.status, 403);
      const result = (crossed.body.result as { content: { text: string }[] }).content[0]!.text;
      assert.equal((JSON.parse(result) as { kind: string }).kind, 'authorization');
    });
  });
});

test("S14.3 — tools/list omits a tool the declaration lacks a capability for, and a by-name call for it returns authorization and reaches no handler", async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-c', ['repo.read']); // no git.raw
      const { accessToken } = await fullOAuthFlow(baseUrl, 'repo-c', ['read', 'raw']);
      const init = await mcpInitialize(baseUrl, 'repo-c', accessToken);
      assert.equal(init.status, 200);

      const list = await mcpCall(baseUrl, 'repo-c', init.sessionId!, accessToken, 'tools/list');
      assert.equal(list.status, 200);
      const tools = (list.body.result as { tools: { name: string }[] }).tools.map((t) => t.name);
      assert.ok(tools.includes('repo_status'));
      assert.ok(!tools.includes('git_raw'), 'a tool requiring a capability the declaration lacks must be absent, not merely refused');

      const call = await mcpCall(baseUrl, 'repo-c', init.sessionId!, accessToken, 'tools/call', { name: 'git_raw', arguments: {} });
      assert.equal(call.status, 403);
      const result = (call.body.result as { content: { text: string }[] }).content[0]!.text;
      assert.equal((JSON.parse(result) as { kind: string }).kind, 'authorization');
    });
  });
});

test('a POST on a live session is refused 401 unless it carries a live bearer of the grant that minted the session', async () => {
  await withVolumeAsync(async (volume) => {
    let skewMs = 0;
    const clock: Clock = { now: () => new Date(Date.now() + skewMs).toISOString() as ReturnType<Clock['now']>, monotonicMs: () => systemClock.monotonicMs() };
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-bearer', ['repo.read']);
      await declareRepo(declarations, 'repo-elsewhere', ['repo.read']);
      // Two clients the operator approved separately: two grants on the one resource.
      const operator = await operatorCookie(baseUrl);
      const own = await fullOAuthFlow(baseUrl, 'repo-bearer', ['read'], operator);
      const other = await fullOAuthFlow(baseUrl, 'repo-bearer', ['read'], operator);
      const elsewhere = await fullOAuthFlow(baseUrl, 'repo-elsewhere', ['read'], operator);
      const init = await mcpInitialize(baseUrl, 'repo-bearer', own.accessToken);
      assert.equal(init.status, 200);

      const post = async (authorization: string | null, message: Record<string, unknown>) => {
        const response = await fetch(`${baseUrl}/mcp/repo-bearer`, {
          method: 'POST',
          headers: { ...(authorization === null ? {} : { Authorization: authorization }), 'Mcp-Session-Id': init.sessionId!, 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', ...message }),
        });
        return { status: response.status, wwwAuthenticate: response.headers.get('WWW-Authenticate') };
      };
      const messages: Array<[string, Record<string, unknown>]> = [
        ['tools/list', { id: 2, method: 'tools/list' }],
        ['tools/call', { id: 3, method: 'tools/call', params: { name: 'repo_status', arguments: {} } }],
        ['a notification', { method: 'notifications/initialized' }],
      ];
      const assertRefused = async (label: string, authorization: string | null) => {
        for (const [what, message] of messages) {
          const refused = await post(authorization, message);
          assert.equal(refused.status, 401, `${label}: ${what}`);
          assert.match(refused.wwwAuthenticate ?? '', /resource_metadata=/, `${label}: ${what} carries the challenge`);
        }
      };

      await assertRefused('no bearer', null);
      await assertRefused('not a bearer scheme', `Basic ${own.accessToken}`);
      await assertRefused('a garbage bearer', 'Bearer not-a-token');
      await assertRefused('a refresh token', `Bearer ${own.refreshToken}`);
      await assertRefused("another grant's bearer", `Bearer ${other.accessToken}`);
      await assertRefused("another resource's bearer", `Bearer ${elsewhere.accessToken}`);

      assert.equal((await post(`Bearer ${own.accessToken}`, { id: 4, method: 'tools/list' })).status, 200, 'the refusals left the session usable by its own grant');

      skewMs = 366 * 24 * 60 * 60 * 1000;
      await assertRefused('an expired bearer', `Bearer ${own.accessToken}`);
      skewMs = 0;

      const refreshResponse = await fetch(`${baseUrl}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: own.refreshToken }),
      });
      assert.equal(refreshResponse.status, 200);
      const refreshed = (await refreshResponse.json()) as { access_token: string };
      assert.equal((await post(`Bearer ${refreshed.access_token}`, { id: 5, method: 'tools/list' })).status, 200, 'a refreshed token of the same grant keeps the session');

      const revoked = await fetch(`${baseUrl}/oauth/revoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: refreshed.access_token }),
      });
      assert.equal(revoked.status, 200);
      await assertRefused('a revoked bearer', `Bearer ${refreshed.access_token}`);
    }, { authorizationClock: clock });
  });
});

test('a POST whose bearer cannot be checked because the store is busy is 503, not a refusal of the credential', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-busy', ['repo.read']);
      const { accessToken } = await fullOAuthFlow(baseUrl, 'repo-busy', ['read']);
      const init = await mcpInitialize(baseUrl, 'repo-busy', accessToken);
      assert.equal(init.status, 200);

      // Another writer holds the lock: reads still answer, the bearer check's write cannot.
      const writer = new DatabaseSync(path.join(volume, 'store.sqlite'));
      try {
        writer.exec('BEGIN IMMEDIATE');
        const busy = await mcpCall(baseUrl, 'repo-busy', init.sessionId!, accessToken, 'tools/list');
        assert.equal(busy.status, 503);
      } finally {
        writer.close();
      }

      const after = await mcpCall(baseUrl, 'repo-busy', init.sessionId!, accessToken, 'tools/list');
      assert.equal(after.status, 200);
    });
  });
});

test('#177 — a JSON-RPC notification (no id), notably notifications/initialized, gets no response body and does not abort the session', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-notify', ['repo.read']);
      const { accessToken } = await fullOAuthFlow(baseUrl, 'repo-notify', ['read']);
      const init = await mcpInitialize(baseUrl, 'repo-notify', accessToken);
      assert.equal(init.status, 200);

      const notified = await mcpNotify(baseUrl, 'repo-notify', init.sessionId!, accessToken, 'notifications/initialized');
      assert.equal(notified.status, 202, 'a notification must never be answered with a JSON-RPC error');
      assert.equal(notified.bodyText, '', 'a notification response carries no body');

      // The accept sits below the session checks: a notification is not a way
      // around them, and an id-less `initialize` mints no session.
      const unsessioned = await mcpNotify(baseUrl, 'repo-notify', 'not-a-session', accessToken, 'notifications/initialized');
      assert.equal(unsessioned.status, 401, 'a notification on no live session is refused like any other method');
      const idlessInit = await mcpNotify(baseUrl, 'repo-notify', init.sessionId!, accessToken, 'initialize');
      assert.equal(idlessInit.status, 202, 'an id-less initialize is accepted and dropped, not answered');
      assert.equal(idlessInit.bodyText, '');

      const list = await mcpCall(baseUrl, 'repo-notify', init.sessionId!, accessToken, 'tools/list');
      assert.equal(list.status, 200, 'the session must still be usable after the notification');
      const tools = (list.body.result as { tools: { name: string }[] }).tools.map((t) => t.name);
      assert.ok(tools.includes('repo_status'));
    });
  });
});

test('S14.4 / S14.5 — narrowing a live declaration reaches the session on its next call; widening does not, until re-established', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-d', ['repo.read']); // no git.raw from the start
      const { accessToken } = await fullOAuthFlow(baseUrl, 'repo-d', ['read', 'raw']);
      const init = await mcpInitialize(baseUrl, 'repo-d', accessToken);
      assert.equal(init.status, 200);

      // Widen the declaration after the session was already established.
      const widened = await declarations.amend('repo-d' as never, { cloneUrl: null, credentialRef: null, capabilityGrant: ['repo.read', 'git.raw'], writablePathPrefixes: null, pinned: null, fileWatcher: undefined, identity: null }, { kind: 'operator', subject: 'ben' as never, clientId: null, grantId: null });
      assert.equal(widened.ok, true);

      const stillNarrow = await mcpCall(baseUrl, 'repo-d', init.sessionId!, accessToken, 'tools/call', { name: 'git_raw', arguments: {} });
      assert.equal(stillNarrow.status, 403, 'S14.5: the frozen session never had git.raw to begin with, and widening the declaration must not hand it one');

      // Now narrow repo.read away too.
      const narrowed = await declarations.amend('repo-d' as never, { cloneUrl: null, credentialRef: null, capabilityGrant: [], writablePathPrefixes: null, pinned: null, fileWatcher: undefined, identity: null }, { kind: 'operator', subject: 'ben' as never, clientId: null, grantId: null });
      assert.equal(narrowed.ok, true);

      const nowRefused = await mcpCall(baseUrl, 'repo-d', init.sessionId!, accessToken, 'tools/call', { name: 'repo_status', arguments: {} });
      assert.equal(nowRefused.status, 403, 'S14.4: a narrowing declaration reaches the live session on its next call');
    });
  });
});

test('S14.6 — revoking the grant outright closes the session, and the next call answers 401 with the challenge', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-e', ['repo.read']);
      const authorization = createAuthorization({
        volumeRoot: volume,
        clock: systemClock,
        contractCapabilitySet: CEILING,
        ceiling: CEILING as unknown as DeploymentCeiling,
        declarations,
        audit: createAudit({ volumeRoot: volume, clock: systemClock }),
      });
      const { accessToken } = await fullOAuthFlow(baseUrl, 'repo-e', ['read']);
      const init = await mcpInitialize(baseUrl, 'repo-e', accessToken);
      assert.equal(init.status, 200);

      const grants = await authorization.listGrants('mcp');
      const grant = grants.find((g) => g.grant.declarationId === 'repo-e');
      assert.ok(grant);
      await authorization.revokeGrant(grant!.grant.grantId, { kind: 'operator', subject: 'ben' as never, clientId: null, grantId: null });

      const afterRevoke = await mcpCall(baseUrl, 'repo-e', init.sessionId!, accessToken, 'tools/list');
      assert.equal(afterRevoke.status, 401);
      assert.ok(afterRevoke.status === 401);
    });
  });
});

test('S14.7 — dynamic client registration, PKCE, and a real refresh-token exchange all work end to end over HTTP', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-f', ['repo.read']);
      const { accessToken, refreshToken } = await fullOAuthFlow(baseUrl, 'repo-f', ['read']);
      assert.ok(accessToken);

      const init = await mcpInitialize(baseUrl, 'repo-f', accessToken);
      assert.equal(init.status, 200);

      const refreshResponse = await fetch(`${baseUrl}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
      });
      assert.equal(refreshResponse.status, 200);
      const refreshed = (await refreshResponse.json()) as { access_token: string };
      assert.notEqual(refreshed.access_token, accessToken);

      const initWithNewToken = await mcpInitialize(baseUrl, 'repo-f', refreshed.access_token);
      assert.equal(initWithNewToken.status, 200);
    });
  });
});

test('S14 — /oauth/authorize refuses a redirect_uri the client never registered', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-redirect', ['repo.read']);
      const client = await registerClient(baseUrl, [CLIENT_REDIRECT_URI]);

      const attempt = await obtainAuthorizationCode(baseUrl, client.client_id, 'repo-redirect', ['read'], 'https://attacker.invalid/steal');
      assert.equal(attempt.getStatus, 400, attempt.getBody);
      assert.equal(attempt.code, null);
    });
  });
});

test('S14 — POST /oauth/authorize without a matching CSRF token is refused, not approved', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-csrf', ['repo.read']);
      const client = await registerClient(baseUrl);
      const { challenge } = pkce();
      const authorizeUrl = new URL(`${baseUrl}/oauth/authorize`);
      authorizeUrl.searchParams.set('client_id', client.client_id);
      authorizeUrl.searchParams.set('redirect_uri', CLIENT_REDIRECT_URI);
      authorizeUrl.searchParams.set('response_type', 'code');
      authorizeUrl.searchParams.set('code_challenge', challenge);
      authorizeUrl.searchParams.set('code_challenge_method', 'S256');
      authorizeUrl.searchParams.set('resource', '/mcp/repo-csrf');
      authorizeUrl.searchParams.set('scope', 'read');

      const cookie = await operatorCookie(baseUrl);
      const getResponse = await fetch(authorizeUrl, { headers: { Cookie: cookie } });
      const html = await getResponse.text();
      assert.equal(getResponse.status, 200, html);
      const requestId = /name="request_id" value="([^"]+)"/.exec(html)?.[1];
      assert.ok(requestId);

      // Same session cookie as a real operator, but no Origin header and no
      // X-CSRF-Token — exactly what a cross-origin forged form POST sends.
      const forged = await fetch(`${baseUrl}/oauth/authorize`, {
        method: 'POST',
        redirect: 'manual',
        headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ request_id: requestId!, action: 'approve' }),
      });
      assert.equal(forged.status, 403);
    });
  });
});

test('S14 — token exchange for a declaration removed between authorize and exchange fails invalid_grant, not 200', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-vanish', ['repo.read']);
      const client = await registerClient(baseUrl);
      const { code, verifier } = await obtainAuthorizationCode(baseUrl, client.client_id, 'repo-vanish', ['read']);
      assert.ok(code, 'the redirect must carry an authorization code');

      const actor = { kind: 'operator', subject: 'ben' as never, clientId: null, grantId: null } as const;
      const orphaned = await declarations.orphan('repo-vanish' as never, actor);
      assert.equal(orphaned.ok, true, orphaned.ok ? '' : orphaned.error.summary);
      const removed = await declarations.remove('repo-vanish' as never, actor);
      assert.equal(removed.ok, true, removed.ok ? '' : removed.error.summary);

      const { status, body } = await exchangeCodeForTokens(baseUrl, client.client_id, code!, verifier);
      assert.equal(status, 400, body);
      const parsed = JSON.parse(body) as { error: string };
      assert.equal(parsed.error, 'invalid_grant');
    });
  });
});

test('S14.9 — the stdio proxy imports no store, lock, or clone module — the property is structural, not observed at runtime', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../mcp-proxy/proxy.ts', import.meta.url), 'utf8');
  for (const forbidden of ["from '../store/", "from '../locks/", "from '../clone/"]) {
    assert.ok(!source.includes(forbidden), `proxy.ts must not import ${forbidden} — it is a transport shim, not a participant in the volume`);
  }
});

test('S14.9 — running proxy.ts directly (as an MCP client config would) actually enters runProxy(), on this platform', async () => {
  // Regression for the naive `file://${argv[1].replace(...)}` comparison,
  // which never matched `import.meta.url`'s real form on Windows and made
  // `isMain` always false there — the process would exit 0 having done
  // nothing. Spawned as a real subprocess (not imported) because `isMain`
  // is evaluated at module load against `process.argv`, which only a real
  // process invocation exercises.
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const proxyPath = fileURLToPath(new URL('../mcp-proxy/proxy.ts', import.meta.url));
  const result = spawnSync(process.execPath, [proxyPath], {
    env: { ...process.env, SZG_ORIGIN: '', SZG_DECLARATION_ID: '', SZG_BEARER_TOKEN: '' },
    encoding: 'utf8',
  });
  // If `isMain` never fires, the process exits 0 with no output at all —
  // the failure mode this test exists to catch. If it fires, missing env
  // vars make `resolveProxyOptionsFromEnv` throw, which the top-level
  // `.catch` reports on stderr with exit code 1.
  assert.equal(result.status, 1, `expected proxy.ts to run its entry point and exit 1 on missing env, got status=${result.status}, stderr=${result.stderr}`);
  assert.match(result.stderr, /SZG_ORIGIN and SZG_DECLARATION_ID must both be set/);
});

const EVERY_RESULT_KIND: readonly ResultKind[] = ['success', 'validation', 'precondition', 'conflict', 'authorization', 'upstream', 'timeout', 'infrastructure'];

test('S46.7 — isError is true only for upstream, timeout and infrastructure, and a test covers every ResultKind', async () => {
  assert.deepEqual(
    EVERY_RESULT_KIND.filter((kind) => isError(kind)),
    ['upstream', 'timeout', 'infrastructure'],
    'the helper itself is the contract (invariant E2)',
  );
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-e2', ['repo.read']);
      const { accessToken } = await fullOAuthFlow(baseUrl, 'repo-e2', ['read']);
      const init = await mcpInitialize(baseUrl, 'repo-e2', accessToken);
      assert.equal(init.status, 200);
      try {
        for (const kind of EVERY_RESULT_KIND) {
          stubbedResult =
            kind === 'success'
              ? success('ok', {}, { operationId: null, declarationId: null, generation: null, durationMs: 0 })
              : { ok: false, kind, summary: `a ${kind} result` };
          const call = await mcpCall(baseUrl, 'repo-e2', init.sessionId!, accessToken, 'tools/call', { name: 'repo_status', arguments: {} });
          const result = call.body.result as { isError: boolean; content: { text: string }[] };
          assert.equal((JSON.parse(result.content[0]!.text) as { kind: string }).kind, kind, `the stub delivered a '${kind}' result`);
          assert.equal(result.isError, isError(kind), `isError for '${kind}'`);
        }
      } finally {
        stubbedResult = success('ok', {}, { operationId: null, declarationId: null, generation: null, durationMs: 0 });
      }
    });
  });
});

test('S46.7 — the cross-repository refusal is an authorization result, so it is not an isError tool fault', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-a7', ['repo.read']);
      await declareRepo(declarations, 'repo-b7', ['repo.read']);
      const { accessToken } = await fullOAuthFlow(baseUrl, 'repo-a7', ['read']);
      const init = await mcpInitialize(baseUrl, 'repo-a7', accessToken);
      assert.equal(init.status, 200);

      const crossed = await mcpCall(baseUrl, 'repo-b7', init.sessionId!, accessToken, 'tools/call', { name: 'repo_status', arguments: {} });
      assert.equal(crossed.status, 403);
      const result = crossed.body.result as { isError: boolean; content: { text: string }[] };
      assert.equal((JSON.parse(result.content[0]!.text) as { kind: string }).kind, 'authorization');
      assert.equal(result.isError, false);
    });
  });
});

// ---------------------------------------------------------------------------
// S55 — a connected agent hears when its tools change.
// ---------------------------------------------------------------------------

const OPERATOR_ACTOR = { kind: 'operator', subject: 'ben' as never, clientId: null, grantId: null } as const;

/** Resolves on the first `notifications/tools/list_changed` the client receives, or rejects after `ms`. */
function nextListChanged(client: Client, ms: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no notifications/tools/list_changed within ${ms} ms`)), ms);
    client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** A real SDK client over the real route — the transport an agent actually uses, bearer and all. */
async function connectSdkClient(baseUrl: string, declarationId: string, accessToken: string): Promise<Client> {
  const client = new Client({ name: 's55-agent', version: '1' });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp/${declarationId}`), {
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  await client.connect(transport as unknown as Parameters<typeof client.connect>[0]);
  return client;
}

test('S55.2 — a real SDK client hears notifications/tools/list_changed within 2 s of its grant narrowing, and its next list omits the removed tool', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-s55', ['repo.read', 'git.raw']);
      const { accessToken } = await fullOAuthFlow(baseUrl, 'repo-s55', ['read', 'raw']);
      const client = await connectSdkClient(baseUrl, 'repo-s55', accessToken);
      try {
        assert.equal(client.getServerCapabilities()?.tools?.listChanged, true, 'initialize advertises tools.listChanged');
        const before = (await client.listTools()).tools.map((t) => t.name);
        assert.ok(before.includes('git_raw'));

        const heard = nextListChanged(client, 2000);
        const narrowed = await declarations.amend('repo-s55' as never, { cloneUrl: null, credentialRef: null, capabilityGrant: ['repo.read'], writablePathPrefixes: null, pinned: null, fileWatcher: undefined, identity: null }, OPERATOR_ACTOR);
        assert.equal(narrowed.ok, true);
        await heard;

        const after = (await client.listTools()).tools.map((t) => t.name);
        assert.ok(after.includes('repo_status'));
        assert.ok(!after.includes('git_raw'), 'the narrowed-away tool is gone from the next list');
      } finally {
        await client.close();
      }
    });
  });
});

interface OpenedStream {
  readonly status: number;
  readonly wwwAuthenticate: string | null;
  readonly body: string | null;
  readonly response: Response;
  readonly abort: AbortController;
}

/** A raw `GET` on the route, as the SDK client sends it; a `200` is left open for the caller. */
async function openStream(baseUrl: string, declarationId: string, headers: Record<string, string>): Promise<OpenedStream> {
  const abort = new AbortController();
  const response = await fetch(`${baseUrl}/mcp/${declarationId}`, { method: 'GET', headers: { Accept: 'text/event-stream', ...headers }, signal: abort.signal });
  const body = response.status === 200 ? null : await response.text();
  return { status: response.status, wwwAuthenticate: response.headers.get('WWW-Authenticate'), body, response, abort };
}

/** Resolves when the server ends the stream, or rejects after `ms`. */
async function streamEnds(stream: OpenedStream, ms: number): Promise<void> {
  const reader = stream.response.body!.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the stream was still open after ${ms} ms`)), ms);
  });
  try {
    await Promise.race([
      (async () => {
        while (!(await reader.read()).done) {
          // Drain until the server ends it.
        }
      })(),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

test('S55.3 — a GET without the bearer, without a live session, or under another grant is refused 401 and opens nothing; one not asking for an event stream is 405', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations, mcpState }) => {
      await declareRepo(declarations, 'repo-s55a', ['repo.read']);
      // Two clients the operator approved separately: two grants on the one resource.
      const operator = await operatorCookie(baseUrl);
      const own = await fullOAuthFlow(baseUrl, 'repo-s55a', ['read'], operator);
      const other = await fullOAuthFlow(baseUrl, 'repo-s55a', ['read'], operator);
      const init = await mcpInitialize(baseUrl, 'repo-s55a', own.accessToken);
      assert.equal(init.status, 200);
      const sessionId = init.sessionId!;

      const refusals: Array<[string, Record<string, string>]> = [
        ['no bearer', { 'Mcp-Session-Id': sessionId }],
        ['no session id', { Authorization: `Bearer ${own.accessToken}` }],
        ['an unknown session id', { Authorization: `Bearer ${own.accessToken}`, 'Mcp-Session-Id': 'not-a-session' }],
        ["another grant's bearer", { Authorization: `Bearer ${other.accessToken}`, 'Mcp-Session-Id': sessionId }],
        ['a garbage bearer', { Authorization: 'Bearer not-a-token', 'Mcp-Session-Id': sessionId }],
      ];
      for (const [label, headers] of refusals) {
        const stream = await openStream(baseUrl, 'repo-s55a', headers);
        assert.equal(stream.status, 401, label);
        assert.match(stream.wwwAuthenticate ?? '', /resource_metadata=/, `${label} carries the challenge`);
        assert.equal(mcpState.streams.size, 0, `${label} opened nothing`);
      }

      const plain = await fetch(`${baseUrl}/mcp/repo-s55a`, { method: 'GET', headers: { Authorization: `Bearer ${own.accessToken}`, 'Mcp-Session-Id': sessionId } });
      assert.equal(plain.status, 405);
      assert.equal(mcpState.streams.size, 0);

      // The refusals cost the session nothing: the owner's own stream opens.
      const ok = await openStream(baseUrl, 'repo-s55a', { Authorization: `Bearer ${own.accessToken}`, 'Mcp-Session-Id': sessionId });
      assert.equal(ok.status, 200);
      assert.equal(ok.response.headers.get('Content-Type'), 'text/event-stream');
      assert.equal(mcpState.streams.size, 1);
      ok.abort.abort();
    });
  });
});

test('S55.4 — revoking the grant ends every stream under it within 2 s, and a reconnect with the same session is refused 401', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations, mcpState }) => {
      await declareRepo(declarations, 'repo-s55b', ['repo.read']);
      const { accessToken } = await fullOAuthFlow(baseUrl, 'repo-s55b', ['read']);
      const first = await mcpInitialize(baseUrl, 'repo-s55b', accessToken);
      const second = await mcpInitialize(baseUrl, 'repo-s55b', accessToken);
      const streams = [
        await openStream(baseUrl, 'repo-s55b', { Authorization: `Bearer ${accessToken}`, 'Mcp-Session-Id': first.sessionId! }),
        await openStream(baseUrl, 'repo-s55b', { Authorization: `Bearer ${accessToken}`, 'Mcp-Session-Id': second.sessionId! }),
      ];
      assert.deepEqual(streams.map((st) => st.status), [200, 200]);
      assert.equal(mcpState.streams.size, 2);

      // Revoked through a separate instance over the same store, as the console does — no in-process event reaches the route.
      const authorization = createAuthorization({
        volumeRoot: volume,
        clock: systemClock,
        contractCapabilitySet: CEILING,
        ceiling: CEILING as unknown as DeploymentCeiling,
        declarations,
        audit: createAudit({ volumeRoot: volume, clock: systemClock }),
      });
      const grant = (await authorization.listGrants('mcp')).find((g) => g.grant.declarationId === 'repo-s55b');
      assert.ok(grant);
      await authorization.revokeGrant(grant!.grant.grantId, OPERATOR_ACTOR);

      await Promise.all(streams.map((st) => streamEnds(st, 2000)));
      assert.equal(mcpState.streams.size, 0);

      const reconnect = await openStream(baseUrl, 'repo-s55b', { Authorization: `Bearer ${accessToken}`, 'Mcp-Session-Id': first.sessionId! });
      assert.equal(reconnect.status, 401);
      assert.equal(mcpState.streams.size, 0);
    });
  });
});

test('S55.6 — past MAX_STREAMS_PER_GRANT open streams the next is refused 429 too_many_streams, and none of the open ones is evicted', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations, mcpState }) => {
      await declareRepo(declarations, 'repo-s55c', ['repo.read']);
      const { accessToken } = await fullOAuthFlow(baseUrl, 'repo-s55c', ['read']);
      const init = await mcpInitialize(baseUrl, 'repo-s55c', accessToken);
      const headers = { Authorization: `Bearer ${accessToken}`, 'Mcp-Session-Id': init.sessionId! };

      const open: OpenedStream[] = [];
      for (let i = 0; i < MAX_STREAMS_PER_GRANT; i++) open.push(await openStream(baseUrl, 'repo-s55c', headers));
      assert.ok(open.every((st) => st.status === 200));

      const over = await openStream(baseUrl, 'repo-s55c', headers);
      assert.equal(over.status, 429);
      assert.deepEqual(JSON.parse(over.body!), { error: 'too_many_streams' });
      assert.equal(mcpState.streams.get(init.sessionId!)?.size, MAX_STREAMS_PER_GRANT, 'every open stream is still open');

      // A closed stream frees its slot.
      open[0]!.abort.abort();
      await new Promise((resolve) => setTimeout(resolve, 100));
      const again = await openStream(baseUrl, 'repo-s55c', headers);
      assert.equal(again.status, 200);
      for (const st of [...open.slice(1), again]) st.abort.abort();
    });
  });
});

test('S55.5 — the stdio proxy forwards notifications/tools/list_changed from the remote route to its local client', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-s55d', ['repo.read', 'git.raw']);
      const { accessToken } = await fullOAuthFlow(baseUrl, 'repo-s55d', ['read', 'raw']);
      // The remote half is a real SDK client on the real route, as `runProxy` builds it; only stdio is swapped for an in-memory pair.
      const remote = await connectSdkClient(baseUrl, 'repo-s55d', accessToken);
      const { server } = createProxyServer({ origin: baseUrl, declarationId: 'repo-s55d', bearerToken: accessToken }, remote);
      const [localSide, proxySide] = InMemoryTransport.createLinkedPair();
      const local = new Client({ name: 's55-local-agent', version: '1' });
      try {
        await server.connect(proxySide);
        await local.connect(localSide);
        assert.equal(local.getServerCapabilities()?.tools?.listChanged, true, 'the proxy advertises tools.listChanged to its local client');
        assert.ok((await local.listTools()).tools.some((t) => t.name === 'git_raw'));

        const heard = nextListChanged(local, 2000);
        const narrowed = await declarations.amend('repo-s55d' as never, { cloneUrl: null, credentialRef: null, capabilityGrant: ['repo.read'], writablePathPrefixes: null, pinned: null, fileWatcher: undefined, identity: null }, OPERATOR_ACTOR);
        assert.equal(narrowed.ok, true);
        await heard;
        assert.ok(!(await local.listTools()).tools.some((t) => t.name === 'git_raw'));
      } finally {
        await local.close();
        await server.close();
        await remote.close();
      }
    });
  });
});

test('S14 — the stdio proxy signs in with login, refreshes as tokens expire, survives a lost session, and says so when the grant is revoked', async () => {
  const { fileURLToPath } = await import('node:url');
  const { readFileSync } = await import('node:fs');
  const proxyPath = fileURLToPath(new URL('../mcp-proxy/proxy.ts', import.meta.url));
  await withVolumeAsync(async (volume) => {
    await withServer(
      volume,
      async ({ baseUrl, declarations, mcpState }) => {
        await declareRepo(declarations, 'repo-signin', ['repo.read']);
        const cookie = await operatorCookie(baseUrl);
        const tokenFile = path.join(volume, 'proxy-sign-in.json');
        const saved = () => JSON.parse(readFileSync(tokenFile, 'utf8')) as { accessToken: string; refreshToken: string; expiresAt: number };

        /** The operator's browser: approve the form, then follow the redirect back to the proxy. */
        const signIn = async (): Promise<void> => {
          let browser: Promise<void> = Promise.resolve();
          await login({
            origin: baseUrl,
            declarationId: 'repo-signin',
            tokenFile,
            scope: 'read write',
            print: () => {},
            openUrl: (url) => {
              browser = (async () => {
                const page = await (await fetch(url, { headers: { Cookie: cookie } })).text();
                const approved = await submitForm(baseUrl, formFields(page), { Cookie: cookie, Origin: baseUrl });
                assert.equal(approved.status, 302, await approved.text());
                assert.equal((await fetch(approved.headers.get('Location')!)).status, 200);
              })();
            },
          });
          await browser;
        };

        const local = new Client({ name: 'proxy-local-agent', version: '1' });
        const env = { ...getDefaultEnvironment(), SZG_ORIGIN: `${baseUrl}/`, SZG_DECLARATION_ID: 'repo-signin', SZG_TOKEN_FILE: tokenFile };
        const tools = async () => (await local.listTools()).tools.map((tool) => tool.name);
        try {
          await local.connect(new StdioClientTransport({ command: process.execPath, args: [proxyPath], env }));

          const refused = await local.callTool({ name: 'repo_status', arguments: {} });
          assert.equal(refused.isError, true);
          assert.match(JSON.stringify(refused.content), /Not signed in/);
          await assert.rejects(tools(), /Not signed in/);

          // A client the server has forgotten: its own page is what `login` recognizes.
          writeFileSync(tokenFile, JSON.stringify({ origin: baseUrl, declarationId: 'repo-signin', clientId: 'client-gone' }));
          await signIn();
          assert.ok((await tools()).includes('repo_status'), 'the running proxy picks the sign-in up');

          const before = saved();
          writeFileSync(tokenFile, JSON.stringify({ ...before, expiresAt: 0 }));
          assert.ok((await tools()).includes('repo_status'), 'the same session carries on after a refresh');
          assert.notEqual(saved().refreshToken, before.refreshToken);
          assert.notEqual(saved().accessToken, before.accessToken);

          // What a server restart does: the session is gone, the grant is not.
          mcpState.sessions.clear();
          assert.ok((await tools()).includes('repo_status'), 'a lost session is replaced without another login');

          // A second login is a new grant, and the running session belongs to the old one.
          const earlier = saved().accessToken;
          await signIn();
          assert.notEqual(saved().accessToken, earlier);
          assert.ok((await tools()).includes('repo_status'), 'a login while running moves to a new session');

          const authorization = authorizationOver(volume, declarations);
          for (const { grant } of await authorization.listGrants('mcp')) {
            assert.equal((await authorization.revokeGrant(grant.grantId, OPERATOR_ACTOR)).ok, true);
          }
          const revoked = await local.callTool({ name: 'repo_status', arguments: {} });
          assert.equal(revoked.isError, true);
          assert.match(JSON.stringify(revoked.content), /Not signed in/);
        } finally {
          await local.close();
        }
      },
      { originIsBaseUrl: true },
    );
  });
});

test('S14.9 — proxy.ts login runs the sign-in, not the proxy', async () => {
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const proxyPath = fileURLToPath(new URL('../mcp-proxy/proxy.ts', import.meta.url));
  // Nothing listens on port 1, so it fails at registration, before any browser would open.
  const result = spawnSync(process.execPath, [proxyPath, 'login'], {
    env: { ...process.env, SZG_ORIGIN: 'http://127.0.0.1:1', SZG_DECLARATION_ID: 'repo-signin', SZG_TOKEN_FILE: path.join(process.cwd(), 'no-such-directory', 'sign-in.json') },
    encoding: 'utf8',
    timeout: 20_000,
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /mcp-proxy: fatal/);
});

// ---------------------------------------------------------------------------
// S56 — every MCP grant names the operator who approved it.
// ---------------------------------------------------------------------------

function authorizationOver(volume: string, declarations: Declarations) {
  return createAuthorization({
    volumeRoot: volume,
    clock: systemClock,
    contractCapabilitySet: CEILING,
    ceiling: CEILING as unknown as DeploymentCeiling,
    declarations,
    audit: createAudit({ volumeRoot: volume, clock: systemClock }),
  });
}

async function identityEvents(volume: string, event: string) {
  const audit = createAudit({ volumeRoot: volume, clock: systemClock });
  try {
    const page = await audit.query({ declarationId: null, tool: null, actorSubject: null, form: 'identity-event', from: null, to: null, limit: 1000, cursor: null });
    assert.ok(page.ok);
    return page.value.records.filter((r) => (r as { event?: string }).event === event);
  } finally {
    await audit.close();
  }
}

test('S56.2 — a grant approved through the consent POST names the approving operator as subject and the requesting client as clientId', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-s56', ['repo.read']);
      const { clientId } = await fullOAuthFlow(baseUrl, 'repo-s56', ['read']);
      const grant = (await authorizationOver(volume, declarations).listGrants('mcp')).find((g) => g.grant.declarationId === 'repo-s56');
      assert.ok(grant);
      assert.equal(grant!.grant.subject, SUBJECT, 'the operator who approved, not the client');
      assert.equal(grant!.grant.clientId, clientId);
    });
  });
});

test('S56.3 — issuance is audited once with the approving operator as actor and the client id in the record', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-s56b', ['repo.read']);
      const { clientId } = await fullOAuthFlow(baseUrl, 'repo-s56b', ['read']);
      const issued = await identityEvents(volume, 'token-issued');
      assert.equal(issued.length, 1);
      assert.deepEqual(issued[0]!.actorRef, { kind: 'operator', subject: SUBJECT, clientId, grantId: null });
    });
  });
});

test('S56.4 — a grant issued before the change, with the client id as subject, still lists, verifies and revokes unchanged', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ declarations }) => {
      await declareRepo(declarations, 'repo-s56c', ['repo.read']);
      const authorization = authorizationOver(volume, declarations);
      const client = await authorization.registerClient({ redirectUris: ['https://client.invalid/callback'] as never, clientName: null } as never);
      assert.ok(client.ok);
      const clientId = client.value.clientId;
      const declaration = await declarations.get('repo-s56c' as never);
      // Exactly what the exchange wrote before S56: the client id in both places.
      const legacy = await authorization.issueMcpGrant(
        { clientId, subject: clientId as never, resource: '/mcp/repo-s56c' as never, declarationId: 'repo-s56c' as never, generation: declaration!.generation, scopes: ['read'] as never },
        { kind: 'mcp', subject: clientId as never, clientId, grantId: null },
      );
      assert.ok(legacy.ok);

      const listed = (await authorization.listGrants('mcp')).find((g) => g.grant.grantId === legacy.value.grant.grantId);
      assert.equal(listed?.grant.subject, clientId as string);

      const session = await authorization.establishMcpSession(legacy.value.access.value, '/mcp/repo-s56c' as never);
      assert.ok(session.ok);
      assert.equal(session.value.actorRef.subject, clientId as string);

      await authorization.revokeGrant(legacy.value.grant.grantId, OPERATOR_ACTOR);
      const afterRevoke = await authorization.establishMcpSession(legacy.value.access.value, '/mcp/repo-s56c' as never);
      assert.equal(afterRevoke.ok, false);
    });
  });
});

test('S56.5 — /oauth/revoke answers 200 for an unknown token, a live one and an already-revoked one, and only the live one changes anything', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-s56d', ['repo.read']);
      const { accessToken } = await fullOAuthFlow(baseUrl, 'repo-s56d', ['read']);
      const revoke = (token: string) =>
        fetch(`${baseUrl}/oauth/revoke`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }) });

      assert.equal((await revoke('never-issued')).status, 200, 'unknown');
      assert.equal((await mcpInitialize(baseUrl, 'repo-s56d', accessToken)).status, 200, 'still live after the unknown one');
      assert.equal((await revoke(accessToken)).status, 200, 'live');
      assert.equal((await mcpInitialize(baseUrl, 'repo-s56d', accessToken)).status, 401, 'the live one is now revoked');
      assert.equal((await revoke(accessToken)).status, 200, 'already revoked');
      assert.equal((await identityEvents(volume, 'token-revoked')).length, 1, 'only the one that changed a row is audited');
    });
  });
});

/** The `/oauth/authorize` URL a client would open, for the sign-in tests below. */
function authorizeUrlFor(baseUrl: string, clientId: string, overrides: Record<string, string> = {}): URL {
  const url = new URL(`${baseUrl}/oauth/authorize`);
  const params = {
    client_id: clientId,
    redirect_uri: CLIENT_REDIRECT_URI,
    response_type: 'code',
    code_challenge: pkce().challenge,
    code_challenge_method: 'S256',
    resource: '/mcp/repo-signin',
    scope: 'read',
    ...overrides,
  };
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}

/** The fields a browser would submit for the form on `html`: every hidden input, and nothing a script would add. */
function formFields(html: string): URLSearchParams {
  const fields = new URLSearchParams();
  for (const match of html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)) fields.set(match[1]!, match[2]!);
  return fields;
}

/** A native form submission: cookie, `Origin`, urlencoded body, and no `X-CSRF-Token` header. */
function submitForm(baseUrl: string, fields: URLSearchParams, headers: Record<string, string>): Promise<Response> {
  return fetch(`${baseUrl}/oauth/authorize`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers }, body: fields });
}

test('S14 — the approval form works as a browser submits it, and is refused without its token or its Origin', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-signin', ['repo.read']);
      const cookie = await operatorCookie(baseUrl);
      const client = await registerClient(baseUrl);
      const form = async () => formFields(await (await fetch(authorizeUrlFor(baseUrl, client.client_id), { headers: { Cookie: cookie } })).text());

      const accepted = await submitForm(baseUrl, await form(), { Cookie: cookie, Origin: baseUrl });
      assert.equal(accepted.status, 302, await accepted.clone().text());
      assert.ok(new URL(accepted.headers.get('Location')!).searchParams.get('code'));

      const wrong = await form();
      wrong.set('csrf_token', 'f'.repeat(64));
      assert.equal((await submitForm(baseUrl, wrong, { Cookie: cookie, Origin: baseUrl })).status, 403, 'a wrong token');
      const missing = await form();
      missing.delete('csrf_token');
      assert.equal((await submitForm(baseUrl, missing, { Cookie: cookie, Origin: baseUrl })).status, 403, 'no token');
      assert.equal((await submitForm(baseUrl, await form(), { Cookie: cookie })).status, 403, 'no Origin');
      assert.equal((await submitForm(baseUrl, await form(), { Cookie: cookie, Origin: 'https://evil.invalid' })).status, 403, 'a foreign Origin');
    });
  });
});

test('S14 — the consent page lets the browser follow the redirect to the registered callback, and says so when signed out', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-signin', ['repo.read']);
      const cookie = await operatorCookie(baseUrl);
      const cases: readonly (readonly [string, string])[] = [
        ['https://client.invalid/callback', "form-action 'self' https://client.invalid;"],
        ['http://127.0.0.1:53111/callback', "form-action 'self' http://127.0.0.1:53111;"],
        ['http://localhost:53111/callback', "form-action 'self' http://localhost:53111;"],
        // CSP host sources cannot name an IPv6 literal.
        ['http://[::1]:53111/callback', "form-action 'self' http:;"],
      ];
      for (const [redirectUri, directive] of cases) {
        const client = await registerClient(baseUrl, [redirectUri]);
        const page = await fetch(authorizeUrlFor(baseUrl, client.client_id, { redirect_uri: redirectUri }), { headers: { Cookie: cookie } });
        const html = await page.text();
        assert.equal(page.status, 200, html);
        assert.ok(page.headers.get('Content-Security-Policy')!.includes(directive), `${redirectUri}: ${page.headers.get('Content-Security-Policy')}`);
        assert.ok(html.includes(redirectUri), 'the operator sees where the grant will be sent');
      }

      // The host named to the operator is the one the redirect will really go to.
      const spelled = 'https://CLIENT.invalid:443/a/../callback';
      const registered = await registerClient(baseUrl, [spelled]);
      const shown = await (await fetch(authorizeUrlFor(baseUrl, registered.client_id, { redirect_uri: spelled }), { headers: { Cookie: cookie } })).text();
      assert.ok(shown.includes('<strong>client.invalid</strong> (<code>https://client.invalid/callback</code>)'), shown);

      const client = await registerClient(baseUrl);
      const signedOut = await (await fetch(authorizeUrlFor(baseUrl, client.client_id))).text();
      assert.match(signedOut, /Sign in to the console, then reload this page/);
      const signedIn = await (await fetch(authorizeUrlFor(baseUrl, client.client_id), { headers: { Cookie: cookie } })).text();
      assert.doesNotMatch(signedIn, /Sign in to the console/);
    });
  });
});

test('S14 — the resource may be named in full on this origin, and nowhere else', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-signin', ['repo.read']);
      const client = await registerClient(baseUrl);
      const get = async (resource: string) => (await fetch(authorizeUrlFor(baseUrl, client.client_id, { resource }))).status;

      assert.equal(await get('http://localhost/mcp/repo-signin'), 200);
      assert.equal(await get('/mcp/repo-signin'), 200);
      for (const refused of [
        'https://localhost/mcp/repo-signin',
        'http://localhost:81/mcp/repo-signin',
        'http://evil.invalid/mcp/repo-signin',
        'http://localhost.evil.invalid/mcp/repo-signin',
        'http://user@localhost/mcp/repo-signin',
        'http://localhost/mcp/repo-signin?x=1',
        'http://localhost/mcp/repo-signin#x',
        'http://localhost/mcp/repo-signin/',
        '//localhost/mcp/repo-signin',
      ]) {
        assert.equal(await get(refused), 400, refused);
      }

      const metadata = await (await fetch(`${baseUrl}/.well-known/oauth-protected-resource/mcp/repo-signin`)).json();
      assert.equal(OAuthProtectedResourceMetadataSchema.parse(metadata).resource, 'http://localhost/mcp/repo-signin');
    });
  });
});

test('S14 — a loopback callback is accepted on any port, and only the port may differ (RFC 8252 §7.3)', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(volume, async ({ baseUrl, declarations }) => {
      await declareRepo(declarations, 'repo-signin', ['repo.read']);
      const loopback = await registerClient(baseUrl, ['http://127.0.0.1:1000/callback']);
      const hosted = await registerClient(baseUrl);
      const get = async (clientId: string, redirectUri: string) => (await fetch(authorizeUrlFor(baseUrl, clientId, { redirect_uri: redirectUri }))).status;

      assert.equal(await get(loopback.client_id, 'http://127.0.0.1:1000/callback'), 200);
      assert.equal(await get(loopback.client_id, 'http://127.0.0.1:2000/callback'), 200);
      for (const refused of ['http://localhost:1000/callback', 'http://127.0.0.1:1000/other', 'http://127.0.0.1:1000/callback?x=1', 'http://user@127.0.0.1:1000/callback', 'https://127.0.0.1:1000/callback', 'http://127.0.0.1:1000/callback#x']) {
        assert.equal(await get(loopback.client_id, refused), 400, refused);
      }
      assert.equal(await get(hosted.client_id, 'https://client.invalid:444/callback'), 400, 'an https callback keeps the exact match');
    });
  });
});

test('S14 — an unmodified SDK client signs in through dynamic registration and a browser-style approval', async () => {
  await withVolumeAsync(async (volume) => {
    await withServer(
      volume,
      async ({ baseUrl, declarations }) => {
        await declareRepo(declarations, 'repo-signin', ['repo.read']);
        const redirectUrl = 'http://127.0.0.1:53111/callback';
        let information: OAuthClientInformationMixed | undefined;
        let tokens: OAuthTokens | undefined;
        let verifier = '';
        let authorizationUrl: URL | undefined;
        const authProvider: OAuthClientProvider = {
          redirectUrl,
          clientMetadata: { redirect_uris: [redirectUrl], client_name: 'sdk client', token_endpoint_auth_method: 'none' },
          clientInformation: () => information,
          saveClientInformation: (value) => void (information = value),
          tokens: () => tokens,
          saveTokens: (value) => void (tokens = value),
          redirectToAuthorization: (url) => void (authorizationUrl = url),
          saveCodeVerifier: (value) => void (verifier = value),
          codeVerifier: () => verifier,
        };
        const endpoint = new URL(`${baseUrl}/mcp/repo-signin`);
        const first = new StreamableHTTPClientTransport(endpoint, { authProvider });
        await assert.rejects(new Client({ name: 'sdk', version: '0' }, { capabilities: {} }).connect(first as Parameters<Client['connect']>[0]), UnauthorizedError);
        assert.ok(authorizationUrl, 'the SDK reached the authorization step');

        const cookie = await operatorCookie(baseUrl);
        const page = await fetch(authorizationUrl!, { headers: { Cookie: cookie } });
        const html = await page.text();
        assert.equal(page.status, 200, html);
        const approved = await submitForm(baseUrl, formFields(html), { Cookie: cookie, Origin: baseUrl });
        assert.equal(approved.status, 302, await approved.clone().text());
        const callback = new URL(approved.headers.get('Location')!);
        assert.equal(callback.origin, 'http://127.0.0.1:53111');
        await first.finishAuth(callback.searchParams.get('code')!);

        const client = new Client({ name: 'sdk', version: '0' }, { capabilities: {} });
        await client.connect(new StreamableHTTPClientTransport(endpoint, { authProvider }) as Parameters<Client['connect']>[0]);
        const listed = await client.listTools();
        assert.deepEqual(listed.tools.map((tool) => tool.name), ['repo_status']);
        await client.close();
      },
      { originIsBaseUrl: true },
    );
  });
});
