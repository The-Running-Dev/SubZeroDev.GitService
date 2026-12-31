import type { PrActivity } from './types.ts';

const HOUR_MS = 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * HOUR_MS;
const WEEK_COUNT = 4;
const PAGE_SIZE = 50;
const MAX_PAGES = 20;

export function pullActivityQuery(base: string, page: number): string {
  return new URLSearchParams({ base, state: 'all', sort: 'updated', direction: 'desc',
    per_page: String(PAGE_SIZE), page: String(page) }).toString();
}

export async function readPullRequestActivity(
  now: string,
  readPage: (page: number) => Promise<unknown>,
  signal: AbortSignal,
): Promise<PrActivity | null> {
  const end = Date.parse(now);
  const today = new Date(end).setUTCHours(0, 0, 0, 0);
  const start = today - WEEK_COUNT * WEEK_MS + 24 * HOUR_MS;
  const weeks = Array.from({ length: WEEK_COUNT }, (_, index) => ({
    start: new Date(start + index * WEEK_MS).toISOString().slice(0, 10), opened: 0, merged: 0,
  }));
  const seen = new Set<number>();
  const mergeTimes: number[] = [];

  for (let page = 1; page <= MAX_PAGES && !signal.aborted; page++) {
    const pulls = await readPage(page);
    if (!Array.isArray(pulls) || signal.aborted) return null;
    let updated = Infinity;
    for (const value of pulls) {
      if (!value || typeof value !== 'object') return null;
      const { number, created_at, updated_at, merged_at } = value as Record<string, unknown>;
      const created = typeof created_at === 'string' ? Date.parse(created_at) : NaN;
      updated = typeof updated_at === 'string' ? Date.parse(updated_at) : NaN;
      const merged = merged_at === null ? null : typeof merged_at === 'string' ? Date.parse(merged_at) : NaN;
      if (typeof number !== 'number' || !Number.isSafeInteger(number) || !Number.isFinite(created) ||
          !Number.isFinite(updated) || (merged !== null && (!Number.isFinite(merged) || merged < created))) return null;
      if (seen.has(number)) continue;
      seen.add(number);
      if (created >= start && created <= end) weeks[Math.floor((created - start) / WEEK_MS)]!.opened++;
      if (merged !== null && merged >= start && merged <= end) {
        weeks[Math.floor((merged - start) / WEEK_MS)]!.merged++;
        mergeTimes.push((merged - created) / HOUR_MS);
      }
    }
    // The next page's updated times bound its opening and merge times.
    if (pulls.length < PAGE_SIZE || updated < start) {
      mergeTimes.sort((a, b) => a - b);
      const middle = Math.floor(mergeTimes.length / 2);
      const medianMergeHours = mergeTimes.length === 0 ? null
        : (mergeTimes[middle]! + mergeTimes[Math.floor((mergeTimes.length - 1) / 2)]!) / 2;
      return { weeks, medianMergeHours };
    }
  }
  // An incomplete read would undercount activity.
  return null;
}
