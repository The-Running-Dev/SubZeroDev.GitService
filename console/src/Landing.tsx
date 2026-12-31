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
      onError: () => setError('could not load declarations'),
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

  if (error) return <p role="alert">{error}</p>;
  if (rows === null) return <p>Loading…</p>;

  const selectedRow = selected ? (rows.find((row) => row.declaration.id === selected) ?? null) : null;
  const eligible = selectedRow ? eligibleViews(views, selectedRow.declaration.effectiveGrant) : [];

  return (
    <main>
      <h1>Repositories</h1>
      <button type="button" data-testid="nav-grants" onClick={onNavigateGrants}>
        Grants
      </button>
      <button type="button" data-testid="nav-audit" onClick={onNavigateAudit}>
        Audit
      </button>
      <button type="button" data-testid="nav-health" onClick={onNavigateHealth}>
        Health
      </button>
      <button type="button" data-testid="nav-parked-operations" onClick={onNavigateParkedOperations}>
        Parked operations
      </button>
      <button type="button" data-testid="sign-out" onClick={signOut}>
        Sign out
      </button>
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
              <td>{row.declaration.id}</td>
              <td>{row.clone?.state ?? 'absent'}</td>
              <td>{row.branch ?? '—'}</td>
              <td>{row.dirty ? 'yes' : 'no'}</td>
              <td>{row.clone?.lastOperationAt ?? 'never'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {selected && <p data-testid="selected-declaration">Selected: {selected}</p>}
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
