import { PATCH_PREVIEW_BYTES } from '../shared/diff-preview.ts';
import { err, ok, type Outcome } from '../shared/outcome.ts';
import { hostError, type HostError } from './errors.ts';
import { pullActivityQuery, readPullRequestActivity } from './github-activity.ts';
import type { PrDashboardData, PrDiffData, PullRequestOverview } from './types.ts';

const JSON_MEDIA_TYPE = 'application/vnd.github+json';
const PAGE_SIZE = 25;

export function publicGitHubRepositoryUrl(cloneUrl: string): URL | null {
  const match = /^https:\/\/github\.com\/([a-z0-9-]+)\/([a-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(cloneUrl);
  if (!match || match[2] === '.' || match[2] === '..') return null;
  return new URL(`https://api.github.com/repos/${match[1]}/${match[2]}/`);
}

function invalidResponse(): HostError {
  return hostError({ code: 'server-error', status: 502, attempts: 1 }, 'GitHub returned an invalid pull request response');
}

type PublicPull = {
  readonly number: number;
  readonly created_at: string;
  readonly updated_at: string;
  readonly merged_at: string | null | undefined;
};

function listedPull(value: unknown): PublicPull | null {
  if (typeof value !== 'object' || value === null) return null;
  const pull = value as Partial<PublicPull>;
  if (!Number.isSafeInteger(pull.number) || !pull.number || pull.number < 1 ||
      typeof pull.created_at !== 'string' || !Number.isFinite(Date.parse(pull.created_at)) ||
      typeof pull.updated_at !== 'string' || !Number.isFinite(Date.parse(pull.updated_at))) return null;
  if (pull.merged_at != null && (typeof pull.merged_at !== 'string' || !Number.isFinite(Date.parse(pull.merged_at)))) return null;
  return { number: pull.number, created_at: pull.created_at, updated_at: pull.updated_at, merged_at: pull.merged_at };
}

export function createPublicGitHubReader(request: typeof fetch = fetch) {
  async function get(url: URL, signal: AbortSignal, accept = JSON_MEDIA_TYPE): Promise<Outcome<Response, HostError>> {
    try {
      const response = await request(url, { signal, redirect: 'error', headers: { Accept: accept, 'User-Agent': 'SubZeroDev.GitService' } });
      if (response.ok) return ok(response);
      await response.body?.cancel();
      const retryAfter = response.headers.get('retry-after');
      if (response.status === 429 || (response.status === 403 && (retryAfter || response.headers.get('x-ratelimit-remaining') === '0'))) {
        const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000;
        const retryAfterSeconds = Math.ceil(Number(retryAfter)) || Math.max(60, Math.ceil((reset - Date.now()) / 1000));
        return err(hostError({ code: 'rate-limited', retryAfterSeconds }, 'GitHub temporarily rate limited public pull request reads'));
      }
      if (response.status === 404) return err(hostError({ code: 'not-found', resource: 'pull request or repository' }, 'GitHub could not find this public pull request or repository'));
      return err(hostError({ code: 'server-error', status: response.status, attempts: 1 }, `GitHub returned HTTP ${response.status} for a public pull request read`));
    } catch {
      return err(hostError({ code: 'unreachable' }, 'could not reach GitHub for a public pull request read'));
    }
  }

  async function detail(repository: URL, number: number, date: 'created_at' | 'merged_at', signal: AbortSignal): Promise<Outcome<PullRequestOverview, HostError>> {
    const response = await get(new URL(`pulls/${number}`, repository), signal);
    if (!response.ok) return response;
    const value: unknown = await response.value.json().catch(() => null);
    if (!value || typeof value !== 'object') return err(invalidResponse());
    const pull = value as Record<string, unknown>;
    const { html_url: url, title, changed_files: changedFiles, additions, deletions } = pull;
    const at = pull[date];
    if (pull.number !== number || typeof url !== 'string' || !url.startsWith('https://github.com/') ||
        typeof title !== 'string' || typeof at !== 'string' || !Number.isFinite(Date.parse(at)) ||
        typeof changedFiles !== 'number' || typeof additions !== 'number' || typeof deletions !== 'number') return err(invalidResponse());
    return ok({ number, url, title, at, changedFiles, additions, deletions });
  }

  async function latest(repository: URL, base: string, state: 'open' | 'closed', signal: AbortSignal): Promise<Outcome<PullRequestOverview | null, HostError>> {
    const list = new URL('pulls', repository);
    list.search = new URLSearchParams({
      base, state, sort: state === 'open' ? 'created' : 'updated', direction: 'desc',
      per_page: String(state === 'open' ? 1 : PAGE_SIZE),
    }).toString();
    let merged: { readonly number: number; readonly time: number } | null = null;
    for (let page = 1; !signal.aborted; page++) {
      list.searchParams.set('page', String(page));
      const response = await get(list, signal);
      if (!response.ok) return response;
      const values = await response.value.json().catch(() => null);
      if (!Array.isArray(values)) return err(invalidResponse());
      let updated = Infinity;
      for (const value of values) {
        const pull = listedPull(value);
        if (!pull) return err(invalidResponse());
        if (state === 'open') return detail(repository, pull.number, 'created_at', signal);
        updated = Date.parse(pull.updated_at);
        if (pull.merged_at === undefined) return err(invalidResponse());
        if (pull.merged_at === null) continue;
        const time = Date.parse(pull.merged_at);
        if (merged === null || time > merged.time || (time === merged.time && pull.number > merged.number)) merged = { number: pull.number, time };
      }
      // GitHub sorts by update time, an upper bound on the merge time.
      if (!response.value.headers.get('link')?.includes('rel="next"') || (merged && updated < merged.time)) break;
    }
    if (signal.aborted) return err(hostError({ code: 'unreachable' }, 'the pull request overview was cancelled'));
    return merged ? detail(repository, merged.number, 'merged_at', signal) : ok(null);
  }

  return {
    async dashboard(repository: URL, base: string, signal: AbortSignal, activityAt?: string): Promise<Outcome<PrDashboardData, HostError>> {
      const [open, merged, activity] = await Promise.all([
        latest(repository, base, 'open', signal),
        latest(repository, base, 'closed', signal),
        activityAt === undefined ? undefined : readPullRequestActivity(activityAt, async (page) => {
          const response = await get(new URL(`pulls?${pullActivityQuery(base, page)}`, repository), signal);
          return response.ok ? response.value.json().catch(() => null) : null;
        }, signal),
      ]);
      if (!open.ok) return open;
      if (!merged.ok) return merged;
      return ok({ base, open: open.value, merged: merged.value, ...(activity === undefined ? {} : { activity }) });
    },

    async diff(repository: URL, number: number, signal: AbortSignal): Promise<Outcome<PrDiffData, HostError>> {
      const response = await get(new URL(`pulls/${number}`, repository), signal, 'application/vnd.github.diff');
      if (!response.ok) return response;
      const reader = response.value.body?.getReader();
      if (!reader) return err(invalidResponse());
      const decoder = new TextDecoder();
      let text = '';
      let remaining = PATCH_PREVIEW_BYTES;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) return ok({ patch: { text: text + decoder.decode(), truncated: false } });
          text += decoder.decode(chunk.value.subarray(0, remaining), { stream: true });
          if (chunk.value.length > remaining) {
            await reader.cancel();
            return ok({ patch: { text, truncated: true } });
          }
          remaining -= chunk.value.length;
        }
      } catch {
        return err(hostError({ code: 'unreachable' }, 'could not finish reading the public pull request diff'));
      } finally {
        reader.releaseLock();
      }
    },
  };
}
