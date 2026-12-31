import { useEffect, useState } from 'react';
import {
  api,
  type ChangeTotals,
  type CommitChanges,
  type DashboardCommit,
  type DashboardHistory,
  type DashboardPullRequest,
  type DashboardPullRequests,
  type DashboardToolResult,
  type DeclarationListRow,
  type DiffPreview,
} from './api.ts';
import './repository-dashboard.css';

type Read<T> =
  | { readonly state: 'loading' }
  | { readonly state: 'error'; readonly summary: string }
  | { readonly state: 'ready'; readonly data: T };

type DashboardSource = {
  readonly id: string;
  readonly revision: number;
  readonly onSignedOut: () => void;
};

const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const CHART_DATE = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const NUMBER = new Intl.NumberFormat();
const DAY_MS = 24 * 60 * 60 * 1000;
const ACTIVITY_DAYS = 14;
const EMPTY_INPUT = '{}';

function useRead<T>(source: DashboardSource, tool: string, input: string | null): Read<T> {
  const { id, revision, onSignedOut } = source;
  const key = JSON.stringify([id, tool, input, revision]);
  const [response, setResponse] = useState<{ readonly key: string; readonly read: Read<T> }>();
  useEffect(() => {
    if (input === null) return;
    const controller = new AbortController();
    const path = `/declarations/${encodeURIComponent(id)}/tools/${tool}`;
    function finish(read: Read<T>) {
      if (!controller.signal.aborted) setResponse({ key, read });
    }
    api.post<DashboardToolResult<T>>(path, JSON.parse(input) as unknown, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (result.status === 401) onSignedOut();
      if (result.ok && result.body.ok && result.body.data !== undefined) {
        finish({ state: 'ready', data: result.body.data });
      } else {
        finish({ state: 'error', summary: result.body.summary ?? 'The request could not be completed.' });
      }
    }).catch(() => finish({ state: 'error', summary: 'Could not reach GitService.' }));
    return () => controller.abort();
  }, [id, input, key, onSignedOut, tool]);
  return response?.key === key ? response.read : { state: 'loading' };
}

function ReadStatus({ read, loading }: { readonly read: Read<unknown>; readonly loading: string }) {
  if (read.state === 'loading') return <p role="status">{loading}</p>;
  if (read.state === 'error') return <p role="alert">{read.summary}</p>;
  return null;
}

function DateTime({ at }: { readonly at: string }) {
  const date = new Date(at);
  return <time dateTime={at}>{Number.isFinite(date.getTime()) ? DATE.format(date) : at}</time>;
}

function CommitActivity({ commits }: { readonly commits: readonly DashboardCommit[] }) {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const bins = Array.from({ length: ACTIVITY_DAYS }, (_, index) => {
    const date = new Date(today.getTime() - (ACTIVITY_DAYS - 1 - index) * DAY_MS);
    return { day: date.toISOString().slice(0, 10), date, count: 0 };
  });
  const counts = new Map(bins.map((bin) => [bin.day, bin]));
  for (const commit of commits) {
    const bin = counts.get(commit.authorDate.slice(0, 10));
    if (bin) bin.count += 1;
  }
  const total = bins.reduce((sum, bin) => sum + bin.count, 0);
  const tallest = Math.max(1, ...bins.map((bin) => bin.count));
  return (
    <figure className="repo-dashboard__card repo-dashboard__activity">
      <figcaption>
        <h3>Commit activity</h3>
        <p>{NUMBER.format(total)} {total === 1 ? 'commit' : 'commits'} in {ACTIVITY_DAYS} days · UTC author dates · Up to 200 commits loaded</p>
      </figcaption>
      <ul className="repo-dashboard__chart" aria-label="Daily commit counts">
        {bins.map(({ day, date, count }) => {
          const label = `${CHART_DATE.format(date)} · ${count} ${count === 1 ? 'commit' : 'commits'}`;
          return (
            <li key={day} aria-label={label} title={label}>
              <span className="repo-dashboard__chart-track" aria-hidden="true">
                <span style={{ height: `${100 * count / tallest}%` }} />
              </span>
              <time aria-hidden="true" dateTime={day}>{date.getUTCDate()}</time>
            </li>
          );
        })}
      </ul>
      <p className="repo-dashboard__chart-range">{CHART_DATE.format(bins[0]!.date)} – {CHART_DATE.format(today)}</p>
    </figure>
  );
}

