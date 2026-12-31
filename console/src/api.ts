/**
 * A thin fetch wrapper over the console's own route table
 * (`20-contract.md` § L5 — surfaces). Every mutating call reads the
 * double-submit CSRF cookie and echoes it in `X-CSRF-Token`
 * (`console-auth-routes.ts`'s `csrfOk`); `credentials: 'same-origin'` is what
 * makes the session and CSRF cookies travel at all.
 */

function csrfToken(): string {
  const match = document.cookie.match(/(?:^|;\s*)szg_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

export interface ApiResult<T> {
  readonly ok: boolean;
  readonly status: number;
  readonly body: T;
}

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {};
  const init: RequestInit = { method, credentials: 'same-origin', headers, signal };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  if (method !== 'GET') {
    headers['X-CSRF-Token'] = csrfToken();
  }
  const res = await fetch(path, init);
  const text = await res.text();
  const parsed = text.length > 0 ? JSON.parse(text) : {};
  return { ok: res.ok, status: res.status, body: parsed as T };
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>('GET', path, undefined, signal),
  post: <T>(path: string, body?: unknown, signal?: AbortSignal) => request<T>('POST', path, body ?? {}, signal),
  patch: <T>(path: string, body?: unknown, signal?: AbortSignal) => request<T>('PATCH', path, body ?? {}, signal),
  delete: <T>(path: string, signal?: AbortSignal) => request<T>('DELETE', path, undefined, signal),
};

/**
 * The fetch/cancel-guard/error shape every view's initial-load `useEffect`
 * needs — shared so it has one home instead of being hand-copied per view
 * (`Landing.tsx`, `Grants.tsx`). `cancelledRef` is checked before either
 * handler runs, so a response that resolves after the caller has unmounted
 * triggers neither a `setState` nor a callback like `onSignedOut`.
 */
export async function loadResource<T>(
  path: string,
  cancelledRef: { readonly current: boolean },
  handlers: { readonly onSuccess: (body: T) => void; readonly onError: (status: number) => void },
): Promise<void> {
  const res = await api.get<T>(path);
  if (cancelledRef.current) return;
  if (!res.ok) {
    handlers.onError(res.status);
    return;
  }
  handlers.onSuccess(res.body);
}

export interface SessionEnvelope {
  readonly subject: string;
  readonly createdAt: string;
  readonly idleExpiresAt: string;
  readonly absoluteExpiresAt: string;
  readonly totpReenrolRequired: boolean;
}

export interface TotpReenrolStart {
  readonly totpSecret: string;
}

export interface EnrolResult {
  readonly totpSecret: string;
  readonly recoveryCodes: readonly string[];
}

export interface DeclarationListRow {
  readonly declaration: {
    readonly id: string;
    readonly host: string;
    readonly cloneUrl: string;
    readonly pinned: boolean;
    readonly capabilityGrant: readonly string[];
    /** A12: the server-computed A1 intersection; the console filters on this, never on `capabilityGrant`. */
    readonly effectiveGrant: readonly string[];
    readonly [key: string]: unknown;
  };
  readonly clone: {
    readonly state: string;
    readonly lastOperationAt: string | null;
    readonly [key: string]: unknown;
  } | null;
  readonly branch: string | null;
  readonly dirty: boolean;
}

export interface DashboardToolResult<T> {
  readonly ok: boolean;
  readonly summary?: string;
  readonly data?: T;
}

export interface DashboardCommit {
  readonly sha: string;
  readonly authorName: string;
  readonly authorEmail: string;
  readonly authorDate: string;
  readonly subject: string;
}

export interface DashboardHistory {
  readonly ref: string;
  readonly commits: readonly DashboardCommit[];
}

export interface ChangeTotals {
  readonly changedFiles: number;
  readonly additions: number;
  readonly deletions: number;
}

export interface DiffPreview {
  readonly text: string;
  readonly truncated: boolean;
}

export interface CommitChanges extends ChangeTotals {
  readonly patch: DiffPreview | null;
}

export interface DashboardPullRequest extends ChangeTotals {
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly at: string;
}

export interface DashboardPrActivity {
  readonly weeks: readonly { readonly start: string; readonly opened: number; readonly merged: number }[];
  readonly medianMergeHours: number | null;
}

export interface DashboardPullRequests {
  readonly base: string;
  readonly merged: DashboardPullRequest | null;
  readonly open: DashboardPullRequest | null;
  readonly activity?: DashboardPrActivity | null;
}

export interface OAuthClientRecord {
  readonly clientId: string;
  readonly redirectUris: readonly string[];
  readonly registeredAt: string;
  readonly revokedAt: string | null;
}

export interface GrantRecord {
  readonly grantId: string;
  readonly kind: 'mcp' | 'operator-api';
  readonly clientId: string | null;
  readonly subject: string;
  readonly resource: string | null;
  readonly declarationId: string | null;
  readonly generation: number | null;
  readonly scopes: readonly string[];
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
  readonly revokedAt: string | null;
}

export interface GrantView {
  readonly grant: GrantRecord;
  readonly client: OAuthClientRecord | null;
  readonly activeTokens: number;
  readonly liveSessions: number;
}

export interface OperatorSessionListing {
  readonly ref: string;
  readonly subject: string;
  readonly createdAt: string;
  readonly lastSeenAt: string;
  readonly idleExpiresAt: string;
  readonly absoluteExpiresAt: string;
  readonly revokedAt: string | null;
}

export interface GrantsView {
  readonly grants: readonly GrantView[];
  readonly operatorSessions: readonly OperatorSessionListing[];
}

export interface AuditRecordDto {
  readonly sequence: number;
  readonly at: string;
  readonly operationId: string | null;
  readonly declarationId: string | null;
  readonly generation: number | null;
  readonly tool: string | null;
  readonly actorRef: { readonly kind: string; readonly subject: string };
  readonly context: string;
  readonly form: string;
  readonly previousHash: string | null;
  readonly hash: string;
  readonly [key: string]: unknown;
}

export interface RetainedAnchorDto {
  readonly segment: number;
  readonly terminalSequence: number;
  readonly terminalHash: string;
  readonly retainedAt: string;
}

export interface AuditChainBreakDto {
  readonly atSequence: number;
  readonly expectedHash: string;
  readonly foundHash: string | null;
}

export interface AuditChainStateDto {
  readonly verifiedThrough: number | null;
  readonly headHash: string | null;
  readonly mirroredHeadHash: string | null;
  readonly retainedAnchors: readonly RetainedAnchorDto[];
  readonly chainBreak: AuditChainBreakDto | null;
}

export interface AuditPageDto {
  readonly records: readonly AuditRecordDto[];
  readonly nextCursor: string | null;
  readonly chain: AuditChainStateDto;
}

export interface AuditFilter {
  readonly declarationId: string;
  readonly tool: string;
  readonly actorSubject: string;
  readonly form: string;
  readonly from: string;
  readonly to: string;
}

export interface CredentialFailureMarkDto {
  readonly ref: string;
  readonly declarationId: string;
  readonly reason: string;
  readonly markedAt: string;
}

export interface VolumeUsageDto {
  readonly totalBytes: number;
  readonly usedBytes: number;
  readonly usedPercent: number;
  readonly byConsumer: Readonly<Record<string, number>>;
}

export interface QuarantinedCloneDto {
  readonly entry: string;
  readonly declarationId: string;
  readonly quarantinedAt: string;
  readonly bytes: number;
}

export interface HealthReportDto {
  readonly ready: boolean;
  readonly provisioningPending: boolean;
  readonly auditChain: AuditChainStateDto;
  readonly failedOutboxRows: number;
  readonly heldPendingOutboxRows: number;
  readonly failingCredentialRefs: readonly CredentialFailureMarkDto[];
  readonly parkedOperations: number;
  readonly volume: VolumeUsageDto;
  readonly quarantined: readonly QuarantinedCloneDto[];
}

export interface OutboxRowDto {
  readonly id: string;
  readonly severity: string;
  readonly declarationId: string | null;
  readonly status: string;
  readonly attempts: number;
  readonly lastAttemptAt: string | null;
  readonly lastError: string | null;
  readonly createdAt: string;
  readonly deliveredAt: string | null;
}

export interface FailedOutboxDto {
  readonly rows: readonly OutboxRowDto[];
}

export interface ParkedOperationFieldDiff {
  readonly field: string;
  readonly before: unknown;
  readonly after: unknown;
}

export interface ParkedOperationDto {
  readonly operationId: string;
  readonly declarationId: string;
  readonly generation: number;
  readonly tool: string;
  readonly reason: string | null;
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly preState: Readonly<Record<string, unknown>>;
  readonly observed: Readonly<Record<string, unknown>> | null;
  readonly diff: readonly ParkedOperationFieldDiff[] | null;
}

export interface ParkedOperationsDto {
  readonly operations: readonly ParkedOperationDto[];
}

export function auditQueryPath(filter: AuditFilter, cursor: string | null): string {
  const params = new URLSearchParams();
  if (filter.declarationId) params.set('declarationId', filter.declarationId);
  if (filter.tool) params.set('tool', filter.tool);
  if (filter.actorSubject) params.set('actorSubject', filter.actorSubject);
  if (filter.form) params.set('form', filter.form);
  if (filter.from) params.set('from', filter.from);
  if (filter.to) params.set('to', filter.to);
  if (cursor) params.set('cursor', cursor);
  const query = params.toString();
  return query ? `/audit?${query}` : '/audit';
}
