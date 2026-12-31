import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { applyStoreBusyTimeout } from '../shared/store-busy.ts';
import { ok, err, type Outcome } from '../shared/outcome.ts';
import {
  cloneUrl as validateCloneUrl,
  generation as validateGeneration,
  grantEpoch as validateGrantEpoch,
  type CloneUrl,
  type CredentialRef,
  type DeclarationId,
  type Generation,
  type GrantEpoch,
  type GrantId,
  type IsoUtcTimestamp,
  type OperationId,
  type PathPrefix,
  type RegistryToolName,
  type RemoteHost,
  type ScheduledJobId,
} from '../shared/brands.ts';
import type { ActorRef } from '../shared/actor.ts';
import {
  capabilityScopeOf,
  hostSupportedCapabilities,
  type CapabilityName,
  type ContractCapabilitySet,
  type DeclarationGrant,
  type DeploymentCeiling,
  type EffectiveGrant,
  type SessionGrant,
} from '../contract/capabilities.ts';
import { storeError, type StoreError } from '../store/errors.ts';
import type { StoreTransaction } from '../store/structured-store.ts';
import type { Journal } from '../journal/journal.ts';
import type { EvictionBlocker, SafeToEvictVerdict } from '../clone/types.ts';
import { declarationError, type DeclarationError } from './errors.ts';
import type { ActorProfile, AmendInput, Declaration, DeclareInput, DeclarationFilter, OrphanReport } from './types.ts';
import type { ToolDeclaration } from '../contract/tool-declaration.ts';
import type { SchemaObject } from '../contract/json-schema.ts';
import { canonicalize } from '../shared/canonical-json.ts';

export interface Declarations {
  get(id: DeclarationId): Promise<Declaration | null>;
  getGeneration(id: DeclarationId, generation: Generation): Promise<Declaration | null>;
  list(filter: DeclarationFilter): Promise<readonly Declaration[]>;

  declare(input: DeclareInput, actor: ActorRef): Promise<Outcome<Declaration, DeclarationError>>;
  amend(id: DeclarationId, patch: AmendInput, actor: ActorRef): Promise<Outcome<Declaration, DeclarationError>>;
  orphan(id: DeclarationId, actor: ActorRef): Promise<Outcome<OrphanReport, DeclarationError>>;
  remove(id: DeclarationId, actor: ActorRef): Promise<Outcome<void, DeclarationError>>;

  effectiveGrant(
    contract: ContractCapabilitySet,
    ceiling: DeploymentCeiling,
    declaration: Declaration | null,
    session: SessionGrant,
  ): EffectiveGrant;

  effectiveWritablePrefixes(declaration: Declaration, profile: ActorProfile): readonly PathPrefix[];

  bumpGrantEpoch(id: DeclarationId, tx: StoreTransaction): Outcome<GrantEpoch, DeclarationError>;
  remoteHostAllowlist(): readonly RemoteHost[];

  revalidateFileWatchers(): Promise<Outcome<void, DeclarationError>>;
}

/**
 * `cloneExists: false` is the only reading of "no conflict" — a clone that
 * was never materialised has nothing to repoint. `cloneExists: true` with
 * `remote: null` means a directory is present but its origin could not be
 * verified (an unreadable tree, a missing/unreadable `origin` remote), which
 * must refuse adoption rather than pass as "nothing to compare against":
 * conflating "unknown" with "no conflict" is what let an unverifiable
 * directory be adopted silently (review finding #3).
 */
export type ObservedRemoteCheck = { readonly cloneExists: false } | { readonly cloneExists: true; readonly remote: CloneUrl | null };

/**
 * The one piece of clone-directory knowledge `declare()` needs (adoption
 * safety, remote cross-check) and cannot compute itself — that is entirely
 * `CloneStore`'s domain, which the design's own module table lists as
 * depending on Declarations for the reverse lookup (`10-design.md` § Module
 * boundaries: Clone store's collaborators include "declarations"). The two
 * modules are mutually dependent for different reasons, so the composition
 * root wires this in *after* constructing both — see `server.ts`. Narrower
 * than injecting the whole `CloneStore`, so this module's own dependency
 * surface stays legible.
 */
export interface CloneAdoptionCheck {
  observedRemote(declarationId: DeclarationId): Promise<ObservedRemoteCheck>;
  isSafeToAdopt(declarationId: DeclarationId): Promise<SafeToEvictVerdict>;
}

