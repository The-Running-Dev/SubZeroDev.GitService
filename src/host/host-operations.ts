import type { Clock } from '../clock/clock.ts';
import type { CallContext, DomainOperation } from '../shared/call-context.ts';
import { withParkScope, type ParkSink } from '../shared/park-sink.ts';
import type { GitSha, OperationId, RegistryToolName } from '../shared/brands.ts';
import type { Journal } from '../journal/journal.ts';
import type { TerminalState } from '../journal/types.ts';
import type { CredentialBinding, Exec } from '../exec/exec.ts';
import type { CredentialResolver } from '../credentials/credentials.ts';
import { success, validation, authorization, precondition, timeout as timeoutResult, upstream, infrastructure, type ToolResult } from '../result/envelope.ts';
import { diagnosticsFor } from '../shared/diagnostics.ts';
import type { Outcome } from '../shared/outcome.ts';
import type { ModuleErrorBase } from '../shared/result-kind.ts';
import type { HostAdapter } from './github-adapter.ts';
import { hostError, type HostError } from './errors.ts';
import type {
  ChecksAwaitData,
  ChecksAwaitInput,
  ChecksStatusData,
  ChecksStatusInput,
  CreatePullRequestInput,
  PrCommentsData,
  PrCommentsInput,
  PrDashboardData,
  PrDashboardInput,
  PrDiffData,
  PrEnableAutoMergeData,
  PrEnableAutoMergeInput,
  PrListData,
  PrListInput,
  PrOpenData,
  PrStatusData,
  PrStatusInput,
} from './types.ts';

const POLL_INTERVAL_SECONDS_DEFAULT = 15;

export interface HostOperations {
  readonly createPullRequest: DomainOperation<CreatePullRequestInput, PrOpenData>;
  readonly readPullRequest: DomainOperation<PrStatusInput, PrStatusData>;
  readonly listPullRequests: DomainOperation<PrListInput, PrListData>;
  readonly readPrDashboard: DomainOperation<PrDashboardInput, PrDashboardData>;
  readonly readPrDiff: DomainOperation<PrStatusInput, PrDiffData>;
  readonly readPullRequestComments: DomainOperation<PrCommentsInput, PrCommentsData>;
  readonly enableAutoMerge: DomainOperation<PrEnableAutoMergeInput, PrEnableAutoMergeData>;
  readonly readChecks: DomainOperation<ChecksStatusInput, ChecksStatusData>;
  readonly awaitChecks: DomainOperation<ChecksAwaitInput, ChecksAwaitData>;
}

