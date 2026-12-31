import type { DashboardCommit, DashboardPrActivity } from './api.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const CALENDAR_WEEKS = 13;
const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeZone: 'UTC' });
const SHORT_DATE = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const NUMBER = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function commitAuthor(commit: DashboardCommit) {
  return commit.authorEmail?.toLowerCase() || commit.authorName;
}

export function calendarDate(day: string) {
  return DATE.format(new Date(day));
}

export function ActivityCalendar({ commits, author, day, onAuthor, onDay }: {
  readonly commits: readonly DashboardCommit[];
  readonly author: string;
  readonly day: string | null;
  readonly onAuthor: (author: string) => void;
  readonly onDay: (day: string | null) => void;
}) {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const start = today.getTime() - (7 * (CALENDAR_WEEKS - 1) + (today.getUTCDay() + 6) % 7) * DAY_MS;
  const endDay = today.toISOString().slice(0, 10);
  const firstDay = new Date(start).toISOString().slice(0, 10);
  const authors = new Map<string, string>();
  const counts = new Map<string, number>();
  let total = 0;
  for (const commit of commits) {
    const date = commit.authorDate.slice(0, 10);
    if (date < firstDay || date > endDay) continue;
    const key = commitAuthor(commit);
    if (key && !authors.has(key)) authors.set(key, commit.authorName || key);
    if (author && author !== key) continue;
    counts.set(date, (counts.get(date) ?? 0) + 1);
    total++;
  }
  const highestCount = Math.max(1, ...counts.values());
  const dates = Array.from({ length: 7 * CALENDAR_WEEKS }, (_, index) => new Date(start + index * DAY_MS));
  return (
    <figure className="repo-dashboard__card repo-dashboard__activity">
      <figcaption className="repo-dashboard__chart-caption">
        <div>
          <h3>Activity calendar</h3>
          <p>{SHORT_DATE.format(new Date(start))} – {SHORT_DATE.format(today)} · UTC author dates · Up to 200 commits loaded</p>
        </div>
        <label className="repo-dashboard__author">Author
          <select value={author} onChange={(event) => onAuthor(event.target.value)}>
            <option value="">All authors</option>
            {[...authors].sort((a, b) => a[1].localeCompare(b[1])).map(([key, name]) => (
              <option key={key} value={key}>{name}</option>
            ))}
          </select>
        </label>
      </figcaption>
      <div className="repo-dashboard__calendar">
        {WEEKDAYS.map((name) => <span className="repo-dashboard__weekday" aria-hidden="true" key={name}>{name}</span>)}
        {dates.map((date) => {
          const value = date.toISOString().slice(0, 10);
          const count = counts.get(value) ?? 0;
          const label = `${DATE.format(date)} · ${count} ${count === 1 ? 'commit' : 'commits'}`;
          if (!count) return <span aria-hidden="true" key={value} title={value <= endDay ? label : undefined}
            className="repo-dashboard__day" data-future={value > endDay} />;
          return <button className="repo-dashboard__day" type="button" key={value} aria-label={label} title={label}
            data-level={Math.ceil(4 * count / highestCount)} aria-pressed={day === value}
            onClick={() => onDay(value === day ? null : value)} />;
        })}
      </div>
      <p>{total} {total === 1 ? 'commit' : 'commits'} across {counts.size} active {counts.size === 1 ? 'day' : 'days'}</p>
    </figure>
  );
}

function mergeTime(hours: number | null): string {
  if (hours === null) return '—';
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  if (hours < 24) return `${NUMBER.format(hours)} hr`;
  return `${NUMBER.format(hours / 24)} days`;
}

export function PullRequestActivity({ activity }: { readonly activity: DashboardPrActivity | null | undefined }) {
  if (!activity) return (
    <section className="repo-dashboard__card repo-dashboard__activity" aria-label="Pull request activity">
      <h3>Pull request activity</h3>
      <p>Pull request activity is unavailable.</p>
    </section>
  );
  const { weeks, medianMergeHours } = activity;
  const tallest = Math.max(1, ...weeks.map(({ opened, merged }) => Math.max(opened, merged)));
  return (
    <figure className="repo-dashboard__card repo-dashboard__activity">
      <figcaption>
        <h3>Pull request activity</h3>
        <p>Last 28 days · UTC</p>
      </figcaption>
      <dl className="repo-dashboard__pr-metrics">
        <div><dt className="repo-dashboard__pr-key" data-series="opened">Opened</dt><dd>{weeks.reduce((sum, week) => sum + week.opened, 0)}</dd></div>
        <div><dt className="repo-dashboard__pr-key" data-series="merged">Merged</dt><dd>{weeks.reduce((sum, week) => sum + week.merged, 0)}</dd></div>
        <div><dt>Median time to merge</dt><dd>{mergeTime(medianMergeHours)}</dd></div>
      </dl>
      <ul className="repo-dashboard__pr-chart" aria-label="Weekly pull request counts">
        {weeks.map(({ start, opened, merged }) => {
          const date = SHORT_DATE.format(new Date(start));
          return (
            <li key={start} aria-label={`Week of ${date} · ${opened} opened · ${merged} merged`}>
              <div className="repo-dashboard__pr-bars" aria-hidden="true">
                <span data-series="opened" style={{ height: `${100 * opened / tallest}%` }} />
                <span data-series="merged" style={{ height: `${100 * merged / tallest}%` }} />
              </div>
              <div className="repo-dashboard__pr-counts" aria-hidden="true"><span>{opened}</span><span>{merged}</span></div>
              <time aria-hidden="true" dateTime={start}>{date}</time>
            </li>
          );
        })}
      </ul>
    </figure>
  );
}