export interface DeclarationsDependencies {
  readonly volumeRoot: string;
  readonly clock: { now(): IsoUtcTimestamp };
  readonly remoteHostAllowlist: readonly RemoteHost[];
  readonly ceiling: DeploymentCeiling;
  /** Plain runtime-registry lookup; the compiler remains absent from the runtime image. */
  readonly registryEntry?: (tool: RegistryToolName) => ToolDeclaration | null;
  /** Set once by the composition root after `CloneStore` exists; see `CloneAdoptionCheck` above. */
  readonly cloneAdoptionCheck: () => CloneAdoptionCheck;
  /**
   * Injected, never imported — Declarations is L1 and Scheduler is L2, so
   * this module cannot depend on `Scheduler`'s own type; a plain function
   * matching `Scheduler.cancelForDeclaration`'s shape is enough for `orphan`
   * to fold the cascade into its own transaction. Optional so a
   * `Declarations` built before the scheduler existed still compiles:
   * without it, orphaning cancels no scheduled jobs.
   */
  readonly cancelScheduledJobsForDeclaration?: (declarationId: DeclarationId, reason: string, tx: StoreTransaction) => readonly ScheduledJobId[];
  /**
   * Injected, never imported — Declarations is L1 and Authorization is L4,
   * so this module cannot depend on `Authorization`'s own type; a plain
   * function matching `Authorization.revokeGrantsForResource`'s shape is
   * enough for `orphan` to fold the cascade into its own transaction, the
   * same shape `cancelScheduledJobsForDeclaration` above already uses.
   * Optional so a `Declarations` built before authorization existed still
   * compiles: without it, orphaning revokes no grants — issue #66's
   * still-unwired direction, before this dependency closed it.
   */
  readonly revokeGrantsForDeclaration?: (declarationId: DeclarationId, generation: Generation, tx: StoreTransaction) => readonly GrantId[];
  /**
   * Injected, never imported — `Journal` is L1, the same layer as
   * `Declarations`, so no forward reference is needed here unlike the two
   * cascades above; the composition root just constructs `Journal` first.
   * Optional so a `Declarations` built before `Journal` existed still
   * compiles: without it, `orphan` reports no retained journal entries —
   * issue #248's still-unwired direction, before this dependency closed it.
   */
  readonly journal?: Pick<Journal, 'unsettled'>;
}

interface DeclarationRow {
  readonly id: string;
  readonly generation: number;
  readonly clone_url: string;
  readonly host: string;
  readonly credential_ref: string;
  readonly capability_grant: string;
  readonly writable_path_prefixes: string;
  readonly pinned: number;
  readonly file_watcher_plan_tool: string | null;
  readonly file_watcher_apply_tool: string | null;
  readonly file_watcher_auto_merge: number | null;
  readonly git_user_name: string;
  readonly git_user_email: string;
  readonly state: string;
  readonly grant_epoch: number;
  readonly created_at: string;
  readonly updated_at: string;
}

function toDeclaration(row: DeclarationRow): Declaration {
  return {
    id: row.id as DeclarationId,
    generation: row.generation as Generation,
    cloneUrl: row.clone_url as CloneUrl,
    host: row.host as Declaration['host'],
    // The existing NOT NULL column stores an empty string for anonymous reads.
    credentialRef: row.credential_ref === '' ? null : row.credential_ref as CredentialRef,
    capabilityGrant: new Set(JSON.parse(row.capability_grant) as CapabilityName[]) as unknown as DeclarationGrant,
    writablePathPrefixes: JSON.parse(row.writable_path_prefixes) as PathPrefix[],
    pinned: row.pinned === 1,
    fileWatcher:
      row.file_watcher_plan_tool === null
        ? null
        : { planTool: row.file_watcher_plan_tool as RegistryToolName, applyTool: row.file_watcher_apply_tool as RegistryToolName, autoMerge: row.file_watcher_auto_merge === 1 },
    identity: { gitUserName: row.git_user_name, gitUserEmail: row.git_user_email },
    state: row.state as Declaration['state'],
    grantEpoch: row.grant_epoch as GrantEpoch,
    createdAt: row.created_at as IsoUtcTimestamp,
    updatedAt: row.updated_at as IsoUtcTimestamp,
  };
}

/** The core of `bumpGrantEpoch`, extracted so `amend`/`orphan` below can raise the epoch inside the same `BEGIN`/`COMMIT` as their own write, through a `StoreTransaction` wrapping that same connection — not a second one. */
function bumpGrantEpochImpl(id: DeclarationId, now: IsoUtcTimestamp, tx: StoreTransaction): Outcome<GrantEpoch, DeclarationError> {
  tx.run("UPDATE declaration SET grant_epoch = grant_epoch + 1, updated_at = ? WHERE id = ? AND state = 'active'", now, id);
  const rows = tx.all('SELECT grant_epoch FROM declaration WHERE id = ? AND state = ?', id, 'active') as { grant_epoch: number }[];
  // **No `?? 0` fallback.** Epoch zero is a real value — the epoch a
  // declaration is created with — so returning it for a row that was not
  // there, or a value that did not validate, reports "grants are current"
  // for a bump that never landed. That is the one answer a caller invalidating
  // outstanding grants cannot act on safely.
  const row = rows[0];
  if (!row) {
    return err(declarationError({ code: 'not-found' }, `no active declaration '${id}' to bump the grant epoch of`));
  }
  const epoch = validateGrantEpoch(row.grant_epoch);
  if (!epoch.ok) {
    return err(declarationError({ code: 'store-failed', cause: storeError({ code: 'io-failed' }, `grant epoch ${row.grant_epoch} is not a valid epoch`) }, `declaration '${id}' read back an invalid grant epoch`));
  }
  return ok(epoch.value);
}

