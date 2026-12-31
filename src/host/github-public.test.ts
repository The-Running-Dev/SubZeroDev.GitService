import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PATCH_PREVIEW_BYTES } from '../shared/diff-preview.ts';
import { createPublicGitHubReader, publicGitHubRepositoryUrl } from './github-public.ts';

const REPO = new URL('https://api.github.com/repos/example/project/');
const DEC_1 = '2026-12-01T10:00:00Z';
const DEC_2 = '2026-12-02T10:00:00Z';
const DEC_3 = '2026-12-03T10:00:00Z';
const DEC_4 = '2026-12-04T10:00:00Z';

function pull(number: number, updated_at: string, merged_at: string | null) {
  return {
    number, created_at: DEC_1, updated_at, merged_at,
    title: `PR ${number}`, html_url: `https://github.com/example/project/pull/${number}`,
    changed_files: 3, additions: 20, deletions: 7,
  };
}

test('public GitHub reads are restricted to repository clone URLs', () => {
  assert.equal(publicGitHubRepositoryUrl('https://github.com/example/project.git')?.href, REPO.href);
  assert.equal(publicGitHubRepositoryUrl('https://github.com/example/project')?.href, REPO.href);
  assert.equal(publicGitHubRepositoryUrl('https://github.com@elsewhere.example/example/project'), null);
  assert.equal(publicGitHubRepositoryUrl('https://github.com/example/..'), null);
  assert.equal(publicGitHubRepositoryUrl('https://github.com/example/project?key=value'), null);
});

test('public dashboard finds the newest merge across pages and the newest open PR on the requested base', async () => {
  const reader = createPublicGitHubReader(async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, REPO.origin);
    assert.equal(new Headers(init?.headers).get('authorization'), null);
    if (url.pathname.endsWith('/pulls/8')) return Response.json(pull(8, DEC_3, DEC_3));
    if (url.pathname.endsWith('/pulls/10')) return Response.json(pull(10, DEC_4, null));
    assert.equal(url.searchParams.get('base'), 'release/1');
    if (url.searchParams.get('state') === 'open') {
      assert.equal(url.searchParams.get('sort'), 'created');
      return Response.json([pull(10, DEC_4, null)]);
    }
    assert.equal(url.searchParams.get('sort'), 'updated');
    if (url.searchParams.get('page') === '1') {
      return Response.json([pull(9, DEC_4, null), pull(7, DEC_4, DEC_2)], { headers: { Link: '<https://unrelated.example/>; rel="next"' } });
    }
    assert.equal(url.searchParams.get('page'), '2');
    return Response.json([pull(8, DEC_3, DEC_3)]);
  });
  const result = await reader.dashboard(REPO, 'release/1', new AbortController().signal);
  assert.ok(result.ok);
  assert.equal(result.value.open?.number, 10);
  assert.equal(result.value.merged?.number, 8);
  assert.equal(result.value.merged.changedFiles, 3);
  assert.equal(result.value.base, 'release/1');
});

test('public dashboard handles repositories with neither open nor merged pull requests', async () => {
  const reader = createPublicGitHubReader(async () => Response.json([]));
  assert.deepEqual(await reader.dashboard(REPO, 'main', new AbortController().signal), {
    ok: true, value: { base: 'main', open: null, merged: null },
  });
});

test('public dashboard aggregates openings and merges across pages without counting overlapping PRs twice', async () => {
  const pages: number[] = [];
  const olderMerge = { ...pull(90, DEC_4, DEC_4), created_at: '2026-11-02T10:00:00Z' };
  const reader = createPublicGitHubReader(async (input) => {
    const url = new URL(String(input));
    if (url.searchParams.get('state') !== 'all') return Response.json([]);
    assert.equal(url.searchParams.get('base'), 'release/1');
    assert.equal(url.searchParams.get('sort'), 'updated');
    assert.equal(url.searchParams.get('direction'), 'desc');
    const size = Number(url.searchParams.get('per_page'));
    const page = Number(url.searchParams.get('page'));
    pages.push(page);
    return Response.json(page === 1
      ? [olderMerge, ...Array.from({ length: size - 1 }, (_, index) => ({
        ...pull(index + 100, DEC_4, null), created_at: '2026-10-28T00:00:00Z',
      }))]
      : [olderMerge, pull(89, DEC_3, DEC_3), { ...pull(88, DEC_2, null), created_at: DEC_2 }]);
  });
  const result = await reader.dashboard(REPO, 'release/1', new AbortController().signal, '2026-12-08T12:00:00Z');
  assert.deepEqual(pages, [1, 2]);
  assert.deepEqual(result, { ok: true, value: { base: 'release/1', open: null, merged: null, activity: {
    weeks: [
      { start: '2026-11-11', opened: 0, merged: 0 }, { start: '2026-11-18', opened: 0, merged: 0 },
      { start: '2026-11-25', opened: 1, merged: 0 }, { start: '2026-12-02', opened: 1, merged: 2 },
    ],
    medianMergeHours: 408,
  } } });
});

test('a failed optional activity read preserves the latest pull request overview', async () => {
  const reader = createPublicGitHubReader(async (input) => {
    return new URL(String(input)).searchParams.get('state') === 'all'
      ? new Response(null, { status: 429 }) : Response.json([]);
  });
  assert.deepEqual(await reader.dashboard(REPO, 'main', new AbortController().signal, DEC_4), {
    ok: true, value: { base: 'main', open: null, merged: null, activity: null },
  });
});

test('public pull request diffs retain the same bounded preview as credentialed diffs', async () => {
  const patch = 'a'.repeat(PATCH_PREVIEW_BYTES - 1) + 'é';
  const reader = createPublicGitHubReader(async (url, init) => {
    assert.equal(String(url), new URL('pulls/8', REPO).href);
    assert.equal(new Headers(init?.headers).get('accept'), 'application/vnd.github.diff');
    return new Response(patch);
  });
  assert.deepEqual(await reader.diff(REPO, 8, new AbortController().signal), {
    ok: true, value: { patch: { text: 'a'.repeat(PATCH_PREVIEW_BYTES - 1), truncated: true } },
  });
});
