import { useEffect, useState } from 'react';
import { api, loadResource, type DeclarationListRow } from './api.ts';
import { eligibleViews, type ConsoleViewRegistration } from './view-registry.ts';

const SELECTED_DECLARATION_KEY = 'szg-console-selected-declaration';

interface Props {
  readonly views: readonly ConsoleViewRegistration[];
  readonly onSignedOut: () => void;
  readonly onNavigateGrants: () => void;
  readonly onNavigateAudit: () => void;
  readonly onNavigateHealth: () => void;
  readonly onNavigateParkedOperations: () => void;
  readonly onNavigateDashboard: (row: DeclarationListRow) => void;
  readonly onNavigateView: (viewId: string, declarationId: string) => void;
}

/**
 * S18.2. `GET /declarations` already carries clone state, current branch and
 * the dirty flag (`declaration-routes.ts`'s `landingViewFields`) and last
 * operation (`clone.lastOperationAt`). Selecting a row sets the repository
 * dimension for every later view; `localStorage` is what makes that survive
 * a reload rather than living only in this component's state.
 *
 * S19.4: a registered view's nav button is offered only once a declaration
 * is selected and only when that declaration's server-computed
 * `effectiveGrant` (A12: the A1 intersection, never the raw `capabilityGrant`)
 * contains every capability the view declares — `eligibleViews` reads the
 * selected row's effective grant, never a second, view-owned notion of which
 * declaration it belongs to (S19.5).
 */
export function Landing({ views, onSignedOut, onNavigateGrants, onNavigateAudit, onNavigateHealth, onNavigateParkedOperations, onNavigateDashboard, onNavigateView }: Props) {
  const [rows, setRows] = useState<readonly DeclarationListRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(() => localStorage.getItem(SELECTED_DECLARATION_KEY));

  useEffect(() => {
    const cancelledRef = { current: false };
    loadResource<readonly DeclarationListRow[]>('/declarations', cancelledRef, {
      onSuccess: setRows,
      onError: () => setError('Could not load repositories. Reload the page and try again.'),
    }).catch(() => {
      if (!cancelledRef.current) setError('Could not reach GitService. Reload the page and try again.');
    });
    return () => {
      cancelledRef.current = true;
    };
  }, []);

  function select(id: string) {
    setSelected(id);
    localStorage.setItem(SELECTED_DECLARATION_KEY, id);
  }

  async function signOut() {
    await api.post('/auth/logout');
    onSignedOut();
  }

  const selectedRow = rows?.find((row) => row.declaration.id === selected);
  const eligible = selectedRow ? eligibleViews(views, selectedRow.declaration.effectiveGrant) : [];

  return (
    <main className="console-page console-repositories">
      <header className="console-page__header">
        <h1>Repositories</h1>
        <nav className="console-page__actions" aria-label="Console">
          <button type="button" data-testid="nav-grants" onClick={onNavigateGrants}>Grants</button>
          <button type="button" data-testid="nav-audit" onClick={onNavigateAudit}>Audit</button>
          <button type="button" data-testid="nav-health" onClick={onNavigateHealth}>Health</button>
          <button type="button" data-testid="nav-parked-operations" onClick={onNavigateParkedOperations}>Parked operations</button>
          <button type="button" data-testid="sign-out" onClick={signOut}>Sign out</button>
        </nav>
      </header>
      {error && <p className="console-error" role="alert">{error}</p>}
      {!error && rows === null && <p role="status">Loading repositories…</p>}
      {rows?.length === 0 && (
        <section className="console-repositories__empty">
          <h2>No repositories connected</h2>
          <p>Register a repository with GitService to see its commits, diffs, and pull requests.</p>
        </section>
      )}
      {rows && rows.length > 0 && (
        <div className="console-repositories__table">
          <table data-testid="declaration-list">
            <thead>
              <tr>
                <th>Repository</th>
                <th>State</th>
                <th>Branch</th>
                <th>Dirty</th>
                <th>Last operation</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.declaration.id}
                  data-testid={`declaration-row-${row.declaration.id}`}
                  data-selected={selected === row.declaration.id}
                  onClick={() => select(row.declaration.id)}
                >
                  <td><button type="button">{row.declaration.id}</button></td>
                  <td>{row.clone?.state ?? 'absent'}</td>
                  <td>{row.branch ?? '—'}</td>
                  <td>{row.dirty ? 'yes' : 'no'}</td>
                  <td>{row.clone?.lastOperationAt ?? 'never'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {selectedRow && <p data-testid="selected-declaration">Selected: {selectedRow.declaration.id}</p>}
      {selectedRow?.declaration.effectiveGrant.includes('repo.read') && (
        <button type="button" onClick={() => onNavigateDashboard(selectedRow)}>Dashboard</button>
      )}
      {selectedRow &&
        eligible.map((view) => (
          <button key={view.id} type="button" data-testid={`nav-view-${view.id}`} onClick={() => onNavigateView(view.id, selectedRow.declaration.id)}>
            {view.title}
          </button>
        ))}
    </main>
  );
}