/** A `StoreTransaction` wrapping a single already-open connection with an explicit `BEGIN`/`COMMIT` around it — for a caller (`amend`, `orphan`) that needs its own write and an epoch bump to commit or roll back together, without depending on the shared `StructuredStore` instance no `DeclarationsDependencies` carries a reference to. */
function withLocalTransaction<T>(db: DatabaseSync, work: (tx: StoreTransaction) => T): T {
  const tx: StoreTransaction = {
    id: 'declarations-local',
    run: (sql, ...parameters) => {
      db.prepare(sql).run(...parameters);
    },
    all: (sql, ...parameters) => db.prepare(sql).all(...parameters),
  };
  db.exec('BEGIN;');
  try {
    const value = work(tx);
    db.exec('COMMIT;');
    return value;
  } catch (cause) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Already rolled back by the failure itself.
    }
    throw cause;
  }
}

function countFiles(root: string): number {
  if (!existsSync(root)) return 0;
  let count = 0;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    count += entry.isDirectory() ? countFiles(full) : 1;
  }
  return count;
}

/**
 * `watcher/pending-pull-requests.ts`'s own path convention (`pendingPullRequestsPath`),
 * inlined for the same reason `watcher-inboxes/<id>` is inlined above — Declarations
 * is L1 and Watcher is L2. Keyed by declaration id alone, with no generation, so a
 * re-declared id must have this cleared explicitly rather than let a new era read a
 * previous era's entries: `10-design.md` § "Re-declaring the same `id` does not
 * inherit any of it" would otherwise be silently violated by watcher state that
 * lives outside `watcher-inboxes/` and outside this module's own store.
 */
function clearPendingPullRequests(volumeRoot: string, id: DeclarationId): void {
  const full = path.join(volumeRoot, 'watcher-pending-pull-requests', `${id as string}.json`);
  try {
    unlinkSync(full);
  } catch {
    // Nothing to clear — the common case.
  }
}

/**
 * S50.6: how many pull requests the watcher is still following for `id`, read from the
 * same inlined path as `clearPendingPullRequests`. An absent, empty or unparseable list
 * counts as zero (`20-contract.md` § Files on the volume: a bad read is empty, never thrown).
 */
function countPendingPullRequests(volumeRoot: string, id: DeclarationId): number {
  const full = path.join(volumeRoot, 'watcher-pending-pull-requests', `${id as string}.json`);
  try {
    const parsed = JSON.parse(readFileSync(full, 'utf8')) as { entries?: unknown } | null;
    return parsed !== null && Array.isArray(parsed.entries) ? parsed.entries.length : 0;
  } catch {
    return 0;
  }
}

function withDb<T>(volumeRoot: string, fn: (db: DatabaseSync) => T): Outcome<T, StoreError> {
  mkdirSync(volumeRoot, { recursive: true });
  const dbPath = path.join(volumeRoot, 'store.sqlite');
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(dbPath);
    applyStoreBusyTimeout(db);
    db.exec('PRAGMA foreign_keys = ON;');
  } catch {
    return err(storeError({ code: 'io-failed' }, 'could not open the structured store'));
  }
  try {
    return ok(fn(db));
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    const isConstraint = /CHECK constraint|UNIQUE constraint|FOREIGN KEY|NOT NULL constraint/i.test(message);
    return err(isConstraint ? storeError({ code: 'constraint-violated', constraint: message }, message) : storeError({ code: 'io-failed' }, message));
  } finally {
    db.close();
  }
}

/**
 * The row for `id` that "currently" refers to it. Adoption only ever bumps
 * `generation` upward and immediately marks the new row `active`
 * (`declare()` below), so the active row — when one exists — is always the
 * highest generation on file; when none is active, the highest-generation
 * orphaned row is the most recent era awaiting `declaration.remove`. Either
 * way, `ORDER BY generation DESC LIMIT 1` picks the right one without having
 * to special-case state.
 */
function latestRowFor(db: DatabaseSync, id: string): DeclarationRow | null {
  const rows = db.prepare('SELECT * FROM declaration WHERE id = ? ORDER BY generation DESC LIMIT 1').all(id) as unknown as DeclarationRow[];
  return rows[0] ?? null;
}