function ChangeStats({ totals }: { readonly totals: ChangeTotals }) {
  const lines = totals.additions + totals.deletions;
  return (
    <div className="repo-dashboard__stats">
      <dl>
        <div><dt>Files changed</dt><dd>{NUMBER.format(totals.changedFiles)}</dd></div>
        <div><dt>Added</dt><dd className="repo-dashboard__positive">+{NUMBER.format(totals.additions)}</dd></div>
        <div><dt>Deleted</dt><dd className="repo-dashboard__negative">−{NUMBER.format(totals.deletions)}</dd></div>
      </dl>
      {lines > 0 && (
        <div className="repo-dashboard__line-bar" aria-hidden="true">
          <span style={{ width: `${100 * totals.additions / lines}%` }} />
        </div>
      )}
    </div>
  );
}

function Patch({ patch }: { readonly patch: DiffPreview }) {
  return (
    <div className="repo-dashboard__patch">
      {patch.truncated && <p>Large diff. Showing the beginning of the patch.</p>}
      {patch.text ? (
        <pre tabIndex={0} aria-label="Unified diff"><code>
          {patch.text.split(/(?<=\n)/).map((line, index) => {
            const kind = /^(?:diff |index |--- |\+\+\+ |@@)/.test(line) ? 'header'
              : line.startsWith('+') ? 'addition' : line.startsWith('-') ? 'deletion' : 'context';
            return <span key={index} data-kind={kind}>{line}</span>;
          })}
        </code></pre>
      ) : <p>{patch.truncated ? 'The first line exceeds the preview limit.' : 'No patch for this change.'}</p>}
    </div>
  );
}

function CommitDetail({ source, commit, latest }: {
  readonly source: DashboardSource;
  readonly commit: DashboardCommit;
  readonly latest: boolean;
}) {
  const [showDiff, setShowDiff] = useState(false);
  const stats = useRead<CommitChanges>(source, 'git_commit_changes', JSON.stringify({ sha: commit.sha }));
  const diff = useRead<CommitChanges>(source, 'git_commit_changes',
    showDiff ? JSON.stringify({ sha: commit.sha, includePatch: true }) : null);
  return (
    <article className="repo-dashboard__card" aria-labelledby="repo-selected-commit">
      <h3 id="repo-selected-commit" tabIndex={-1}>{latest ? 'Latest commit' : 'Selected commit'}</h3>
      <p className="repo-dashboard__subject">{commit.subject || 'Commit without a subject'}</p>
      <p className="repo-dashboard__meta"><code title={commit.sha}>{commit.sha.slice(0, 12)}</code> · {commit.authorName} · <DateTime at={commit.authorDate} /></p>
      {stats.state === 'ready' ? <ChangeStats totals={stats.data} /> : <ReadStatus read={stats} loading="Loading change totals…" />}
      <button type="button" aria-expanded={showDiff} onClick={() => setShowDiff(!showDiff)}>
        {showDiff ? 'Hide commit diff' : 'View commit diff'}
      </button>
      {showDiff && <ReadStatus read={diff} loading="Loading commit diff…" />}
      {showDiff && diff.state === 'ready' && diff.data.patch && <Patch patch={diff.data.patch} />}
    </article>
  );
}

