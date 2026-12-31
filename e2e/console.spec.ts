import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { writeBreakGlassToken } from '../src/operator-identity/operator-identity.ts';
import { base32Decode, currentTotpCode } from '../src/operator-identity/totp.ts';
import { pkce, registerClient, exchangeCodeForTokens } from '../src/surfaces/testing/oauth-test-flow.ts';
import {
  E2E_BASE_URL,
  E2E_FAILING_CREDENTIAL_DECLARATION,
  E2E_DASHBOARD_REMOTE_URL,
  E2E_FAILING_CREDENTIAL_REF,
  E2E_PARKED_OBSERVABLE_DECLARATION,
  E2E_PARKED_UNOBSERVABLE_DECLARATION,
  E2E_PASSWORD,
  E2E_PROVISIONING_SECRET,
  E2E_SUBJECT,
  E2E_VOLUME_ROOT,
} from './constants.ts';

/**
 * S18.13 — enrolment, all three sign-in paths and the landing view, driven
 * end to end in a real browser against a real repository. One test, in
 * order: the enrolment step's recovery codes and TOTP secret are only ever
 * shown once, so every later step's credentials come from what this same
 * run captured, not from a fixture written in advance.
 *
 * S32.4 continues in the same test, against the same signed-in browser
 * session and the same declared `e2e-repo` — a fresh test would need its own
 * sign-in, and the whole point of this file's single-test shape is that the
 * enrolment secrets it captures are only ever available once.
 *
 * S33.6 continues after S32.3 signs the operator back out — `run-server.ts`
 * seeds a real aged-out, anchored segment into this same fixture instance's
 * audit trail before the server ever starts, so the trail this step reads is
 * long enough to exercise retention, not merely the handful of records this
 * test's own actions produced.
 */