export function createDeclarations(deps: DeclarationsDependencies): Declarations {
  const { volumeRoot, clock } = deps;
  const registryEntry = deps.registryEntry ?? (() => null);

  function watcherValidation(config: NonNullable<Declaration['fileWatcher']>): Outcome<true, DeclarationError> {
    const plan = registryEntry(config.planTool);
    if (!plan || plan.annotations.fileWatcher !== 'plan') {
      return err(declarationError({ code: 'watcher-tool-not-annotated', tool: config.planTool, expected: 'plan' }, `tool '${config.planTool}' is absent or is not a file-watcher plan`));
    }
    const apply = registryEntry(config.applyTool);
    if (!apply || apply.annotations.fileWatcher !== 'apply') {
      return err(declarationError({ code: 'watcher-tool-not-annotated', tool: config.applyTool, expected: 'apply' }, `tool '${config.applyTool}' is absent or is not a file-watcher apply`));
    }
    const outputPlan = (plan.outputSchema as SchemaObject).properties?.plan;
    const inputPlan = (apply.inputSchema as SchemaObject).properties?.plan;
    if (outputPlan === undefined || inputPlan === undefined || canonicalize(outputPlan) !== canonicalize(inputPlan)) {
      return err(declarationError({ code: 'watcher-plan-schema-mismatch', planTool: config.planTool, applyTool: config.applyTool }, `file-watcher tools '${config.planTool}' and '${config.applyTool}' have unequal canonical plan schemas`));
    }
    return ok(true);
  }

  function capabilitiesOutsideCeiling(grant: readonly CapabilityName[]): CapabilityName[] {
    return grant.filter((c) => !deps.ceiling.has(c));
  }

  function capabilitiesUnsupportedByHost(grant: readonly CapabilityName[], host: Declaration['host']): CapabilityName[] {
    const supported = hostSupportedCapabilities(host);
    return grant.filter((c) => !c.startsWith('content.') && !supported.has(c));
  }

  function hostAllowedFor(url: CloneUrl): Outcome<true, RemoteHost> {
    const validated = validateCloneUrl(url as unknown as string, deps.remoteHostAllowlist);
    if (validated.ok) return ok(true);
    // Re-derive the offending host for the error, since the validator only
    // reports pass/fail — the same parse the validator itself performs.
    const httpsMatch = /^https:\/\/([^/@\s]+)\//.exec(url as unknown as string);
    const scpMatch = /^[\w.-]+@([a-zA-Z0-9.-]+):/.exec(url as unknown as string);
    const host = (httpsMatch?.[1] ?? scpMatch?.[1] ?? 'unknown') as RemoteHost;
    return err(host);
  }

  async function get(id: DeclarationId): Promise<Declaration | null> {
    const result = withDb(volumeRoot, (db) => latestRowFor(db, id));
    return result.ok && result.value ? toDeclaration(result.value) : null;
  }

  async function getGeneration(id: DeclarationId, generationValue: Generation): Promise<Declaration | null> {
    const result = withDb(volumeRoot, (db) => {
      const rows = db.prepare('SELECT * FROM declaration WHERE id = ? AND generation = ?').all(id, generationValue) as unknown as DeclarationRow[];
      return rows[0] ?? null;
    });
    return result.ok && result.value ? toDeclaration(result.value) : null;
  }

  /**
   * `list` with the store read still distinguishable from an empty result. A
   * caller that only renders declarations is well served by the lossy `list`
   * below; a caller that *gates* on the outcome is not, because an unreadable
   * table and a table holding nothing look identical in an empty array. Boot's
   * invariant-B6 re-validation is the second kind, and `boot.ts` makes exactly
   * this argument for the journal ("coming up ready on the first while
   * believing the second admits ordinary traffic").
   */
  function listOutcome(filter: DeclarationFilter): Outcome<readonly Declaration[], StoreError> {
    const result = withDb(volumeRoot, (db) => db.prepare('SELECT * FROM declaration ORDER BY id, generation DESC').all() as unknown as DeclarationRow[]);
    if (!result.ok) return err(result.error);
    // Highest generation per id wins — see `latestRowFor`'s comment for why
    // that is always the current era, active or orphaned.
    const latestPerId = new Map<string, DeclarationRow>();
    for (const row of result.value) {
      const existing = latestPerId.get(row.id);
      if (!existing || row.generation > existing.generation) latestPerId.set(row.id, row);
    }
    let declarations = [...latestPerId.values()].map(toDeclaration);
    if (filter.state !== null) declarations = declarations.filter((d) => d.state === filter.state);
    if (filter.hasFileWatcher !== null) declarations = declarations.filter((d) => (d.fileWatcher !== null) === filter.hasFileWatcher);
    return ok(declarations);
  }

  async function list(filter: DeclarationFilter): Promise<readonly Declaration[]> {
    const result = listOutcome(filter);
    return result.ok ? result.value : [];
  }

  return {
    get,
    getGeneration,
    list,

    async revalidateFileWatchers(): Promise<Outcome<void, DeclarationError>> {
      // Deliberately `listOutcome`, not `list`: this is a boot gate, and a gate
      // that cannot read what it is gating must refuse rather than report a
      // clean pass over zero rows.
      const listed = listOutcome({ state: 'active', hasFileWatcher: true });
      if (!listed.ok) {
        return err(declarationError({ code: 'store-failed', cause: listed.error }, `the declaration table could not be read, so no file-watcher pair is known to be valid: ${listed.error.summary}`));
      }
      for (const declaration of listed.value) {
        if (declaration.fileWatcher) {
          const checked = watcherValidation(declaration.fileWatcher);
          if (!checked.ok) return checked;
        }
      }
      return ok(undefined);
    },

    async declare(input: DeclareInput, _actor: ActorRef): Promise<Outcome<Declaration, DeclarationError>> {
      const outsideCeiling = capabilitiesOutsideCeiling(input.capabilityGrant);
      if (outsideCeiling.length > 0) {
        return err(declarationError({ code: 'capability-outside-ceiling', capabilities: outsideCeiling }, `${outsideCeiling.length} capabilit(y/ies) outside the deployment ceiling`));
      }
      const unsupported = capabilitiesUnsupportedByHost(input.capabilityGrant, input.host);
      if (unsupported.length > 0) {
        return err(declarationError({ code: 'capability-unsupported-by-host', capabilities: unsupported }, `${unsupported.length} capabilit(y/ies) unsupported by host '${input.host}'`));
      }
      const hostCheck = hostAllowedFor(input.cloneUrl);
      if (!hostCheck.ok) {
        return err(declarationError({ code: 'remote-host-not-allowed', host: hostCheck.error }, `host '${hostCheck.error}' is off the deployment remote-host allowlist`));
      }
      if (input.fileWatcher !== null) { const checked = watcherValidation(input.fileWatcher); if (!checked.ok) return checked; }

      const existing = await get(input.id);

      if (existing && existing.state === 'active') {
        return err(declarationError({ code: 'already-exists' }, `declaration '${input.id}' is already active`));
      }

      if (existing && existing.state === 'orphaned') {
        const check = deps.cloneAdoptionCheck();
        const remoteCheck = await check.observedRemote(input.id);
        if (remoteCheck.cloneExists) {
          if (remoteCheck.remote === null) {
            // A directory exists but its remote could not be verified — fail
            // closed rather than treat "unknown" as "no conflict" (review
            // finding #3). Not `remote-mismatch`: there is no second remote
            // value to report, only an inability to confirm the one on disk.
            return err(
              declarationError(
                { code: 'adoption-refused', blockers: [{ kind: 'corrupt-tree' }] },
                `the orphaned clone for '${input.id}' exists but its remote could not be verified`,
              ),
            );
          }
          if (remoteCheck.remote !== input.cloneUrl) {
            return err(
              declarationError(
                { code: 'remote-mismatch', declared: input.cloneUrl, observed: remoteCheck.remote },
                `orphaned clone remote '${remoteCheck.remote}' does not match declared '${input.cloneUrl}'`,
              ),
            );
          }
        }
        const verdict = await check.isSafeToAdopt(input.id);
        if (!verdict.safe) {
          return err(declarationError({ code: 'adoption-refused', blockers: verdict.blockers }, `the orphaned clone is not clean: ${verdict.blockers.map((b) => b.kind).join(', ')}`));
        }
      }

      const now = clock.now();
      const epoch = validateGrantEpoch(0);
      if (!epoch.ok) throw new Error('unreachable: 0 is always a valid GrantEpoch');

      // S57 — the generation is numbered from the id's high-water mark, which
      // `remove` never touches, and the row and the raised mark commit
      // together: a generation is never in use without the mark covering it.
      // Numbered inside the transaction, so a declare that raced this one is
      // seen here as an active row rather than as a second generation.
      const written = withDb(volumeRoot, (db): DeclarationRow | 'raced' => {
        db.exec('BEGIN IMMEDIATE;');
        try {
          const latest = latestRowFor(db, input.id);
          if (latest && latest.state === 'active') {
            db.exec('ROLLBACK;');
            return 'raced';
          }
          const mark = db.prepare('SELECT high_water FROM declaration_generation_mark WHERE id = ?').get(input.id) as { high_water: number } | undefined;
          const next = validateGeneration(Math.max(mark?.high_water ?? 0, latest?.generation ?? 0) + 1);
          if (!next.ok) throw new Error('unreachable: one above a generation is always a valid Generation');
          const nextGeneration: Generation = next.value;
          db.prepare(
            `INSERT INTO declaration
               (id, generation, clone_url, host, credential_ref, capability_grant, writable_path_prefixes,
                pinned, file_watcher_plan_tool, file_watcher_apply_tool, file_watcher_auto_merge, git_user_name, git_user_email,
                state, grant_epoch, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
          ).run(
            input.id,
            nextGeneration,
            input.cloneUrl,
            input.host,
            input.credentialRef ?? '',
            JSON.stringify(input.capabilityGrant),
            JSON.stringify(input.writablePathPrefixes),
            input.pinned ? 1 : 0,
            input.fileWatcher?.planTool ?? null,
            input.fileWatcher?.applyTool ?? null,
            input.fileWatcher ? (input.fileWatcher.autoMerge ? 1 : 0) : null,
            input.identity.gitUserName,
            input.identity.gitUserEmail,
            epoch.value,
            now,
            now,
          );
          db.prepare(
            'INSERT INTO declaration_generation_mark (id, high_water) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET high_water = excluded.high_water',
          ).run(input.id, nextGeneration);
          db.exec('COMMIT;');
        } catch (cause) {
          if (db.isTransaction) db.exec('ROLLBACK;');
          throw cause;
        }
        const row = latestRowFor(db, input.id);
        if (!row) throw new Error('unreachable: just inserted');
        return row;
      });
      if (!written.ok) {
        if (written.error.code === 'constraint-violated') {
          // A constraint violation is not proof of a duplicate: the same code
          // covers a CHECK, a NOT NULL or a foreign key. `already-exists`
          // is answered only when an active row for this id is actually
          // there (a racing declare won); anything else is a store fault
          // and says so.
          const now = await get(input.id);
          if (now && now.state === 'active') {
            return err(declarationError({ code: 'already-exists' }, `declaration '${input.id}' is already active`));
          }
        }
        return err(declarationError({ code: 'store-failed', cause: written.error }, written.error.summary));
      }

      if (written.value === 'raced') {
        return err(declarationError({ code: 'already-exists' }, `declaration '${input.id}' is already active`));
      }

      // A fresh declare and an adopted one both start this era with no
      // pending pull requests of its own — clearing unconditionally is cheap
      // and correct either way, and never fires on the common case where the
      // file does not exist.
      clearPendingPullRequests(volumeRoot, input.id);

      return ok(toDeclaration(written.value));
    },

    async amend(id: DeclarationId, patch: AmendInput, _actor: ActorRef): Promise<Outcome<Declaration, DeclarationError>> {
      const existing = await get(id);
      if (!existing || existing.state !== 'active') {
        return err(declarationError({ code: 'not-found' }, `no active declaration '${id}'`));
      }

      const nextHost = existing.host; // host is immutable — AmendInput carries no field for it
      const nextCapabilityGrant = patch.capabilityGrant ?? [...existing.capabilityGrant];
      if (patch.capabilityGrant !== null) {
        const outsideCeiling = capabilitiesOutsideCeiling(nextCapabilityGrant);
        if (outsideCeiling.length > 0) {
          return err(declarationError({ code: 'capability-outside-ceiling', capabilities: outsideCeiling }, `${outsideCeiling.length} capabilit(y/ies) outside the deployment ceiling`));
        }
        const unsupported = capabilitiesUnsupportedByHost(nextCapabilityGrant, nextHost);
        if (unsupported.length > 0) {
          return err(declarationError({ code: 'capability-unsupported-by-host', capabilities: unsupported }, `${unsupported.length} capabilit(y/ies) unsupported by host '${nextHost}'`));
        }
      }

      const nextCloneUrl = patch.cloneUrl ?? existing.cloneUrl;
      if (patch.cloneUrl !== null) {
        const hostCheck = hostAllowedFor(nextCloneUrl);
        if (!hostCheck.ok) {
          return err(declarationError({ code: 'remote-host-not-allowed', host: hostCheck.error }, `host '${hostCheck.error}' is off the deployment remote-host allowlist`));
        }
      }

      const nextFileWatcher = patch.fileWatcher === undefined ? existing.fileWatcher : patch.fileWatcher;
      if (nextFileWatcher !== null && patch.fileWatcher !== undefined) { const checked = watcherValidation(nextFileWatcher); if (!checked.ok) return checked; }

      // Order-independent: a patch naming the same set back is not a change,
      // and does not narrow anything a live MCP session is holding — bumping
      // the epoch for it would just be needless churn on every no-op amend.
      const capabilityGrantChanged =
        patch.capabilityGrant !== null &&
        (nextCapabilityGrant.length !== existing.capabilityGrant.size || nextCapabilityGrant.some((c) => !existing.capabilityGrant.has(c)));

      const now = clock.now();
      const written = withDb(volumeRoot, (db) =>
        withLocalTransaction(db, (tx) => {
          tx.run(
            `UPDATE declaration SET
               clone_url = ?, credential_ref = ?, capability_grant = ?, writable_path_prefixes = ?,
               pinned = ?, file_watcher_plan_tool = ?, file_watcher_apply_tool = ?, file_watcher_auto_merge = ?,
               git_user_name = ?, git_user_email = ?, updated_at = ?
             WHERE id = ? AND generation = ?`,
            nextCloneUrl,
            patch.credentialRef ?? existing.credentialRef ?? '',
            JSON.stringify(nextCapabilityGrant),
            JSON.stringify(patch.writablePathPrefixes ?? existing.writablePathPrefixes),
            (patch.pinned ?? existing.pinned) ? 1 : 0,
            nextFileWatcher?.planTool ?? null,
            nextFileWatcher?.applyTool ?? null,
            nextFileWatcher ? (nextFileWatcher.autoMerge ? 1 : 0) : null,
            patch.identity?.gitUserName ?? existing.identity.gitUserName,
            patch.identity?.gitUserEmail ?? existing.identity.gitUserEmail,
            now,
            id,
            existing.generation,
          );
          // `10-design.md` § the grant epoch: a `capabilityGrant` change is
          // one of the three triggers that bumps it, so a narrowing reaches
          // a live MCP session on its next call (S14.4) — in the same
          // transaction as the write it is bumping for, so a rolled-back
          // amend never invalidates a grant for a change that never landed.
          // A failed bump throws rather than being ignored, so the amend rolls
          // back with it: committing the narrowed grant while its epoch stayed
          // put would leave live sessions holding the wider grant with nothing
          // to invalidate them.
          if (capabilityGrantChanged) {
            const bumped = bumpGrantEpochImpl(id, now, tx);
            // A real `Error`, not the bare `DeclarationError` object — `withDb`'s
            // catch below does `cause instanceof Error ? cause.message :
            // String(cause)`, and a plain object stringifies to the useless
            // `"[object Object]"`, discarding the specific reason the bump failed.
            if (!bumped.ok) throw new Error(bumped.error.summary);
          }
          const row = latestRowFor(db, id);
          if (!row) throw new Error('unreachable: row existed a moment ago');
          return row;
        }),
      );
      if (!written.ok) return err(declarationError({ code: 'store-failed', cause: written.error }, written.error.summary));

      return ok(toDeclaration(written.value));
    },

    async orphan(id: DeclarationId, _actor: ActorRef): Promise<Outcome<OrphanReport, DeclarationError>> {
      const existing = await get(id);
      if (!existing || existing.state !== 'active') {
        return err(declarationError({ code: 'not-found' }, `no active declaration '${id}'`));
      }

      // S46.8 — the unsettled entries are read before the state flip, so a
      // failed read fails the orphan with the declaration still `active`
      // rather than being reported as "nothing outstanding" after the flip
      // has already committed. The read is not part of the transaction below:
      // it only needs the generation the flip will commit under.
      let retainedJournalEntries: OperationId[] = [];
      if (deps.journal) {
        const unsettled = await deps.journal.unsettled(id, existing.generation);
        if (!unsettled.ok) {
          return err(
            declarationError(
              { code: 'store-failed', cause: unsettled.error.code === 'read-failed' ? unsettled.error.cause : storeError({ code: 'io-failed' }, unsettled.error.summary) },
              `could not read the unsettled journal entries for '${id}', so it was not orphaned: ${unsettled.error.summary}`,
            ),
          );
        }
        retainedJournalEntries = unsettled.value.map((entry) => entry.operationId);
      }

      const now = clock.now();
      const written = withDb(volumeRoot, (db) =>
        withLocalTransaction(db, (tx) => {
          // The epoch bump goes first, while the row is still 'active' —
          // `bumpGrantEpochImpl`'s UPDATE is scoped to active declarations,
          // the same guard `amend` relies on for its own bump, and orphaning
          // is one of the three triggers the grant epoch exists for
          // (`10-design.md` § "The grant epoch"). A failed bump throws
          // rather than being ignored, so the whole orphan rolls back with
          // it, the same reasoning `amend` already states.
          const bumped = bumpGrantEpochImpl(id, now, tx);
          if (!bumped.ok) throw new Error(bumped.error.summary);

          tx.run("UPDATE declaration SET state = 'orphaned', updated_at = ? WHERE id = ? AND generation = ?", now, id, existing.generation);
          // Issue #66 — orphaning revokes every grant this declaration/generation
          // issued, inside the same transaction as the state flip: a rolled-back
          // orphan must not have already revoked grants out from under it.
          const revokedGrants = deps.revokeGrantsForDeclaration ? deps.revokeGrantsForDeclaration(id, existing.generation, tx) : [];
          // S16.5 — orphaning moves this declaration's pending scheduled jobs
          // to `cancelled` naming the orphaning, inside the same transaction
          // as the state flip: a rolled-back orphan (the write above losing
          // the generation race) must not have already cancelled jobs out
          // from under it.
          const cancelledJobs = deps.cancelScheduledJobsForDeclaration ? deps.cancelScheduledJobsForDeclaration(id, `declaration '${id}' was orphaned`, tx) : [];
          return { revokedGrants, cancelledJobs };
        }),
      );
      if (!written.ok) return err(declarationError({ code: 'store-failed', cause: written.error }, written.error.summary));

      // `fileWatcherStopped` is true whenever this declaration named a file
      // watcher, because the state flip to `orphaned` above is itself what
      // stops it: `Watcher.tick()` only lists `{ state: 'active', hasFileWatcher:
      // true }` declarations (`watcher.ts`), so the very next tick excludes
      // this one with no further action needed here (`10-design.md` § "File
      // watcher directory": "Watching stops immediately").
      return ok({
        declarationId: id,
        generation: existing.generation,
        cancelledJobs: written.value.cancelledJobs,
        revokedGrants: written.value.revokedGrants,
        retainedJournalEntries,
        cloneLeftOnDisk: true,
        fileWatcherStopped: existing.fileWatcher !== null,
      });
    },

    async remove(id: DeclarationId, _actor: ActorRef): Promise<Outcome<void, DeclarationError>> {
      const existing = await get(id);
      if (!existing) return err(declarationError({ code: 'not-found' }, `no declaration '${id}'`));
      if (existing.state !== 'orphaned') {
        return err(declarationError({ code: 'not-orphaned' }, `declaration '${id}' is still active`));
      }

      const cloneCheck = withDb(volumeRoot, (db) => {
        const rows = db.prepare('SELECT state FROM clone WHERE declaration_id = ?').all(id) as unknown as { state: string }[];
        return rows[0] ?? null;
      });
      if (!cloneCheck.ok) return err(declarationError({ code: 'store-failed', cause: cloneCheck.error }, cloneCheck.error.summary));
      const rowSaysPresent = cloneCheck.value !== null && cloneCheck.value.state !== 'absent' && cloneCheck.value.state !== 'evicted';
      // The row is a report, not a source of truth (the same rule
      // `CloneStore` itself follows): a clone directory can exist with no
      // row at all — `ensure()` died before its first write, or the row was
      // otherwise lost — and a DB-only check would let `declaration.remove`
      // through while an untracked clone is left on disk (review finding #4).
      const directoryPresent = existsSync(path.join(volumeRoot, 'clones', id));
      if (rowSaysPresent || directoryPresent) {
        return err(declarationError({ code: 'clone-still-present' }, `a clone for '${id}' still exists — run clone.remove first`));
      }

      // `10-design.md` § "File watcher directory": "`declaration.remove`
      // refuses while the directory holds anything, on the same principle as
      // `clone.remove` — a watched file the service accepted is a copy
      // nobody else may hold." `watcher-inboxes/<id>` is `watcher.ts`'s own
      // path convention (`inboxRootFor`), inlined here rather than imported
      // because Declarations is L1 and Watcher is L2 — dependencies point
      // downward only (`10-design.md` § Module boundaries). The pending
      // pull-request list lives outside that tree (`pending-pull-requests.ts`), so an
      // empty list never counts as "holds anything" — but each entry in it is a pull
      // request the watcher is still following, and removal would discard it (S50.6).
      const inboxFileCount = countFiles(path.join(volumeRoot, 'watcher-inboxes', id));
      const pendingCount = countPendingPullRequests(volumeRoot, id);
      const watcherFileCount = inboxFileCount + pendingCount;
      if (watcherFileCount > 0) {
        const held = [inboxFileCount > 0 ? `${inboxFileCount} file(s) in the file-watcher directory` : null, pendingCount > 0 ? `${pendingCount} pull request(s) in its pending list` : null].filter((part) => part !== null).join(' and ');
        return err(declarationError({ code: 'watcher-directory-not-empty', files: watcherFileCount }, `the watcher for '${id}' still holds ${held}`));
      }

      const deleted = withDb(volumeRoot, (db) => {
        db.prepare('DELETE FROM declaration WHERE id = ? AND generation = ?').run(id, existing.generation);
      });
      if (!deleted.ok) return err(declarationError({ code: 'store-failed', cause: deleted.error }, deleted.error.summary));

      return ok(undefined);
    },

    effectiveGrant(
      contract: ContractCapabilitySet,
      ceiling: DeploymentCeiling,
      declaration: Declaration | null,
      session: SessionGrant,
    ): EffectiveGrant {
      const result = new Set<CapabilityName>();
      for (const capability of session as unknown as ReadonlySet<CapabilityName>) {
        if (!contract.has(capability)) continue;
        if (!ceiling.has(capability)) continue;
        if (capabilityScopeOf(capability) === 'declaration') {
          if (declaration === null) continue;
          if (!declaration.capabilityGrant.has(capability)) continue;
        }
        result.add(capability);
      }
      return result as unknown as EffectiveGrant;
    },

    /**
     * Excludes a declared prefix on *either* direction of overlap with a
     * stripped one — not just "declared starts with stripped" (a declared
     * `.github/workflows/release.yml` under stripped `.github/workflows/`),
     * but also "stripped starts with declared" (a declared `.github/`
     * reaching over stripped `.github/workflows/`). The latter previously
     * survived unfiltered: `.github/`.startsWith('.github/workflows/')` is
     * false, so it passed through and authorized exactly the unattended
     * write invariant A4 exists to stop. `PathPrefix` has no "prefix minus
     * an excluded sub-path" shape, so a broader declared prefix that
     * reaches into stripped territory is dropped whole (fail closed) rather
     * than partially carved — the same trade the design already makes by
     * stripping whole prefixes rather than narrowing them.
     */
    effectiveWritablePrefixes(declaration: Declaration, profile: ActorProfile): readonly PathPrefix[] {
      if (profile.strippedPathPrefixes.length === 0) return declaration.writablePathPrefixes;
      return declaration.writablePathPrefixes.filter(
        (prefix) =>
          !profile.strippedPathPrefixes.some(
            (stripped) => (prefix as unknown as string).startsWith(stripped as unknown as string) || (stripped as unknown as string).startsWith(prefix as unknown as string),
          ),
      );
    },

    /**
     * Writes and reads through `tx`, never around it. Bumping the epoch is how
     * a declaration's outstanding grants are invalidated, so it has to commit
     * with whatever the caller is committing — an epoch raised outside the
     * caller's transaction survives its rollback, leaving every grant revoked
     * for a change that never happened. It returns an `Outcome` so that a
     * refused write, a missing row or a value that fails validation has a
     * channel of its own — a bare `GrantEpoch` could only report those as
     * epoch zero, which is indistinguishable from a real, current epoch.
     *
     * The read-back goes through `tx.all` for the same reason, and it is why
     * `run` alone was not enough: a second connection cannot see the caller's
     * uncommitted increment, so it would return a stale epoch — the one value
     * this member exists to produce.
     *
     * Exercised end to end as of S14: `amend` calls this (through its own
     * local transaction, see `withLocalTransaction` above) whenever
     * `capabilityGrant` actually changes, which is what lets a narrowing
     * reach a live MCP session on its next call.
     */
    bumpGrantEpoch(id: DeclarationId, tx: StoreTransaction): Outcome<GrantEpoch, DeclarationError> {
      return bumpGrantEpochImpl(id, clock.now(), tx);
    },

    remoteHostAllowlist(): readonly RemoteHost[] {
      return deps.remoteHostAllowlist;
    },
  };
}

export type { EvictionBlocker };