function History({ source }: { readonly source: DashboardSource }) {
  const history = useRead<DashboardHistory>(source, 'git_log', EMPTY_INPUT);
  const [selected, setSelected] = useState<string | null>(null);
  const commits = history.state === 'ready' ? history.data.commits : [];
  const latest = commits[0];
  const shown = commits.find((commit) => commit.sha === selected) ?? latest;
  useEffect(() => {
    if (selected !== null) document.getElementById('repo-selected-commit')?.focus();
  }, [selected]);
  return (
    <section className="repo-dashboard__section" aria-labelledby="repo-git-history">
      <header className="repo-dashboard__section-header">
        <h2 id="repo-git-history">Git history</h2>
        {history.state === 'ready' && <p>Managed clone · <code>{history.data.ref}</code></p>}
      </header>
      <ReadStatus read={history} loading="Loading repository history…" />
      {history.state === 'ready' && !latest && <p>No commits found on this ref.</p>}
      {shown && <CommitDetail key={shown.sha} source={source} commit={shown} latest={shown.sha === latest?.sha} />}
      {history.state === 'ready' && <CommitActivity commits={commits} />}
      {shown && commits.length > 1 && (
        <div className="repo-dashboard__card">
          <h3>Recent commits</h3>
          <ul className="repo-dashboard__commits">
            {commits.map((commit) => (
              <li key={commit.sha}>
                <button type="button" aria-pressed={commit.sha === shown.sha} onClick={() => setSelected(commit.sha)}>
                  <code>{commit.sha.slice(0, 8)}</code>
                  <span>{commit.subject || 'Commit without a subject'}</span>
                  <DateTime at={commit.authorDate} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function PullRequestCard({ source, title, pr, state }: {
  readonly source: DashboardSource;
  readonly title: string;
  readonly pr: DashboardPullRequest | null;
  readonly state: 'Opened' | 'Merged';
}) {
  const [showDiff, setShowDiff] = useState(false);
  const diff = useRead<{ readonly patch: DiffPreview }>(source, 'pr_diff', showDiff && pr ? JSON.stringify({ number: pr.number }) : null);
  return (
    <article className="repo-dashboard__card">
      <h3>{title}</h3>
      {pr ? (
        <>
          <p className="repo-dashboard__subject">
            {pr.url.startsWith('https://') ? <a href={pr.url}>#{pr.number} {pr.title}</a> : <span>#{pr.number} {pr.title}</span>}
          </p>
          <p className="repo-dashboard__meta">{state} · <DateTime at={pr.at} /></p>
          <ChangeStats totals={pr} />
          <button type="button" aria-expanded={showDiff} onClick={() => setShowDiff(!showDiff)}>
            {showDiff ? 'Hide' : 'View'} PR #{pr.number} diff
          </button>
          {showDiff && <ReadStatus read={diff} loading="Loading pull request diff…" />}
          {showDiff && diff.state === 'ready' && <Patch patch={diff.data.patch} />}
        </>
      ) : <p>No {state === 'Opened' ? 'open' : 'merged'} pull requests target this branch.</p>}
    </article>
  );
}

function PullRequests({ source, available }: { readonly source: DashboardSource; readonly available: boolean }) {
  const overview = useRead<DashboardPullRequests>(source, 'pr_dashboard', available ? EMPTY_INPUT : null);
  return (
    <section className="repo-dashboard__section" aria-labelledby="repo-pull-requests">
      <header className="repo-dashboard__section-header">
        <h2 id="repo-pull-requests">Pull requests</h2>
        {overview.state === 'ready' && <p>GitHub · Target <code>{overview.data.base}</code></p>}
      </header>
      {!available && <p>Pull request data requires a GitHub declaration with pull request read access.</p>}
      {available && <ReadStatus read={overview} loading="Loading pull requests…" />}
      {overview.state === 'ready' && (
        <>
          <PullRequestCard key={`merged-${overview.data.merged?.number}`} source={source} title="Latest merged PR" state="Merged" pr={overview.data.merged} />
          <PullRequestCard key={`open-${overview.data.open?.number}`} source={source} title="Latest open PR" state="Opened" pr={overview.data.open} />
        </>
      )}
    </section>
  );
}

export function RepositoryDashboard({ row, onBack, onSignedOut }: {
  readonly row: DeclarationListRow;
  readonly onBack: () => void;
  readonly onSignedOut: () => void;
}) {
  const [revision, setRevision] = useState(0);
  const { id, host, effectiveGrant } = row.declaration;
  const source = { id, revision, onSignedOut };
  return (
    <main className="repo-dashboard">
      <header className="repo-dashboard__header">
        <div>
          <button type="button" onClick={onBack}>Back to repositories</button>
          <h1>{id}</h1>
        </div>
        <button type="button" onClick={() => setRevision((value) => value + 1)}>Reload dashboard</button>
      </header>
      <div className="repo-dashboard__columns">
        <History source={source} />
        <PullRequests source={source} available={host === 'github' && effectiveGrant.includes('host.pr.read')} />
      </div>
    </main>
  );
}