test('S18.12/S18.13/S18.10/S18.2/S31.4/S31.5/S32.1/S32.2/S32.3/S32.4/S33.2/S33.3/S33.5/S33.6/S34.1/S34.2/S34.3/S34.4/S34.5/S34.6/S34.7 — enrolment, every sign-in path, the lockout round trip, the landing view, the grants view, the audit view, the health view and the parked-operations view, against a real repository', async ({ page }) => {
  // S18.12 — a brand new instance shows the enrolment screen and no other.
  await page.goto('/');
  await expect(page.getByTestId('provisioning-secret')).toBeVisible();
  await expect(page.getByTestId('login-subject')).not.toBeVisible();

  await page.getByTestId('provisioning-secret').fill(E2E_PROVISIONING_SECRET);
  await page.getByTestId('enrol-subject').fill(E2E_SUBJECT);
  await page.getByTestId('enrol-password').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Enrol' }).click();

  // Recovery codes and the TOTP secret are shown exactly once.
  await expect(page.getByTestId('recovery-codes')).toBeVisible();
  const recoveryCodes = await page.getByTestId('recovery-codes').locator('li').allTextContents();
  expect(recoveryCodes.length).toBe(10);
  const totpSecretText = await page.locator('code').textContent();
  expect(totpSecretText).toBeTruthy();
  const totpSecret = base32Decode(totpSecretText!);

  await page.getByRole('button', { name: 'Continue to sign in' }).click();
  await expect(page.getByTestId('login-subject')).toBeVisible();

  // Declared below via the real HTTP API — S18.13 runs against a real
  // repository, not an empty instance. A real, always-reachable public
  // GitHub URL rather than a local bare remote: declaring only validates
  // the URL's host against the allowlist and persists a row (S5: "clones
  // itself on first use"), so this needs no outbound git operation to
  // succeed, and the host has to be a real one on `REMOTE_HOST_ALLOWLIST`.
  const remoteUrl = 'https://github.com/octocat/Hello-World.git';

  // --- Path 1: password + TOTP ---
  await page.getByTestId('login-subject').fill(E2E_SUBJECT);
  await page.getByTestId('login-password').fill(E2E_PASSWORD);
  await page.getByTestId('login-totp').fill('12');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  expect(await page.getByTestId('login-totp').evaluate((input: HTMLInputElement) => input.validity.patternMismatch)).toBe(true);
  await page.getByTestId('login-totp').fill(currentTotpCode(totpSecret));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'No repositories connected' })).toBeVisible();

  // S18.10 — a bearer token on a cookie route, and a cookie on a bearer
  // route, are each refused. Demonstrated against the live session this
  // page just established, not asserted.
  const bearerOnCookieRoute = await page.evaluate(async () => {
    // `credentials: 'omit'` is load-bearing here: a same-origin `fetch`
    // defaults to `'same-origin'`, which would carry this page's own session
    // cookie regardless of the bearer header and defeat the isolation this
    // is meant to demonstrate.
    const res = await fetch('/declarations', { credentials: 'omit', headers: { Authorization: 'Bearer not-a-real-token' } });
    return res.status;
  });
  expect(bearerOnCookieRoute, 'a bearer token alone does not satisfy a cookie route').toBe(401);

  const cookieOnBearerRoute = await page.evaluate(async () => {
    // `credentials: 'omit'` still carries the browser's ambient cookie for a
    // same-origin fetch unless explicitly suppressed — flip it off so this
    // request truly carries no Authorization header and relies on nothing
    // but the cookie the page already holds, then show `/version` (still
    // bearer-only) refuses it anyway. Not `/health`: S34 made `/health`
    // accept either credential for the console's own health view
    // (`20-contract.md` § the HTTP API route table, `bearer or cookie`), so
    // it no longer demonstrates this half of S18.10.
    const res = await fetch('/version', { credentials: 'include' });
    return res.status;
  });
  expect(cookieOnBearerRoute, 'a cookie alone does not satisfy a bearer-only route').toBe(401);

  const mutationWithoutCsrfToken = await page.evaluate(async () => {
    const res = await fetch('/auth/logout', { method: 'POST', credentials: 'include' });
    return res.status;
  });
  expect(mutationWithoutCsrfToken, 'a mutating cookie request with no double-submit token is refused').toBe(403);

  await page.getByTestId('sign-out').click();
  await expect(page.getByTestId('login-subject')).toBeVisible();

  // --- Path 2: recovery code, then S31.4/S31.5's lockout round trip ---
  await page.getByTestId('tab-recovery-code').click();
  await page.getByTestId('recovery-subject').fill(E2E_SUBJECT);
  await page.getByTestId('recovery-password').fill(E2E_PASSWORD);
  await page.getByTestId('recovery-code').fill(recoveryCodes[0]!);
  await page.getByRole('button', { name: 'Sign in with recovery code' }).click();

  // S31.4 — a recovery-code sign-in forces re-enrolment; the console routes
  // here instead of the landing view.
  await expect(page.getByTestId('reenrol-secret')).toBeVisible();
  const reenrolSecretText = await page.getByTestId('reenrol-secret').textContent();
  expect(reenrolSecretText).toBeTruthy();
  const newTotpSecret = base32Decode(reenrolSecretText!);

  // A wrong code leaves the old secret's re-enrolment incomplete.
  await page.getByTestId('reenrol-totp').fill('000000');
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('alert')).toBeVisible();

  await page.getByTestId('reenrol-totp').fill(currentTotpCode(newTotpSecret));
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('heading', { name: 'No repositories connected' })).toBeVisible();
  await page.getByTestId('sign-out').click();
  await expect(page.getByTestId('login-subject')).toBeVisible();

  // S31.5 — the same recovery code is refused the second time.
  await page.getByTestId('tab-recovery-code').click();
  await page.getByTestId('recovery-subject').fill(E2E_SUBJECT);
  await page.getByTestId('recovery-password').fill(E2E_PASSWORD);
  await page.getByTestId('recovery-code').fill(recoveryCodes[0]!);
  await page.getByRole('button', { name: 'Sign in with recovery code' }).click();
  await expect(page.getByRole('alert')).toBeVisible();

  // S31.5 — signs in with the new authenticator.
  await page.getByTestId('tab-password').click();
  await page.getByTestId('login-subject').fill(E2E_SUBJECT);
  await page.getByTestId('login-password').fill(E2E_PASSWORD);
  await page.getByTestId('login-totp').fill(currentTotpCode(newTotpSecret));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'No repositories connected' })).toBeVisible();
  await page.getByTestId('sign-out').click();
  await expect(page.getByTestId('login-subject')).toBeVisible();

  // --- Path 3: break-glass ---
  const breakGlassToken = 'e2e-break-glass-token';
  writeBreakGlassToken(E2E_VOLUME_ROOT, breakGlassToken);
  await page.getByTestId('tab-break-glass').click();
  await page.getByTestId('break-glass-token').fill(breakGlassToken);
  await page.getByRole('button', { name: 'Sign in with break-glass token' }).click();
  await expect(page.getByRole('heading', { name: 'No repositories connected' })).toBeVisible();

  // S18.2 — the landing view lists the declared repository with its clone
  // state, and selecting it survives a reload. Declared through the
  // browser's own `fetch` (`page.evaluate`), the same way the app itself
  // ever calls this route, rather than `page.request` — Chromium exempts
  // `127.0.0.1` from the `Secure` cookie requirement (the loopback
  // trustworthy-origin exception this whole harness runs under, since there
  // is no TLS in front of the fixture server), but Playwright's own
  // `APIRequestContext` does not share that exemption and silently drops
  // the session cookie, which reads as `session-unknown` and is not what
  // this step is testing.
  const declareResult = await page.evaluate(
    async ({ cloneUrl }) => {
      const csrfToken = document.cookie.match(/(?:^|; )szg_csrf=([^;]+)/)?.[1] ?? '';
      const res = await fetch('/declarations', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({
          id: 'e2e-repo',
          cloneUrl,
          host: 'generic',
          credentialRef: 'unused',
          capabilityGrant: [],
          writablePathPrefixes: [],
          pinned: false,
          fileWatcher: null,
          identity: { gitUserName: 'e2e', gitUserEmail: 'e2e@example.com' },
        }),
      });
      return { status: res.status, body: await res.text() };
    },
    { cloneUrl: remoteUrl },
  );
  expect(declareResult.status, `declare failed: ${declareResult.status} ${declareResult.body}`).toBe(201);

  await page.reload();
  await expect(page.getByTestId('declaration-row-e2e-repo')).toBeVisible();
  await page.getByTestId('declaration-row-e2e-repo').click();
  await expect(page.getByTestId('selected-declaration')).toHaveText('Selected: e2e-repo');

  await page.reload();
  await expect(page.getByTestId('declaration-list')).toBeVisible();
  await expect(page.getByTestId('selected-declaration')).toHaveText('Selected: e2e-repo');

  // --- S32 — the grants view revokes everything, including live MCP sessions and the operator's own session ---

  await page.getByTestId('nav-grants').click();
  await expect(page.getByTestId('client-list')).toBeVisible();
  await expect(page.getByTestId('mcp-grant-list')).toBeVisible();
  await expect(page.getByTestId('operator-token-list')).toBeVisible();
  await expect(page.getByTestId('operator-session-list')).toBeVisible();

  // Exactly one operator session is live at this point — every earlier
  // sign-in on this run was cleanly signed out first — and it is this
  // page's own, the case S32.3 asks for.
  const liveSessionRows = page.locator('[data-testid="operator-session-list"] tbody tr').filter({ hasText: 'no' });
  await expect(liveSessionRows).toHaveCount(1);

  // Register a real MCP client and drive it through the real PKCE
  // authorization-code flow to establish a genuinely live MCP session — S32.4
  // asks for a registered client and a live MCP session, not a stub.
  // Registration and the token exchange below need no browser session (they
  // are unauthenticated per `mcp-routes.ts`), so both run as plain Node-side
  // calls through the same `oauth-test-flow.ts` helpers `mcp-routes.test.ts`
  // uses. The approval is a person's click on the consent page, with nothing
  // scripted in between: the form's own submission has to pass the CSRF check,
  // and the browser has to follow the redirect to a loopback callback that
  // listens here, as an installed client's does, on a port it did not register.
  const callbacks: URL[] = [];
  const listener = createServer((req, res) => {
    callbacks.push(new URL(req.url ?? '/', 'http://127.0.0.1'));
    res.end('received');
  });
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const CLIENT_REDIRECT_URI = `http://127.0.0.1:${(listener.address() as AddressInfo).port}/callback`;
  const { verifier, challenge } = pkce();

  const client = await registerClient(E2E_BASE_URL, ['http://127.0.0.1/callback'], 'S32 e2e client');
  expect(client.client_id).toBeTruthy();

  const authorizeUrl = new URL('/oauth/authorize', E2E_BASE_URL);
  authorizeUrl.searchParams.set('client_id', client.client_id);
  authorizeUrl.searchParams.set('redirect_uri', CLIENT_REDIRECT_URI);
  authorizeUrl.searchParams.set('response_type', 'code');
  authorizeUrl.searchParams.set('code_challenge', challenge);
  authorizeUrl.searchParams.set('code_challenge_method', 'S256');
  authorizeUrl.searchParams.set('resource', '/mcp/e2e-repo');
  authorizeUrl.searchParams.set('scope', 'read');

  // A second tab of the same browser context: it shares the operator's cookies
  // and leaves the console page where it is for the steps below.
  const consent = await page.context().newPage();
  await consent.goto(authorizeUrl.toString());
  await consent.getByRole('button', { name: 'Authorize' }).click();
  await consent.waitForURL(`${CLIENT_REDIRECT_URI}?*`);
  await consent.close();
  await new Promise<void>((resolve) => listener.close(() => resolve()));

  const code = callbacks.find((url) => url.pathname === '/callback')?.searchParams.get('code');
  expect(code, 'the approval must redirect to the client redirect URI carrying a code').toBeTruthy();

  const tokenResponse = await exchangeCodeForTokens(E2E_BASE_URL, client.client_id, code!, verifier, CLIENT_REDIRECT_URI);
  expect(tokenResponse.status, tokenResponse.body).toBe(200);
  const tokens = JSON.parse(tokenResponse.body) as { access_token: string };
  expect(tokens.access_token).toBeTruthy();

  const initialized = await page.evaluate(
    async ({ accessToken }) => {
      const res = await fetch('/mcp/e2e-repo', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      });
      return { status: res.status };
    },
    { accessToken: tokens.access_token },
  );
  expect(initialized.status, 'the MCP client must reach a genuinely live session').toBe(200);

  // S32.1/S32.2/S32.4 — the newly registered client and its MCP grant are
  // visible from the reloaded view, with the last-used timestamp the
  // `initialize` call above just wrote.
  await page.getByTestId('grants-back').click();
  await page.getByTestId('nav-grants').click();
  const clientRow = page.getByTestId(`client-row-${client.client_id}`);
  await expect(clientRow).toBeVisible();
  await expect(clientRow).not.toContainText('never');

  const grantRow = page.locator('[data-testid="mcp-grant-list"] tbody tr').filter({ hasText: 'e2e-repo' });
  await expect(grantRow).toHaveCount(1);
  await expect(grantRow).not.toContainText('never');

  // S32.2 — revoking the client from the view runs S13's cascade: the
  // client itself is marked revoked, and — demonstrated below rather than
  // read off this row, since the cascade lives in `grantIsLive`'s upward
  // walk (`authorization.ts`) rather than a second `revoked_at` write on
  // every grant it touches — its grant's tokens stop authorizing.
  await page.getByTestId(`revoke-client-${client.client_id}`).click();
  await expect(page.getByTestId(`revoke-client-${client.client_id}`)).toBeDisabled();
  await expect(page.getByTestId(`client-revoked-${client.client_id}`)).not.toHaveText('no');

  // S32.4 — the live MCP session established above no longer authorizes,
  // demonstrated against the real transport rather than asserted from the
  // view.
  const afterRevoke = await page.evaluate(
    async ({ accessToken }) => {
      const res = await fetch('/mcp/e2e-repo', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'initialize', params: {} }),
      });
      return { status: res.status };
    },
    { accessToken: tokens.access_token },
  );
  expect(afterRevoke.status, 'a revoked client\'s MCP session must no longer authorize').toBe(401);

  // S32.3 — revoking the operator's own session from the same view signs
  // them out: the incident case the design names by name.
  await liveSessionRows.getByRole('button', { name: 'Revoke' }).click();
  await expect(page.getByTestId('login-subject')).toBeVisible();

  // --- S33 — the audit trail, read from the console, with its integrity shown inline ---

  // The revoke above signed the operator out; S33 needs its own live session,
  // through the authenticator S31's re-enrolment left active.
  await page.getByTestId('login-subject').fill(E2E_SUBJECT);
  await page.getByTestId('login-password').fill(E2E_PASSWORD);
  await page.getByTestId('login-totp').fill(currentTotpCode(newTotpSecret));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('declaration-list')).toBeVisible();

  await page.getByTestId('nav-audit').click();
  await expect(page.getByTestId('audit-record-list')).toBeVisible();

  // S33.3 — chain state renders inline with the records: a verified sequence,
  // and — because `run-server.ts` seeded a real aged-out segment before this
  // instance ever started — at least one retained anchor covering it.
  const verifiedThroughText = await page.getByTestId('chain-verified-through').textContent();
  expect(Number(verifiedThroughText)).toBeGreaterThan(0);
  const anchorCountText = await page.getByTestId('chain-anchor-count').textContent();
  expect(Number(anchorCountText), 'S33.6: the seeded trail has aged a segment out behind a retained anchor').toBeGreaterThan(0);
  await expect(page.getByTestId('chain-anchor-list')).toBeVisible();

  // S33.2 — filtering by actor narrows the records, and the filter still
  // renders records from before retention pruned their own segment: the
  // seeded rows are `e2e-seed`'s, this operator's own sign-ins are
  // `E2E_SUBJECT`'s, and narrowing to one excludes the other.
  await page.getByTestId('audit-filter-actor').fill(E2E_SUBJECT);
  const filteredResponse = page.waitForResponse(
    (res) => res.url().includes('/audit?') && res.url().includes(`actorSubject=${E2E_SUBJECT}`) && res.request().method() === 'GET',
  );
  await page.getByTestId('audit-search').click();
  await filteredResponse;
  const filteredRows = page.locator('[data-testid="audit-record-list"] tbody tr[data-testid^="audit-record-row-"]');
  await expect(filteredRows.first()).toBeVisible();
  const filteredActors = await filteredRows.allTextContents();
  expect(filteredActors.some((row) => row.includes('e2e-seed'))).toBe(false);

  const noMatch = await page.evaluate(async () => {
    const res = await fetch('/audit?declarationId=no-such-repository', { credentials: 'same-origin' });
    return { status: res.status, body: await res.json() };
  });
  expect(noMatch.status, 'a filter combination matching nothing is an empty result, not an error').toBe(200);
  expect((noMatch.body as { records: unknown[] }).records.length).toBe(0);

  // S33.5 — a real operator API token, issued from the grants view with
  // every scope, still cannot reach the audit route: no `OperatorScope`
  // names `audit.read`, so this is console-only by construction, not merely
  // by omission.
  const auditBearerCheck = await page.evaluate(async () => {
    const csrfToken = document.cookie.match(/(?:^|; )szg_csrf=([^;]+)/)?.[1] ?? '';
    const issued = await fetch('/grants/tokens', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify({ scopes: ['read', 'write', 'raw', 'schedule'] }),
    });
    const { value } = (await issued.json()) as { value: string };
    const res = await fetch('/audit', { credentials: 'omit', headers: { Authorization: `Bearer ${value}` } });
    return res.status;
  });
  expect(auditBearerCheck, 'an operator-api bearer token, even with every scope, cannot authenticate /audit').toBe(401);

  // --- S34 — the health view and the parked-operations view, both seeded by `run-server.ts` before this instance ever started ---

  await page.getByTestId('audit-back').click();

  // S34.1 — failed outbox rows are listed, not merely counted, alongside
  // the failing-credential list `run-server.ts` seeded.
  await page.getByTestId('nav-health').click();
  await expect(page.getByTestId('health-parked-count')).toHaveText('2');
  await expect(page.getByTestId('failed-outbox-list')).toBeVisible();
  await expect(page.getByTestId('quarantine-list-empty')).toBeVisible();
  const outboxRows = page.locator('[data-testid="failed-outbox-list"] tbody tr[data-testid^="failed-outbox-row-"]');
  await expect(outboxRows).toHaveCount(1);

  await expect(page.getByTestId('failing-credential-list')).toBeVisible();
  const credentialRowTestId = `failing-credential-row-${E2E_FAILING_CREDENTIAL_REF}-${E2E_FAILING_CREDENTIAL_DECLARATION}`;
  await expect(page.getByTestId(credentialRowTestId)).toBeVisible();

  // S34.2 — clearing the failing credential from the view works, and is
  // audited (`notifier.test.ts`/`credentials.test.ts` prove the audit
  // record itself; this is the view calling the real route).
  await page.getByTestId(`clear-credential-${E2E_FAILING_CREDENTIAL_REF}-${E2E_FAILING_CREDENTIAL_DECLARATION}`).click();
  await expect(page.getByTestId('failing-credential-list-empty')).toBeVisible();

  // S34.3 — clearing the failed outbox row from the view works.
  const outboxRowId = await outboxRows.first().getAttribute('data-testid');
  await page.getByTestId(`clear-outbox-${outboxRowId!.replace('failed-outbox-row-', '')}`).click();
  await expect(page.getByTestId('failed-outbox-list-empty')).toBeVisible();

  // --- The parked-operations view ---

  await page.getByTestId('health-back').click();
  await page.getByTestId('nav-parked-operations').click();
  await expect(page.getByTestId('parked-list')).toBeVisible();

  // S34.5 — a declaration whose tree cannot be observed at all (`e2e-repo`,
  // declared above but never cloned — S5 means declaring alone clones
  // nothing) renders as unobservable, with the entry still listed rather
  // than the view failing.
  const unobservableRow = page.getByTestId(`parked-row-e2e-seed-parked-unobservable`);
  await expect(unobservableRow).toBeVisible();
  await expect(unobservableRow.getByTestId('parked-unobservable-e2e-seed-parked-unobservable')).toBeVisible();

  // S34.4 — the observable entry (`e2e-repo-parked`, seeded with a real
  // clone and a deliberately wrong `preState`) renders every one of the
  // five compared fields as moved.
  const observableRow = page.getByTestId('parked-row-e2e-seed-parked-observable');
  await expect(observableRow).toBeVisible();
  const diffTable = observableRow.getByTestId('parked-diff-e2e-seed-parked-observable');
  await expect(diffTable).toBeVisible();
  for (const field of ['branch', 'headSha', 'upstreamSha', 'indexDigest', 'worktreeDigest']) {
    const row = diffTable.getByTestId(`parked-diff-row-e2e-seed-parked-observable-${field}`);
    await expect(row).toContainText('yes');
  }

  // S34.6 — settled with the clone returned to ready, driven from the view.
  await page.getByTestId('settle-e2e-seed-parked-observable').click();
  await expect(page.getByTestId('parked-row-e2e-seed-parked-observable')).toHaveCount(0);

  // S34.6's other resolution — kept parked — is simply not calling this for
  // the unobservable entry. Reloading and returning to the view proves it,
  // rather than an absence nobody checked.
  await page.reload();
  await page.getByTestId('declaration-row-e2e-repo').waitFor();
  await page.getByTestId('nav-parked-operations').click();
  await expect(page.getByTestId(`parked-row-e2e-seed-parked-unobservable`)).toBeVisible();
  await expect(page.getByTestId('parked-row-e2e-seed-parked-observable')).toHaveCount(0);

  // S34.7 — every console view is driven end to end above, in this order:
  // enrolment, login, landing, grants, audit, health, parked-operations.
  // Seven views exercised — this comment is what names the set; the
  // `getByTestId`/navigation calls throughout this test are what exercised it.

  // S67. Use the real managed clone and registry reads. Stub only the
  // GitHub-backed tool responses at the browser boundary to keep CI offline.
  const dashboardDeclarations = await page.evaluate(async ({ id, cloneUrl }) => {
    const csrfToken = document.cookie.match(/(?:^|; )szg_csrf=([^;]+)/)?.[1] ?? '';
    return Promise.all([
      { id, host: 'github', capabilityGrant: ['repo.read', 'host.pr.read'] },
      { id: 'e2e-chart-preferences', host: 'generic', capabilityGrant: ['repo.read'] },
    ].map(async (repository) => {
      const response = await fetch('/declarations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({
          ...repository, cloneUrl, credentialRef: 'unused', writablePathPrefixes: [], pinned: false, fileWatcher: null,
          identity: { gitUserName: 'e2e', gitUserEmail: 'e2e@example.com' },
        }),
      });
      return { status: response.status, body: await response.text() };
    }));
  }, { id: E2E_PARKED_OBSERVABLE_DECLARATION, cloneUrl: E2E_DASHBOARD_REMOTE_URL });
  for (const declaration of dashboardDeclarations) expect(declaration.status, declaration.body).toBe(201);
  await page.route('**/declarations/e2e-chart-preferences/tools/git_log', (route) => route.fulfill({ json: {
    ok: true, data: { ref: 'origin/main', commits: [] },
  } }));
  const totals = { changedFiles: 2, additions: 10, deletions: 1 };
  const prInputs: unknown[] = [];
  await page.route('**/tools/pr_dashboard', (route) => {
    const input = route.request().postDataJSON();
    prInputs.push(input);
    return route.fulfill({ json: {
      ok: true, data: {
        base: 'main',
        merged: { ...totals, number: 12, title: 'Release notes', url: 'https://github.com/octocat/dashboard-fixture/pull/12', at: '2026-12-20T00:00:00Z' },
        open: { ...totals, number: 13, title: 'Update docs', url: 'https://github.com/octocat/dashboard-fixture/pull/13', at: '2026-12-23T00:00:00Z' },
        ...(input.includeActivity ? { activity: {
          weeks: [
            { start: '2026-12-01', opened: 4, merged: 3 }, { start: '2026-12-08', opened: 2, merged: 0 },
            { start: '2026-12-15', opened: 0, merged: 1 }, { start: '2026-12-22', opened: 1, merged: 2 },
          ],
          medianMergeHours: 19.5,
        } } : {}),
      },
    } });
  });
  await page.route('**/tools/pr_diff', (route) => {
    expect(route.request().postDataJSON()).toEqual({ number: 13 });
    return route.fulfill({ json: { ok: true, data: { patch: { text: '+New documentation\n', truncated: true } } } });
  });
  await page.reload();
  await page.getByTestId(`declaration-row-${E2E_PARKED_OBSERVABLE_DECLARATION}`).click();
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
  const history = page.getByRole('region', { name: 'Git history' });
  await expect(history.getByText('origin/main')).toBeVisible();
  await expect(history.getByRole('heading', { name: 'Latest commit' })).toBeVisible();
  await expect(history.getByText('initial', { exact: true })).toBeVisible();
  await expect(history.getByText('+1', { exact: true })).toBeVisible();
  await expect(history.getByRole('list', { name: 'Daily commit counts' }).getByRole('listitem')).toHaveCount(14);
  const author = history.getByRole('combobox', { name: 'Author' });
  await author.selectOption({ index: 1 });
  await expect(history.getByRole('heading', { name: 'Commits by selected author' })).toBeVisible();
  const activeDay = history.getByRole('button', { name: / · 1 commit$/ });
  await activeDay.click();
  await expect(activeDay).toHaveAttribute('aria-pressed', 'true');
  await expect(history.getByRole('heading', { name: 'Selected commit' })).toBeVisible();
  await history.getByRole('button', { name: /initial/ }).click();
  await history.getByRole('button', { name: 'View commit diff' }).click();
  await expect(history.getByLabel('Unified diff')).toContainText('+fixture');
  await history.getByRole('button', { name: 'Clear filters' }).click();
  await expect(activeDay).toHaveAttribute('aria-pressed', 'false');

  const prs = page.getByRole('region', { name: 'Pull requests' });
  await expect(prs.getByRole('link', { name: '#12 Release notes' })).toBeVisible();
  await expect(prs.getByRole('link', { name: '#13 Update docs' })).toBeVisible();
  await expect(prs.getByRole('list', { name: 'Weekly pull request counts' }).getByRole('listitem')).toHaveCount(4);
  await expect(prs.getByText('19.5 hr', { exact: true })).toBeVisible();
  expect(prInputs.at(-1)).toEqual({ includeActivity: true });
  await prs.getByRole('button', { name: 'View PR #13 diff' }).click();
  await expect(prs.getByLabel('Unified diff')).toContainText('+New documentation');
  await expect(prs.getByText('Large diff. Showing the beginning of the patch.')).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('heading', { name: E2E_PARKED_OBSERVABLE_DECLARATION })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  const menu = page.getByText('Add chart', { exact: true });
  const calendarChoice = page.getByRole('checkbox', { name: 'Activity calendar' });
  const activityChoice = page.getByRole('checkbox', { name: 'Pull request activity' });
  await menu.click();
  await calendarChoice.uncheck();
  await activityChoice.uncheck();
  await expect(prs.getByRole('link', { name: '#13 Update docs' })).toBeVisible();
  await expect(prs.getByRole('heading', { name: 'Pull request activity' })).toHaveCount(0);
  expect(prInputs.at(-1)).toEqual({});

  await page.reload();
  await page.getByTestId(`declaration-row-${E2E_PARKED_OBSERVABLE_DECLARATION}`).click();
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
  await menu.click();
  await expect(calendarChoice).not.toBeChecked();
  await expect(activityChoice).not.toBeChecked();
  await activityChoice.check();
  await expect(prs.getByRole('heading', { name: 'Pull request activity' })).toBeVisible();

  await page.getByRole('button', { name: 'Back to repositories' }).click();
  await page.getByTestId('declaration-row-e2e-chart-preferences').click();
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
  await menu.click();
  await expect(calendarChoice).toBeChecked();
  await expect(activityChoice).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to repositories' }).click();
  await page.getByTestId(`declaration-row-${E2E_PARKED_OBSERVABLE_DECLARATION}`).click();
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click();

  await page.unroute('**/tools/pr_dashboard');
  await page.route('**/tools/pr_dashboard', (route) => route.fulfill({
    status: 502, json: { ok: false, summary: 'GitHub unavailable' },
  }));
  await page.getByRole('button', { name: 'Reload dashboard' }).click();
  await expect(prs.getByRole('alert')).toHaveText('GitHub unavailable');
  await expect(history.getByText('initial', { exact: true })).toBeVisible();
});