export interface HostOperationsDependencies {
  readonly clock: Clock;
  readonly adapter: HostAdapter;
  /**
   * Every host mutation writes an `applied` journal step **before** the
   * network call — see `hostMutation` below for why that ordering is the
   * whole point.
   */
  readonly journal: Pick<Journal, 'appendStep'>;
  /** Reads the clone's current head, for the two check tools' null `ref`. */
  readonly headShaFor: (ctx: CallContext) => Promise<GitSha | null>;
  /**
   * The declaration's `RepositoryConfig.requiredChecks`, for `awaitChecks`'s
   * `required-check-failed` terminal judgement (issue #47). Absent — the
   * default — means no check this declaration runs is declared required, so
   * the wait never treats a failure as terminal.
   *
   * `null` is **not** the same answer as `[]`: it means the declaration's
   * required checks could not be read at all, and the wait refuses rather
   * than reporting a failing check as a clean pass. An empty list is a
   * declaration that requires nothing; `null` is a declaration that has not
   * been heard from.
   */
  readonly requiredChecksFor?: (ctx: CallContext) => Promise<readonly string[] | null>;
  /**
   * The three-step credential preparation — declaration, the reference's own
   * allowed-host check, resolution — run **here** rather than inside the
   * adapter, and mapped through `moduleErrorToToolResult` so the error keeps
   * its own kind. An allowed-host denial is `authorization`: a permanent
   * refusal that no retry will fix. Inside the adapter it could only have come
   * back as a `HostError`, whose every variant is either `upstream` or a
   * repository-state `precondition` — so the denial would have read as a
   * retryable dependency failure, and the git path (which does exactly this,
   * one layer up) and the host path would disagree about the same failure.
   */
  readonly prepareCredential?: (ctx: CallContext) => Promise<Outcome<CredentialBinding | null, ModuleErrorBase>>;
  /**
   * Where a prepared binding is left for the adapter to read, keyed by
   * `operationId` so concurrent calls never see each other's. The composition
   * root owns the map and hands the same one to both — the same seam
   * `credentialEnv` already is between `CredentialResolver` and `Exec`.
   */
  readonly credentialBindings?: Map<OperationId, CredentialBinding | null>;
  /**
   * Where a `TerminalState` this module observed is left for the dispatch
   * pipeline's settle to read, keyed by `operationId` (`20-contract.md`
   * § Dispatch pipeline, **R11**). Written only where a terminal condition is
   * *observed* — a merge conflict, a required check concluding red, a wait
   * running out — and by nothing else. Absent, nothing is reported.
   */
  readonly terminalSink?: Map<OperationId, TerminalState>;
  /**
   * Where a mutating call whose `gh` child ended `signalled` asks the pipeline
   * to park it (`20-contract.md` § Dispatch pipeline, **R13**). Wired to every
   * writer and the pipeline, or to none.
   */
  readonly parkSink?: ParkSink;
  /**
   * Where an `auth-rejected` result is remembered, so the host path marks the
   * credential failing for that declaration exactly as the git path does
   * (`20-contract.md` § Error semantics › Host adapter). Absent, nothing is
   * marked — a rejection still reads as `upstream`.
   */
  readonly credentials?: Pick<CredentialResolver, 'markFailing'>;
  readonly exec?: Pick<Exec, 'runGit'>;
  readonly pollIntervalSeconds?: number;
  /** Injectable so a wait test does not spend real seconds. */
  readonly sleep?: (ms: number) => Promise<void>;
}

function realSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Maps any `ModuleErrorBase`-shaped error by its own `resultKind` — which is the whole point: an `authorization` denial stays `authorization`. */
function moduleErrorToToolResult(error: ModuleErrorBase): ToolResult<never> {
  switch (error.resultKind) {
    case 'validation':
      return validation(error.summary, []);
    case 'precondition':
      return precondition(error.summary, []);
    case 'authorization':
      return authorization(error.summary, []);
    case 'upstream':
      return upstream(error.summary, null);
    case 'timeout':
      return timeoutResult(error.summary, 0);
    default:
      return infrastructure(error.summary);
  }
}

/**
 * `20-contract.md` § Error semantics › Host adapter, one row at a time.
 *
 * The row that matters most is `rate-limited` → **`upstream`, never
 * `precondition`**: the design records that exact misclassification as a
 * defect it had. A rate limit is an unavailable dependency, not a repository
 * state, and telling an operator their repository is in a bad state when the
 * host is simply busy sends them to fix something that is not broken.
 */
export function hostErrorToToolResult(error: HostError): ToolResult<never> {
  switch (error.code) {
    case 'rate-limited':
      return upstream(error.summary, error.retryAfterSeconds);
    case 'unreachable':
    case 'server-error':
    case 'auth-rejected':
      return upstream(error.summary, null);
    case 'merge-conflict':
      return precondition(error.summary, [
        { path: 'branch', rule: 'merge-conflict', message: error.pullRequest.branch as string },
        { path: 'headSha', rule: 'merge-conflict', message: error.headSha as string },
        { path: 'baseSha', rule: 'merge-conflict', message: error.baseSha as string },
      ]);
    case 'head-moved':
      return precondition(error.summary, [
        { path: 'pullRequest', rule: 'head-moved', message: String(error.pullRequest.number) },
        { path: 'expectedHeadSha', rule: 'head-moved', message: error.expectedHeadSha as string },
        { path: 'headSha', rule: 'head-moved', message: error.headSha as string },
      ]);
    case 'required-check-failed':
      // Both fields, because `TerminalState.required-check-failed` needs both:
      // a check name with no pull request tells an operator that something
      // failed but not where to go and look.
      return precondition(error.summary, [
        { path: 'check', rule: 'required-check-failed', message: error.check },
        { path: 'pullRequest', rule: 'required-check-failed', message: String(error.pullRequest.number) },
      ]);
    case 'not-found':
      return precondition(error.summary, [{ path: 'resource', rule: 'not-found', message: error.resource }]);
    case 'timed-out':
      return timeoutResult(error.summary, error.limitSeconds);
    default:
      return infrastructure((error as HostError).summary);
  }
}

export function createHostOperations(deps: HostOperationsDependencies): HostOperations {
  const { clock, adapter } = deps;
  const sleep = deps.sleep ?? realSleep;
  const pollIntervalSeconds = deps.pollIntervalSeconds ?? POLL_INTERVAL_SECONDS_DEFAULT;
  const requiredChecksFor = deps.requiredChecksFor ?? (async () => []);

  /**
   * An `auth-rejected` observed during a call, by `operationId`. `failWith` is
   * synchronous and sits on every adapter failure path, so it only notes the
   * rejection; `withCredential` awaits the mark once the call has returned.
   */
  const rejections = new Map<OperationId, Extract<HostError, { code: 'auth-rejected' }>>();

  async function markRejection(ctx: CallContext): Promise<void> {
    const rejection = rejections.get(ctx.operationId);
    if (rejection === undefined) return;
    rejections.delete(ctx.operationId);
    await deps.credentials?.markFailing(rejection.ref, rejection.declarationId, `the host refused this credential: ${rejection.summary.slice(0, 200)}`);
  }

  /** Records the terminal state a host error names, when it names one, then maps it as ever. */
  function failWith(ctx: CallContext, error: HostError): ToolResult<never> {
    if (error.code === 'auth-rejected') rejections.set(ctx.operationId, error);
    if (error.code === 'merge-conflict') {
      deps.terminalSink?.set(ctx.operationId, { kind: 'merge-conflict', branch: error.pullRequest.branch, headSha: error.headSha, baseSha: error.baseSha });
    } else if (error.code === 'head-moved') {
      deps.terminalSink?.set(ctx.operationId, { kind: 'head-moved', pullRequest: error.pullRequest, expectedHeadSha: error.expectedHeadSha, headSha: error.headSha });
    } else if (error.code === 'required-check-failed') {
      deps.terminalSink?.set(ctx.operationId, { kind: 'required-check-failed', check: error.check, pullRequest: error.pullRequest });
    }
    return hostErrorToToolResult(error);
  }

  /** A wait that ran out. `checks_await` is the registry's only `monitoring-wait`. */
  function waitTimedOut(ctx: CallContext, summary: string, limitSeconds: number, startedMonotonicMs: number): ToolResult<never> {
    const waitedSeconds = Math.max(0, Math.round((clock.monotonicMs() - startedMonotonicMs) / 1000));
    deps.terminalSink?.set(ctx.operationId, { kind: 'wait-timeout', waitedSeconds, tool: 'checks_await' as RegistryToolName });
    return timeoutResult(summary, limitSeconds);
  }

  /**
   * The `required-check-failed` judgement (issue #47), factored out because
   * it runs on **every poll** rather than once the last check concludes. A
   * required check that has already failed is terminal the moment it
   * concludes: waiting for the rest would turn the terminal state the
   * contract names into a `wait-timeout` whenever a slower informational
   * check outlives the deadline.
   *
   * Returns the result the wait owes its caller, or `null` to carry on
   * waiting. Every branch that cannot reach a verdict refuses rather than
   * falling through to the ordinary success envelope — a wait that answers
   * "every check concluded" while a required one is red is the one answer
   * that is certainly wrong.
   */
  async function requiredCheckFailure(
    ctx: CallContext,
    ref: GitSha,
    checks: readonly ChecksAwaitData['checks'][number][],
  ): Promise<ToolResult<never> | null> {
    const failed = checks.filter((check) => check.conclusion === 'failure');
    if (failed.length === 0) return null;

    // Fails closed. An unreadable or unparseable declaration config cannot
    // say which checks are required, and answering "none are" would invert a
    // safety judgement on a stray comma.
    const requiredChecks = await requiredChecksFor(ctx);
    if (requiredChecks === null) {
      return precondition(
        `a check at ${ref} concluded failure and the declaration's required checks could not be read, so the wait cannot say whether it was required`,
        [{ path: 'requiredChecks', rule: 'unreadable', message: failed.map((check) => check.name).join(', ') }],
      );
    }

    // `RepositoryConfig.requiredChecks` names checks by this repository's own
    // convention, so a failure outside that list (a merely informational
    // check, say) leaves the wait exactly as it was before this variant
    // existed.
    const failedRequired = failed.find((check) => requiredChecks.includes(check.name));
    if (!failedRequired) return null;

    const openPullRequests = await adapter.listPullRequests(ctx, 'open');
    // A lookup that failed is not evidence that there is no pull request.
    // Reporting the wait as concluded here would hide a red required check
    // behind a rate limit.
    if (!openPullRequests.ok) return failWith(ctx, openPullRequests.error);

    const pullRequest = openPullRequests.value.find((pr) => pr.headSha === ref) ?? null;
    if (pullRequest === null) {
      // `HostError.required-check-failed` requires a `PullRequestRef` — an
      // operator sent a check name with nowhere to look is not sent anywhere
      // — so a required failure on a ref with no open pull request (a push
      // before one exists) cannot raise the terminal state. It still refuses,
      // naming what is missing, rather than reporting a pass.
      return precondition(
        `required check '${failedRequired.name}' concluded failure at ${ref}, and no open pull request has that commit as its head`,
        [
          { path: 'check', rule: 'required-check-failed', message: failedRequired.name },
          { path: 'pullRequest', rule: 'not-found', message: ref as string },
        ],
      );
    }

    return failWith(
      ctx,
      hostError(
        { code: 'required-check-failed', check: failedRequired.name, pullRequest: pullRequest.ref },
        `required check '${failedRequired.name}' concluded failure on pull request #${pullRequest.ref.number}`,
      ),
    );
  }

  /**
   * A host mutation's effect lands on the host, where local pre-state cannot
   * see it. `classify()` distinguishes "never ran" from "ran and crashed"
   * using pre-state for a local mutation — and that signal is blind here,
   * because opening a pull request changes nothing in the clone.
   *
   * The journal step is what closes that. Written **before** the network call,
   * it means a process killed between the step and the call leaves an entry
   * with a step and an unchanged tree, which `classify` refuses to call
   * `nothing-happened` and the descriptor parks. Written after, the same kill
   * would leave no step and an unchanged tree — indistinguishable from a call
   * that never happened, and a retry would open a second pull request.
   *
   * Parking is the correct outcome and not a shortfall: the service cannot
   * tell from here whether the pull request exists, and an operator looking at
   * the host can.
   */
  async function hostMutation<TData>(ctx: CallContext, step: string, call: () => Promise<ToolResult<TData>>): Promise<ToolResult<TData>> {
    const appended = await deps.journal.appendStep(ctx.operationId, step);
    if (!appended.ok) {
      // The step could not be written, so the crash window would be
      // unrecoverable. Refuse before the network call rather than accept an
      // effect nothing can classify.
      return infrastructure(`could not record the '${step}' journal step before the host call: ${appended.error.summary}`);
    }
    return withParkScope(deps.parkSink, ctx.operationId, call);
  }

  async function resolveRef(ctx: CallContext, requested: GitSha | null): Promise<GitSha | null> {
    return requested ?? (await deps.headShaFor(ctx));
  }

  /**
   * Prepares the credential, leaves it where the adapter will find it, runs
   * the call, and clears it again — cleared in a `finally`, so a thrown error
   * cannot leave a resolved binding sitting in a process-lifetime map.
   *
   * A preparation failure never reaches the adapter at all. It is mapped here,
   * where `authorization` survives as `authorization`.
   */
  async function withCredential<TData>(ctx: CallContext, call: () => Promise<ToolResult<TData>>): Promise<ToolResult<TData>> {
    if (!deps.prepareCredential || !deps.credentialBindings) return call();

    const prepared = await deps.prepareCredential(ctx);
    if (!prepared.ok) return moduleErrorToToolResult(prepared.error);

    deps.credentialBindings.set(ctx.operationId, prepared.value);
    try {
      return await call();
    } finally {
      deps.credentialBindings.delete(ctx.operationId);
      await markRejection(ctx);
    }
  }

  return {
    async createPullRequest(ctx, input): Promise<ToolResult<PrOpenData>> {
      const startedAtMs = clock.monotonicMs();
      return withCredential(ctx, () => hostMutation(ctx, 'host.createPullRequest', async () => {
        const created = await adapter.createPullRequest(ctx, input);
        if (!created.ok) return failWith(ctx, created.error);
        return success(`opened pull request #${created.value.number}`, { ref: created.value }, diagnosticsFor(ctx, startedAtMs, clock));
      }));
    },

    async readPullRequest(ctx, input): Promise<ToolResult<PrStatusData>> {
      const startedAtMs = clock.monotonicMs();
      return withCredential(ctx, async () => {
        const status = await adapter.readPullRequest(ctx, input.number);
        if (!status.ok) return failWith(ctx, status.error);
        return success(`pull request #${input.number} is ${status.value.state}`, { status: status.value }, diagnosticsFor(ctx, startedAtMs, clock));
      });
    },

    async listPullRequests(ctx, input): Promise<ToolResult<PrListData>> {
      const startedAtMs = clock.monotonicMs();
      return withCredential(ctx, async () => {
        const listed = await adapter.listPullRequests(ctx, input.state);
        if (!listed.ok) return failWith(ctx, listed.error);
        return success(`${listed.value.length} pull request(s)`, { pullRequests: listed.value }, diagnosticsFor(ctx, startedAtMs, clock));
      });
    },

    async readPrDashboard(ctx, input): Promise<ToolResult<PrDashboardData>> {
      const startedAtMs = clock.monotonicMs();
      return withCredential(ctx, async () => {
        const overview = await adapter.readPrDashboard(ctx, input.includeActivity);
        if (!overview.ok) return failWith(ctx, overview.error);
        return success('pull request overview', overview.value, diagnosticsFor(ctx, startedAtMs, clock));
      });
    },

    async readPrDiff(ctx, input): Promise<ToolResult<PrDiffData>> {
      const startedAtMs = clock.monotonicMs();
      if (!Number.isSafeInteger(input.number) || input.number < 1) {
        return validation('a positive pull request number is required', [{ path: 'number', rule: 'positive-integer', message: 'expected a positive integer' }]);
      }
      return withCredential(ctx, async () => {
        const diff = await adapter.readPrDiff(ctx, input.number);
        if (!diff.ok) return failWith(ctx, diff.error);
        return success(`pull request #${input.number} changes`, diff.value, diagnosticsFor(ctx, startedAtMs, clock));
      });
    },

    async readPullRequestComments(ctx, input): Promise<ToolResult<PrCommentsData>> {
      const startedAtMs = clock.monotonicMs();
      return withCredential(ctx, async () => {
        const comments = await adapter.readPullRequestComments(ctx, input.number);
        if (!comments.ok) return failWith(ctx, comments.error);
        // Bodies are carried through verbatim as data. Nothing here reads them,
        // and the registry entry is annotated `untrustedOutput` so no consumer
        // mistakes them for instructions.
        return success(
          `${comments.value.length} comment(s) on pull request #${input.number}`,
          { comments: comments.value },
          diagnosticsFor(ctx, startedAtMs, clock),
        );
      });
    },

    async enableAutoMerge(ctx, input): Promise<ToolResult<PrEnableAutoMergeData>> {
      const startedAtMs = clock.monotonicMs();
      return withCredential(ctx, () => hostMutation(ctx, 'host.enableAutoMerge', async () => {
        const enabled = await adapter.enableAutoMerge(ctx, input.number, input.expectedHeadSha);
        if (!enabled.ok) return failWith(ctx, enabled.error);
        return success(
          `auto-merge enabled on pull request #${input.number}`,
          { number: input.number, autoMergeEnabled: true },
          diagnosticsFor(ctx, startedAtMs, clock),
        );
      }));
    },

    async readChecks(ctx, input): Promise<ToolResult<ChecksStatusData>> {
      const startedAtMs = clock.monotonicMs();
      const ref = await resolveRef(ctx, input.ref);
      if (ref === null) return precondition('no commit to read checks for: the clone has no resolvable head', []);
      return withCredential(ctx, async () => {
        const checks = await adapter.readChecks(ctx, ref);
        if (!checks.ok) return failWith(ctx, checks.error);
        return success(`${checks.value.length} check(s) at ${ref}`, { ref, checks: checks.value }, diagnosticsFor(ctx, startedAtMs, clock));
      });
    },

    /**
     * The registry's only `monitoring-wait`. It holds no lock — the dispatch
     * pipeline releases the materialisation lock before this runs and never
     * takes the mutation lock — so a thirty-minute wait on one repository
     * delays nothing on any other.
     *
     * `input.timeoutSeconds` arrives already clamped to the cap by the
     * pipeline (invariant C6), so this treats it as authoritative rather than
     * re-deriving it. Clamping in two places is how the two drift apart.
     */
    async awaitChecks(ctx, input): Promise<ToolResult<ChecksAwaitData>> {
      // Every duration here is monotonic (S59): a host clock stepped mid-wait
      // must neither end the wait early nor stretch it past its limit.
      const startedMonotonicMs = clock.monotonicMs();
      const ref = await resolveRef(ctx, input.ref);
      if (ref === null) return precondition('no commit to wait on: the clone has no resolvable head', []);

      const deadlineMs = startedMonotonicMs + Math.max(0, input.timeoutSeconds) * 1000;
      let lastChecks: readonly ChecksAwaitData['checks'][number][] = [];

      return withCredential(ctx, async () => {
      for (;;) {
        const checks = await adapter.readChecks(ctx, ref);
        if (!checks.ok) {
          // A rate limit backs off and keeps waiting rather than failing the
          // wait — the contract's own note that "monitoring waits back off
          // with jitter". Everything else is terminal for the wait.
          //
          // The backoff is clamped to what is left of the deadline. A
          // retry-after of an hour against a wait with a second left would
          // otherwise sleep for the hour and only then notice the cap, which
          // is the bounded-wait guarantee broken by the one path that looks
          // like it is honouring it.
          if (checks.error.code === 'rate-limited') {
            const remainingMs = deadlineMs - clock.monotonicMs();
            const backoffMs = checks.error.retryAfterSeconds * 1000 + Math.floor(Math.random() * 1000);
            if (remainingMs > 0 && backoffMs < remainingMs) {
              await sleep(backoffMs);
              continue;
            }
            return waitTimedOut(
              ctx,
              `checks at ${ref} were still rate-limited when the ${input.timeoutSeconds}s wait ran out`,
              input.timeoutSeconds,
              startedMonotonicMs,
            );
          }
          return failWith(ctx, checks.error);
        }
        lastChecks = checks.value;

        // Issue #47: a check failing is not itself terminal — only a
        // *declared required* one is. Judged on every poll, before the
        // pending count, so a required failure does not sit behind a slower
        // check that is still running.
        const required = await requiredCheckFailure(ctx, ref, lastChecks);
        if (required !== null) return required;

        const pending = lastChecks.filter((check) => check.conclusion === 'pending');
        if (pending.length === 0) {
          const waitedSeconds = Math.round((clock.monotonicMs() - startedMonotonicMs) / 1000);
          return success(
            `every check at ${ref} concluded after ${waitedSeconds}s`,
            { ref, checks: lastChecks, concluded: true, waitedSeconds },
            diagnosticsFor(ctx, startedMonotonicMs, clock),
          );
        }

        if (ctx.signal.aborted) {
          // A cancellation is the caller's own act, not a wait running out, so it
          // reports nothing to the operator.
          return timeoutResult(`the wait on ${ref} was cancelled`, input.timeoutSeconds);
        }
        if (clock.monotonicMs() + pollIntervalSeconds * 1000 >= deadlineMs) {
          return waitTimedOut(
            ctx,
            `checks at ${ref} had not concluded within ${input.timeoutSeconds}s (${pending.length} still pending)`,
            input.timeoutSeconds,
            startedMonotonicMs,
          );
        }
        await sleep(pollIntervalSeconds * 1000);
      }
      });
    },
  };
}
