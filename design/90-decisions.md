# Decision log

Append-only. Newest at the top. The rejected alternatives are the point — without them, every future session relitigates the same choice.
### 2026-10-16 — One `npm run deploy` script sets up and runs a local instance from a JSON config, deriving the allowlist and ceiling from the repositories it declares
Context: Standing up an instance by hand took a dozen steps across the operator guide: generate the sealing key, write token files, set `REMOTE_HOST_ALLOWLIST` and `DEPLOYMENT_CEILING` by hand to agree with the grants, start compose, provision and enrol an operator, compute TOTP codes, then declare each repository through the console. One step was undocumented: a credential reference missing from `<CREDENTIAL_MOUNT_ROOT>/_allowed-hosts.json` is refused at the first remote operation with `host-not-permitted`, which the end-to-end run of this script hit. Two values had to be kept consistent by hand, and nothing checked them.
Chosen: `scripts/deploy.ts`, run as `npm run deploy`, reads a gitignored `deploy.config.json` (shape in `deploy.config.example.json`) and does the following:
- Writes the sealing key once and never overwrites it.
- Copies tokens from named environment variables, and writes the per-credential username files and a merged `_allowed-hosts.json`.
- Derives the host allowlist from the clone URLs and the ceiling from the union of the grants, then writes them with the rest of the container environment to `.deploy/service.env`.
- Builds and starts compose, and waits for `/healthz` to report the current commit.
- Enrols the first operator through the provisioning secret, and saves the credentials to `.deploy/operator.json` (mode 0600).
- Signs in and declares or amends each repository through the existing console routes.

It never removes a declaration missing from the config; it reports it. A clone-URL host change is an error, not an amendment.

`docker-compose.yml` reads `.deploy/service.env` through an optional `env_file`, and takes its host port from `SZG_HOST_PORT`, so a plain `docker compose up` still works without the script. `ALLOWED_HOSTS_MANIFEST` is exported from `src/credentials/credentials.ts` so the script names the file the service reads rather than a second copy of it. The operator guide now states the manifest requirement.
Rejected:
- **A bash/PowerShell pair** — two copies of one procedure that diverge. The TOTP and branded-type code already exists in TypeScript, and Node is already a requirement.
- **Compose-only, with a hand-written `.env`** — removes none of the steps that make this manual (enrolment, TOTP, declaring, the manifest) and leaves the allowlist and ceiling hand-kept.
- **A CLI or prompt library** — a new dependency for argument parsing that `node:util` `parseArgs` already does.
- **Remove declarations missing from the config** — a typo in the config would then orphan a repository; removal stays a deliberate console action.
- **Keep the operator credentials only in the terminal output** — every later run would need the user to sign in by hand.

`.deploy/operator.json` holds the password, the TOTP secret and the recovery codes in plain text. That is the price of an unattended re-run, and the README says how to opt out: delete the file and declare in the console.
Reversibility: cheap — the script calls only routes and files the service already defines; deleting it and the compose `env_file` line restores the manual procedure.


### 2026-10-08 — A design citation resolves by prefix against a heading or a named anchor, and an id must appear somewhere in the document (S66, #301)
Context: #298 cited `20-contract.md § L2 — watcher, W08.3` and `W08.4`, neither of which exists, and review did not catch it. The manual sweep #301 records found twenty false misses for every real one, because a citation runs straight on into prose and a script has to guess where the section name ends. Cited sections are also not always headings: the source cites invariant ids (`D18`), bold-lead paragraphs, quoted phrases, and criteria of landed slices whose bodies `30-slices.md` retires to the closed issue. The first run over the tree found 42 unresolved citations; 18 were real misattributions and are repointed in this slice, and the rest were forms the rules below now accept.
Chosen: A citation resolves when its text *begins with* a name the document gives — a heading, the heading's label before its dash, the heading without an ordinal or a parenthetical, or a bold lead — compared exactly first and then loosely (case, dash style, quote style and Markdown emphasis ignored), the longest match winning. An id written after the section name (`, D18`, `R11/R12`) must appear somewhere in the document, not necessarily in that section. A `›` path segment must be a nested heading or an identifier in that section. A quoted phrase must appear in the document, its `...` elisions in order. A criterion id `S<n>.<m>` also resolves when `S<n>` is in the `## Landed` index. The check walks the filesystem rather than asking git, because the Dockerfile's `builder` stage runs `npm run build` with no git; it skips only the output directories `.gitignore` names and its own test file, which plants dangling citations as fixtures. Shown rejecting: 8 planted missing forms in the tests and the #298 citation planted in `src/watcher/watcher.ts`, which fails the build; 246 real citations accepted (157 headings, 51 variants, 38 anchors).
Rejected: **Guess where the section name ends by regex** — the cause of the twenty false misses, since `L2 — watcher, D18` and `L2 — watcher. Every tick` share no terminator. **Exact headings only** — would reject the 89 citations of variants and anchors, and a gate that fails on correct citations gets switched off. **Require an id inside the cited section** — the contract states `L4, R11/R12` and similar under one heading and defines the ids in the invariants table, so section scope would reject correct citations; document scope still catches `W08.3`, which appears nowhere. **Treat a landed criterion as missing** — would force rewriting every comment that cites a criterion when its slice lands, against the slices document's own retirement rule. **`git ls-files`** — unavailable in the container build.
Reversibility: cheap

### 2026-10-08 — The contract's registry tables are placed by marker comments that name their tools, and a tool in no table fails the build (S63, #150)
Context: The 2026-08-20 decision made the registry tables generated output but left open how the generator knows which tools go in which table. The tables are split by slice and topic (S6's reads, S7's local writes, S9's remote writes, `git_raw`, the composites, the host tools, the scheduler, the http adapter); nothing in a `ToolDeclaration` records that split. When S63 wrapped the eight tables in markers, all 25 hand-written rows already matched the tree exactly, so no value was lost. The 2026-08-20 entry says eleven tables; there are eight, which is a count written from memory, not a lost table.
Chosen: Each table sits between `<!-- registry-table: <tool> ... -->` and `<!-- /registry-table -->`. The marker names its tools in order, and the generator owns every line between the markers. `check:registry-tables` runs in `npm run build` and refuses four things: a cell that differs from its declaration, a marker naming an undeclared tool, a tool named by two markers, and a declared tool named by none. Unlike migration 0001, nothing here is immutable, so the generator is safe to rerun at any time.
Rejected: **Group rows by target prefix** — `git.*` spans four tables with different execution classes and capabilities, so the grouping would need its own rule table, which is the same hand-maintained mapping in a harder place to read. **Key on the committed name column with no marker** — a rendered table would carry no sign that it is generated, and a new tool would have no named place to go. **One generated table for all 25 tools** — changes the table format to suit the generator, which S63 rules out of scope. **Let a declared tool go untabled** — a new tool would then reach the contract with no table, which is the silent disagreement #150 exists to stop.
Reversibility: cheap

### 2026-10-08 — A quarantined clone is a named directory read from disk, deleted by one cookie route (S58, #287)
Context: The 2026-09-13 reconciliation chose quarantine over deletion for `permitCorruptTree` and left the shape to the contract. Four things needed fixing: where an entry lives and what it is called, what records that it exists, which credentials may delete one, and whether its route is scoped to a declaration.
Chosen: Each entry is a directory under the volume's `quarantine/`, named `<declarationId>.<compact UTC instant>`, moved there by one rename on the same volume. Listing reads the directory; no table records an entry. Deletion is `DELETE /quarantine/{entry}`, cookie only with the CSRF check, no repository dimension, audited as a new `quarantine-deleted` form after the directory is gone. An entry name is checked against its pattern before any path is built from it.
Rejected: **A `quarantine` table** — a migration for a fact the filesystem already states, and a row and a directory that can disagree after a crash between the two writes. **Name entries by declaration id alone** — the same id can be quarantined twice across eras, and the second move would collide with the first. **`bearer or cookie` with a capability** — S58.4 requires that a read-only operator token cannot delete one; a cookie-only route refuses every token without adding a new capability to `OperatorScope`. **A repository dimension on the route** — the id an entry came from may since have been removed or declared again, and a grant over the new era would reach a directory it never held. **Audit before deleting** — a record that names a deletion which then failed is a false record; **S3** already makes the append unable to fail the operation.
Reversibility: cheap until an operator relies on entry names; expensive after, since they are on the volume.

### 2026-10-08 — `declare` numbers inside one `BEGIN IMMEDIATE` transaction, and a race found there answers `already-exists` (S57, #288)
Context: Before S57 two racing declares of one id computed the same generation and the second hit the `(id, generation)` primary key, which `declare` already reported as `already-exists`. Numbering from a mark that only ever rises removes that collision: the loser would compute the next generation up and insert a second active row.
Chosen: The row and the mark are written in one `BEGIN IMMEDIATE` transaction that also reads the newest row and the mark. A newest row that is already `active` inside the transaction rolls back and answers `already-exists`. The next generation is one above the larger of the mark and the newest row, so a store whose mark is somehow behind its rows still never reissues.
Rejected: **Number before the transaction, as before** — the two writes could then interleave with a racer's and the primary key would no longer catch it. **Add a partial unique index on active rows** — a schema change to `declaration`, which migration 0001's frozen text owns, for a guarantee the transaction already gives. **Number from the mark alone** — correct after the backfill, but trusts one table to agree with another where taking the larger costs nothing.
Reversibility: cheap

### 2026-10-08 — An MCP grant's issuance is audited as the approving operator, and grants issued before S56 keep the client id as subject (S56, #292)
Context: The token exchange is the only moment a grant is written, but it is an unauthenticated client request; the operator acted earlier, on the consent `POST`. S56 had to decide whose action the `token-issued` record describes, and what to do with grants already stored with the client id in `subject`.
Chosen: The consent `POST` stamps its cookie session's subject onto the authorization code; the exchange writes that subject into the grant and audits issuance as `kind: 'operator'` with the same subject and the requesting client's `clientId`. The agent's own calls stay `kind: 'mcp'`. Stored grants are left as they are, and every reader takes `subject` as stored.
Rejected: **Audit issuance as `kind: 'mcp'` with the operator's subject** — an `mcp` actor is a bearer-token caller, and an operator search for who admitted a client would then have to know to look under the agent's kind. **Backfill existing grants** — nothing on the volume records which operator approved them, so a backfill would invent an attribution; with one operator per instance today the guess is usually right, which is exactly why it would go unquestioned. **Re-check the operator session at the exchange** — the client, not the operator, presents the code; the session that consented may legitimately have ended by then.
Reversibility: cheap

### 2026-10-08 — The `GET` stream learns of a change by sweeping the store, and refuses a stream over the cap rather than evicting one (S55, #136)
Context: S55 had to decide how an open stream finds out its session's list moved, what happens past `MAX_STREAMS_PER_GRANT`, and how to meet the plan's "fingerprint change across boot" trigger. A narrowing or a revocation is a store write, and it can come from an `Authorization` instance the route does not share — S14.6 and S55.4 revoke through exactly that. MCP sessions live in process memory.
Chosen: While any stream is open, a sweep every `MCP_STREAM_SWEEP_INTERVAL_MS` re-runs the same session check a `POST` runs; that one check is where a moved epoch is recomputed and the notification written, so a `POST` and the sweep cannot each consume a move the other then misses. A stream over the cap is refused `429 too_many_streams`; the open ones are untouched. The fingerprint trigger is met by construction and the contract says so: no session survives a boot, so a session that sees a new fingerprint does not exist, and a client reconnecting after a redeploy fetches the new list on its first request. This refines the plan's wording rather than building a notification nothing could receive.
Rejected: **An in-process event from `Authorization` or `Declarations`** — misses every write made through another instance or connection, which is how revocation is tested and how the console's separate path reaches the store. **Evict the oldest stream at the cap** — any holder of the grant could then silence every other by opening streams. **Persist sessions to honour the fingerprint trigger literally** — persisting MCP sessions across a restart is out of S55's scope, and buys a notification a reconnecting client does not need.
Reversibility: cheap

### 2026-10-08 — The re-enrolment gate refuses with `403` and records each refusal in a form of its own (S54, #276)
Context: S54.1 had to name the refusal a gated session receives and how S54.4's per-route audit record is shaped. Every other `OperatorIdentityError` is a `401`, and the existing `identity-event` form carries no field that could name a route.
Chosen: A new `totp-reenrol-required` variant answered `403`, raised from `requireSession` so every cookie route inherits it, and a new `totp-reenrol-refusal` audit form carrying `route` (method and path, no query string). The four open routes reach the session through an ungated twin of `requireSession`, or through the cookie id alone as the re-enrolment routes already did.
Rejected: **`401`** — the console reads a `401` as a dead session and sends the operator to the login screen, where the only way back in for someone without their authenticator is another recovery code. **An `identity-event` with an optional `route`** — an optional member on a hashed record form makes two shapes of one form, and an event name alone cannot say what a stolen code was used to attempt. **A gate in each route** — a route added later would have to remember it; the route-walking test would catch the omission, but only after someone wrote it.
Reversibility: cheap

### 2026-10-08 — Network-share storage is unsupported; the single-instance claim is narrowed to what boot proves (#135)
Context: `10-design.md`'s two-instances failure mode claimed boot's lock self-test keeps a second instance off a volume. The self-test (S30) proves exclusion between processes on one kernel; on a CIFS/SMB or NFS share, locks can be lost across hosts without either process seeing it, so two instances both start and both report healthy.
Chosen: Narrow the design's claim to what the self-test proves, and state in `docs/operator-guide.md` that `VOLUME_ROOT` must be a local or container-managed volume and network shares are unsupported. The residual risk on a share is accepted. Sliced as S62.
Rejected: **Harden the guard** (a lease heartbeat, or a fencing token checked on every write) — a large change to the lifecycle for a deployment shape no operator has asked for, and it still cannot detect every lock-loss mode a network filesystem has. **Accept as-is** — the design would keep claiming protection the code does not give.
Reversibility: cheap

### 2026-10-08 — The MCP route pushes `notifications/tools/list_changed` over the Streamable HTTP stream (#136)
Context: A connected agent keeps the tool list from its last `tools/list`. When its grant is narrowed or a redeploy changes the contract fingerprint, the server refuses tools the agent still believes it has, and the agent learns only by failing. The route is POST-only JSON-RPC with no server-to-client channel.
Chosen: Serve the Streamable HTTP `GET` stream bound to `Mcp-Session-Id`, advertise `tools.listChanged: true`, and send `notifications/tools/list_changed` on a narrowed grant, an advanced epoch, and a fingerprint change across boot. Sliced as S55, whose first test proves a real SDK client honours it before anything else is built.
Rejected: **Accept as a limitation, documented** — agents degrade to trial and error after every redeploy, and the refusal they hit does not say the list changed.
Reversibility: cheap

### 2026-10-08 — `GrantView.liveSessions` counts live refresh tokens, computed at read time (#140)
Context: `listGrants` returns `liveSessions: 0` for every grant; nothing tracks sessions. The figure is in the public `GrantView` type and shown on the grants screen.
Chosen: The count of the grant's unrevoked, unexpired refresh tokens, computed in the same read as `activeTokens`. A refresh token is what lets a client continue, so it is the honest proxy for a live session. Sliced as S60.
Rejected: **Drop the field** — a change to a public type to remove information an operator wants. **A session registry** — new persisted state and lifecycle for a figure the token table already answers.
Reversibility: cheap

### 2026-10-08 — The dispatch pipeline's journal is a required dependency (#216)
Context: `DispatchPipelineDependencies.journal` is optional, with a comment that it becomes required once S7 ships. S7 shipped long ago; every production composition passes one, and a pipeline built without it skips recording intent silently.
Chosen: Make it required and remove the absent-journal branches. Sliced as S61.
Rejected: **Keep it optional with a recorded rationale** — the only rationale was S7's absence, and an optional journal makes the crash-recovery guarantee depend on every caller remembering to pass it.
Reversibility: cheap

### 2026-10-08 — The project keeps the `SubZeroDev.Git` name; the GitHub remote stays `SubZeroDev.GitService` (#54)
Context: The repository folder, the code, the container image (`subzerodev-git`) and the MCP server name (`subzerodev-git`) say `SubZeroDev.Git`; the GitHub remote says `SubZeroDev.GitService`. Issue #54 asked for one name.
Chosen: Keep both as they are. The local and runtime names are what operators and agents see; the remote name is only a URL, and GitHub redirects a rename, so nothing forces it now.
Rejected: **Unify on `GitService`** — renames the image, the MCP server name every connected client has registered, and the folder, for no behavioural gain. **A new name (Gittify, GitFlows)** — both collide with existing projects.
Reversibility: cheap

### 2026-10-08 — Install: `codex/PROFILES.md` refreshed from the kit; `story.md` keeps its own wording
Context: Re-running `/agentkit:install` found two artifacts divergent from the kit. `codex/PROFILES.md` was an older kit copy with no local edits. `.github/ISSUE_TEMPLATE/story.md` line 24 says `run /brief` where the kit says `/interview`.
Chosen: Refresh `codex/PROFILES.md` to the kit's current text. Leave `story.md` as it stands — the target's wording wins on a divergence.
Rejected: **Leaving `codex/PROFILES.md` stale.** It has no local edits to protect and drifts further with every kit release. **Rewriting `story.md` to `/interview`.** The target changed it deliberately; overwriting it would undo a target-side edit for no gain.
Reversibility: cheap

### 2026-10-08 — The real-repository watcher fixture is excluded from the layer-direction walk by file path (S52.1)
Context: `src/watcher/testing/real-repo-fixture.ts` wires the production clone store, git operations, host operations, composites, module adapter and dispatch pipeline around a real clone, which is the S52.1 requirement. Under `src/watcher/` it is L2, so `scripts/check-layer-direction.ts` reported two upward value imports (L3, L4) and failed its real-graph test.
Chosen: A named `TEST_SUPPORT_PATHS` list in the checker, holding this one file, excluded from the walk. It is the reasoning the checker already applies to `*.test.ts` (a harness composing the layers is exercising the seam, not sitting behind it) and the by-path discipline of `EXEMPT_PATHS`, so adding a second file is a visible diff.
Rejected: **Excluding every `testing/` directory.** It would silently stop checking the existing stubs and fixtures, which are real modules other code imports. **Adding the edges to `ALLOWED_UPWARD_TYPE_EDGES`.** That list is for type-only edges; a value import is never allowed there. **Moving the fixture under `src/surfaces/`.** L5 can import everything it needs, but a watcher fixture would sit in a directory that owns nothing about the watcher. **Naming it `*.test.ts`.** The runner would execute it as a test file containing no tests.
Reversibility: cheap

### 2026-10-06 — Remove the per-repository SessionEnd cost hook
Context: `.claude/settings.json` ran `pwsh … tools/Measure-Session.ps1` on `SessionEnd`, but that script no longer exists — it left this repository when the kit moved to a single home install, and the kit later ported it to Node as `measure-session.ts` — so the hook failed at the end of every session. The kit's setup installs one global `SessionEnd` hook in `~/.claude/settings.json` that logs every project.
Chosen: remove this repository's `hooks.SessionEnd` entry, in the AgentKit sync to `v2026.10.06.1`. Nothing else in `settings.json` changes.
Rejected: point it at `measure-session.ts` — the global hook already runs that script, so every session would be logged twice; leave it — it keeps failing at every session end.

### 2026-09-13 — Reconciliation at bbfd3d2: `reconcile_after_merge` deletes a branch only when its tip is the merged head
Context: `src/composites/composites.ts:374` runs `git branch -D`, which `00-brief.md` lists among the operations blocked on the default path; the code justifies it by squash merges defeating `-d`. With `expectedHeadSha` null, commits past the merged head are deleted with the branch.
Chosen: Delete only when the local tip equals the merged pull request's head SHA; otherwise keep the branch and report `deletedBranch: null` with the reason. The brief stands. Staged in § *Open*.
Rejected: **Keep `-D` and amend the brief** — the most expensive document to move, and it leaves unpushed-commit loss reachable. **Switch to `-d`** — squash-merged branches accumulate in every clone, harmless only because eviction eventually deletes the clone.
Reversibility: cheap.

### 2026-09-13 — Reconciliation at bbfd3d2: an open pull request is watcher delivery, even when auto-merge fails to enable
Context: `10-design.md` § *Failure modes* and the watcher error table sent a failed `pr_enable_auto_merge` to `failed/`; `src/watcher/watcher.ts:316-326` treats the file as delivered, with no decision recording why.
Chosen: Doc to code. A failed enable after `pr_open` moves the file to `processed/`, is audited, and notifies at `attention`; the notification owed is issue #81's W06.6.
Rejected: **Code to doc** — a file in `failed/` whose pull request is open invites a resubmission that opens a duplicate. **Record the decision, leave the doc** — the doc keeps contradicting the code.
Reversibility: cheap.

### 2026-09-13 — Reconciliation at bbfd3d2: the watcher materialises an absent clone
Context: `src/watcher/watcher.ts:516-523` skips every non-`ready` clone as `clone-needs-attention`, so an `absent` or `evicted` clone never processes a drop — against § *Servability of an unmaterialised declaration* and **D15** — and `dirty` is mislabelled.
Chosen: Code changes: materialise as any first use does, gate on `isClean` the same tick, report `dirty` as `clone-not-clean`. Staged in § *Open*, after #76.
Rejected: **Doc to code with a new `clone-absent` skip reason** — a `/contract` amendment, and an unattended declaration stays idle forever after eviction, which targets idle declarations. **Fix only the labels now** — leaves **D15** false until #76.
Reversibility: cheap.

### 2026-09-13 — Reconciliation at bbfd3d2: the corrupt-tree override quarantines instead of deleting
Context: § L1 — clone store said `permitCorruptTree` still refuses on unreachable commits, which cannot be computed for a tree git cannot read; `clone-store.ts:1014-1032` deletes the directory, destroying what a partly corrupt `.git` still holds (R7).
Chosen: Quarantine — move the directory aside on the volume, clear the row, count it as a volume consumer, surface it in health, and leave deletion to an operator. Routed to `/design`, then `/contract`; staged in § *Open*.
Rejected: **Doc to code, as a stated R7 exception** — rests on "an unreadable tree's work is already unreachable", which a partly corrupt `.git` disproves. **Remove the override** — reopens the host-access dead end the orphan-servability design closed.
Reversibility: expensive once quarantine becomes a persisted volume consumer.

### 2026-09-13 — Reconciliation at bbfd3d2: generations are numbered from a high-water mark that survives remove
Context: `declaration.remove` deletes only the newest row and `declare` numbers from the newest remaining, so a generation can be reissued and an earlier era's journal entries and audit records match the new one (R4).
Chosen: A persisted per-id high-water mark. Routed to `/contract`, then a migration; staged in § *Open*.
Rejected: **Number from the highest generation in declarations, journal and audit** — no schema change, couples declaring to two other stores, and lapses once audit retention anchors old records. **Accept as a known limit** — R4 would state what it does not hold, and the collision is silent.
Reversibility: expensive — a migration either way.

### 2026-09-13 — Reconciliation at bbfd3d2: one background recovery pass after boot
Context: § L1 — lifecycle and `10-design.md` recovered "on first use or on a background sweep"; no sweep exists, so after a crash an idle declaration's interrupted work is never classified, parked or notified.
Chosen: Code changes: one unref'd pass over `recovery-pending` declarations once boot succeeds, first use winning any race. The contract carries a "not yet held" note; staged in § *Open*.
Rejected: **First-use only, in the docs** — parked work stays invisible for as long as a repository is idle. **A periodic sweep** — only boot creates `recovery-pending`, so repetition buys nothing.
Reversibility: cheap.

### 2026-09-13 — Reconciliation at bbfd3d2: declaration management writes through L1, and the by-name tool route is the pipeline
Context: `10-design.md` said surfaces use "L4 for every operation"; the declaration routes call five L1 writes directly, and no L4 module owns declaration management. It also said the API is "never a call-any-tool-by-name proxy", while the contract fixes `POST /declarations/{declarationId}/tools/{toolName}`.
Chosen: Doc to code. The declaration-management writes are named as the one deliberate L1-write exception, gated by the console cookie that alone carries `declaration.manage`; the exclusion is restated as no route reaching a domain function around the pipeline.
Rejected: **An L4 declaration-management module** — a pass-through adding no check the route lacks, plus a `/contract` amendment. **Replace the by-name route with per-view routes** — a contract change and a regression in console reach.
Reversibility: cheap.

### 2026-09-13 — Reconciliation at bbfd3d2: modules open their own store connections
Context: Declarations, credentials, clone store, authorization, operator identity, journal, notifier and scheduler each open `DatabaseSync` on `store.sqlite` per call rather than going through `StructuredStore.transaction`; only audit's and operator identity's were logged. No retry on busy is set on any of them (staged separately in § *Open*).
Chosen: Record as is. Each module owns its tables' SQL and connection lifetime; the structured store owns migration, integrity, snapshots and the shared transaction a cross-module cascade needs (`StoreTransaction`).
Rejected: **Route every read and write through `StructuredStore`** — one connection owner, and a sweeping change for no invariant currently broken; the cascades that need atomicity already pass a `StoreTransaction`.
Reversibility: cheap to record; expensive to reverse in code.

### 2026-09-13 — Reconciliation at bbfd3d2: the journal writes outbox rows itself
Context: `Notifier.enqueue` takes a transaction so a row commits with its settle, but `src/journal/journal.ts:267-272` inserts outbox rows directly, duplicating the notifier's SQL.
Chosen: Record as is. The row and the settle are one statement set on the journal's own connection, which is what **R6** needs, and it avoids a journal-to-notifier value edge.
Rejected: **Call `Notifier.enqueue` from settle** — one writer for the table, at the cost of a value dependency from journal to notifier and a shared connection the journal does not otherwise take.
Reversibility: cheap.

### 2026-09-13 — Reconciliation at bbfd3d2: the first clone fails closed on a credential failure
Context: `src/clone/clone-store.ts:807-815` clones with no credential when resolution fails, including `host-not-permitted` and `marked-failing`, so a public repository becomes `ready` behind a refused credential.
Chosen: Code changes: abort and surface the credential error under its existing kind; only `credentialRef: null` clones anonymously. Staged in § *Open*.
Rejected: **Record the fallback** — a guard that fails open. **Fail closed except when no resolver is wired** — composition-dependent behaviour production never exercises.
Reversibility: cheap.

### 2026-09-13 — Reconciliation at bbfd3d2: `/oauth/revoke` audits only real revocations, under the token's grant
Context: `src/surfaces/mcp-routes.ts:523` audits every revocation as an invented operator, and `revokeBearerToken` audits even an unknown token, so an unauthenticated caller can grow the chain without bound.
Chosen: Code changes: audit only a revocation that changed a row, as `kind: 'mcp'` with that grant's `clientId` and `grantId`; always answer 200. Staged in § *Open*.
Rejected: **Record as is** — misattribution plus unbounded unauthenticated audit writes. **Stop auditing unknown tokens only** — keeps a false operator attribution the grant already corrects for free.
Reversibility: cheap.

### 2026-09-13 — Reconciliation at bbfd3d2: an MCP grant's subject is the operator who approved it
Context: The consent POST requires an operator session but never carries it; the grant's `subject` and issuance actor are the client id, so no grant traces to the person who admitted an agent.
Chosen: Carry the approver into the code record, issue with that `subject` and the client's `clientId`, audit issuance under the operator. `/contract` confirms `Grant.subject`'s meaning first; staged in § *Open*.
Rejected: **Client as subject plus a separate `grant-approved` event** — links grant to operator only by correlating two records in time. **Accept as is** — the approver stays unrecoverable for every grant issued before a later fix.
Reversibility: cheap for new grants; existing grants keep the client id.

### 2026-09-07 — Contract-amendment backlog: the two attention mutations become cookie-only
Context: § *Scopes* fixes that `declaration.manage`, `auth.manage`, `audit.read` and `attention.resolve` are reachable only from the console, and **A7** puts them outside every non-console profile, so no operator-api token can hold one. S34 then marked `/parked-operations/{operationId}/resolve` and `/failing-credentials/.../clear` `bearer or cookie` so the console could call the routes a script already used. Because no token can carry the gating capability, the implementation had nothing to check on the bearer branch and passed `null` (`src/surfaces/http-server.ts:394`, `:449`), deferring to "§ U4's to settle" — which U4 had settled by then. Any valid operator-api token, including one whose only scope is `read`, therefore reached both mutations. This is issue #67, filed as a half-built mapping; it is a live authorization gap, and the two halves of this document already disagreed about it.
Chosen: Both mutating rows become `cookie`. `/health` and `GET /parked-operations` keep `bearer or cookie` — they are reads a script legitimately polls. New invariant **A11** states the general rule the table edit is an instance of: no route reaches an instance-scoped capability's effect from a credential that cannot carry that capability, which is what a future `bearer or cookie` marking is checked against. CSRF becomes unconditional on both, cookie now being the only credential either accepts.
Rejected: **Add a fifth `OperatorScope` value carrying `attention.resolve`** — makes the bearer branch checkable and reverses U2 (2026-08-09); `OperatorScope` is an alias of `McpScope`, so it would hand the same reach to every OAuth-connected MCP client, and a scope is expensive to reverse once tokens carrying it exist. **Record the current behaviour as accepted risk** — one paragraph and no code change, and it makes the read/write scope split mean nothing on this surface while leaving § *Scopes* stating the opposite.
Reversibility: cheap in the chosen direction — restoring a bearer branch is a table edit plus a gate argument. Expensive in the rejected one, which is the asymmetry that decided it.

### 2026-09-07 — Contract-amendment backlog: cleanliness is a CloneStore member, not a lifecycle state
Context: `20-contract.md` § *L2 — watcher* has always required a clean-tree gate before a claim. `src/watcher/watcher.ts:512` implements it as `describe().state === 'ready'`, which says the clone directory is materialised and unmarked and says nothing about the working tree, so a tick can run its whole protocol against a tree holding someone else's work. Issue #78, W03.1 asks `CloneStore` to expose a live check. Nothing named `isClean` exists in `src/clone/`, and `ObservedGitState` carries digests rather than a verdict.
Chosen: A dedicated `isClean(declarationId): Promise<Outcome<CleanlinessVerdict, CloneStoreError>>` on `CloneStore`, with its own four-member `CleanlinessBlocker` set. Invariant **D16** forbids answering from a stored value or treating an observation failure as clean; **D17** states the tick gate — no claim, dispatch, Git or host call unless the clone is unmarked *and* `isClean` returned clean, with the inbox left untouched otherwise.
Rejected: **Extend `ObservedGitState` with a dirtiness verdict** — no new member, and it puts a `git status --porcelain` on the pre-state capture the mutating pipeline runs under the mutation lock, to serve a caller that is not on that path; it also conflates what the tree *was* at operation start with whether it is safe to touch now. **Reuse `isSafeToEvict(id, false)` and read `worktree-dirty`** — needs no amendment at all, and over-refuses badly: pins, open journal entries, active operations and unreachable commits all block eviction and none means a dirty tree, so ticks would be skipped as `clone-not-clean` for reasons unrelated to cleanliness.
Reversibility: cheap — one member and two invariants; no persisted shape changes.

### 2026-09-07 — Contract-amendment backlog: a TerminalState reaches settle through a per-operation sink
Context: The notifier and outbox are fully built and tested, and nothing in production produces a `TerminalState` for them. `dispatch-pipeline.ts:682` settles every operation with `null`, and `journal.ts:327` hardcodes `terminal: null` on every `completed` verdict. Issue #49's stated blocker — `HostError.required-check-failed` carrying no `pullRequest` while `TerminalState.required-check-failed` needs one — has since been fixed (`src/host/errors.ts:13`), leaving only the question of the channel. `ToolResult`'s shape is fixed verbatim by the design as the MCP wire form, so it is not available to carry one.
Chosen: A composition-root-owned `Map<OperationId, TerminalState>`, written by the domain call that observes the terminal condition and read-and-deleted by the pipeline immediately before `Journal.settle`. This is the seam `credentialBindings` already is between `HostOperations` and the adapter, keyed the same way and for the same reason. Invariant **R11** fixes one producer, one consumer, and no entry outliving its operation. `Journal.classify` stays terminal-blind, and § *L1 — journal* now says so as a boundary: it observes nothing, and knowing a check went red means asking the host, which **R3** forbids it.
Rejected: **A `terminal?` member on `ToolResult`** — the direct expression, and it changes a wire form the design fixes verbatim, which is `/design`'s call, and publishes an internal notification concept to every MCP client. **Deriving the state from the returned `Finding[]`** — no new surface, and it means parsing display strings back into structured data with no type keeping producer and consumer in step; the issue rejects it for that reason. **Giving `RecoveryDescriptor` a way to surface one** — a resumed operation redispatches through the same pipeline and writes the same sink, so this is a second producer for one consumer, able to disagree with the first about one operation. **Persisting the state on the journal entry for `classify` to read back** — makes `classify` no longer a function of its three arguments, and duplicates in a column what the settle transaction already commits to the outbox beside it.
Reversibility: cheap — the sink is a dependency, not a persisted shape, and removing it returns the settle call to `null`.

### 2026-09-07 — Contract-amendment backlog: a serialised declaration carries its effective grant
Context: `console/src/Landing.tsx:60` filters navigation with `eligibleViews(views, selectedRow.declaration.capabilityGrant)` — a declaration's *raw* grant. The server's gate additionally applies the **A1** intersection, so a view can be offered whose every action is refused. Issue #144 attributes the gap to S13's per-session grants; that premise is wrong for this surface — `OperatorSession` carries no grant, and `src/surfaces/tool-routes.ts:60` builds the console's dispatch session from the full contract set. The narrowing actually missing is the **deployment ceiling** and the contract set, which the console has no way to know. The gap is real regardless of which layer causes it.
Chosen: `serializeDeclaration` returns `effectiveGrant` alongside `capabilityGrant` on the existing `/declarations` and `/declarations/{declarationId}` reads, computed server-side by `Declarations.effectiveGrant`. Both fields stay: the raw grant is what the manage view edits, the effective one is what the nav filters on. Invariant **A12** fixes that split and forbids recomputing **A1** client-side.
Rejected: **A dedicated `GET /declarations/{declarationId}/effective-grant` route** — explicit, and it adds a second round trip for data the first fetch already carries, plus one more path to keep credential-consistent with its siblings. **Ship the ceiling and contract set to the console and intersect there** — no payload change, and it puts **A1** in two implementations, one running in a browser, where divergence is invisible until an operator is offered a view they cannot use, which is the defect being fixed.
Reversibility: cheap — an additive field on two read payloads; removing it returns the console to the raw grant.

### 2026-09-07 — Post-S39 reconciliation: A3 belongs to whichever surface holds a session across calls, not to the dispatch pipeline
Context: `20-contract.md`'s **A3** made the dispatch pipeline responsible for comparing `session.frozenAtEpoch` against `declaration.grantEpoch` "before every handler invocation", and § *L4 — dispatch pipeline* repeated it. The pipeline never reads `frozenAtEpoch` — a grep returns nothing in `src/dispatch/dispatch-pipeline.ts`. The comparison lives in `src/surfaces/mcp-routes.ts`, at L5. The operator HTTP tool route builds a session with `frozenAtEpoch: 0` and never compares at all. The property A3 protects is nonetheless held everywhere: the pipeline recomputes `effectiveGrant(contract, ceiling, declaration, session.grant)` per call against the live declaration, and the scheduler, the watcher and the operator route each construct their session per fire, per tick and per request, so none of them carries a grant that could go stale. What was wrong was the invariant's statement of where it is held — which is the one thing an invariant table exists to tell a surface that does not exist yet.
Chosen: Restate **A3** as a property rather than a step — no session dispatches under a grant its declaration has since narrowed — with two ways of satisfying it: comparison for a session held across calls, construction for a session built per call. Responsibility moves to *Surfaces (MCP transport)*, the only holder of the first kind. § *L4 — dispatch pipeline* gains a paragraph saying the comparison is deliberately not there and why, and § *Actors, profiles and sessions* says the same from the `Session` side.
Rejected: **Move the comparison into the dispatch pipeline** — makes the invariant literally true as written, and it is a slice rather than a reconciliation: dispatch would gain a session-mutation responsibility it does not have, reaching `Declarations.get` and `Authorization.recomputeSessionGrant` on every call, to run a check that can never fire on three of the four paths. A check that cannot fire is not enforcement, it is decoration a later reader trusts. **Note it as known and retained** — cheapest, and it leaves the invariant table naming a module that does not hold the invariant, which is the failure the table's *Responsible* column exists to prevent.
Reversibility: cheap — prose in three places; no code is changed by this entry.

### 2026-09-07 — Post-S39 reconciliation: `Session` carries no write allowlist, because nothing read the one it carried
Context: `10-design.md`'s `Session` table declared `writablePathPrefixes` as "the **actor profile's** set, intersected per call with the declaration's", and `src/shared/session.ts` declared the member. Nothing anywhere read it. `DispatchPipeline.buildContext` derives the prefixes independently, from `PROFILE_BY_KIND[session.kind]` through `Declarations.effectiveWritablePrefixes(declaration, profile)` — the derivation **A4** is actually written against. Two of the six construction sites computed a correct value that was then discarded; the other four, `src/surfaces/tool-routes.ts` included, set `[]`. A field with no reader is not inert: the first path to consult it would have inherited the operator route's `[]` and silently narrowed the console to no writable paths, and it would have looked like authority rather than an omission.
Chosen: Remove the member from `Session` and from all six construction sites, and record the derivation in its place — in `session.ts`'s own doc comment, in `10-design.md`'s `Session` table, and in `20-contract.md` § *Actors, profiles and sessions*. The `MCP_PROFILE` and `SCHEDULER_PROFILE` imports and the `effectiveWritablePrefixes` members of two `Pick<Declarations, ...>` dependency types go with it, being the discarded computations' only remaining users. Typecheck, all four CI gates and the suite are unchanged by the removal, which is the evidence that nothing read it.
Rejected: **Record it as carried but not consulted** — one paragraph and no code change, and it leaves the trap in place with a label beside it, which is how a labelled trap gets sprung by someone who did not read the label. **Make dispatch read the field instead of `PROFILE_BY_KIND`** — honours the design's stated intent, and it moves an authority decision from a table indexed by `kind` to a value every surface must remember to set correctly, which is the direction **A4** ("no layer adds a prefix") is written against; the two sites that computed it correctly are not evidence the other four would have.
Reversibility: cheap — the member and its six assignments are one commit to restore, and the derivation that replaced it is unchanged either way.

### 2026-09-07 — Post-S39 reconciliation: the module table gains the structured store and stops assigning layers to the primitives
Context: `10-design.md` § *Module boundaries* listed at L1 `result | errors | clock`. There is no `src/errors/`; `result`, `clock` and `shared` are deliberately **unlayered** in `check-layer-direction.ts`'s `PRIMITIVE_TOP_ENTRIES`, by the 2026-08-14 entry below, whose stated reason was that classifying them "means asserting layers for `shared`, `result` and `clock` that the design's module table does not state". The module table *did* state one, in a row reading `**Result / errors / clock** (L1)` — so that decision was taken against a misreading of this document, and the misreading is still load-bearing in the gate's own comment. Separately, the structured store is named as a dependency by seven rows of the same table and by invariants **D4**, **D9**, **D10** and **R6**, is `L1` in `LAYER_BY_TOP_DIR`, and had no row of its own and no place in the layer diagram at all.
Chosen: Correct the diagram to the tree's mapping, add an *Unlayered* line for `shared | result | clock`, replace the `Result / errors / clock` row with one stating that they carry no layer and that every edge out of them is type-only, and add the missing `Structured store` row. The 2026-08-14 entry gets a dated amendment recording that its premise was wrong about this document while its conclusion stands on its own second clause — an invented classification inside a gate really is worse than a named absence, whatever the table said.
Rejected: **Classify `result` and `clock` as L1 in the gate and create `src/errors/`** — makes the document true as written, and it reverses a decision taken for a good reason and invents a module to satisfy a sentence. **Fix the structured-store omission only** — half the edit, and it leaves the 2026-08-14 entry's false premise standing where the next reader of that entry will take it as fact.
Reversibility: cheap — prose; `LAYER_BY_TOP_DIR` and `PRIMITIVE_TOP_ENTRIES` are untouched.

### 2026-09-07 — Post-S39 reconciliation: `OrphanReport.retainedJournalEntries` is annotated as unheld, matching its sibling
Context: `20-contract.md` § *Declaration* argues `retainedJournalEntries` into existence from **R7** — "A report where those fields were absent would let a caller assume a cleanup that never happens" — and states it as held. `src/declarations/declarations.ts` returns `[]` as a literal, and `DeclarationsDependencies` carries no journal collaborator, so it cannot be populated as the module stands. The field's own argument condemns it: a report that is always blank is read exactly as the cleanup it says a blank would imply, so an operator cannot tell "nothing outstanding" from "never looked". `revokedGrants`, on the line above and missing for the same reason, carries an inline comment, a design annotation and #66; this one carried nothing. The 2026-09-01 entry on #66 names that asymmetry as precisely what makes a gap worse than an annotated one, and this is the same gap in the same cascade one line over.
Chosen: Annotate both sites in the form #49 and #66 already use, naming issue #248 and saying the annotation goes when it closes. #248 records the shape of the fix — an L1→L1 journal read inside `orphan`'s existing transaction — and its one trap: #42, where `Journal.unsettled` returns empty on a read failure, so populating from it inherits the same ambiguity one level down.
Rejected: **Implement it in this pass** — the edge is L1→L1 and would not breach layering, and it is still a slice: it adds a collaborator to a module the design's table describes as depending only on the store, contract types and clone-store types, so it needs a module-table amendment, and it should not be built on top of #42 without deciding #42 first. **Fold it into #66** — one issue for one cascade, and it buries a distinct gap inside an issue whose title already overstates what is missing, since S16.5 landed the job cancellation that title still claims is absent.
Reversibility: cheap — the annotation is deleted when #248 lands.

### 2026-09-06 — The design-state tooling's contract citations are the tooling's problem, not this contract's
Context: `tools/Test-DesignState.ps1` and `tools/Read-DesignState.ps1` parse this repository's own `design/20-contract.md` for `### The divergence classes`, `### The freeze`, `### Artifacts of a unit kind` and `### What the checker emits`, and match the `## Invariants` table against `^\|\s*\*\*(I\d+)\*\*\s*\|`. None of the four sections has ever existed here, and this contract's invariants are `A1`–`D15`, so no row matches either. The checker exits 2 with everything in *Could not evaluate*. `AGENTS.md` § *Marked regions* and `.claude/commands/track.md` cite two of the same absent sections. The mechanism is the agent kit's own subject matter (`.claude/kit.json` → `SubZeroDev.AgentKit`); installing the scripts carried citations authored against the kit's contract into a contract about declarations, clones and MCP.
Chosen: neither side moves. The service contract gains no design-state sections, the tooling is not deleted, and the mismatch is tracked against the tooling as issue #246 — the checker should report *this contract carries none of my sections* as not-applicable rather than as an unreadable list, and the two citations should name the kit's contract or stop naming a section at all.
Rejected: *write the four sections into `design/20-contract.md`* — makes the checker run, and it puts kit machinery inside a service contract that owns nothing of the sort, and forces this repository's `A`/`R`/`C`/`S`/`E`/`B`/`D` invariant scheme to be renumbered or aliased to `I<n>`, churning every `**A1**`-style citation in the contract and in `src/`. It is also a `/contract` amendment at opus/high, not a reconciliation's to take. Rejected: *delete `tools/*DesignState*`, `Update-DesignProjection.ps1` and `design/state-index.md`* — cheapest, and `/kit-sync` reinstalls all of it on the next run, so it fights the installer rather than the mismatch and the failure returns silently.
Reversibility: cheap — closing #246 and adopting one of the rejected options costs a contract amendment, which is the same price it would have cost today.

### 2026-09-05 — The eviction interlock reads the declaration's base branch through an injected seam
Context: `src/clone/clone-store.ts`'s `computeBlockers` hardcoded `origin/main` for the unreachable-commits probe, behind a comment deferring `RepositoryConfig` loading to "`GitOperations`' (S6+); default until then" — a slice that landed long ago, so the deferral had silently expired. On any declaration whose base branch is not `main`, `rev-list --count origin/main..HEAD` exits non-zero, `computeBlockers` returns `'corrupt'`, and the clone reports `corrupt-tree`: unevictable under the interlock, unremovable without `clone.remove`'s override, and a standing blocker on disk reclamation for the life of the instance. Both `10-design.md`'s interlock and `20-contract.md` § *L1 — clone store* state the rule against `origin/<base>`. This is not covered by the `corrupt-tree` adjudication above: that generalised the variant to any safety probe that cannot be run, and here the probe cannot run for a configuration reason rather than an unreadable tree. Found by the `/reconcile` pass merged as #224 and left pending there.
Chosen: A narrow injected reader — `CloneStoreDependencies.baseBranchFor?: (clonePath, signal) => Promise<BranchName | null>` — wired in `compose.ts` from `GitOperations.loadRepositoryConfig` through the mutable-forward-reference shape `cloneStoreRef`/`dispatchRef`/`schedulerRef` already use, because `GitOperations` is constructed after `CloneStore` and depends on it. This is the fourth use of the pattern the design fixes for the scheduler's and the watcher's `Dispatch`, and the same shape as `HostOperationsDependencies.requiredChecksFor` (2026-08-31), for the same reason: **D3** makes `RepositoryConfig` git operations' to read, and a second parser in the clone store would be the duplication *Single ownership* forbids — and would not carry issue #149's ref-name validation. `null`, and an absent dependency, both mean `main`, so every repository already working keeps working. No contract amendment: the contract declares no `*Dependencies` type, pointing at the source file instead.
Cost, recorded because it is the one blemish: `loadRepositoryConfig` takes a `CallContext` and reads exactly one field of it, `cloneRoot`. Eviction has no caller and therefore no real context, so the wiring synthesises the minimum the signature demands — empty capabilities, no writable prefixes, a `system` subject — for a read that mutates nothing and is audited by nobody.
Rejected: **The clone store parses `.config/subzerodev-git.json` itself** — much the smallest diff, no injection, no forward reference and no synthetic context, and it puts a second reader of one file in a module **D3** does not make responsible for it. **Resolve the base in the eviction callers and pass it in** — honest layering with no new dependency, and it widens `isSafeToEvict`, `evictIfSafe` and `remove`, all three of which § *L1 — clone store* discusses by name, so it would need a contract amendment at `/contract` rather than a reconciliation.
Reversibility: cheap — one optional dependency, one wiring block and one expression; removing all three returns the interlock to its previous `main`-only behaviour.

### 2026-09-05 — Boot parks an unsettled entry whose recovery descriptor an upgrade removed, rather than leaving it to the lazy ladder
Context: `src/lifecycle/boot.ts` returned `revalidation: { jobsParked, entriesParked: [] }` — the second half a literal, with no code path deriving it. `20-contract.md` § *L1 — lifecycle* says these are lists rather than counts precisely because "an operator needs to know *which*", and `10-design.md`'s boot step 7 requires an unsettled entry whose tool has no descriptor in the newly loaded catalogue to be parked as `attention` **there**, "rather than falling into a lookup the recovery ladder has no branch for". The job half of step 7 shipped with S16; the journal half never did. Found by the `/reconcile` pass merged as #224 and left pending there.
Chosen: Implement the sweep. After the unsettled read boot already performs, every entry not already `attention` whose `catalogue.lookup(entry.tool)` misses is parked with a reason naming the tool, its clone marked `needs-attention`, and its `operationId` reported in `entriesParked`. The ladder's own no-descriptor branch stays as the backstop for an entry written between the sweep and the lazy pass, which is what the design says it is for. Step 8's clone re-derivation moved below the sweep — the design's own numbering, and now load-bearing rather than incidental, since deriving first would report `ready` for a declaration this same boot had just parked. `deriveAllStatesFromDisk` already preserves an existing `needs-attention`, so the two compose.
Rejected: **Amend the contract to say descriptor loss is caught lazily and drop `entriesParked`** — honest about today's behaviour and cheaper, and it gives up the design's stated reason for the sweep: the operator sees the consequence of an image upgrade next to the fingerprint checks that caused it rather than at 03:00 on first use. **Leave the field and file an issue** — defers a report that is presently a lie.
Reversibility: cheap — one loop and one field.

### 2026-09-05 — Invariant E6 defers to the route table rather than restating the credential rule
Context: `20-contract.md` § *Invariants* stated E6 as "a bearer-authenticated route accepts no cookie, and a cookie-authenticated route accepts no bearer", unqualified — while the same document's § *L5 — surfaces* marks four rows `bearer or cookie` (`/health`, `/parked-operations`, its `/resolve`, and `/failing-credentials/{credentialRef}/{declarationId}/clear`) and explains the S34 amendment that added them beneath the table. The tree implements the table: `requireBearerOrCookieSession` in `src/surfaces/http-server.ts` branches on the `Authorization` header and falls to `requireSession` when there is none. E6 was therefore false about the tree and contradicted by its own document, which is an invariant rather than a transcription error, so it was adjudicated rather than corrected in place. Found by the `/reconcile` pass merged as #224 and left pending there.
Chosen: Restate E6 in three clauses — each route accepts exactly the credentials its § *L5 — surfaces* row names; a route accepts both credentials only where its row is marked `bearer or cookie`; and marking a further row so is a contract amendment, never a table edit alone. The table becomes the authority for which credentials a route takes, while the third clause keeps that authority from being self-granting: widening a route to dual-credential has to come through this document, so a table edit alone that let a cookie route also accept a bearer violates E6.
Corrected in review before merge: the first wording of this entry ended at two clauses and claimed the second preserved that property. It did not. Clause 2 exempted exactly the rows marked `bearer or cookie`, so widening a row *to* that marking switched the exemption on and E6 fell silent — the automated reviewer on #226 demonstrated it, and the two-clause form collapsed to the "point at the table alone" alternative rejected below, which is the outcome it was chosen to avoid. Recorded rather than quietly rewritten: an invariant that reads as though it constrains something it does not is worse than one that never claimed to.
Rejected: **Point at the table alone** — "every route accepts exactly the credentials its row names" is the cleanest form against *Single ownership* and never needs amending again, but it collapses the security property into whatever the table happens to say, leaving nothing to object when a careless row edit weakens authentication. **Name the four routes inline in E6** — smallest and most literal edit, and it would have put a fourth copy of that route list in the document, which is the duplication that produced this divergence. **Treat the tree as the defect and split the four routes into separate bearer and cookie paths** — restores the unqualified rule at the cost of two implementations of one read or one mutation to keep in sync, which is exactly what the S34 amendment reasoned its way out of.
Reversibility: cheap — one table row, and the route table it defers to is committed.

### 2026-09-05 — `corrupt-tree`'s raising condition is the fails-closed principle, not one probe
Context: § *Error semantics* › *Clone store* gave `corrupt-tree`'s "Raised when" as "`rev-parse --git-dir` fails". The tree raises it from five sites in `src/clone/clone-store.ts` under conditions the cell does not cover: an existing directory whose `remote get-url origin` cannot be read at adoption, `observeGitState` failing to compute its pre-state digests, and `computeBlockers` returning `'corrupt'` when `status` or `stash list` fails. `computeBlockers` documents the rule it was built to, from review findings #2 and #3 — every safety-relevant probe returns `'corrupt'` on its own failure rather than silently contributing zero blockers, because "a command that cannot run is not evidence of safety". The contract's cell was under-descriptive rather than wrong, and the caller's action was unchanged throughout. Found by the `/reconcile` pass merged as #224 and left pending there.
Chosen: State the principle as the condition — a safety-relevant git probe over the clone could not be run, so the tree's state cannot be established, and the state is never inferred from a failed probe. § *Error semantics* keeps stating when a variant fires, as it must, while the enumeration of which probes those are stays in the tree that owns it.
Rejected: **Enumerate the probes alongside the principle** — immediately checkable against today's code, and it would have put a list in the document that rots the next time a probe is added, the same failure mode as the E6 divergence adjudicated in the entry above. **Split the variant in two**, separating adoption-time corruption from eviction- and removal-time probe failure — genuinely more precise, and it implies a code change to carry the distinction, so it stops being a contract-only amendment and belongs to a slice. **Leave the cell as a representative condition** — costs nothing now, and leaves an implementing agent reading one trigger where the code has five.
Reversibility: cheap — one table cell; no code depends on the wording.

### 2026-09-01 — Post-S22 reconciliation: the notifier's delivery timer is not `unref`'d, and the 15 cancelled tests were never environmental
Context: `notifier.ts`'s `attemptDelivery` documents its own reason for existing — "the timeout is enforced here rather than only inside `realDeliver`, so it applies to any injected transport too — a bound that only the default implementation honours is not a bound" — and then called `timer.unref?.()` two lines later, under the comment "never let the timeout itself hold the process open." Against the one test written to prove that bound (`deliverFn: () => new Promise(() => {})`, a transport that accepts and never answers), nothing held the event loop, the unref'd timer kept nothing alive, Node drained, and the runner cancelled the remaining 15 tests in the file. `npm test` exited 1 locally while CI stayed green. PR #212 recorded this as "a pre-existing container-environment baseline in `notifier.test.ts`, identical on the unmodified tree" — true, and the wrong conclusion: reproducing identically on the unmodified tree establishes that a failure is pre-existing, never that it is environmental. Measured this pass by reverting the single line: as shipped, 6 pass / 15 cancelled; with it commented out, 21 pass / 0 cancelled.
Chosen: Drop the `unref`, with a comment stating why it must not come back. The timer is cleared in the `finally`, so it lives only for the duration of one in-flight delivery — which already holds the loop open through its own socket. The unref guarded against a case that cannot occur, and paid for it with the bound the function exists to enforce.
Rejected: **Keep the unref and make the test's transport hold something open** — a one-line test edit, and it reduces the test to proving the bound for a transport that keeps the process alive, which is the half that was never in doubt and not what the comment claims. **Report only and file a bug** — costs nothing now, and leaves `npm test` red for every contributor on such a host, which is precisely how this failure got learned-and-ignored once already.
Reversibility: cheap — one line, and the test that fails without it is committed.

### 2026-09-01 — Post-S22 reconciliation: the orphaning cascade's authorization half is annotated, not implemented
Context: `10-design.md`'s orphaning cascade states that grants and tokens whose resource is `/mcp/{id}` are "revoked, and the declaration's `grantEpoch` bumped, so live sessions bound to it close on their next call", and the grant-epoch paragraph repeats the increment. `declarations.ts`'s `orphan` flips the state and cancels pending jobs (S16.5, in the same transaction), returns `revokedGrants: []` with a comment saying nothing revoked it, never calls `bumpGrantEpochImpl`, and ignores its `_actor`; `declaration-routes.ts` calls `orphan` and stops, so no layer compensates. **A3**'s epoch comparison therefore never sees a move, and a live MCP session bound to a retired repository keeps dispatching until it ends. Tracked as issue #66 — but unlike the notifier gap (#49), which carries an inline "specified, not yet held on this path" in the same document, this one was stated as held.
Chosen: Annotate both sites with the same inline form #49 already uses, naming #66 and saying the annotation goes when it closes. Implementing the cascade is not a reconciliation's: revocation lives in Authorization at L4 and declarations is L1, so the cascade needs a caller above both that nothing currently has — designing that seam is the work #66 exists to hold.
Rejected: **Implement it in this pass** — closes #66, and invents a cross-layer seam under a reconciliation rather than a slice, which is where a new caller above L1 and L4 should be decided. **Drop the claim from the design** — cheapest, and it abandons the property the grant epoch was added for: an operator retiring a repository mid-incident would have no way to close sessions bound to it.
Reversibility: cheap — the annotation is deleted when #66 lands.

### 2026-09-01 — Post-S22 reconciliation: lifecycle owns the recovery ladder; the clone store only observes
Context: `10-design.md`'s module table listed the recovery catalogue among the clone store's dependencies, and § *The acyclicity argument* said the clone store "hands that record to the journal's pure `classify`, and acts on the verdict." Neither is true of the tree and neither ever was: `src/clone/` has no edge to `src/recovery/` in any form, and `lifecycle/recovery.ts` is the sole caller of `classify` — it resolves the descriptor from the catalogue, hands the clone store's observation to the journal, and acts. `20-contract.md` § *L1 — journal* already described this correctly ("the clone store owns the observation, the journal owns the rule"); only the design lagged, and it also omitted the ladder from the Lifecycle row's *Owns* and *Exposes* although `recoverDeclaration` is on the interface.
Chosen: Correct the design to the tree. The three-way split — clone store observes, journal classifies, lifecycle acts — is the better arrangement and is what makes the cut cheap: neither module owning half the answer has to depend on the other to use it, because a third party consumes both. That reasoning is now stated rather than left as an accident of where the code landed.
Rejected: **Move the ladder into the clone store** — makes the design literally true, and buys a real L1 dependency from the clone store onto the recovery catalogue and the journal's verdict for no property the current arrangement lacks, while contradicting a contract section that is already right.
Reversibility: cheap — prose.

### 2026-09-01 — Post-S22 reconciliation: the module table's *Depends on* cells are corrected, and the column is kept
Context: The column restates the import graph, which the tree already states and `scripts/check-layer-direction.ts` already computes, so it rots by construction — the *Single ownership* failure the contract warns about. Measured against the real graph this pass, four cells were wrong: the host adapter said "Exec, credentials" while importing neither credentials nor git operations (it takes credential preparation and `RepositoryConfig` by injection) and omitting the journal and recovery edges it does have; audit said "the structured store" without saying it reaches it on its own connection to the store file rather than through the store module, which is what makes an unopenable store degrade an append instead of blocking one; the scheduler omitted its store edge; git operations said "L1" while also importing L0.
Chosen: Correct the four cells and keep the column. The rot is now bounded rather than open-ended: since the 2026-08-31 pass the direction check fails on any new or removed edge and reports an allowance that no longer describes one, so the next reconciliation has a machine-checked list to diff the column against instead of re-deriving it.
Rejected: **Replace the column with a pointer to `LAYER_BY_TOP_DIR` and `ALLOWED_UPWARD_TYPE_EDGES`, keeping only the edges the acyclicity argument explains** — truest to *Single ownership* and it ends this class of drift permanently; it costs a reader who currently gets a module's dependencies at a glance, and re-architecting the design's central table is `/design`'s call rather than a reconciliation's. Still available, and worth putting to `/design` if the cells rot again. **Correct the cells and stage the shape question in `## Open`** — keeps the question alive at the cost of an entry for a problem the check now catches.
Reversibility: cheap — prose.

### 2026-09-01 — `ci.yml` skips on design-doc-and-tracking-only changes, `design/20-contract.md` excluded from the skip
Context: `/track`'s own mechanical commits (work-mirror refresh, `## Open` sync) touch only `design/90-decisions.md` and `design/state/**`, yet triggered the full `~2.5` minute gate chain (`npm test`, `npm run build`, Playwright e2e, two container builds) on every run — real time spent verifying files nothing in the build reads. Checked before excluding anything: `design/20-contract.md` is genuinely a build input, at `scripts/check-migration-matches-contract.ts` (chained into `check:migration` → `npm run build`) — `fs.readFileSync(contractPath())` reads it directly, so a contract change without a full CI run could land with a silently drifted migration. `design/00-brief.md`, `10-design.md`, `30-slices.md`, `90-decisions.md`, `design/state/**` and `design/state-index.md` (not yet created, per the 2026-08-30 entry below) have no such reader anywhere in the tree — grepped for `readFileSync`/import-by-path against each, none found.
Chosen: `paths-ignore` on both the `push` and `pull_request` triggers in `ci.yml`, naming exactly those six paths. Native GitHub Actions trigger filtering — no new workflow dependency. `main` carries no branch protection (`gh api .../branches/main/protection` → 404), so a skipped workflow leaves no permanently-pending required check.
Rejected: **A path filter inside the job (`dorny/paths-filter` or equivalent), conditionally skipping steps** — the job still spins up a runner and checks out the repo for a no-op, and adds a third-party action this repository did not otherwise need. **Widen the ignore list to `AGENTS.md`, `agent.md`, `docs/**`, `codex/**`, `.claude/commands/**`** — also genuinely unread by the build (checked the same way), but wider than what was asked; left for a follow-up if wanted rather than bundled in unasked. **Exclude `design/**` wholesale** — would also skip `20-contract.md`, silently removing `check:migration`'s coverage of contract amendments; rejected outright once the reader was confirmed.
Reversibility: cheap — delete the `paths-ignore` blocks, both workflows revert to running on every change.

### 2026-08-31 — Post-S36 reconciliation: the direction rule becomes enforced, and `expandScopes` moves to L0
Context: `10-design.md` § *Module boundaries* opens "**Dependencies point downward only**" and closes "every edge points strictly downward, so the graph is acyclic by construction" (**B2**). Neither was enforced. `scripts/check-layer-direction.ts` implements **B1** only — L0/L3/L4/L5 importing L2 — which is one of the six directions an edge can violate, and it skips L1 and L2 as source layers by design ("this check enforces exactly what is written"). Under it, `src/contract/tool-parity.ts` had come to **value**-import `expandScopes` from L4 `src/authorization/authorization.ts`, while `authorization.ts` value-imports `contract/capabilities.ts` — a module-level cycle between L0 and L4, with the gate printing OK. A full-direction probe found it was the only upward value import in the tree; the other twelve upward edges are all `import type`.
Chosen: `expandScopes` moves to `src/contract/capabilities.ts`, beside `scopeForCapability`, the rule it is pure over — the same reasoning the file already gives for `HostKind` ("declared here, not in the declarations module, so `hostSupportedCapabilities` has no import back onto a module that itself depends on this file"). `authorization.ts` re-exports it, so **A10**'s "Compiler, Authorization" responsibility is unchanged. The check then grows the direction rule as *no upward value import at any layer*, with the twelve type-only upward edges listed in `ALLOWED_UPWARD_TYPE_EDGES` with a kind and a reason each — eight injected collaborators (**B2**: the scheduler, the watcher and lifecycle receive theirs by injection and cannot type the injection point without the import) and four shared shapes. An allowance whose edge no longer exists is reported too, so the list cannot rot into a description of the past. Five new checks, each verified by a fixture that makes it reject and one that makes it accept.
Rejected: **Doc-only — restate the design's rule as the L2 rule the gate already enforced, and drop "dependencies point downward only"** — honest about the tree and free, but it sanctions the L0→L4 runtime edge rather than removing it, and gives up the property the whole layering argument exists to deliver. **Exempt `tool-parity.ts` as build-only** — true (only `scripts/*` and its own test import it), but it adds a third exemption to a mechanism that already had one too many, widening the seam the design says should widen only by visible diff. **Ban type-only upward edges outright** — would require moving `PullRequestRef` and `SessionKind` into `shared/`, and the eight injection edges need a named exemption regardless, so the list survives either way for four fewer entries.
Reversibility: cheap — the function move is one import flip, and the check's rules are data plus one walk.

### 2026-08-31 — Post-S36 reconciliation: the B1 exemption is by file path, never by directory
Context: **B1** says "the exemption is exactly one path — the composition root," and `10-design.md` gives the reason the granularity matters: "the exemption is by path, so widening it is a visible diff rather than a habit." The tree had two exemptions and one of them was a directory: `UNLAYERED_TOP_ENTRIES` carried both `server.ts` and `composition-root`, and every file under the latter was skipped by directory membership. `server.ts` has been a one-line caller since S35.1 split `compose.ts` out and imports no L2 at all, so the real exemption was the directory — and a third file added under it would have inherited the exemption with no diff to the gate, which is precisely the habit the design's sentence exists to prevent.
Chosen: `EXEMPT_PATHS` names the three files by path. A file under a composition-root entry that is not named there is now a reported violation rather than a silent skip. `server.ts` stays listed although it imports no L2 today — it is the program entry point and may legitimately reach anything, and dropping it would make the list describe the current import graph rather than the root. **B1** is amended to state the granularity and the direction rule rather than a count, since a count is a shape the tree already states.
Rejected: **Narrow to one path by folding `production-declarations.ts` back into `compose.ts`** — truest to B1 as written, and it undoes the S35.1 split that gave a consumer's build something to import. **Reword B1 to "exactly one directory"** — honest and free, and it turns off the visible-diff property permanently.
Reversibility: cheap — the list is data.

### 2026-08-31 — Post-S36 reconciliation: an invariant-bearing collaborator is a required dependency, not an optional one
Context: Two dependencies were optional for the same stated reason — keeping call sites that predated them compiling — and in both the fallback quietly dropped an invariant. `SchedulerDependencies.authorization` absent meant `tick` skipped the revocation check entirely and fired every job, against § *Error semantics* › *Scheduler*'s `grant-revoked` ("checked at fire time... Never fire it, never silently drop it"); its comment's justification, "the safe direction only once no grant-issuing module exists to revoke one in the first place", expired when `Authorization` shipped. `DispatchPipelineDependencies.exec` absent fell back to an identity scrubber, so a caller that forgot it persisted `JournalBeginInput.input` unscrubbed, against **S5**; its justification, keeping pre-S7 read-only call sites compiling, expired when S7 shipped a mutating entry. `compose.ts` wires both, so deployed behaviour was correct in each case — the interfaces were not.
Chosen: Both become required. The invariants stop being facts about the composition root and become facts about the modules that state them, and a future root cannot omit either silently. A caller with nothing to check against now passes a stub that says so, which is a visible decision at the call site.
Rejected: **Keep optional but fail closed** — honours the contract without an interface change, but gives a configuration that never occurs in production behaviour to reason about. **Record the gap in the contract instead** — cheapest, and it writes a hole into an invariant: the contract would no longer promise that a revoked job is never fired.
Reversibility: cheap for the scheduler (one `?`, ten test call sites); moderate for dispatch — thirty-eight call sites across three files, all mechanical, which was more than the one-line change this was represented as when the fork was put.

### 2026-08-31 — Post-S36 reconciliation: audit does not scrub; **S5** is held on the write path
Context: `10-design.md`'s module table listed audit as depending on "Exec's scrubber, clock, and the structured store". No `audit → exec` edge exists and none ever did. Scrubbing happens in `exec.ts` at the point of capture and in the dispatch pipeline before a journal entry is persisted; audit records what it is handed.
Chosen: Correct the design to the implemented mechanism and say plainly that audit does not scrub, so **S5** reads as a property of the write path rather than of one module. Asserting a dependency that does not exist was worse than stating the absence: it hid that the property is every caller's to hold, and a reader checking S5 would have gone looking in the wrong module.
Rejected: **Inject `Pick<Exec, 'scrubJson'>` into audit and scrub every record body at append** — makes S5 structural at exactly the point the design already claimed, and it adds a real dependency, double-scrubs already-clean data on every append, and needs a defined behaviour for a scrub failure inside an `append` that **S3** says must never throw. Worth revisiting; not a reconciliation's to introduce.
Reversibility: cheap — prose. The rejected alternative stays available.

### 2026-08-31 — Post-S36 reconciliation: the watcher checks what it reads rather than casting
Context: `10-design.md`'s watcher row claimed it "depends on neither git operations nor the host adapter directly". It type-imported `RepoStatusData` from `git/types.ts` and `PrOpenData`/`PrStatusData` from `host/types.ts`, and reached them through `as unknown as` at six sites — including both status observations **D12** and **D13** are written about. The claim was held by a cast, which is not holding it. The severity is narrower than it first appeared and the narrower reading is the accurate one: the dispatch pipeline validates every result against the tool's own `outputSchema`, and `repo_status`'s schema requires `changedPaths` with both members, so through the wired pipeline the casts were backed by a real check. Reverting the fix shows what the casts actually did on an unvalidating `Dispatch` — `.changedPaths.map(...)` on `undefined`, thrown out of `tick()` mid-apply, with a commit possibly already made and no `failed/` entry saying so.
Chosen: Local readers in `watcher.ts` narrow each result to exactly the fields the watcher uses and return `null` on anything unverifiable, which every caller treats as a refusal — the same idiom `pending-pull-requests.ts`'s `isWellFormedEntry` already uses one file over. Both L2 imports are gone; `PullRequestRef` now comes from `audit/types.ts`, which owns the `WatchedFileOutcome` variant carrying it and already has that edge listed. **D12** and **D13** now hold against any injected `Dispatch` rather than only a validating one, and the design's sentence is true rather than needing a rewrite. Verified by reverting: the new test fails with the TypeError above and passes with the readers.
Rejected: **Reword the design only** — cheapest and honest, and it leaves six unchecked casts on the path D12 and D13 govern. **Move the three result types into `shared/`** — makes the sentence literally true and does nothing about the casts, fixing the weaker half of the finding and leaving the stronger one.
Reversibility: cheap — the readers are local functions; deleting them restores the casts.

### 2026-08-30 — `/kit-sync` reconciled to `5095a55` (12 commits since `d57880d`); five `AGENTS.md` forks taken as recommended, `codex/PROFILES.md` now installed
Context: `/kit-sync` cloned/fast-forwarded `~/.agent-kit` (already current at `5095a55`, no new fetch) and ran `INSTALL.md`'s reconciliation against it — a re-install, so `tools/Sync-Kit.ps1 -DryRun` classified `.claude/commands/`, `.claude/COMPANIONS.md` and `tools/*.ps1`: every row came back `WouldUpdated`/`WouldAdded`, none `Divergent-Skipped`/`Unmigrated-Blocked`. `AGENTS.md` and `agent.md` needed hand classification, since `Sync-Kit.ps1` does not cover them. `agent.md`'s two kit-only lessons ("verify a regression test by reverting the fix", CP1252 import) were both already stated in this repository's `AGENTS.md` (§ *Verification*, § *House conventions*) — dropped silently, same precedent as the 2026-08-21 entry below. `AGENTS.md` carried five real forks, presented one at a time; the operator approved the recommended resolution for all five in one reply ("Take all").
Chosen:
1. **Collapse the "High volume" tier into "Implementation"** — adopted the kit's merged table (`sonnet`/`medium` for summaries, formatting, changelogs, mechanical triage), dropped the `Luna` Codex-alias row, re-tiered `/kit-help` and `/clean` from `haiku`/`low` to `sonnet`/`medium`.
2. **`AGENTKIT_TIER`/configuration-based tier resolution** — adopted verbatim (additive; no prior content to conflict with). Tier now resolves stamp → configuration → self-report, in that order, and `codex/PROFILES.md` is the named source for the configuration read.
3. **`/code-review` row** — adopted: default effort is unconditionally `high` (never "whatever level was last typed"), and `--fix` is always passed, with the resulting commit/push covered by the existing branch delegation rather than a separate ask.
4. **`/done` → `/clean` rename in prose, plus new squash-merge force-delete delegation** — adopted. The command file itself was already renamed (`clean.md` present, no `done.md`) by an earlier sync; `AGENTS.md`'s prose had gone stale relative to it. The new force-delete delegation is gated on `tools/Invoke-DoneHousekeeping.ps1`'s `SquashMergeCandidates` list (merged PR exists *and* local tip equals its `headRefOid`).
5. **Broadened "no work lands on the default branch, ever" delegation, plus the new `## Writing a design-state record` section** — adopted. Branch-commit-push-PR is now delegated for any session's work, not just the named commands; a narrow exception lets `design/state/work/`- and `design/state-index.md`-only commits (written by `Update-WorkMirror.ps1`/`Update-DesignProjection.ps1`, checked by `Test-DesignState.ps1`) land straight on default with no PR. The design-state-record section documents a `Live`/`Archival`/`StatedIn` sequence for tooling already present in this repo (`Update-DesignProjection.ps1`, `Test-DesignState.ps1`, `Read-DesignState.ps1`) — `design/state/` exists here (holding the `work/` mirror) but `design/state-index.md` and unit records do not yet; the section applies once they do.
6. **`codex/PROFILES.md` installed** — reverses the 2026-08-21 entry below, which skipped it for lack of evidence. New evidence: the kit's tier-resolution section (decision 2, above) now names `[codex/PROFILES.md](codex/PROFILES.md)` directly as the source for a Codex session's `model`/`model_reasoning_effort`, and this repository's own model table already referenced the `architect`/`builder`/`quick` profile names it defines. `tools/Invoke-CodexCommand.ps1` was already installed as a kit-owned tool regardless.
All five `AGENTS.md` forks merged with this repository's project-identity section (`## This repository`), its three added `Budget discipline` bullets, the "bet on that distinction" paragraph, and both `Tracking work` project-specific bullets (`## Open` migration note, legacy S1–S22 note) preserved verbatim — verified by phrase search post-merge, not by eye (a stray `</content>` tag from the write itself was caught and removed the same way). `.github/ISSUE_TEMPLATE/bug.md` still diverges from the kit's; left as-is per the 2026-08-21 entry two below, not re-litigated. `Test-Companion.ps1` reports the core/companion split valid (23 cores, 0 companions, exit 0) after the command-file sync.
Rejected: Per-decision alternatives were the rejected (non-recommended) option in each of the five forks — keep the separate haiku tier (1); nothing rejected for (2), purely additive; keep `/code-review`'s reuse-last-level default and optional `--fix` (3); keep the stale `/done` name and skip the force-delete delegation (4); keep the narrower per-command-only delegation and skip the design-state-record section (5) — all declined in favor of the kit's current baseline, on the operator's explicit "Take all" rather than individual sign-off per fork.
Reversibility: cheap — every change is prose in `AGENTS.md`/`design/` plus kit-owned command/tool files that revert by restoring `syncedCommit`; the branch-delegation broadening (5) is the one with real behavioral consequence (autonomous commit/push/PR on any session's work) and is the one worth revisiting first if it proves too wide in practice.

### 2026-08-21 — S20's derived-image build reaches the base's source via a sibling checkout and Docker's `--build-context`, not a submodule or a prebuilt-image `FROM`
Context: S35's seam (`20-contract.md` § *Tool registry extension*) and the 2026-08-21 decision naming it a published function rather than a package both settle on **direct relative import, no package boundary** — but S35's own consumer proved that in one repo (`example-consumer/` importing `../src/...`). S20 is the first consumer in a genuinely separate repository (`SubZeroDev.Blog`), where a bare relative import cannot reach across the repository boundary at build time, and the design doc's own wording ("a consumer builds an image `FROM` the base", `10-design.md` § *Where consumer extension attaches*) admits more than one reading of what `FROM` means literally.
Chosen: The blog's Dockerfile reaches the base's `src/`, `console/` and `package.json`/`package-lock.json` as a second BuildKit build context (`docker build --build-context gitservice=../SubZeroDev.GitService ...`), pointed at a sibling checkout — both repositories already sit side by side under `Dropbox/Projects/` in every environment this runs in today. `COPY --from=gitservice src ./src` inside the blog's builder stage is then the same operation `example-consumer/Dockerfile`'s `COPY src ./src` already is, just sourced from a second context instead of the default one. This is the smallest extension of the already-chosen relative-import pattern across a repository boundary: no new dependency, no registry publish, no submodule tooling, and reversible by deleting one build flag.
Rejected: **Git submodule** — vendors a pinned GitService commit inside the blog's own tree, closer to S35's literal single-repo shape, but this repository's own conventions (`AGENTS.md` § *House conventions*) name no submodule usage anywhere, and a submodule adds update/pin ceremony (a second commit to bump, a detached-HEAD checkout state) for a capability `--build-context` already provides without it. **A prebuilt base image referenced via `FROM subzerodev-git:base`** — matches the design doc's `FROM` wording most literally, but requires the base image built and tagged as its own manual step in every environment (dev machine, CI) before the blog's build can run at all, which is a harder precondition than a sibling checkout already being present, and ties the blog's build to whatever tag convention the base image happens to use locally — a convention nothing in `20-contract.md` fixes. **Publish the base to an npm/container registry** — explicitly out of scope for S35 ("whether the base is ever published outward is a deployment question this slice does not answer") and re-declining a question already declined once is not new information.
Reversibility: cheap — a `docker build` flag and one `COPY --from=gitservice` line per file the blog's build needs; no schema, contract, or persisted artifact depends on it.

### 2026-08-21 — Kit reconciled to `adcc76c`; three `AGENTS.md` sections adopted, `bug.md` left as it stands
Context: `/install` from `SubZeroDev.AgentKit`, upgrading the recorded kit commit from `80a19bd`. `tools/Sync-Kit.ps1` reported four kit-owned files to take outright and, notably, **no `Unmigrated-Blocked` and no `Divergent-Skipped` rows** — this repository has never edited a core, so every command file applied without a fork. The hand-classified artifacts were the interesting ones.
Chosen: Four files via `Sync-Kit.ps1` (`install-all.md`, `kit-sync.md` updated; `install-code-review-agent.md`, `Invoke-CodexCommand.ps1` added). Four edits to `AGENTS.md`, all kit baseline this repository lacked: the `/install-code-review-agent` routing row; the whole `## Marked regions` section; the widened opening-a-pull-request carve-out, which now names `/install`; and the agent-block bullet reworded to point at `## Marked regions` rather than restate the marker forms inline. **`## Marked regions` was a live defect, not a cosmetic gap** — `.claude/COMPANIONS.md` line 15 already cited `AGENTS.md` (*Marked regions*) for what `declared` means, and the section was not there to be read. Every local addition was preserved verbatim and verified by phrase search, not by eye: the `## This repository` identity section, the three token-economy bullets, the `Measure-Session.ps1` bullet naming both hooks (more specific than the kit's, so this repository's wins), the "bet on that distinction" line, and both `/track` migration bullets.
Rejected: **Take the kit's `Measure-Session.ps1` cost bullet** — the kit's does not mention the `-Watch` hook this repository actually runs, so adopting it would have lost information; `INSTALL.md`'s "the target's wins, it was written against a real codebase" is exactly this case. **Install the two `agent.md` lessons this repository lacks** — "verify a regression test by reverting the fix" and the CP1252 import lesson are both already stated in `AGENTS.md` here (§ *Verification* and § *House conventions*), so adding them creates the second copy § *Single ownership* forbids; dropped rather than offered. **Overwrite `.github/ISSUE_TEMPLATE/bug.md`** — see below. **Install `codex/PROFILES.md`** — no `.codex/` directory and no profile reference in this repository, so `INSTALL.md`'s skip-unless-evidence default applies; `tools/Invoke-CodexCommand.ps1` still installed, as a kit-owned tool rather than a Codex opt-in.
Reversibility: cheap — every edit is additive prose on a branch, and the four synced files revert by restoring `syncedCommit`.

### 2026-08-21 — `.github/ISSUE_TEMPLATE/bug.md` keeps this repository's wording; the kit's is not adopted
Context: The kit's `bug.md` and this repository's differ in two lines. The kit folds *expected vs got* into the **Symptom** prompt ("told as what happened, not as a diagnosis"); this repository keeps Symptom to one sentence and puts *Expected/got* on the **Observed on** line. `story.md` is byte-identical, so this is a deliberate local edit, not a stale copy.
Chosen: Leave it. `INSTALL.md` phase 1 is explicit that a target with its own issue templates is stopped on and reported, never overwritten or merged, because replacing one silently changes how every future issue is filed. Both wordings ask for the same three facts.
Rejected: **Adopt the kit's** — the anti-diagnosis instruction in its Symptom line is the one thing it has that this one does not, and that is a triage-process preference, not a defect. It is the user's call, and it is left open in the pull request rather than decided here.
Reversibility: cheap either way; a template edit affects only issues filed after it.

### 2026-08-21 — S30.5–S30.8 reproduce for real: the 2026-08-19 `EOPNOTSUPP` blocker was a Samba share-permission fault, not a `node:sqlite`/CIFS incompatibility
Context: `/slice S30` picked up `S30.5`–`S30.8`, left open by the 2026-08-19 entry immediately below
this one, which recorded that `node:sqlite`'s journal-commit `unlink()` returned `EOPNOTSUPP` over a
`nobrl` CIFS mount on this same kernel (`7.0.12-linuxkit`) before any lock-exclusivity behaviour was
reachable, "confirmed independent of `nosharesock`" across two Samba server images and several
oplock/share-mode settings. Before re-running the identical harness on the identical kernel — which
would only reproduce a recorded non-result — the operator asked to try a different mount approach
rather than stop or skip to a different slice.
Attempted for real on this host: a `dperson/samba` sidecar, `data;/share;yes;no;no;testuser`, mounted
via Docker's `local` volume driver (`--opt type=cifs`) with `nobrl,nosharesock`. The share directory
`dperson/samba` creates is `root:root 0755`; `testuser` (uid 1000) has no write access to it. A plain
`echo hello > /mnt/testfile` against that share failed `Permission denied` — not `EOPNOTSUPP`, and not
on `unlink`, but a write-time failure that would abort `node:sqlite`'s `CREATE TABLE` before it ever
reached a journal-commit `unlink()` at all. After `chmod 777 /share`, the identical mount options
(`vers=3.0,nobrl` and separately `vers=3.0,nobrl,nosharesock`) let a direct `node:sqlite`
`CREATE TABLE` / `BEGIN EXCLUSIVE` / `INSERT` / `COMMIT` sequence — the same sequence
`lease.ts`'s `openLocked` runs on every boot — commit cleanly, no `EOPNOTSUPP`, on the same kernel.
Going further, the real image booted against this mount, and two independently-mounted CIFS volumes
(`nosharesock`, forcing separate client sessions rather than sharing the host's one CIFS session)
against the same share both reached `ready: true` simultaneously — the genuine split-brain condition
`S30.5`/`S30.6` ask for, with the second container's own log naming the first instance's lease as one
"which did not release its lease". `lease-self-test-child.ts`, run directly inside the lock-holding
container against its own mount (`docker exec`, not through boot), exited `3`
(`CHILD_REFUSED_EXIT_CODE`) — `S30.7`. This attempt could not reproduce the recorded `EOPNOTSUPP`
under any option combination tried, with correct share permissions.
The exact cause of the 2026-08-19 attempt's `EOPNOTSUPP` is not established — its own entry states the
finding was "confirmed with `strace`", which is stronger evidence of a real syscall failure than a
share-permission slip would produce, and this entry cannot explain that discrepancy from the outside.
What this entry does establish, directly and reproducibly, is that on this kernel, with a correctly
writable `nobrl`/`nosharesock` CIFS mount, `node:sqlite` commits cleanly and the real image reproduces
the split-brain finding `S30.5`–`S30.7` describe.
Chosen: Treat this as new evidence superseding the 2026-08-19 blocker for `S30.5`–`S30.7`, wire the
committed harness (`src/lifecycle/lease-self-test-split-brain.ts`) to run the real two-session CIFS
scenario instead of skipping it, and change `S30.4`'s CIFS/`nobrl` row from the fifth `blocked`
category to `served-twice` — one of the criterion's own four named outcomes, so the fifth category is
no longer needed. `S30.1`/`S30.3` stay retired; nothing here reopens that decision.
Rejected: **Treat the 2026-08-19 entry as still authoritative and leave `S30.5`–`S30.8` unmet,
deferring to a future host** — the operator explicitly authorized trying a different mount approach
first, and a real, repeatable pass on the identical kernel is stronger evidence than leaving a
recorded blocker unchallenged. **Delete or rewrite the 2026-08-19 entry** — it is append-only history
of what was tried and found; this entry supersedes its conclusion for `S30.5`–`S30.7` without erasing
the record of the attempt.
Reversibility: cheap — a test-harness and acceptance-record change, reversible by reverting this
commit if a later run shows the split-brain pass here was itself an artifact of this specific sidecar
configuration.

### 2026-08-20 — `20-contract.md` keeps its *Public signatures* heading rather than the kit's *Public surface*
Context: A bare `/contract` re-run found the tree and the design in agreement and nothing to regenerate, but surfaced one divergence: `.claude/commands/contract.md` names the third section *Public surface*, while `design/20-contract.md` has carried *Public signatures* since before the kit renamed it. The heading is not cosmetic. `scripts/generate-migration-0001.ts` slices the contract between the *Persisted schemas* and *Public signatures* headings with a plain `indexOf` on the literal string, extracts exactly seven `sql` blocks, and renders `src/store/migration-0001.ts`; `npm run check:migration` gates `npm run build` on the committed migration still matching that text verbatim.
Chosen: Keep the heading, and record the retention in `20-contract.md` § *Persisted schemas* so a future kit sync reads it as deliberate. The note also states the convention the section already followed silently — both heading names are referred to in italics and never with their `#` markers, because `indexOf` would match the prose mention ahead of the real heading and truncate the extracted region to fewer than seven blocks.
Rejected: **Rename the heading and update `generate-migration-0001.ts` and `check-migration-matches-contract.ts` in the same commit.** This aligns with the kit but churns the toolchain around migration 0001, which is immutable once released — its checksum is recorded in `schema_migration`. The rename is safe only because the block contents are untouched, which makes it a naming preference paid for with risk against a frozen artifact. **Carry the divergence upstream and rename the kit instead.** Not rejected on the merits, but it is `/kit-sync`'s to propose against `~/.agent-kit`, not this command's to decide for every repository that installed the kit; nothing here is blocked while it is unresolved.
Reversibility: cheap — the note is one paragraph, and the rename stays available if the kit ever hard-requires the newer name.

### 2026-08-20 — `/slices` owns retiring a closed slice out of `## Outstanding`, and did so for six
Context: S18, S31, S32, S33, S34 and S19 all had closed issues (#32, #126, #127, #128, #129, #33) and
all had shipped — `console/src/` carries every one of the seven views — yet all six still carried
full bodies under `## Outstanding` in `30-slices.md`. The document's own *How this document is kept*
defines the move (body retired, index row added under `## Landed`) but named no owner, and no command
claimed it: `.claude/commands/reconcile.md` puts `30-slices.md` out of scope entirely, and
`.claude/commands/track.md` reads the two sections without moving anything between them. The cost was
not false drift — `Test-DesignDrift.ps1` reported `Slices compared: 10, Findings: 0`, because the ids
genuinely matched — it was that the document answered "what is left?" with ten slices when four
remained, and every reader and command that asks gets that answer from here.
Chosen: `/slices` owns the move, in both directions, and the rule in *How this document is kept* now
says so and says why — it is the only command that writes this file, so a closed slice is retired
here or nowhere. The six were retired in this pass: index rows added, bodies deleted. S18 is pinned to
**#32**, the original in the S-slice numbering block, not the later duplicate #134; both are closed
and both fully ticked, and #134 is left alone rather than edited.
Rejected: **Give the move to `/track`** — it is the command that observes an issue close, which is the
natural trigger, but it would then be editing the document it exists to compare the tracker against,
and `/reconcile`'s own stated reason for staying out of this file ("if this command has just rewritten
it, the two were never independent") applies with exactly the same force. **Leave the bodies in place
and report the gap each run** — costs nothing to do and recurs on every `/kit-help` and every
`/slices` re-run, which is a standing tax to avoid one decision. **Move the six under `## Landed`
with their `Acceptance` blocks intact** — contradicts the document's stated reason for retiring rather
than copying (the second copy is the one that rots) and would hand `Test-DesignDrift.ps1` landed
criteria to compare that `/track` explicitly tells it not to.
Reversibility: cheap — the six bodies are in this commit's parent and the accepted criteria are on the
six closed issues, which is the argument the retire rule already rests on.
---

### 2026-08-20 — The registry entry tables in `20-contract.md` become generated output, not hand-maintained prose
Context: eleven markdown tables across the L2 and L3 sections state each tool's target, capabilities,
scopes, execution class, annotations and limits — all of which are `ToolDeclaration` values already
in the tree, and all of which boot already verifies by fingerprint (**B3**). The 2026-08-20
materialisation pass left them untouched because they also double as the human-readable record of
what each slice's U1 resolution admitted, and staged the question in `## Open` rather than answering
it inside a pass scoped to `ts` scaffolds. `Single ownership`'s own test — could a reader recover this
fact by reading the tree? — answers yes for every column in these tables: they are pure restatement,
the exact shape *Single ownership* says rots.
Chosen: generate the eleven tables from the tree's own `ToolDeclaration` values, on the same pattern
`scripts/generate-migration-0001.ts` already establishes for the persisted-schema tables, with an
integrity check comparing generated output against the committed contract text the same way the
migration check does. The U1-admission framing that justified keeping them hand-written is not lost —
it is not actually carried by the tables themselves (which state current tree shape, not the history
of what was admitted and when); that provenance already lives in this file's own per-slice U1
resolution entries, which is where it belongs and where it is not at risk of drifting from the tree.
Rejected: **keep the tables hand-written** — the stated justification (recording what each slice's U1
resolution admitted) is not something a shape-only table actually carries, so keeping them hand-written
buys drift risk against a fingerprint-verified source of truth for no real provenance benefit.
**Generate the tables but also keep a hand-written provenance column inside them** — reintroduces the
same drift risk for the part of the table that cannot be generated, and duplicates what the decision
log already records per slice.
Reversibility: cheap — a generator and an integrity check, additive to the existing migration-0001
tooling; the tables' current committed text is superseded by the generator's output, not deleted.

### 2026-08-20 — `httpsUrl()` is dropped from the contract; `branchName()` is kept and the tree owes it
Context: the materialisation pass over `20-contract.md` found the preamble asserting that every brand
has a constructor which is the only way to make one, while `src/shared/brands.ts` declares neither
`branchName()` nor `httpsUrl()` — the two brands are produced by unchecked `as` casts at more than
twenty production sites. An audit of provenance split the two cases rather than confirming either
half of the original framing. `HttpsUrl` has five sites: `server.ts` checks the deployment webhook
for an `https://` scheme and exits fatally otherwise, `operator-identity.ts` builds its authorize URL
from a `URL` object, and the three `github-adapter.ts` sites carry values GitHub's API reported which
the service echoes or displays but never executes. `BranchName` is not analogous: no branch-name
validation exists anywhere in the tree, `RepositoryConfig.baseBranch` is read from the managed
repository's own config file behind only a `typeof === 'string'` check, and it reaches a git argument
vector as a bare positional in `git-operations.ts`'s `['fetch', 'origin', baseBranch]`. Argument
vectors stop shell injection but not git's own option parsing, which reads a leading `-` as a flag.
Chosen: drop `httpsUrl()` from the contract and narrow the preamble's universal claim to name
`HttpsUrl` as the one cast-constructed brand, with the reasoning recorded beside the brand table.
Keep `branchName()` as a contract requirement the tree does not yet meet, recorded in the brand table
as owed rather than quietly deleted, together with the related weakening of
`RepositoryConfig.baseBranch` to `string` in `src/declarations/types.ts`.
Rejected: requiring both constructors — `httpsUrl()` would restate a claim the upstream API already
made and would have no safe branch to take on failure, so it buys type ceremony rather than safety.
Rejected: dropping both and treating the `baseBranch` argv path as an unrelated defect — that accepts
the framing the audit disproved, and leaves the one brand with a live execution path unvalidated by
construction. Rejected: fixing the code inside this pass — the pass is a documentation
materialisation, and a validator change is not done until it has rejected something, with counts
stated, which is implementation work with its own tests.
Reversibility: cheap for the contract text; the tree change `branchName()` implies is a small,
well-bounded slice.

### 2026-08-19 — `GET /declarations` and every route that echoes a `Declaration` serialise `capabilityGrant` as a sorted array
Context: implementing S19.4 ("a registered view... renders for a declaration whose grant contains
them and is absent for one whose grant does not") found that the console has no way to see a
declaration's granted capabilities at all: `Declaration.capabilityGrant` is a `Set` at runtime
(`declarations.ts`'s `new Set(...)`), and `JSON.stringify` serialises a `Set` as `{}`. Every route
in `declaration-routes.ts` that echoes a `Declaration` — the landing-view rows, `declare`, `amend`,
a single `GET` — was silently sending this empty object, and nothing caught it because no existing
test asserted the field's shape. This sits inside S19's own `Touches` (Surfaces, L5) and blocks
S19.4 outright, so it is fixed here rather than logged as an out-of-scope finding.
Chosen: `declaration-routes.ts`'s new `serializeDeclaration` helper renders `capabilityGrant` as
`[...d.capabilityGrant].sort()` at every site that sends a `Declaration` to the console. Sorted so
the wire shape is deterministic rather than iteration-order-dependent, matching this codebase's
existing canonical-serialisation convention elsewhere (the audit record's deep-key-sorted JSON, U9).
`OrphanReport` (the `orphan` route's own result type) carries no `Declaration` at all, so that one
call site is untouched.
Rejected: **Make `capabilityGrant` a JSON-serialisable array on `Declaration` itself** — `Declaration`
is `20-contract.md`'s fixed shape (`capabilityGrant: DeclarationGrant`, a branded `CapabilitySet`);
changing its runtime representation is a contract-level change with no acceptance criterion asking
for it, for a gap that is purely how one surface renders the type over HTTP. **Add a custom `JSON.stringify`
replacer to `sendJson`** — fixes every field of every `Set`-typed value repo-wide sight-unseen, a
much wider blast radius than this slice's `Touches` for a defect that only ever affected this one field.
Reversibility: cheap — one helper function and five call sites.

### 2026-08-19 — S19: the published console package's build entry, and how a "derived build" is proven without a real npm publish
Context: `20-contract.md`'s U7 left the published package's exported build entry and `TElement`
binding open for S19 to fix (`design/90-decisions.md`, 2026-08-19's S18 entry). The design's own
2026-08-03 entry (below) already settled the *shape* — "sources, view-registration types, build
entry," consumed by a derived image's own build — but not the mechanics. Two questions this slice
had to answer to be implementable at all: what a consumer imports, and how S19.2/S19.3 ("a derived
image's build produces a bundle...", "a runtime-swapped bundle...") can be demonstrated without
this session taking the external, explicit-permission-gated action of publishing a real package to
a public registry, and without inventing a second real "consumer repository" nowhere in this checkout.
Chosen: `console/src/index.ts` is the package's build entry (`main`/`types` in `console/package.json`),
re-exporting `ConsoleViewProps`, `ConsoleViewRegistration` and `createConsole(views)` — a consumer's
own `main.tsx` calls `createConsole([...myViews])` and mounts the result the same way the base's own
`main.tsx` now does with `createConsole()`. `TElement` is fixed to `ReactElement` (`console/src/view-registry.ts`).
`console/package.json` stays `"private": true` — nothing in this slice's acceptance criteria requires
an actual `npm publish`, and taking that action without being asked is exactly what this repository's
own external-write rules gate on explicit user authorization; "published" here means "packaged and
importable," proven by the workspace's own consumption of it (`console/src/main.tsx` imports the
same build entry a real external consumer would). S19.2/S19.3 are proven at the mechanism's actual
level of generality instead: `src/lifecycle/boot.ts`'s `verifyConsoleArtifact` has no notion of
"base" vs "derived" — it verifies whatever bytes are in `consoleDir` — so `boot.test.ts`'s new
`S19.2`/`S19.3` tests model a derived build's extra asset the same way `writeConsoleDir` already
models the base's own build, and `npm run build` (already exercised end to end for this slice) is
the real Vite build proving the base's own consumption of the new entry still produces a working,
fingerprinted bundle.
Rejected: **Actually run `npm publish`** — an external, public-content action `AGENTS.md`'s system-level
safety rules require explicit user permission for, on every publish, not just the first; out of reach
for an unattended slice regardless of scope. **Build a second real consumer project (e.g. under
`e2e/consumer-console/`) and drive it through a real `vite build` in the test suite** — genuine
end-to-end proof, but a second Vite project, a second build step wired into `npm run build`, and
(for S19.4's DOM-visible "renders/is absent") either a second Playwright fixture server or a new
React-DOM-testing dependency neither `console/package.json` nor the root carries today; substantially
larger than this slice's `Touches` (Surfaces, Lifecycle L1, build tooling) for coverage the boot-level
tests already give at the level the acceptance criteria are written. **A prebuilt bundle a consumer
just drops in** — explicitly rejected already by the 2026-08-03 entry below, for the same reasons.
Reversibility: cheap for the entry-point shape (one file, one export list) — expensive only in the
sense the framework binding already carries (below), which this decision does not reopen.

### 2026-08-19 — `oidc-unavailable`'s `reason` gains `'state'` and `'token-exchange'`
Context: a code-review finding on S31's `completeOidc` (`src/operator-identity/operator-identity.ts`)
found that a stale/replayed/forged `state` and a failed authorization-code exchange were both reported
as `reason: 'discovery'` — the same reason a genuinely unreachable issuer gets. The distinct
human-readable messages already existed at each call site but were discarded at the `reason` field,
the layer any log/alerting consumer would key off, making a replayed-callback attempt indistinguishable
from routine issuer flakiness.
Chosen: widen `OperatorIdentityError`'s `oidc-unavailable` reason union (`errors.ts`, mirrored in
`20-contract.md`) with `'state'` (CSRF/state check failure) and `'token-exchange'` (the code-for-token
POST failing), and point each `completeOidc` call site at its own reason instead of the shared
`'discovery'` fallback.
Rejected: leaving the three failures collapsed — cheaper, but leaves a security-relevant signal
(state replay) indistinguishable from routine unreachability in anything consuming `reason`.
Reversibility: cheap — two additional string literals in an existing union, no schema/storage change.

### 2026-08-19 — S31 adds `oidcClientId`/`oidcClientSecret` to `DeploymentConfig`
Context: `/slice S31` (`design/30-slices.md` § S31) needs a real OIDC authorization-code exchange.
`DeploymentConfig` already declared `oidcIssuer` and `oidcSubjectAllowlist`, but no `client_id` —
required by every OIDC authorization request — and `PUBLIC_ORIGIN` (an untyped env var read directly
in `server.ts`, outside `DeploymentConfig`) already covers the redirect URI, so only the client
identity was missing. S31.1 only names the TOTP re-enrolment signature as a required contract
addition; widening `DeploymentConfig` itself is a step further than that criterion states.
Chosen: add `oidcClientId: string | null` and `oidcClientSecret: string | null` to `DeploymentConfig`
in `20-contract.md`, alongside `oidcIssuer`/`oidcSubjectAllowlist` — asked and confirmed with the
operator rather than assumed silently, per the "no new public interfaces" hard rule.
Rejected: reading `OIDC_CLIENT_ID`/`OIDC_CLIENT_SECRET` as raw env vars in `server.ts`, the way
`PUBLIC_ORIGIN` is read — avoids a contract amendment, but leaves the OIDC-relevant deployment knobs
split across a typed field (`oidcIssuer`) and untyped ones (client id/secret) for no reason other than
sequencing accident; the operator preferred the consistent, typed shape.
Reversibility: cheap — two nullable fields, both already unused before this slice.

### 2026-08-19 — S31's OIDC id-token verification uses `jose`; discovery is hand-rolled
Context: S31.2 needs real OIDC discovery, JWKS-based signature verification, and validity-window
checks. The repo has favoured hand-rolled crypto over dependencies so far (TOTP in `totp.ts` implements
RFC 4226/6238 directly rather than pulling in `otplib`), so adding any dependency needs its
alternatives named here.
Chosen: `jose`, for JWKS fetch/cache (`createRemoteJWKSet`) and JWT verification (`jwtVerify`) only.
Discovery (`GET /.well-known/openid-configuration`) stays a plain `fetch` in this repo's own code — a
single request returning a known JSON shape is not worth a library — and the authorization-code
exchange (`POST` to the token endpoint) is a hand-written `fetch` too. `jose` is scoped to the one
place hand-rolling would be a materially worse trade: multi-algorithm signature verification, `kid`
matching against a rotating key set, and clock-skew-tolerant claim validation.
Rejected: hand-rolling RSA/EC JWT verification against `node:crypto` directly, matching `totp.ts`'s
precedent — TOTP is a ~30-line HMAC computation; JWKS-based JWT verification is a much larger,
security-sensitive surface (multiple key types, key rotation, `kid` selection) where a maintained
library reduces risk more than it costs. Rejected `openid-client` — it owns the whole
authorization-code/PKCE/session flow, where this slice only needs the verification primitive; keeping
discovery and the redirect/callback handling in this repo's own route code keeps the flow auditable
in one place (`console-auth-routes.ts`) rather than behind a framework.
Reversibility: cheap — one dependency, isolated to `src/operator-identity/oidc.ts`.

### 2026-08-19 — S31's "real issuer" is a hand-built OIDC provider fixture, not a third-party tenant or a Dex/Keycloak sidecar
Context: S31.2, S31.3 and S31.5 all require testing against something that behaves like a genuine OIDC
issuer, not a stub that always succeeds — S31.3 in particular needs the issuer "genuinely
unreachable", which a configuration flag cannot honestly demonstrate.
Chosen: a minimal, committed OIDC provider (`src/operator-identity/testing/oidc-issuer-fixture.ts`) —
a real `node:http` server implementing discovery, JWKS, `/authorize` (a real page a browser navigates
and clicks through) and `/token` (a real authorization-code exchange, RS256-signed `id_token` via
`jose`). S31.3's "unreachable" is a real closed TCP port, not a config toggle. Self-contained, no
external account, in keeping with this repo's existing self-hosted-harness pattern for "real, not
mocked" (`lease-self-test-container.ts`, S30's Samba sidecar).
Rejected: a real third-party test IdP (Auth0/Okta/Google) — genuinely external, but needs a real
account and credentials the operator would have to create and hand over by hand; not automatable and
not reproducible by a later session. Rejected a Dockerized IdP (Dex, Keycloak) as a sidecar — closer
to production server behaviour, but materially heavier (an image pull, container lifecycle, config
volume) for what S31 needs to prove, and the operator preferred the lighter, fully-owned fixture.
Reversibility: cheap — a test-only fixture, replaceable without touching production code.

### 2026-08-19 — S30.5–S30.8 do not reproduce on this host: `nobrl` breaks `node:sqlite` outright, before any lock behaviour is reachable
Context: `/slice S30` (`design/30-slices.md` § S30) implementing `S30.5`–`S30.8` needs a Samba sidecar
mounted `nobrl`, the real image, no injected `LockAcquirer` — the same setup the entry immediately
below this one (also dated 2026-08-19) used to reach two containers both booting and both reporting
`ready: true`. Attempted for real on this host: macOS Docker Desktop, kernel `7.0.12-linuxkit`, the
data volume mounted via Docker's `local` volume driver (`--opt type=cifs`) against a Samba sidecar,
`nobrl` set.

`lease.ts`'s `openLocked` runs `CREATE TABLE IF NOT EXISTS lease_lock ...` and `BEGIN EXCLUSIVE` on
every boot — the same `node:sqlite` sequence `sqlite3` and a raw `strace` reproduced directly. Committing
that first statement's rollback-journal deletion calls `unlink()` on the `-journal` file, and the CIFS
client on this kernel returns `EOPNOTSUPP` for that unlink whenever the mount carries `nobrl` —
confirmed with `strace`, and confirmed independent of `nosharesock`, independent of which Samba server
was used (`dperson/samba` 4.12.2 and, separately, `ghcr.io/servercontainers/samba` 4.23.8), and
independent of server-side oplock/share-mode settings. The real image cannot boot against this mount at
all: not "boots and the self-test is blind" (the finding immediately below), but boot itself never
reaches the self-test, because `node:sqlite` cannot commit its first statement. This is an earlier,
different failure than the entry below records, and that entry's environment — whatever produced two
containers both reaching `ready: true` — is not reproducible with what this host has.
Chosen: Record the finding rather than force a result. `S30.2` (the control) and `S30.9` (naming what
was not exercised) are implemented and pass for real; `S30.4` carries this outcome as `blocked`, a fifth
category alongside the four the criterion names, rather than forcing it into `served`,
`lease-held`, `lease-not-exclusive` or `served-twice` — none of which describe "the mount cannot run
`node:sqlite` at all". `S30.5`–`S30.8`'s `Done when` boxes are left unticked. The committed harness
(`src/lifecycle/lease-self-test-split-brain.ts`) states this reasoning in its own header and marks the
three blocked tests `skip` with the reason inline, rather than deleting them or asserting a result never
observed.
Rejected: **Keep varying Samba/mount configuration until something reproduces the other entry's result**
— open-ended: nothing here bounds how many more combinations might exist, and no failed attempt is
evidence the next one will succeed. Stopped after the sidecar, mount-option and server-setting
combinations above all reproduced the same `EOPNOTSUPP`, and the choice to stop was put to the user
rather than made unilaterally. **Silently mark `S30.5`–`S30.8` met, citing the other entry's result** —
that entry's environment is not this one; asserting a result this host never produced is exactly what
`AGENTS.md`'s verification rules forbid. **Force a result by relaxing `nobrl` or switching journal
modes** — `lease.ts` is out of scope for this slice, and changing the test's own conditions to dodge the
failure would prove nothing about the mount `S30.5`–`S30.8` ask about.
Reversibility: cheap — a documentation/reporting decision, not a code change. Reopening it costs nothing
more than re-running the harness on a host where `node:sqlite` does not fail outright over a `nobrl`
CIFS mount, if and when one is available.
---

### 2026-08-19 — Definition-of-done item 6 narrowed: not every endpoint carries a repository
Context: A `/slices` re-run found nothing to size — `30-slices.md` is already newer than every
document it derives from — but the coverage check surfaced that brief item 6 ("Every endpoint and
every view takes a repository") is both unclaimed by any acceptance criterion and contradicted by the
contract fixing the surface. `20-contract.md` § L5 fixes `/healthz`, `/version` and `/health` as live
routes with no repository dimension; U4 asks each row to state "whether it carries a repository
dimension"; `/auth/*`, `/oauth/register` and `/.well-known/oauth-authorization-server` are the same
case. The item's console half is already covered by `S18.2` and `S34.7`. Its endpoint half is the one
that cannot be demonstrated as written.
Chosen: Narrow item 6 to "every route that acts on repository state carries a declaration id", and
require the route table to name the instance-level exceptions as a **closed set**. The closed set is
what makes the item checkable at all — a completeness claim whose exceptions are decided after the
fact can never fail. `S18.14` is appended to claim the endpoint half, in the slice that writes the
route table.
Rejected: **Leave item 6 as written** — costs nothing now, and leaves a definition-of-done item that
gets quietly reinterpreted at the finish line instead of passed or failed. **Widen `S18.1` to carry
the requirement** — its checkbox is already live on issue #32, and rewording a criterion to carry a
second requirement is the failure criterion ids exist to prevent; the same reasoning retired `S28.4`
rather than narrowing it. **Change the contract so every route carries a repository** — makes an
unauthenticated liveness probe impossible, which is exactly what invariant E8's 2026-08-03 payload
split exists to allow.
Reversibility: mixed — the brief line reverts cleanly; `S18.14` does not. Once `/track` syncs it to
issue #32, retiring it leaves a permanent gap, the same as `S18.3`–`S18.8`.
---

### 2026-08-19 — S30.1 and S30.3 cannot pass: boot's lease self-test is structurally blind to cross-session network-share locking failure
Context: S30 (`design/30-slices.md` § S30) requires boot's real self-test to fire `lease-not-exclusive`
against a mount whose byte-range locking is genuinely absent — CIFS mounted `nobrl` or NFS mounted
`nolock` — proving invariant C7's refusal branch against a filesystem rather than a fake. Attempted
against a real Samba sidecar, `nobrl`, real image, no injected `LockAcquirer`.

NFS was not testable at all in this environment: Docker Desktop's Linux VM kernel has no NFSv3 client
(`mount.nfs: requested NFS version or transport protocol is not supported`), and NFSv4's
protocol-integrated locking has no `nolock`-equivalent that reproduces "genuinely absent" locking the
way NFSv3's does.

CIFS `nobrl` genuinely defeats locking **across independent client sessions** — verified directly:
two separate sessions against the same share (forced independent via the `nosharesock` mount option,
matching what two separate hosts each get) both acquired the same nominally-exclusive SQLite lock
concurrently. This is the real split-brain condition C7 exists to prevent.

But `acquireLease`'s self-test (`lease.ts`'s `childIsRefused`) spawns its check as a **subprocess of
the boot process itself** — same container, same mount, same CIFS client session as its parent.
Within one session, local lock bookkeeping is enforced regardless of `nobrl` (the option only disables
*server-mediated, cross-session* locking) — confirmed at the raw-script level, then decisively against
the real built image: **two full production containers, each on an independent CIFS session against
the same `nobrl` share, both booted and both reported `ready: true` simultaneously**, with boot's own
self-test reporting success on both sides. The self-test cannot observe the failure category S30.1 and
S30.3 ask it to demonstrate catching, because it has no mechanism to create a second, independent
session — it only ever exercises the session it already holds.
Chosen: Record the finding rather than force a result. No code, invariant, or acceptance-criterion
text is changed here — `/slices` owns deciding whether S30.1 and S30.3 should be reworded, dropped, or
reframed around what the self-test can actually prove (same-host lock-API integrity, not cross-host
network-share exclusion), given that the design's actual defense against split-brain is the
named-volume mandate (`docker-compose.yml`'s own "never a bind-mounted host path" — a network share
was never a supported deployment target for the data volume). The `Done when` boxes for S30.1 and
S30.3 are left unticked.
Rejected: **Make the self-test's spawned child mount a second, independent session** (e.g. forcing
`nosharesock`-equivalent behaviour into `childIsRefused`) — boot's self-test receives only a
filesystem path, never a share address, protocol or credentials; building a second real mount from
that would mean threading remote-mount parameters through `Lifecycle`/`lease.ts` to support a
deployment configuration the design does not endorse, and is a design-level change (`lease.ts`,
`lease-self-test-child.ts` and the self-test protocol are explicitly out of scope for this slice).
**Substitute a same-process double-acquire or a fabricated failure** — proves nothing about the real
filesystem, the same objection the 2026-08-14 entry raised against S28.4. **Silently mark S30.1/S30.3
met** — the criteria ask for a demonstrated refusal, and boot demonstrably does not refuse; ticking
them would be exactly the "assert what you have not checked" verification rules `AGENTS.md` forbids.
Reversibility: cheap — a documentation/reporting decision, not a code change. Reopening it costs
re-running the same real test, or building the second-session self-test mechanism if `/slices` (or
`/design`) decides that guarantee is worth having.

### 2026-08-14 — S28.4's bind-mount lease refusal does not reproduce on current Docker Desktop
Context: `10-design.md` (§ mutation lock, restated at S28.4) asserts that "advisory locking over a
bind-mounted Windows path has historically been unreliable enough that two instances can both
believe they hold the lease," and S28.4 requires demonstrating boot exit `lease-not-exclusive`
against a real bind-mounted Windows host path, on the real image. Run for real against Docker
Desktop 4.86 (WSL2 backend, the only backend this version ships — the Hyper-V backend option has
been removed from Docker Desktop's settings entirely): the lease self-test **passed** over a
bind-mounted `C:\...` path, and a second container started against the same bind mount was
correctly refused with `lease-held` (mutual exclusion held), not `lease-not-exclusive`. The
self-test machinery itself is real (a spawned second process taking a real `fcntl`-backed
`BEGIN EXCLUSIVE` SQLite lock) and is exercised correctly — this is not a code defect. The
environmental premise the criterion is written against does not hold on this deployment target as
it exists today.
Chosen: Record the finding here rather than silently marking S28.4 met. S28's PR reports S28.4's
first half (named volume boots, self-test passes) as met, and the bind-mount refusal half as
**not reproducible as written** on current Docker Desktop, with this entry as the evidence. The
`Done when` box for S28.4 is left unticked. No code, invariant, or acceptance-criterion text is
changed here — `/slices` owns deciding whether S28.4 should be reworded, dropped, or reframed
against a deployment configuration that still does exhibit the failure (if one exists), and that
decision needs the design-level view `/design` or `/slices` brings, not a per-slice judgement call.
Rejected: **Force a failure by fabricating one** (e.g. injecting a fake `LockAcquirer` at the
service boundary rather than testing the real image) — S28's whole point is proving the property
against the real container, and a fabricated failure would prove nothing about the actual
deployment target. **Silently tick S28.4 as met** — the criterion asks for a demonstrated refusal,
and none occurred; ticking it would be exactly the "assert what you have not checked" verification
rules `AGENTS.md` forbids. **Switch Docker Desktop to Hyper-V and retest** — not possible on this
installed version; the backend toggle no longer exists.
Reversibility: cheap — a documentation/reporting decision, not a code change. Reopening it costs
nothing more than re-running the same real test against a Docker Desktop version or configuration
that still has a Hyper-V option, if one is ever needed.
---

### 2026-08-14 — Post-S27 review: the disk-full refusal is decided before the global mutation lock, not after it
Context: The new pre-`Journal.begin` refuse check landed after pre-state capture, inside the block
that holds the **global** mutation lock. Its comment justified the position as keeping disk I/O off
the hot path, which is true of reading `lastObservedUsage` and false of what the branch then does:
`CloneStore.diskFullFindings` walks every materialised declaration and runs five git subprocesses
against each (`computeBlockers` — status, stash list, rev-parse, two rev-lists). One refusal
therefore serialised every other mutation in the process behind ~5N child processes, each queued
call then refused identically and repeated the scan, and the convoy sustained itself for as long as
the volume stayed full — with waiters timing out at `mutationLockAcquireMs`, or refused `queue-full`
once the bound above landed. The pre-existing refusal in `ensure()` runs the same scan under one
declaration's materialisation lock only; this branch was the regression, and it arrived in the same
commit as the bound that amplifies it.
Chosen: the check moves ahead of `acquireMutation`, still inside the `try` so the `finally` releases
the materialisation lock and the pin that `ensure()` took. A refused call now costs nothing it had
not already spent, and skips the `observeGitState` subprocess it used to run first. The reading is
up to one operation stale by construction, so nothing about the decision needed the lock.
Rejected: **Cache the blockers alongside `lastObservedUsage`** — removes the fan-out from the
refusal path entirely rather than merely moving it out of the lock, and is probably where this ends
up; rejected here because a cached blocker set has its own staleness contract to state, and the
findings are what an operator acts on. **Return the refusal with no findings** — cheapest, and it
guts S27.2's "naming which of the five consumers holds the volume", which is the whole reason the
refusal is actionable.
Reversibility: cheap — the branch moved, it did not change.
---

### 2026-08-14 — Post-S27 review: the queue bound is the mutation lock's alone
Context: The queue-depth decision below argued entirely about the global mutation lock — "the only
bound on waiter growth behind a slow transfer" — but the implementation threaded
`mutationQueueDepth` into every mutex `createLocks` builds, per-declaration materialisation mutexes
included. That is not a symmetric tightening. **Every dispatch acquires the materialisation mutex,
reads included** (through `CloneStore.ensure`; a read releases it immediately after, but still
queues for it), while a push or fetch holds it for the whole transfer. So a 300-second push plus 33
concurrent `git_status` calls on one declaration hard-refused the 33rd with `conflict`, where before
it waited a few milliseconds. A read being refused because a *write* is slow is a new failure mode
the contract does not describe, and `DeploymentConfig.admission` names the field for the mutation
queue.
Chosen: materialisation mutexes are constructed unbounded; `mutationQueueDepth` bounds the global
mutation mutex only. The global lock is held for that same slow transfer, so its own bound already
covers the waiter growth the decision below protects against.
Rejected: **A second configuration field for the materialisation queue** — the honest shape if a
bound is genuinely wanted per declaration, but it adds a `DeploymentConfig` member to solve a
problem nothing has yet exhibited, and a contract amendment is `/contract`'s to make, not a review
fix's. **Bound it but exempt reads** — the mutex cannot see execution class, so this means a second
acquire path and a caller that self-declares, which is the sort of flag that gets passed wrong once
and silently unbounds the thing it was protecting.
Reversibility: cheap — one argument, and a test that states the behaviour either way.
---

### 2026-08-14 — Post-S27 review: `readVolumeUsage`'s new consumers must not block the event loop, nor follow symlinks
Context: The reconciliation that closed the last three permanent zeros in `VolumeUsage.byConsumer`
generalised `clone-store.ts`'s private directory walk into `shared/retention.ts` and pointed three
new callers at it. Two consequences neither the decision nor the implementation noticed. First, the
walk is synchronous, and `readVolumeUsage` now folds three of them in while running from the
mutating path's `finally` on **every** commit, push and stage — ninety days of audit segments plus
every declaration's inbox tree, `statSync` by `statSync`, on the main thread, stalling every other
in-flight response. `void`-ing the call buys nothing when the work inside it never yields. Second,
the walk used `stat`, which follows symlinks, and one of its new roots is the watcher inbox tree —
which is populated by operators, and which the watcher's own scan deliberately refuses to follow
with `lstatSync` (S17.4). Following one counted a target elsewhere on the volume against
`watcher-files`; a link to its own parent made the walk push the same subtree until the OS returned
`ELOOP`, wildly over-counting on the way.
Chosen: `directoryBytes` is asynchronous (`fs/promises`), and stats with `lstat`, counting only
regular files — symlinks are skipped rather than resolved, matching the guard the watcher already
applies to the same directory. Both regression tests were confirmed by reverting the fix.
Rejected: **Cache the three cold readings behind a TTL** — the cheapest fix for the hot-path cost
and probably right eventually, but it changes how fresh a reported byte figure is, which is a
contract-visible property and so not a review fix's to decide. **Keep the walk synchronous and only
fix the symlink half** — leaves the event-loop stall, which is the half that degrades every request
rather than only a misconfigured volume. **A second, async-only copy of the walk for the new
callers** — reintroduces exactly the duplicate this reconciliation removed.
Reversibility: cheap — the callers were already `async`; only four call sites gained an `await`.
---

### 2026-08-14 — Post-S27 review: a gate states its own coverage, or it is a description
Context: `check-layer-direction.ts` classified twelve top-level `src/` directories and returned
`null` for everything else, skipping unclassified files silently. Of the 107 modules it reported
walking, 29 were actually subject to B1. So renaming `src/surfaces`, or adding a new L4 or L5
directory, disabled the check for it while the run still printed OK — the failure mode a
drift-detection gate least tolerates, since the reassuring number stays reassuring. This is the same
class of defect the gate was written to catch, one level up: an artifact describing an invariant
rather than enforcing it.
Chosen: every top-level entry under `src/` is either given a layer or listed in
`UNLAYERED_TOP_ENTRIES` with the reason it has none (the composition root's two files; the
cross-cutting primitives `shared`, `result`, `clock`). Anything in neither fails the build. Verified
by adding a directory and confirming the non-zero exit, then removing it. Coverage rose from 29
modules to 30 — `mcp-proxy` is L5 ("MCP transport", `10-design.md`'s module table) and had been
unchecked.
Rejected: **Classify every directory and drop the exemption set** — tidier, but it means asserting
layers for `shared`, `result` and `clock` that the design's module table does not state, and an
invented classification in a gate is worse than a named absence. **Warn rather than fail** — a
warning in a build that prints OK is the status quo with extra text.
Reversibility: cheap — the map and the set are data.
*(Amended 2026-09-07 — the first rejection's premise was wrong: `10-design.md`'s module table **did**
state a layer for them, in a row reading `**Result / errors / clock** (L1)`, which this entry had not
read. The conclusion stands on its second clause alone — an invented classification in a gate is
worse than a named absence — and the document has since been corrected to match, so the premise is
now true as well. See the 2026-09-07 entry at the top.)*
*(Amended 2026-09-20 — this entry's own `mcp-proxy` claim was also imprecise: the module table had no
dedicated row for it, only the L5 diagram's shorthand label "MCP transport" under **Surfaces**, which
describes the service's own inbound HTTP MCP route, not the separate `src/mcp-proxy/` stdio proxy
process (S14.9). A dedicated **MCP proxy** (L5) row has now been added to the module table.)*
---

### 2026-08-13 — Post-S27 reconciliation: the refuse watermark gates every mutation, not only materialisation
Context: `/reconcile` found `refuseAtPercent` read in exactly one place — `clone-store.ts`'s
fresh-clone branch inside `ensure()`. A declaration whose clone is already `ready` never meets it, so
`git_commit`, `git_fetch`, `git_push` and `git_raw` all run at 97 % full. The post-mutation check in
the dispatch pipeline only fires `requestMaintenance`, fire-and-forget, after the operation has
already completed. `10-design.md` says "at 95 % operations needing space are refused" and its
disk-full failure row names "before clone **and after each mutation**" as the check points, with "the
operation that needed the space is refused" as the outcome; neither had an implementation for a
mutation against a materialised clone, and S27.2 had been read as satisfied by the materialisation
path alone.
Chosen: the mutating dispatch path checks `refuseAtPercent` before `Journal.begin`, against the usage
reading the post-mutation check already takes, and returns `precondition` carrying the same
`diskFullFindings` shape `CloneStore.ensure` already produces. Deliberately the last observed reading
rather than a fresh one: the design keeps volume reads off the pre-mutation path on purpose, and a
reading one operation stale is the difference between refusing at 95 % and refusing at 95 % plus one
commit — which is what the 5 % headroom above the maintenance watermark exists to absorb.
Rejected: **Read usage fresh on every mutation** — strictly correct, and it puts a `statfs` plus a
`SUM` over the clone table inside the global mutation lock on every commit, which is the cost the
design's own control-flow step 10 avoided by making the post-mutation reading advisory.
**Narrow the design to materialisation only** — one cheap edit, and it means nothing stops the volume
reaching 100 %; the 95 % watermark would stop meaning what it says, and S27.2 would be retro-narrowed
to whatever happened to ship.
Reversibility: cheap — one guard in the mutating path; deleting it restores today's behaviour.
---

### 2026-08-13 — Post-S27 reconciliation: every volume consumer reports real bytes, or the refusal blames the wrong one
Context: `VolumeUsage.byConsumer` was only ever populated for `clones` and `structured-store`.
`audit-log`, `backups-and-snapshots` and `watcher-files` were permanent zeros, documented as such in
`store/volume-usage.ts` and scoped out of S27's `Touches` on the grounds that Audit, Structured store
and Watcher own those directories. The consequence is the failure the consumer list was added to
prevent, one file over: `10-design.md` records that the store was missing from an earlier draft,
"which is precisely the case where eviction frees nothing and the refusal blames innocent
declarations." Audit segments are 64 MB apiece retained 90 days, and backups are three pre-migration
copies plus seven daily snapshots of the whole store — plausibly the largest consumer on the volume.
No slice, landed or remaining, ever filled them: S26 gave those three owners a per-pass `freedBytes`,
which answers a different question.
Chosen: each owning module gains a bytes reader over the directory it already manages, and
`computeVolumeUsage` folds all three in the way `structured-store` is already folded in. The cost
lands on the refuse path and the maintenance pass only, never the hot path — the same placement
`evictionBlockersAcrossDeclarations` already argues for.
Rejected: **Amend the design to two measured consumers** — cheap, and it reinstates exactly the
failure `10-design.md` line 128 was written to close, and would be expensive to reverse once the
refusal's shape is documented as two. **Leave it and file a bug issue** — costs nothing today and
leaves a refusal that reports three consumers as holding nothing while they hold the volume.
Reversibility: cheap — the readers are additive and the overlay is one spread.
---

### 2026-08-13 — Post-S27 reconciliation: `mutationQueueDepth` is enforced, closing the last declared-and-dead admission member
Context: `LockError`'s `queue-full` variant carries a `depth` field, `AdmissionLimits` carries
`mutationQueueDepth`, `server.ts` resolves it from the environment, and nothing anywhere read it —
`createMutex` pushes waiters into an unbounded array. `10-design.md`'s Boundaries table promises
"Queue depth exceeded → Immediate refusal → `conflict`", and the bounded queue is the design's stated
reason for rejecting reject-on-contention. This is the last surviving member of the set `20-contract.md`
itself named when S10 added `admitLockFreeWait`: "fixed from the outset with nothing that raised or
read them".
Chosen: `acquire` refuses with `queue-full` when the waiter array is already at `mutationQueueDepth`,
and `createLocks` threads the limit through as it already does for the two lock-free counters.
Rejected: **Remove the variant and the config field** — defensible, since `acquire-timeout` already
returns `conflict` and is what a caller sees today; rejected because it removes the only bound on
waiter growth behind a slow transfer, and the union is expensive to change once a consumer branches
on it. **Leave it and file a bug issue** — leaves the contract stating a refusal the service never
performs, which is the shape the `agent.md` lesson added today exists to catch.
Reversibility: cheap — one guard. *(Amended 2026-08-14 — this landed threading the bound through
`createMutex` for **every** mutex, materialisation mutexes included, which this entry neither argued
for nor noticed. See "the queue bound is the mutation lock's alone" below, which corrects it. The
mutation-lock half stands exactly as recorded.)*
---

### 2026-08-13 — Post-S27 reconciliation: invariant B1 gets a real check, in the build rather than in CI
Context: `20-contract.md` names "CI dependency-direction check" as B1's responsible party and
`10-design.md` says the L2 boundary "is enforced by a dependency-direction check in CI, not by
intent." There is no CI in this repository — `.github/` holds only issue templates — and
`npm run check:layering` implements B8, the compiler's absence from the runtime, not B1. No slice
owns building it. Three source files carry comments citing B1 as their reason for a structural
choice, which is precisely the "by intent" the design says is not enough. No live violation: the only
L2 edge from an upper layer is `dispatch-pipeline.test.ts` importing `createGitOperations`.
Chosen: a `scripts/check-layer-direction.ts` beside the existing B8 check, walking the same
TypeScript program and failing on any L0/L3/L4/L5 module that imports an L2 path, with
`src/server.ts` exempt by path so widening the exemption is a visible diff. Wired into `npm run
build`, so it runs wherever the gates run rather than waiting on a CI that does not exist. Test files
are excluded from the walk and the reason is recorded in the script: a test composes the layers on
purpose, and treating that as a violation would make the check's first finding a false one.
Rejected: **Reword B1's responsible party to name the build** — cheap, and it would have written down
that a named invariant has no enforcement, which is the state the sentence exists to deny.
**Write the check and file a story for CI** — the wider gap (no CI at all, which B1, B3, B5 and
`/verify` all assume) is real, but it is a separate piece of work and filing it is `/track`'s.
Reversibility: cheap — one script and one line in `build`.
---

### 2026-08-13 — Post-S27 reconciliation: the composition root owns the three periodic timers; Lifecycle owns what a pass does
Context: `10-design.md`'s module table gave Lifecycle "the maintenance-pass schedule … and the
snapshot cadence". The tree has the 24-hour timer in `server.ts` beside the scheduler and notifier
timers, and the snapshot interval inside the structured store's own `runRetention`. The design
contradicted itself: its retention-owners table eleven lines earlier already gives "its own
pre-migration copies and daily snapshots" to the structured store. And `Lifecycle`'s contract
interface is `boot / runMaintenance / recoverDeclaration / shutdown` — no member could hold a
schedule, so the sentence was never implementable as written. This is the second time the shape has
been hit; the 2026-08-13 `Scheduler.tick` entry below reached the same conclusion and logged it,
while the maintenance timer took the same route without one.
Chosen: correct `10-design.md` to match the tree. Lifecycle's Owns column keeps the boot sequence and
the retention order and explicitly disclaims the cadences; a new paragraph under the composition root
states that driving a periodic pass is wiring, names all three timers and the reentrancy and shutdown
requirements on them, and records the watcher as the deliberate exception whose poll loop is the
delivery state machine rather than a schedule over it.
Rejected: **Move the schedule into Lifecycle** — honours the design's sentence, and it is a new public
interface, so it needs a contract amendment at `/contract`'s tier rather than this command's; it also
gives up the deterministic-test property the 2026-08-13 `Scheduler.tick` decision chose the current
shape for. **Record the divergence and change neither** — cheapest, and it leaves a reader of the
module table briefed on an ownership the tree does not have.
Reversibility: cheap as prose; the rejected alternative is expensive, since it is an interface change.
---

### 2026-08-13 — Post-S27 reconciliation: the dispatch pipeline and the http adapter are terminal and declare no error union
Context: `20-contract.md` declared `DispatchError` and `HttpAdapterError` and neither existed in any
source file. Both modules construct `ToolResult` envelopes directly, and every variant's mapped kind
matched the contract's own tables in each case checked — `tool-not-found` to an audited
`authorization`, `declaration-required` to `validation`, `result-too-large` to `infrastructure`,
`unexpected-commit` to `precondition`. What was false was the section's opening claim that "the
envelope's generating rule is applied once rather than per call site": for these two it is applied
per call site, because there is nothing above them to apply it.
Chosen: amend the contract. A *Terminal modules* paragraph at the head of *Error semantics* names the
exception, says there are exactly two, and gives the reason — a union either module declared would be
a value constructed solely to be translated on the next line, with the translation still written per
call site. Both sections keep their tables as the fixed mapping, restated as refusal-to-envelope
rather than variant-to-`ResultKind`, so a refusal added without a row there is still checkable drift.
Rejected: **Add the two unions to the code** — makes the opening claim true everywhere, at the cost of
an indirection in the one place nothing consumes it, touching every return in the pipeline for no
behavioural change. **Leave it and file a bug issue** — leaves the contract's own opening rule stating
something false about two of its modules.
Reversibility: cheap as prose.
---

### 2026-08-13 — Post-S27 reconciliation: five loose operational numbers join `DeploymentConfig`
Context: U6 declared operational numbers resolved on 2026-08-11 and fixed every one under
`### Deployment configuration`. Five were not there. Three token lifetimes are hardcoded constants in
`authorization.ts` with no override at all — MCP access 1 h, MCP refresh 30 d, and an operator-api
token at **one year** — and two cadences read the environment but appear in no document: the
notifier's 30 s delivery pass and the maintenance pass's 86 400 s. Their sibling, the scheduler's 15 s
tick, has a decision entry from earlier today; these do not. A one-year durable credential for the
scripting surface is the one that most needed a recorded reason and had only a code comment.
Chosen: all five join `DeploymentConfig` with their current values as documented defaults, and the
three TTLs become deployment-overridable like everything else. `DeploymentConfig` is then the complete
list U6 says it is, rather than the list minus whatever a slice happened to define locally.
Rejected: **Record them in the decision log only** — cheapest, and `DeploymentConfig` stops being
complete, so the next reader looking for the token lifetime finds nothing in `design/` and has to read
`authorization.ts`. **Add the cadences and log the TTLs** — smaller, and it leaves a one-year
credential nobody can shorten without a rebuild, which is the wrong half to leave fixed.
Reversibility: contract table and defaults are cheap; the three TTLs becoming configurable is
expensive to reverse once a deployment sets one.
---

### 2026-08-13 — S25 code review: `migrate()` runs a one-time `VACUUM` to actually enable incremental vacuum
Context: `/code-review` on S25 found that `PRAGMA auto_vacuum = INCREMENTAL` (added to `migrate()` for
`incrementalVacuum`, S25.6) only takes effect on a database with no schema yet, or immediately after a
`VACUUM` — SQLite's own documented behaviour. The original code set the pragma alone; its own comment
conceded it was "a no-op once a schema already exists," but nothing then existing had a schema, so the
gap went unnoticed. Any store that has booted even once before this pragma existed already has a
schema by the time it boots under this code, so incremental vacuum would silently never actually turn
on for it — `incrementalVacuum()` would report 0 released bytes forever, defeating S25.6's purpose
exactly for the already-grown stores it exists to help.
Chosen: `migrate()` now reads the current `auto_vacuum` mode first; if it is not already `INCREMENTAL`,
it sets the pragma and runs `VACUUM;` before the migration loop's first `BEGIN` (`VACUUM` cannot run
inside a transaction). The mode check means this full-file rewrite runs at most once per store, not on
every boot.
Rejected: **Run `VACUUM` unconditionally every boot** — correct but pays a full-file-rewrite cost on
every boot forever, not once. **Leave it to an operator runbook step** — silent forever otherwise, and
this repository's stores are provisioned and upgraded without an operator watching every boot.
Reversibility: cheap — the check-then-VACUUM is a boot-time no-op once a store is already converted;
reverting it just restores the original always-no-op-after-first-schema behaviour.
---

### 2026-08-13 — /install found `freeze.md`/`unfreeze.md` stuck pre-companion-split despite `syncedCommit` claiming current
Context: A re-install (kit still at `6bdd8dc`, the same sha already recorded as `syncedCommit`) found `.claude/commands/freeze.md` and `.claude/commands/unfreeze.md` still carrying their `af610a6` content — the commit that added the two commands, before `4f3d988` gave every core a `<!-- companion:start -->` block — plus mojibake em-dashes (`—` decoded as CP1252 and re-encoded, reading as `ΓÇö`). `tools/Sync-Kit.ps1 -DryRun` reported "nothing to sync" for both files; `tools/Test-Companion.ps1` independently caught them (exit 1, two `MissingBlock` findings). This is the same failure mode as the 2026-08-11 entry below (`done.md`, `Invoke-DoneHousekeeping.ps1`, `Measure-Session.ps1`) recurring on two different files — `Sync-Kit.ps1` advances `syncedCommit` without confirming the target's on-disk copy actually matches, so a file left behind at one sync reads as current at every sync after.
Chosen: Took the kit's current `freeze.md`/`unfreeze.md` verbatim (cores — no reconciliation, same as any `Added`/`Updated` row). Verified `Test-Companion.ps1` now passes (21/21 cores, 0 findings). Logged the recurrence in the kit's own `design/90-decisions.md` rather than re-diagnosing it here a third time — the defect lives in `Sync-Kit.ps1`, not in this repository.
Rejected: **Leave the two files as-is** — leaves the companion-split invariant violated in this repository for no reason once the kit's correct content was one copy away. **Re-derive the bug from scratch here** — the 2026-08-11 entry already names the exact mechanism; recording a fourth independent diagnosis of the same root cause is the "relitigate a decision" `AGENTS.md` warns against, not a repository-specific finding.
Reversibility: cheap — two files, byte-identical to the kit's copy, easy to re-diff against the kit's HEAD at any time.
---

### 2026-08-12 — Peer validation hardens the S23 reconciliation's three weakest joints
Context: Peer validation of PR #102, before merge. The reconciliation was correct in direction and
green on every gate, but three of its new guarantees were weaker than the sentences written to
describe them. The B6 boot gate called `Declarations.list`, which absorbs a failed store read into
an empty array, so an unreadable declaration table produced `ok` over zero rows — a gate that passes
in exactly the case it exists to refuse, under a contract row promising "no transport starts under
invalid declaration authority". The watcher schema projection accepted extra declared and required
properties, so a plan entry requiring a sixth input field compiled and could then never be
dispatched, since the watcher sends exactly the contract's fields. And `limit-exceeds-cap` reported
`cap: 1` for fractional limits, under a contract sentence reading "`cap` carries the violated
bound", which 1 is not for a value of 1.5.
Chosen: Split an `Outcome`-returning `listOutcome` out of `list` and have `revalidateFileWatchers`
use it, mapping a read failure to `store-failed`; `list` keeps its lossy behaviour for the callers
that only render. Make projection exact — the fixed properties, all required, and no others — with
the contract stating so and stating that `additionalProperties` is left to the declaring package.
Keep `cap: 1` and amend the contract to define `cap` as the bound the value failed against, which
for these is the lower one, explicitly warning that it is not always a value the declaration
exceeded. Generalise boot's `failAfterOpen` to take a `BootError` so the B6 gate reuses it rather
than repeating the cleanup inline.
Rejected: **Fix `list` itself to return an `Outcome`** — correct at the root, but `list` is part of
the Declarations surface with other callers, so it is a wider change than this PR and wants its own
slice. **Leave the read swallow and file an issue** — the window is narrow, but it would mean
softening the contract row to "…authority that could be read", which is not a checkable property.
**Add a distinct `limit-not-positive-integer` compiler error** — honest about `cap`, and rejected
because the contract already routes these to `limit-exceeds-cap` deliberately, and a ninth variant
touches the self-test fixture set, the "all eight" count, and every consumer branching on the code.
**Permit extra properties on the two output schemas only** — defensible, since the watcher ignores
what it does not read, and rejected because `TPlan` already is the extension point; a second,
unspecified one makes the first pointless.
Reversibility: cheap. `listOutcome` is additive, the projection tightening rejects only entries no
production declaration yet uses (S17 is unbuilt), and the `cap` change is wording plus a constant.

### 2026-08-12 — S23 reconciliation restores the contract as the runtime boundary
Context: The first post-S23 reconciliation found four implementation drifts from the ratified
contract and design: the compiler checked file-watcher annotations but not the fixed outer schema
projections; it accepted zero, negative and fractional tool limits; runtime public types retained
the superseded content-drop vocabulary; and the composition root performed watcher boot
revalidation after `Lifecycle.boot()` despite Lifecycle owning boot ordering. The user approved
the recommended contract-first resolution for each divergence, one at a time.
Chosen: Make the compiler reject malformed file-watcher projections as `schema-invalid` and every
non-positive or fractional `timeoutSeconds` or `maxResultBytes` as `limit-exceeds-cap`. Remove the
remaining runtime `content-drop`/`Drop*` names in favour of the contract's `file-watcher` and
`WatchedFile*` vocabulary. Inject declaration-owned watcher validation into Lifecycle, run it after
the store migration and before clone derivation or readiness, and return
`watcher-revalidation-failed` with the originating `DeclarationError` while closing the store and
releasing the lease. The composition root wires that operation and owns none of its ordering.
Rejected: **Document the compiler's looser acceptance** — makes required watcher fields and finite
positive limits advisory, so malformed deployed registry entries reach runtime. **Restore the
content-drop names in the contract** — reverses the already-recorded generic file-watcher decision
and leaves consumer-specific vocabulary in public runtime types. **Bless a second boot gate in the
composition root** — preserves working behaviour but weakens the checked Lifecycle boundary and
lets later gates accrete in the one path exempt from dependency-direction checks. **Drop the stored
watcher on registry drift and continue booting** — silently mutates operator-owned declaration
authority without a disabled state or an explicit operator decision.
Reversibility: compiler validation and internal boot wiring are cheap to change mechanically; the
public terminology and `BootError` variant become expensive once consumers branch on them.

### 2026-08-11 — File watcher replaces content-drop terminology
Context: The name `contentDrop` made the generic mechanism sound like consumer-specific content
handling, which obscured the boundary the plan/apply pair exists to enforce. The same review also
found that `FileWatcherConfig`'s predecessor had been amended to name two tools while the persisted
schema still carried one `content_drop_tool`, so the approved pair could not be stored.
Chosen: Name the declaration feature `fileWatcher`, its type `FileWatcherConfig`, and its registry
phase annotation `fileWatcher: false | 'plan' | 'apply'`. Persist the pair explicitly as
`file_watcher_plan_tool` and `file_watcher_apply_tool`, with `file_watcher_auto_merge`, and require
all three columns to be null or all three present. The watcher remains a concrete UTF-8-file-to-PR
mechanism; only the consumer-selected plan and apply handlers vary by repository. Historical
decision entries retain their original terms and are superseded in terminology only.
Rejected: **Keep `contentDrop`** — it caused the feature/consumer confusion directly. **Use one
`watcherTool`** — clearer about the actor, but collapses the pure planning and constrained mutation
phases into one reference. **General trigger or workflow bindings** — more abstract, but would turn
the declaration into the general workflow engine the brief excludes.
Reversibility: expensive once consumers publish declarations or registry entries under these
names; cheap before S23 implements them.

### 2026-08-11 — Processed content drops expire; delivery itself never deletes
Context: The retention policy deleted `processed/` content drops after 14 days, while the watcher
state machine and contract invariant D6 said the service never deletes any dropped file. Both could
not be acceptance criteria: an implementation satisfying one necessarily violated the other.
Chosen: delivery and interrupted-claim recovery never delete; every terminal path moves the file to
`processed/` or `failed/`. Scheduled watcher retention may delete only `processed/` files older than
the configured 14-day window, after the published commit is the durable record. `failed/` files are
never deleted automatically and remain until the operator clears them.
Rejected: **Never delete any dropped file** — preserves the absolute invariant but makes drop
storage unbounded and contradicts the explicit retention window. **Delete failed files on a timer**
— may discard the only copy of a delivery that never reached the repository. **Delete processed
files immediately** — removes the recent trace window the 14-day policy deliberately provides.
Reversibility: cheap before retention runs; irreversible for any processed copy already deleted.

### 2026-08-11 — Watcher startup is independent of current content-drop declarations
Context: Definition-of-done item 5 in the brief requires a running instance to pick up a new
repository declaration without a restart. The contract instead made `Watcher.start` fail when no
current declaration named a content drop, so an initially empty deployment could not activate its
first content drop at runtime without restarting the watcher.
Chosen: only the two deployment switches gate watcher startup: remote operations permitted and
watcher enabled. With zero active content-drop declarations the watcher is healthy and idle. Every
tick resolves the current active declarations, so a declaration added or amended at runtime becomes
eligible on the next tick. A declaration's `contentDrop` remains the third authority condition for
the individual drop: no file is claimed or processed without it.
Rejected: **Keep the declaration condition as a startup gate** — preserves the existing error
variant but requires a restart for the first runtime declaration, contradicting the brief.
**Start the watcher from declaration management when a content drop appears** — adds a second
lifecycle path and couples declaration mutation to watcher process ownership. **Resolve declarations
once at watcher startup** — permits an empty start but still misses runtime additions and amendments.
Reversibility: cheap before watcher implementation; expensive once clients branch on the removed
`no-declaration-declares-a-drop` error variant.

### 2026-08-11 — The content-drop apply handler owns its path bound, not the watcher
Context: Validating the content-drop amendment found that the apply tool's path check lived only in
the watcher, while `permittedPaths` arrives as caller input and `applyTool` is an ordinary registry
entry any session holding `git.local.write` and the `write` scope can dispatch directly. A caller
supplying its own `permittedPaths` therefore chose its own bound. `RepoRelativePath` rejects `..`
but permits `.git/hooks/pre-commit`, so the declaration path allowlist is the only thing keeping an
apply write out of `.git/` — and S17.9's requirement that a workflow-path drop return `authorization`
held on the watcher path alone. Every other write in the contract validates inside its handler.
Chosen: the apply handler validates every path it writes with `validateWritePath` before any side
effect, mapping `malformed` to `validation` and `outside-allowlist` and `stripped-by-profile` to
`authorization` with an audit record, exactly as `git_stage` and `git_restore_paths` do.
`permittedPaths` narrows that bound and never establishes it; a path passing the allowlist but
absent from the plan is refused the same way. Recorded as invariant D14.
Rejected: **Hide drop-phase entries from non-watcher sessions** — puts a compiled registry entry
outside the tool surface and adds a second visibility rule, contradicting the inherited property
that the tool surface itself is the boundary. **Accept the risk and trust the compiled handler** —
the handler may well be well-behaved, but it is handed its bound by its caller, so trusting it does
not bound anything. **Leave enforcement in the watcher only** — correct for the watcher's own path
and silent for every other dispatcher of the same tool.
Reversibility: cheap now; expensive once consumer apply handlers ship against the looser contract.

### 2026-08-11 — Deferred operational numbers adopt the exercised finite defaults
Context: U6 deliberately withheld the queue, concurrency, lock-wait, session and notification
numbers, and S17 was gated on resolving them. The implementation already carried finite fallback
values and tests exercised their refusal and retry behaviour, so leaving U6 open no longer preserved
design freedom; it made the documented contract disagree with the only deployed behaviour in
evidence. The user approved the recommended defaults.
Chosen: mutation admission defaults to a queue depth of 32, four concurrent monitoring waits per
session and 16 process-wide lock-free operations. Mutation and materialisation lock acquisition each
wait at most 30000 ms. Operator sessions retain the existing 3600-second idle and 43200-second
absolute defaults, and the raw hatch retains 60 seconds. Notification delivery makes at most five
10-second attempts, with delays after failures of 2000, 4000, 8000 and 16000 ms under the formula
`min(1000 * 2 ** attemptNumber, 30000)`. There is no global `maxResultBytes` default: each registry
entry must state its own positive limit.
Rejected: **Choose tighter or looser bounds now** — no workload evidence supports replacing values
already exercised by the implementation and tests. **Leave the values code-only** — keeps S17
formally blocked and makes runtime behaviour an undocumented policy. **Give result size a global
fallback** — a newly added tool could silently receive a budget chosen for unrelated output; the
required `ToolLimits` field already makes an explicit per-tool choice cheap. **Unbounded queues,
waits, delivery or result size** — turns resource exhaustion into normal operation rather than an
admission refusal or terminal notification outcome.
Reversibility: cheap for deployment-overridable defaults and notification timing; expensive if
clients or operators come to depend on an implicit result-size fallback, which is why none is added.

### 2026-08-11 — A content-drop target is an explicit plan/apply registry pair
Context: The design named one declaration-selected drop target and required complete input
validation before repository mutation, but did not define the typed seam that lets a generic watcher
delegate consumer-specific parsing, destination selection and writes. The prior-art watcher kept all
three inside its engine, so carrying that shape forward would hardcode the first consumer into S17.
The user selected the recommended two-tool contract.
Chosen: `ContentDropConfig` names `planTool` and `applyTool`, two ordinary compiled registry entries
that form one logical target. The pure plan phase runs without a clone or repository locks and returns
branch, commit, pull-request and permitted-path data plus a consumer-specific JSON plan. The mutating
apply phase receives that plan unchanged. Phase annotations fix their execution constraints, and the
declaration validator requires the two `plan` property schemas to match after canonical compiler
serialisation. The watcher validates paths before apply, independently observes the complete changed
path set afterward, stages exactly that set, and observes it again before commit.
Rejected: **One registry tool with nested plan and apply phases** — keeps one configured name, but
introduces a second execution protocol inside one registry entry and makes authorization, limits and
dispatch phase-dependent. **A naming convention that derives one phase from the other** — avoids one
declaration field, but makes pairing implicit and brittle under renames. **Watcher-owned consumer
schemas** — duplicates the compiled registry's source of truth. **One mutating consumer call** —
cannot validate consumer-selected branch, metadata and path bounds before repository mutation.
Reversibility: expensive once declarations and consumer tool schemas ship.

### 2026-08-10 — S16 closes the scheduler inventory with three declaration-scoped management tools
Context: S16 was explicitly gated on U1 for three scheduler tools, but U1 had been marked closed after S15 without naming those tools, fixing their schemas or identifying any production operation the generic scheduler could actually hold. The design fixes a one-operation hold-and-act mechanism, declaration binding through dispatch, caller-authored stored JSON and an internal cancellation signature that already takes a reason; the remaining public names, limits and initial schedulable inventory needed contract choices. Presented as four decisions; the user chose each recommended option.
Chosen: `scheduled_job_create`, `scheduled_job_list` and `scheduled_job_cancel` are declaration-scoped module tools requiring `scheduler.manage` and the `schedule` scope. Create takes a registry tool, its JSON input, `notBefore` and the required `onMissed`; list takes a nullable status; cancel takes a job id and a required non-empty caller-supplied reason. Declaration id comes only from `CallContext`, never from public input, and each result returns the stored job. All three carry `untrustedOutput: true`, a 30-second timeout and a 4 MiB result cap, matching the largest existing caller-selected-data result cap and comfortably carrying the initial schedulable operation's input; none is itself schedulable. `pr_enable_auto_merge` is the initial registry's only schedulable production operation.
Rejected: **Legacy-shaped names (`schedule_operation`, `list_scheduled_jobs`, `cancel_scheduled_job`)** — closer to the prior art, but inconsistent with this contract's noun-then-action naming and clean break. **A cancellation input containing only the id** — smaller, but replaces the actor's explanation with a generated reason despite the existing internal signature accepting one. **A public `declarationId`** — mirrors the store entity, but creates two declaration authorities in one call and permits mismatch with the bound context. **No schedulable production target** — safest inventory, but ships a scheduler whose only production behaviour is refusal. **A broader schedulable mutation set** — more immediately useful, but grants unattended reach without a consumer in evidence. **Schedulable scheduler-management tools** — nominally generic, but permits delayed creation of further jobs and turns the single-operation mechanism into recursive caller-authored sequencing. **A 64 KiB to 1 MiB result cap** — tighter, with less room for list results and for future schedulable inputs than the contract's existing caller-selected-data precedent. **A longer timeout** — more headroom for operations that perform only local validation and store access, with no evidence they need it.
Reversibility: expensive for public tool names and schemas once clients consume them; cheap for the initial schedulable annotation and limits, though either changes the compiled fingerprint and requires a redeploy.
### 2026-08-10 — `git.raw` completes its own journal entry; dispatch's generic completion is generalized and skipped for it
Context: a code review of S15's reconciliation found that a `git_raw` call whose child completed (or was cancelled) but whose post-state observation then failed was recorded with `changedPaths: null` — unknown, per the existing 2026-08-10 "Unknown hatch post-state" decision — yet dispatch's journal completion only parked a *timed-out* `git_raw` call by name; every other unknown-post-state outcome (`infrastructure` after a successful child, `conflict` after a cancelled one) still settled normally, admitting further mutations against a tree whose post-hatch state was unaccounted for. Separately, `push`/`fetch`/`syncBase` folded a timed-out remote child into the generic `upstream` result, so dispatch's timeout-park branch — keyed on `entry.name === 'git_raw'` — never engaged for them either, despite `20-contract.md`'s `ExecError` table requiring every timed-out mutation parked, not only the hatch's.
Chosen: two independent, additive changes. First, `push`/`fetch`/`syncBase` now classify a timed-out remote child as `timeout` (via a shared `classifyRemoteFailure` helper), and dispatch's timeout-park branch is generalized from `entry.name === 'git_raw'` to `result.kind === 'timeout'` — any mutating entry, not only the hatch. Second, `git.raw` now completes its own journal entry entirely: `GitOperationsDependencies.journal` gains `markApplied`/`settle`/`park`, and a new optional `cloneStore: Pick<CloneStore, 'markAttention'>` dependency is added; `raw()` parks (and marks the clone for attention) whenever a timeout occurred **or** `changedPaths` came back `null`, and settles otherwise, on every one of its exit paths — dispatch skips its own completion for `git_raw` by name, since only the handler that made the post-state observation can tell an ordinary completion apart from an unaccountable one, the same reasoning that already has it write its own audit trail instead of dispatch's generic line.
Rejected: **A registry-scope check (`entry.scopes.includes('raw')`) instead of the tool-name check** — tried first, but an existing test (`dispatch-pipeline.test.ts` S15.7) deliberately constructs a mutating entry named `git_raw` with `scopes: ['write']` to assert the hatch behaviour is keyed on tool identity, not an authorization-scope classification; reverted rather than overridden, since that decoupling reads as intentional prior art rather than an oversight. **A new field on the shared `ToolResult` envelope dispatch could read generically** — more reusable in principle, but a broader contract change to the type every tool's result already flows through, for a need only one tool currently has. **Leaving the gap logged as `## Open` rather than fixing it now** — the mechanism was concrete enough (mirrors the already-established "`git_raw` owns its own audit trail" precedent) to implement directly rather than defer.
Reversibility: cheap while `GitOperationsDependencies`'s widened `journal` Pick and the new `cloneStore` dependency are only consumed by `git.raw`; expensive once a second tool relies on completing its own journal entry, at which point the generic-vs-self-completing split would need revisiting as a real design question rather than a one-off exception.

---

### 2026-08-10 — `design/FROZEN.md` freezes `design/` during implementation
Context: landing S15 needed a way to distinguish a genuine contract gap found while implementing from a proposal to relitigate the design mid-slice, and the reconcile/track loop was rewriting each slice's own specification out from under it — landing a slice rewrote the next slice's spec, desyncing the tracker, demanding another reconcile pass with no fixed point.
Chosen: `design/FROZEN.md` is a tracked marker naming the frozen sha, why, and the checkable condition that lifts it. While it exists, `/reconcile`, `/track`, `/design`, `/contract` and `/slices` refuse, and slices implement against `20-contract.md` as a fixed artifact at that sha. A contradiction found while implementing is recorded in that slice's pull request and left in the document rather than fixed there. Lifting is manual: delete the marker, then run `/reconcile`, then `/track`.
Rejected: **Keep the reconcile/track loop live through implementation** — each landed slice rewrites the next slice's own specification, desyncing the tracker and demanding another pass with no fixed point. **A command that lifts the freeze automatically on some condition** — a freeze something can lift on your behalf is one that gets lifted by habit rather than by a deliberate decision.
Reversibility: cheap — deleting the marker file and running the stated reconciliation pass is the entire undo.

---

### 2026-08-10 — `/done` may delete a `--merged`-confirmed local branch without asking
Context: `/done` previously asked for confirmation before deleting any local branch, including one `git branch --merged` had already independently confirmed is fully merged into the default branch — a case where the branch is a label on commits already safely on the default branch, not a distinct body of work that could be lost.
Chosen: deleting a *local* branch that `git branch --merged` independently confirms is merged is carved out of the authorization rule, and `/done` may do it without asking. `-d` only, never `-D`, never a remote branch; a `-d` refusal is reported and asked about separately.
Rejected: **Leave branch deletion unconfirmed in general** — a `-D` or a remote-branch deletion is not reversible the way a `-d`-eligible local branch is, and a blanket carve-out would merge the wrong case into the exception. **Keep asking for the merged-local case too** — the confirmation gate exists to protect against losing work, and `--merged` has already verified there is none to lose, so the prompt would confirm nothing new.
Reversibility: cheap — `-d`'s own merge check is the safety property; reverting to asking again is a one-line change.

---

### 2026-08-10 — Unknown hatch post-state is represented as unknown
Context: `git_raw` obtained status before and after its caller-authored child to calculate `changedPaths`, but the observation helper collapsed every Git failure into an empty map. An initial failure therefore let the child run without a trustworthy pre-state, and a post-state failure fabricated "no changes" in the audit record.
Chosen: an initial status failure returns `infrastructure` before the caller-authored child starts and records `changedPaths: []`, because that child caused no change. A post-state failure after the child ran writes `changedPaths: null` in the hatch outcome, meaning unknown rather than empty, and turns an otherwise successful child into `infrastructure`; a primary timeout, cancellation or non-zero result keeps its own result kind and also reports the failed observation. Successful `GitRawData.changedPaths` remains a sorted, duplicate-free array.
Rejected: **Use `[]` for failure** — makes unknown state indistinguishable from a verified lack of changes. **Omit the hatch outcome** — loses the required intent/outcome pair precisely when the result is uncertain. **Return child success despite the failed observation** — tells the caller the operation completed cleanly when its required state accounting did not.
Reversibility: expensive once audit consumers interpret the nullable field; cheap before deployment.

---

### 2026-08-10 — The hatch refuses all configuration writes and fails closed on remote operands
Context: The implemented hatch refused every `git config` write, while the design's exact remote-persistence list named only writes matching `remote.*`. Retaining the narrower rule would still permit repository-local credential helpers, proxies, transports, URL rewrites and executable selection. Review also found that opaque remote-valued options such as `git archive --remote=sink` escaped URL normalisation, and that URL normalisation discarded an embedded password before comparison.
Chosen: every caller-authored `git config` write is refused; repository-local reads remain reachable except for forms that access an external file or blob, global or system configuration, or an editor. Remote-valued options are checked as operands, an opaque remote name is accepted only when it is `origin`, and password-bearing URLs are rejected before normalisation. The exact declared remote remains reachable by positional or option operand.
Rejected: **Enumerate only currently dangerous config keys** — Git's executable, credential and transport extension points would make the list version-sensitive and incomplete. **Restore the documented `remote.*`-only rule** — leaves the binding caller-supplied credential and remote non-goals open through other config keys. **Refuse every raw operation that can contact a remote** — closes more reach than the brief and design chose for the hatch.
Reversibility: cheap before clients rely on configuration writes or opaque remote aliases; deliberately narrowing later would otherwise be a compatibility break.

---

### 2026-08-10 — Remote Git effects carry a recovery step before the child
Context: Invariant R2 already required a durable journal step before any effect outside the clone, but `git_push` and the caller-authored child in `git_raw` could start without one. A crash after a remote mutation with unchanged local pre-state could consequently be classified as `nothing-happened`.
Chosen: Git operations receive the journal step writer. `git_push` appends `git.push.remote` immediately before spawning its remote child, and every accepted `git_raw` caller child appends `git.raw.child` before it starts. The raw hatch always takes the conservative path because its arbitrary argument vector cannot be classified completely; absence or failure of the step writer refuses the child as `infrastructure`.
Rejected: **Infer a push from its local tracking ref after recovery** — a remote can accept a mutation before a local ref moves. **Append a raw step only for syntactically recognised network subcommands** — the hatch can reach external effects through aliases and Git extension points that an argv classifier cannot exhaust. **Amend R2 to permit the gap** — makes recovery report certainty it does not possess after an externally visible effect.
Reversibility: cheap while the step names are new; expensive after recovery tooling or stored journals depend on them.

---

### 2026-08-10 — Legacy slice issues map their unnumbered checkboxes positionally
Context: `design/30-slices.md` now fixes positional ids for all criteria, but the existing S1–S22 issue checkboxes predate that decision and are human-owned. Literal id comparison reports every legacy issue as drift; S12.8 and S18.8 also exposed two real count differences because each was appended after its issue opened. The user authorized the recommended tracker migration in the reconciliation batch.
Chosen: preserve every existing checkbox's text and state. For a legacy issue with no checkbox ids, `/track` treats checkbox position as the documented id only when the counts match. Add S12.8 and S18.8 as new unchecked legacy-format checkboxes so those two issues again map one-to-one. New slice issues carry ids from creation; S1–S5 remain closed and are not retrofitted.
Rejected: **Rewrite all legacy checkboxes to add ids** — makes the generic comparison literal but mutates the human-owned progress surface and violates the existing S1–S5 no-retrofit rule. **Report all 22 issues as drift forever** — preserves text but makes `/track` non-idempotent after the numbering decision. **Ignore S12.8 and S18.8** — loses two authoritative acceptance criteria from the tracker.
Reversibility: cheap while legacy issues remain recognisable by having zero checkbox ids; new issues need no exception.

---

### 2026-08-10 — Reconciliation closes four pre-S15 contract gaps
Context: Comparing the implemented tree, tracker and contract found four places where the contract could not represent required information or failure: non-zero process exits discarded `stdout`, journal reads collapsed store failure into an empty result, credential bindings carried no optional username, and `bumpGrantEpoch` could represent a failed read as epoch zero. The user authorized the recommended amendments as one review batch.
Chosen: `ExecError.nonzero-exit` carries scrubbed `stdout` and `stderr`; the four journal queries return `Outcome` with `JournalError.read-failed`; a credential may supply an optional collision-free `<mount>/_<ref>.username` file and `CredentialBinding.username`, with the existing `x-access-token` fallback retained when it is absent and line-injection characters rejected; and `bumpGrantEpoch` returns `Outcome<GrantEpoch, DeclarationError>`.
Rejected: **Retain only `stderr` on non-zero exit** — loses useful output from informational Git commands. **Let journal reads throw or return empty** — makes store failure depend on exceptions or indistinguishable from no work. **Encode credentials and usernames together or use `<ref>.username`** — complicates secret-file consumers or collides with a valid credential reference. **Keep a bare epoch return and rely on exceptions** — preserves a smaller signature at the cost of a false epoch value or an undocumented failure channel.
Reversibility: cheap before these signatures and mount files are consumed; expensive after adapters and deployments depend on their shapes.

---

### 2026-08-10 — A failed required check carries its pull request into the terminal state
Context: `TerminalState.required-check-failed` requires both the failing check and its `PullRequestRef`, while `HostError.required-check-failed` carried only the check. The host path therefore could not construct the terminal state the notifier contract requires, even after required-check evaluation itself is wired. Issue #49 records the unreachable notification path and issue #47 records the missing evaluation.
Chosen: `HostError.required-check-failed` also carries `pullRequest: PullRequestRef`. The host operation must propagate it so the ordinary dispatch path can enqueue the fully attributed terminal state.
Rejected: **Remove `pullRequest` from `TerminalState`** — makes the existing host error sufficient, but leaves the operator a check name without the pull request needing attention. **Reconstruct it later from findings or journal input** — couples notification to a lossy rendered error or tool-specific input parsing rather than carrying structured data through the error that created it.
Reversibility: cheap before the variant becomes reachable; expensive after callers consume the terminal-state shape.

---

### 2026-08-10 — Composite operations follow the common L2 registration shape
Context: `20-contract.md` specified a `Composite<TInput, TData>` wrapper bundling `{ tool, run, recovery }`, but S6–S12 converged on one shape across Git, host and composite operations: modules expose plain `DomainOperation`s, recovery descriptors live separately, and the composition root registers both. Keeping the wrapper in the contract made the authoritative signature disagree with the only implemented pattern.
Chosen: `Composites.prepareBranch` and `reconcileAfterMerge` are plain `DomainOperation`s. Their recovery descriptors remain separately registered by the composition root, matching `GitOperations` and `HostOperations`. The obsolete wrapper and its implementation-drift note are removed from the contract.
Rejected: **Refactor all L2 modules to bundled wrappers** — makes the old contract literal true, but changes three established module surfaces and the composition root without adding behaviour. **Use the wrapper only for composites** — smaller than refactoring every module, but creates a second registration shape for one module family and preserves the inconsistency that prompted reconciliation.
Reversibility: cheap before another module depends on the wrapper; thereafter changing the module boundary would touch every registration site.

### 2026-08-10 — S15 closes U1 with an observable raw result and a 60-second hatch
Context: S15 is gated on U1 and `hatchSeconds`, but `GitOperations.raw` referenced an undefined `GitRawData`, no `git_raw` registry entry existed, and U6 left the hatch timeout unset. The slice could not implement without inventing a public result, its output-schema limit and an operational number. Presented as three decisions; the user chose each recommended option.
Chosen: `GitRawData` carries `exitCode`, scrubbed `stdout` and `stderr`, `durationMs`, and the sorted unique `changedPaths` also written to the outcome audit record. `git_raw` is a declaration-scoped, mutating, raw-scoped module tool with untrusted output; it is neither schedulable nor a drop target. Its timeout is 60 seconds and its result cap is 4 MiB. This closes U1 and narrows U6 by fixing `hatchSeconds`.
Rejected: **Only `stdout` and `stderr`** — smaller, but unable to expose duration or correlate returned state changes with the required outcome audit. **A 30-second hatch** — tighter lock protection, but likely to kill legitimate repository-wide recovery operations. **A 120-second hatch** — more headroom, but lets caller-authored work monopolise the estate-wide mutation lock twice as long. **A 1 MiB result cap** — a safer memory bound, but more likely to reject useful caller-selected Git output. **A larger new cap** — more bulk-output headroom at increased per-call memory exposure, with no existing tool precedent.
Reversibility: expensive for the output shape once clients consume it; cheap for the timeout and result cap, which are registry values but still require a fingerprint-changing redeploy.

---

### 2026-08-10 — `Authorization` gains `getClient`; `/oauth/authorize` (`GET`) now checks `redirect_uri` against the client's registered list
Context: Code review of S14 found `handleAuthorize`'s `GET` branch stored a `PendingAuthorization` straight from the query string's `redirect_uri`, never checking it against what `registerClient` had stored for that `client_id`. `20-contract.md`'s own prose already claimed "redirect-URI matching... have already happened" by the time `issueMcpGrant` is called — the design's stated intent was correct, the surface layer just never implemented the check it described. Since client registration (`/oauth/register`) is unauthenticated, an attacker could register a client and send an operator an authorize link naming an arbitrary `redirect_uri`; if approved, the authorization code is delivered to that attacker-chosen URI — authorization-code interception, not merely a cosmetic gap.
Chosen: `Authorization` gains `getClient(clientId): Promise<OAuthClient | null>`, a read-only lookup of the same `oauth_client` row `registerClient` writes. `handleAuthorize`'s `GET` branch now calls it and refuses (`400`) unless the client exists, is not revoked, and the presented `redirect_uri` is in its registered `redirectUris`.
Rejected: **Re-deriving the check only at `/oauth/token` time** — the code as found already compared the token-exchange `redirect_uri` against the one recorded in the `PendingAuthorization`, which only proves self-consistency with what the attacker themselves supplied at authorize time, not membership in the client's registered list; the vulnerability is in what gets shown to the operator and where the code is delivered, which is at authorize time. **Storing the registered `redirectUris` inside `PendingAuthorization` at authorize time without a fresh lookup** — rejected because the check has to read the client's *current* registered list (a client could be revoked between authorize and approve), not a value copied once and trusted for the life of the pending request.
Reversibility: cheap — one read-only method with no new table or column.

### 2026-08-10 — U5 resolves: standard RFC-shaped OAuth paths, `issueMcpGrant` added to `Authorization`
Context: S14.7 requires dynamic client registration, PKCE and a working `/oauth/authorize` → `/oauth/token` exchange, and U5 left every path and the protected-resource metadata document's contents unstated. `SubZeroDev.Blog/tools/blog-mcp/src/serve/oauth.ts` is named load-bearing prior art (`AGENTS.md`) and already implements exactly this shape — RFC 7591 dynamic registration, RFC 8414 authorization-server metadata, RFC 9728 protected-resource metadata, PKCE S256 — but against process-local, non-durable token storage, which cannot satisfy S14.7's "reconnects after a container restart without re-authorising." Presented as a two-way fork (standard RFC paths vs. bespoke); the user chose standard.
Chosen: `/oauth/register`, `/oauth/authorize` (`GET`/`POST`, cookie-gated), `/oauth/token`, `/oauth/revoke`, plus `/.well-known/oauth-protected-resource/mcp/{declarationId}` and `/.well-known/oauth-authorization-server`, all fixed in `20-contract.md` § L5 — surfaces. The split that makes this durable: the pending-authorization record, the PKCE challenge and the issued authorization code stay surface-owned and ephemeral — ported near-verbatim from blog-mcp's `OAuthService`, process-local `Map`s, a restart mid-flow just means starting over — while `Authorization` gains one new durable-write method, `issueMcpGrant(input, actor)`, called only after the surface has already verified PKCE, the redirect URI and the client. That single method is what makes the resulting `Grant`/`Token` rows survive a restart, which is the property blog-mcp's version never had to provide. `revokeGrantsForResource` was already fixed in the contract (Declarations issue #50's four-`tx`-taking-members note) and needed no further amendment — S14 is simply the slice that finally implements it.
Rejected: **Bespoke paths** — no reason to diverge from prior art that already round-trips against real MCP clients, and RFC-shaped paths are what a generic client expects without configuration. **Folding the authorization-code/PKCE mechanics into `Authorization` as durable state** — considered and rejected: a pending authorization or an issued-but-unexchanged code is deliberately throwaway (RFC 7636 codes are single-use and short-lived), and persisting them would mean a second retention policy for rows nothing ever needs to survive a restart. **A durable `Session` registry to support `liveSessions` in `GrantView`** — out of scope here; `listGrants`'s `liveSessions: 0` placeholder (S13) stays a placeholder, since S14 does not introduce session persistence, only per-call verification.
Reversibility: cheap for the surface paths (renaming an endpoint before any client depends on it); `issueMcpGrant`'s shape is the one piece that is expensive to reverse once a real client has exchanged a code against it — its signature is deliberately the same shape as `issueOperatorApiToken`'s to keep that risk low.

### 2026-08-10 — `@modelcontextprotocol/sdk` added as this repository's first runtime dependency
Context: S14.9 requires a stdio process that proxies MCP calls to this service's HTTP transport, opening no volume, lock or clone itself. `package.json` carries zero runtime dependencies today. `AGENTS.md` requires a decision-log entry naming rejected alternatives before adding any new one.
Chosen: `@modelcontextprotocol/sdk`, used only for its stdio transport and JSON-RPC framing on the proxy's client side (`src/mcp-proxy/`) — not inside the service itself, which keeps its own hand-rolled `node:http` dispatcher and JSON-RPC handling in `/mcp/{declarationId}` unchanged. Presented as a two-way fork; the user chose the SDK.
Rejected: **Hand-rolling stdio JSON-RPC framing** — MCP's stdio transport has its own newline-delimited framing and lifecycle (initialize handshake, capability negotiation) that the SDK already implements correctly; reimplementing it is exactly the kind of protocol-edge-case work a dependency exists to absorb, for a proxy that is a thin transport shim rather than domain logic.
Reversibility: cheap — confined to one new directory (`src/mcp-proxy/`) with no other module importing the SDK; removing it later means rewriting one proxy file, not touching the service.

### 2026-08-09 — `IdentityEvent` gains four credential events, and Authorization audits its own writes
Context: Review of S13 found that issuing an operator-api token and revoking a client, grant or token left no audit line at all, while console login and logout did. The code carried a comment claiming the console route audited them; no route did, and `declaration-routes.ts` does not audit either, so the claim described a caller that does not exist. Recording them needed a vocabulary `20-contract.md` did not have.
Chosen: `IdentityEvent` gains `token-issued`, `client-revoked`, `grant-revoked`, `token-revoked`, and `Authorization` takes an `audit` dependency and appends on the success path of each of the four mutations. Audited in the module rather than at the route, because the store write is the thing that happened — a route recording its own intent would log a revocation the store then failed to perform. `form: 'identity-event'` is reused rather than a new `AuthorizationEvent` form added: the union already holds `session-revoked`, which is the same family of fact ("who gained or lost a credential"), and a second form would split that family across two shapes for no reader's benefit.
Rejected: **A new `form: 'authorization-event'`** — a larger contract change to `AuditRecordBody` that would make "every credential event" a two-form query for every consumer. **Auditing at the console route** — records intent, not outcome, and would silently miss any future non-console caller. **Leaving it unaudited and filing it** — the gap is in the one module whose whole subject is who may do what; an unaudited credential mint is exactly what a post-incident review needs.
Reversibility: cheap for the wiring; the four enum values are append-only vocabulary and removing one later would invalidate already-written chain entries, so treat those as permanent.

---

### 2026-08-09 — U2 resolves: `OperatorScope` is the same four values as `McpScope`
Context: S13.1 requires the `OperatorScope` vocabulary fixed before any grant is issued. `10-design.md` states MCP scopes gate declaration-scoped capability classes (`repo.read`, `git.local.write`, etc.) via a resource indicator, and separately states the four instance-level capabilities (`declaration.manage`, `auth.manage`, `audit.read`, `attention.resolve`) are reachable "only from the console" (`10-design.md:493`, `:646`) — structurally, not merely by convention. The HTTP API's own role mirrors the console's git-operations role ("Me, directly", `00-brief.md:185`), not its instance-management role. Presented as a three-way fork; the user chose the same-four reading.
Chosen: `OperatorScope = McpScope` — `'read' | 'write' | 'raw' | 'schedule'`. The distinct branded type is dropped in favour of a type alias, since the vocabularies are now identical; `Scope = McpScope | OperatorScope` stays as written (a no-op union) so nothing downstream that already matches on `Scope` needs to change. No `OperatorScope` value names an instance-level capability, so no operator-api token can reach `auth.manage`, `declaration.manage`, `audit.read` or `attention.resolve` — those stay console-only exactly as already stated.
Rejected: **A superset adding instance-level scopes** — would let a script exercise console-only actions via the HTTP API, contradicting the existing "reachable only from the console" language for at least `auth.manage` and `audit.read` rather than merely extending it. **An independent vocabulary** — more design surface (new names, new tests, a mapping to justify) with nothing in the brief or design motivating a shape different from the four already-orthogonal MCP scopes.
Reversibility: cheap — a type alias and one contract paragraph; widening later to a real superset would need its own decision but breaks nothing already shipped.

### 2026-08-09 — S12's protected-base invariant 1 lands in `git_commit`, outside S12's own `Touches` line
Context: S12.1 requires all seven of `TODO-NEXT.md` §7.2's protected-base invariants demonstrated refused, but invariant 1 ("a publishing commit cannot be created on the configured base branch") is a `git_commit` behaviour, and `git-operations.ts` is not in S12's `Touches` line (`Composites (L2), Http adapter (L3), Recovery catalogue (L1), Host adapter (L2)`). `10-design.md`'s own L2 table (line 848) assigns "the seven protected-base invariants" to Git operations broadly, in tension with the slice's narrower `Touches` line. Presented as a three-way fork; the user chose amending `git_commit` now.
Chosen: `git-operations.ts`'s `commit()` refuses with `precondition` when the checked-out branch equals `RepositoryConfig.baseBranch`, ahead of the `git commit` call. Two pre-existing tests that committed directly on `main` (`git-operations.test.ts`, `dispatch-pipeline.test.ts`'s S9.7 and the git_stage+git_commit end-to-end test) were updated to check out a topic branch first, since committing on base is now correctly refused rather than a latent gap.
Rejected: leaving `git_commit` untouched and reporting six of seven invariants demonstrated, with invariant 1 recorded as a known-open item — defensible, and named as the alternative, but the user preferred the invariant actually enforced now that a slice both needs and can build it, over deferring it to an unscheduled future slice with no other claimed owner. Treating the design/slices disagreement as a hard stop requiring `/reconcile` before any code — correct in spirit, but the fork was narrow enough (one function, one guard, no signature change) to resolve inline once presented, rather than pausing the whole slice for a `/reconcile` round trip.
Reversibility: cheap — the guard is four lines and a single `precondition` branch, isolated from the rest of `commit()`.

### 2026-08-09 — U3 resolves without a second `JournalStepState` value
Context: S12.8 required U3 answered before the first composite journals a sub-step. The design's own hint (`git/recovery-descriptors.ts`'s `sync_base` comment: "needs a journal step naming the base ref") pointed at *naming*, not at a new state enum member.
Chosen: `JournalStepState` stays `'applied'` only. A step's own name, read alongside `ObservedGitState`, is enough for a `RecoveryDescriptor`'s `expectedPostState`/`resume` to classify progress — confirmed by both of S12's own descriptors (`composites/recovery-descriptors.ts`), neither of which reads step state at all; both resolve `resume` from `entry.tool` and `entry.input` alone, re-dispatching the whole composite rather than a step.
Rejected: adding a `'completed'` (or similar) second value, written once a step's underlying action actually succeeds rather than at journal time — the literal reading of "a completed step is distinguishable from one that is not." Rejected because nothing in this slice's two composites needs that distinction: recovery here never resumes mid-sub-step, it re-runs the whole idempotent composite from its own original input, so the extra state would be plumbing with no consumer. Revisiting `sync_base`'s own descriptor (which the U3 gap most directly affects) is left to a later change — it sits outside S12's `Touches` line.
Reversibility: cheap — no schema changed; a future slice that does need finer step state can still add the second value without touching what S12 shipped.

### 2026-08-09 — `verify_published_url` reads a `{ commitSha }` JSON body, the one convention this design already establishes
Context: `10-design.md` fixes that published-URL verification confirms "a 200 and that the commit being served is the expected merge commit," but not the mechanism — header, body, or otherwise. Nothing in the brief or design fixes one.
Chosen: expect a 200 whose JSON body carries a `commitSha` field, matching this service's own `/healthz` response shape (`{ ready, commitSha }`, S2) — the only "how does an HTTP response say what commit is running" convention this design already has anywhere.
Rejected: an `X-Commit-Sha` response header — equally plausible, no less arbitrary, and not precedented by anything else in this codebase, whereas the JSON-body shape is exactly what this service's own liveness route already does.
Reversibility: cheap — one field read in `http/http-adapter.ts`'s `verifyPublishedUrl`, isolated from the rest of the adapter and from every other module.

### 2026-08-09 — The dispatch pipeline and boot's B5 check are wired for `http`-targeted entries, outside S12's `Touches` line
Context: `verify_published_url` is `S12`'s own deliverable, but `dispatch/dispatch-pipeline.ts` unconditionally refused every `http`-targeted registry entry, and `lifecycle/boot.ts`'s B5 executor check skipped them outright — both with a comment naming this slice as the one that would fill them in. Neither file appears in S12's `Touches` line (`Composites (L2), Http adapter (L3), Recovery catalogue (L1), Host adapter (L2)`).
Chosen: extend both. `invokeAndEnvelope` now dispatches an `http`-targeted entry through an optional injected `HttpAdapter`, falling back to the prior refusal when none is supplied (every pre-S12 test keeps compiling and passing unchanged). Boot's B5 check now examines `http`-targeted entries against an optional `registeredHttpOperations` set, independently of the existing `registeredModuleTargets` check.
Rejected: shipping `verify_published_url` without either change, and reporting S12.6 as untestable in production — leaves the tool declared but permanently unreachable through the one path (MCP `tools/call`) that dispatches by registry entry, which is the same "unimplemented anywhere" gap `/reconcile` has flagged before for other declared-but-dead members. Both files carried their own forward-reference comment naming this slice, which is stronger evidence of intended scope than the `Touches` line's brevity.
Reversibility: cheap — both additions are optional dependencies with a fallback identical to the pre-S12 behaviour.

### 2026-08-09 — `resume` re-dispatches the whole composite, not a narrower step
Context: `RecoveryDescriptor.resume` returns one `{ tool, input }` pair naming a registry tool to re-dispatch. For a multi-sub-step composite, the resume step could name a finer-grained internal operation, or the composite itself.
Chosen: `resume` always re-dispatches the *same* composite tool with the journal entry's original input. Both composites are written to be idempotent from any partial state — each inspects real git/host state on every call and does the minimum remaining work, including self-healing a stale in-progress rebase left by a killed prior attempt (`composites.ts`'s `abortStaleRebase`). This is safe specifically because neither composite has a create-a-second-of-something path the way a host mutation (`pr_open`) does, which is why `host/recovery-descriptors.ts`'s descriptors set `resume: null` and this slice's do not.
Rejected: a resume step naming a narrower, internal sub-operation not exposed as its own registry tool — would need a second, unregistered execution path recovery alone could reach, duplicating the composite's own state-inspection logic in a second place rather than reusing it.
Reversibility: expensive to fully replace (recovery behaviour for two mutating tools), cheap to extend (a future slice can still add a narrower resume path alongside this one without removing it).

### 2026-08-08 — `StoreTransaction` carries `all` as well as `run`
Context: The amendment below gave `StoreTransaction` a `run`, on the reasoning that a participant holding an opaque token cannot join its caller's transaction. It migrated `Notifier.enqueue` and stopped there, and its own reversibility note implied both existing consumers had moved. `Declarations.bumpGrantEpoch` had not: it still took `_tx`, ignored it, and opened a private connection, with a docstring asserting `StoreTransaction` is `{ id: string }` — false the moment `run` landed. A cloud review flagged the contradiction and proposed a two-line migration to `tx.run`. **That does not work, and finding out why is the substance of this entry:** `bumpGrantEpoch` returns the epoch it just incremented, so it must read inside the transaction. `run` returns nothing readable, `RETURNING` needs a row-returning call, and a second connection cannot see an uncommitted write. `run` alone forces such a member back outside the transaction to compute its own return value — the same defect in a different shape.
Chosen: Add `all(sql, ...parameters): readonly unknown[]`. `bumpGrantEpoch` now writes and reads through `tx`. This is not a niche need: of the four `tx`-taking members, **three** return something they must read inside the transaction — the epoch just incremented, and the job and grant ids that `Scheduler.cancelForDeclaration` and `Authorization.revokeGrantsForResource` each return. Fixing this at the type, before S13, S14 and S16 arrive, is the same argument the entry below made and did not finish. Still no `BEGIN`, `COMMIT` or `ROLLBACK`: reading cannot end a transaction, and a participant that can already write can already observe its own effects, so the read seam widens no authority.
Rejected: **Amend the entry below to say only `Notifier` was migrated and defer `bumpGrantEpoch` to S14** — honest and smaller, and it was the alternative put up for decision; rejected because the deferral re-creates exactly the "fixes one member of four" outcome that entry rejected on the merits, and the next two consumers hit the identical wall. **Give `bumpGrantEpoch` the `StructuredStore`** — the same one-member fix, one layer down. **Change `bumpGrantEpoch` to return `void`** — removes the need to read, and removes the value S14 needs. **`get()` returning a single row instead of `all()`** — narrower, but two of the three consumers return lists, so it would be widened immediately.
Reversibility: cheap. One implementation and one consumer; removing a method nothing else calls is a local change.

### 2026-08-08 — The outbox row carries a durable claim, behind the in-process serialisation
Context: `deliverRows` is `SELECT` → send → write back, so a row stays `pending` on disk for the whole webhook round trip. S11 closed that window by chaining passes in-process, and recorded in the code that the chain "is sufficient precisely because the instance lease (S2) guarantees exactly one process owns this volume… if the lease invariant ever weakens this needs to become a claim on the row itself." That is a correct reading of the trade, and it leaves the *only* thing preventing an operator being paged twice for the same merge conflict as an invariant enforced elsewhere, by a different module, for a different reason. A lease that fails — a bug, or an operator running two containers against one volume — degrades silently: nothing errors, the duplicate just arrives.
Chosen: Add the claim as well, and keep the chain. `OutboxRowStatus` gains `in-flight`; a pass moves each row `pending` → `in-flight` with a compare-and-set before sending and sends only what it won. The two answer different questions and the division is deliberate: **the claim is the correctness boundary, serialisation is an optimisation in front of it** — the chain stops a redundant pass from starting at all, which is the ordinary case and free, while the claim makes correctness independent of the lease, which is the case nobody notices until it has happened. `redriveUndelivered` sweeps `in-flight` → `pending` before selecting, since a process killed mid-send leaves a claim indistinguishable from a live one; boot is the only moment at which no pass of this instance can be running. That sweep is the one part still resting on the lease, and it is recorded here rather than left implicit.
Rejected: **Leave the in-process chain alone** — it is correct today and this is a second mechanism for a failure the lease already excludes; rejected because the consequence of the lease being wrong is silent duplicate paging of exactly the terminal states the outbox exists to deliver once, and the claim costs one `UPDATE` per row per pass. **Replace the chain with the claim** — the claim subsumes it for correctness, so this is the tidier end state; rejected because the chain also prevents the redundant pass from running at all, which the claim cannot do, and removing a working mechanism to install an unproven one is the wrong order. **A lease timestamp and owner column instead of a status value** — supports expiry rather than a boot-only sweep, and it is a bigger schema change for a liveness gain that the boot sweep already covers at this scale.
Reversibility: expensive-ish. A status value in a shipped schema outlives the code that writes it; migration 0001 is regenerable only while no store exists in the field.

### 2026-08-08 — Boot's redrive covers `pending` only, not `failed`
Context: `10-design.md` § control flow #1 step 11 says "Boot re-drives every undelivered row". S11 first read "undelivered" as `pending` **and** `failed`, since a failed row is literally undelivered. A code review found the consequence: a webhook credential that expires and produces two hundred `failed` rows over a week means that fixing the credential and restarting pages the operator with two hundred stale terminal states at once — merge conflicts resolved days ago, timeouts for operations long since settled — and every restart also increments `attempts` on every failed row without bound.
Chosen: `redriveUndelivered` re-attempts `pending` rows only. The durability argument behind boot re-driving is about rows caught mid-flight when a process died, and those are `pending`; a `failed` row was not lost to a crash but reached a decision after exhausting its retries. The contract's answer for it — "mark the row `failed` and surface it. Never drop it" — is satisfied by `listFailed` and the health view's `failedOutboxRows`. Surfacing is not resending, and `clearFailed` is the sanctioned way back for a row a human judges still worth sending.
Rejected: **Redrive `failed` too, bounded by age** — keeps the broader reading and stops the storm, but needs a new deployment number the contract does not fix, and any cutoff is arbitrary. **Redrive `failed` but cap the count per pass** — same objection, and it makes which notifications arrive depend on row ordering. **Keep re-driving everything** — known-and-retained until this review; the storm is a worse operator experience than the gap it closes, and the gap is already covered by the health view.
Known-and-retained consequence: `redriveUndelivered` and `deliverPending` now do the same thing. Both stay because the contract fixes both and they differ in intent — boot's one-shot catch-up versus the ongoing pass — but nothing today distinguishes their behaviour, and a future reader should not infer one from the other.
Reversibility: cheap. One status list in `deliverRows`'s caller.

### 2026-08-08 — `DeliveryReport` carries `errors`, making three `NotifierError` variants reachable
Context: `NotifierError` fixes four variants, but S11's first implementation constructed exactly one (`row-not-found`). `no-transport-configured`, `delivery-failed` and `retries-exhausted` were structurally unreachable rather than merely unused: the only members that could raise them, `deliverPending` and `redriveUndelivered`, return a bare `DeliveryReport` with no error channel at all. A variant nothing can construct constrains nothing, and the same shape is already an open defect elsewhere (issue #47, `HostError.required-check-failed`).
Chosen: `DeliveryReport` gains `readonly errors: readonly NotifierError[]`. The three variants are constructed and reported as data. Delivery stays a report rather than an `Outcome` because one row failing must not abandon the rest of the pass, and a caller that ignores `errors` behaves exactly as before — which is what keeps "delivery never blocks the operation it describes" true.
Rejected: **`deliverPending(): Promise<Outcome<DeliveryReport, NotifierError>>`** — gives the variants a home, but makes one bad row fail a whole pass, and there is no single error that honestly describes a mixed result. **Delete the three unreachable variants from the contract** — smallest change, and it discards the vocabulary the error table already commits to, leaving an operator with counts and no reason for them. **Leave them unreachable and file an issue** — consistent with how #47 was handled, but that issue is evidence the pattern recurs rather than a precedent worth following.
Reversibility: cheap. Adding a field to a report breaks no caller that does not read it.

### 2026-08-08 — `StoreTransaction` carries `run`, so a participant can actually join the transaction
Context: S11's `Notifier.enqueue(request, tx)` is contractually required to commit its outbox row in the caller's transaction — "so the row and the settle commit together". `StoreTransaction` was `{ readonly id: string }`, an opaque token carrying no way to reach the open transaction, so the first implementation ignored `tx` and opened its own connection. Two probes showed both failure directions are real: a row enqueued inside a rolled-back transaction **survives**, and a row enqueued after the caller's transaction has already written is refused as busy, swallowed, and **lost entirely** — `enqueue` returns `void` and has no error channel to report it. That is precisely the failure the same-transaction rule exists to prevent. The defect is not S11's: **four** members take a `StoreTransaction`, and `Declarations.bumpGrantEpoch` had already shipped in S5 with the identical `_tx`-ignoring workaround, flagged there as a local problem for S14 rather than recognised as a contract defect.
Chosen: Amend `StoreTransaction` to `{ readonly id: string; run(sql, ...parameters): void }`. Participants write through `run`; `StructuredStore.transaction` supplies one closing over its own connection. It deliberately exposes no `BEGIN`, `COMMIT` or `ROLLBACK` — the module that opened the transaction is the only one that may end it, since a participant able to commit its caller's transaction would be a worse defect than the one being fixed. Amended now, while only two of the four consumers exist and both are broken, rather than after S13, S14 and S16 have each invented a different workaround.
Rejected: **Give `Notifier` the `StructuredStore` and join through it** — smallest change and it makes S11 correct, but it fixes one member of four and leaves the next three to rediscover the same wall; `AGENTS.md` puts a question a second consumer faces in the shared document, and three more consumers face this one. **Leave `enqueue` as-is and file an issue** — justified by there being no production caller today, but it ships a member whose documented semantics are false, and S17's maintenance summary is the first thing that would hit it. **Drop `enqueue` and route everything through `Journal.settle`** — `settle` is genuinely atomic already, but this diverges from the contract's `Notifier` interface and leaves the `info`-severity maintenance summary with no path at all.
Reversibility: cheap. Two implementations exist, both currently non-functional in this respect, so there is nothing depending on the old shape to migrate. *(Amended 2026-08-08 — this entry read as though both consumers were migrated with it. Only `Notifier.enqueue` was; `Declarations.bumpGrantEpoch` could not be, because `run` alone cannot serve a member that must read back what it wrote. See "`StoreTransaction` carries `all` as well as `run`" below, which completes it.)*

### 2026-08-08 — `CreatePullRequestInput` carries no base branch, and `pr_open` cannot name one
Context: S10 resolves U1 for the host tools, which requires fixing `CreatePullRequestInput`'s fields. A pull request has a base, and the obvious input carries it.
Chosen: The base is the declaration's `RepositoryConfig.baseBranch`. The input carries `title`, `body`, `headBranch` (null meaning the checked-out branch) and `draft`, and nothing else. `draft` is carried deliberately: a draft pull request cannot auto-merge, so withholding the field would make the more permissive state the only reachable one.
Rejected: **A `baseBranch` field** — it would let a caller open a pull request against a branch the declaration never named, which is the authority the declaration exists to bound, and the same reason `git_push` takes no remote. **A `baseBranch` field validated against an allowlist** — a second allowlist to keep consistent with `RepositoryConfig`, buying a capability nothing has asked for. **Omitting `draft`** — leaves ready-for-review as the only reachable state, and adding the field later is a schema change to a shipped tool.
Reversibility: cheap to add a field; expensive to remove one once a consumer sends it.

### 2026-08-08 — Admission limits live on `Locks`, as a method that never awaits
Context: `LockError.admission-refused` and `AdmissionLimits`' two counters were fixed from the outset with nothing that raised or read them. S10's monitoring wait is the first caller, so S10 has to say where they live.
Chosen: `Locks.admitLockFreeWait(sessionId)`, returning a releasable `WaitAdmission` or refusing outright. It takes neither mutex and never awaits — admission is refused, not queued. `createLocks` receives `DeploymentConfig.admission`.
Rejected: **A separate admission module** — the per-declaration active-operation count already lives on `Locks`, and a second module holding the other two counters is two homes for one concern. **Queueing for admission** — a caller queueing for permission to wait is indistinguishable from the wait itself, and would make `concurrentWaitsPerSession` a latency knob rather than a limit. **Enforcing it in the dispatch pipeline directly** — puts process-wide counters in a component that is constructed per composition root, and makes the limit untestable without a whole pipeline.
Reversibility: cheap — one method on an internal interface, with a single caller.

### 2026-08-08 — The credential mount's layout: file names are references, one manifest holds the host constraints
Context: `10-design.md` fixes that a reference name is a file name in the mount and that each reference "carries its own allowed-host constraint", but not where that constraint lives. S9 has to put it somewhere.
Chosen: `<mount>/<ref>` is the secret; `<mount>/_allowed-hosts.json` maps reference to hosts. The `_` prefix cannot collide with a reference, because `CredentialRef`'s pattern requires `[a-z0-9]` as the first character — the same device the TOTP sealing key already uses. **A reference absent from the manifest permits no host**, and a missing or malformed manifest permits nothing either.
Rejected: **A sidecar file per reference (`<ref>.hosts`)** — `CredentialRef` admits dots, so a reference legitimately named `token.hosts` would collide with another reference's sidecar, and the collision is silent. **A directory per reference** — contradicts the design's "file names are reference names" directly. **Defaulting an absent entry to every host** — `90-decisions.md` 2026-08-03 calls this the *second, independent* guard against credential redirection, and a guard that defaults open leaves the property resting on the deployment allowlist alone, which is the single point the two-guard design exists to avoid.
Reversibility: cheap for the file name; expensive for the fail-closed default once deployments exist, because relaxing it is invisible and tightening it breaks every mount that never wrote a manifest.

### 2026-08-08 — Exec's credential channel is a written shell helper reading an indirected variable
Context: `10-design.md` says git cannot authenticate from a bare environment variable and that Exec supplies the credential channel as configuration ahead of every caller argument. It does not say how, and every mechanism has a different exposure.
Chosen: a `credential-helper.sh` written once into the neutral home at construction, configured as `-c credential.helper= -c credential.helper=!'<path>'`. The script holds no secret and no variable name: it reads the *name* from `SZG_CREDENTIAL_VAR` and dereferences it inside the child, so the value exists only in the child's environment and in the pipe git reads the answer from.
Rejected: **An inline `!`-command through `-c`** — the value would carry shell quoting on the command line, and the one thing that must never be quoted into a command line is anything near the secret. **`git-credential-store` with a credentials file** — writes the secret to disk on the data volume, which invariant S5 and the design's "no secret in the structured store" both push against, and it outlives the process. **`http.extraHeader` with a Basic credential** — puts the secret directly into `argv`, which is exactly what invariant S5 forbids.
Reversibility: cheap — one function in `exec.ts` and one written file.

### 2026-08-08 — A failing credential's mark clears on the secret file's mtime, not on a stored digest
Context: "The mark clears when the resolver observes a changed secret." `credential_failure_mark` has four columns and the contract fixes them, so there is nowhere to persist a digest of the secret that was rejected, and `reason` is operator-facing prose.
Chosen: compare the secret file's modification time against `marked_at`. A file written after the mark was taken is a changed secret; the mark is deleted and the operation proceeds.
Rejected: **An in-process digest map** — lost on restart, and the safe fallback for an unknown digest is "assume changed", which makes every restart clear every mark. **Widening the table with a digest column** — a contract amendment to a schema whose four columns the contract fixes deliberately, for a signal the filesystem already carries. **Requiring the operator to clear it by hand always** — the design explicitly names rotation as the self-clearing path, and says so as one of the three reasons this resolver ships.
Consequence: rewriting the file with identical bytes also clears the mark. That buys exactly one retry, which re-marks immediately if the credential is still wrong, so the failure is re-detected rather than masked.
Reversibility: cheap.

### 2026-08-08 — `sync_base` refuses a diverged base rather than rewriting it
Context: S9 ships base-sync, and the local base branch can carry commits the remote does not. The contract has no reset, rebase or force path anywhere on `GitOperations`.
Chosen: fast-forward only. A local base that is not an ancestor of the fetched upstream returns `precondition` naming both shas, and nothing in the tree is touched. When the base is not checked out the ref is advanced directly; when it is, a `--ff-only` merge does the same movement and refuses in the same case.
Rejected: **`reset --hard` to the upstream** — discards committed work, which invariant R7 forbids and which is the incident the protected-base rule came out of. **Rebasing the local commits** — rewrites history the operator may already have pushed elsewhere, and there is no rebase tool on this interface by design. **Reporting success with `fastForwarded: false`** — makes a refusal indistinguishable from a no-op, and the caller acts on the difference.
Reversibility: cheap.

### 2026-08-08 — `Exec` reports its spawned argument vector through an observation-only seam
Context: Invariant S5's process-argument-vector half was untestable. Every byte a child writes back passes through `scrub`, which redacts each resolved secret — so a secret leaked into `argv` is scrubbed out of the very output a test would read it from, and the test passes while `ps` on the host shows the token. This was found by breaking the implementation deliberately and watching the test still pass.
Chosen: `ExecOptions.onSpawn`, called with the executable and vector immediately before the child becomes a process. Observation only, not part of `Exec`'s contract signature — the same kind of seam `credentialEnv` and `StructuredStoreOptions.migrations` already are.
Rejected: **Asserting on the child's own output** — structurally impossible for the reason above. **Reading the command line from the OS while the child runs** — Windows and Linux need different mechanisms and both race the child's lifetime, in a repository whose tests run on both. **A shim executable that dumps its arguments** — Exec prepends its own configuration ahead of the caller's vector, so the shim would have to parse git's own flags to find them, and Node cannot spawn a `.cmd` shim on Windows without a shell.
Reversibility: cheap.

### 2026-08-08 — The repair gate is a predicate on `executionClass`, not a list of tool names
Context: S8's acceptance criterion named "stage, restore-paths, commit and branch" as what a parked declaration admits to a session holding `attention.resolve`. Branch creation is not a `GitOperations` primitive — it is `Composites.prepareBranch`, delivered by S12, four slices after S8. The criterion named a tool that cannot exist when the slice implementing it runs.
Chosen: the gate admits any registry entry that is `executionClass: 'mutating'` **and carries `git.local.write`**, to a session whose effective grant holds `attention.resolve`, audited with `context: 'repair'`. Today that is three tools; `prepareBranch` joins automatically when S12 registers it, with no change here. `design/30-slices.md`'s S8 criterion was reworded to match, in the same commit.

  **Narrowed during PR #40 review.** The first version of this predicate tested `executionClass` alone, which is wider than the design grants: `git_push` (S9) is a mutating entry, and admitting a push to a parked declaration is new incident-time authority `10-design.md` never gave. `10-design.md` § capabilities maps `git.local.write` to exactly "branch preparation, stage, commit, restore-paths" — the four the repair session names — so requiring that capability reproduces the design's own list as a predicate instead of widening it. The reviewer was also right on process: `10-design.md` outranks `30-slices.md`, and the first rewrite edited only the lower-precedence document.
Rejected: **enumerating the three tool names** — the list goes stale the moment S12 lands, and its failure mode is silent (branch preparation refused on a parked declaration, discovered during an incident, which is the one time it matters). **Deferring the repair session to S12** — that ships S8 with a parked declaration having no operator exit, which is exactly the dead end `10-design.md` § the parked-operations view, note 7, was written to close. **Adding a branch primitive to `GitOperations`** — duplicates `prepareBranch` and needs a contract amendment for a capability the contract already has.
Reversibility: cheap — a predicate versus a list at one call site in `dispatch-pipeline.ts`, plus one criterion's wording.

### 2026-08-08 — `recovery-pending` is derived, not a persisted clone state
Context: `CloneState` and the `clone` table's `CHECK` both admit `recovery-pending`, but `CloneStore` has no method that sets it — the contract fixes ten methods and none writes that state. S8 needs a declaration with unsettled entries to be observably `recovery-pending`.
Chosen: derive it. `BootReport.recoveryPending` lists the declarations holding unsettled entries, and the dispatch pipeline refuses a mutation arriving while another caller's lazy pass is in flight. The stored `clone` row never carries the value. This follows boot step 8's own rule, already quoted in `clone-store.ts`: the stored row is a report, not a source of truth.
Rejected: **adding `markRecoveryPending` to `CloneStore`** — a new public interface, which `AGENTS.md` forbids without a contract amendment, to persist a value derivable from the journal in one indexed query. **Having the clone store read the journal** — inverts the dependency; the clone store does not depend on the journal.
Reversibility: cheap, but it is a contract question rather than a code one — if a later slice needs the state durable (an operator view that must not query the journal, say), that is the amendment to ask for.

### 2026-08-08 — The lazy recovery pass runs on the mutating path, and the triggering call waits for it
Context: `20-contract.md` calls `recoverDeclaration` "the lazy pass, called on first use", and S8 requires it to complete "before the triggering call acquires the mutation lock". Two readings: the triggering mutation is refused with `recovery-pending` and the caller retries, or it waits for the pass and then proceeds.
Chosen: it waits. The pass runs ahead of **both** locks — ahead of the mutation lock because the contract requires a resume to take that lock in its own right, and ahead of the materialisation lock because a resume re-enters the pipeline and calls `ensure` itself, which would otherwise deadlock against a lock the triggering call already holds. `recovery-pending` is then a real refusal with a real window: a *second* mutation arriving while the pass is still running gets it. Reads never consult it.
Rejected: **refusing the triggering call too** — makes "called on first use" mean "refused on first use", and every operator's first mutation after a restart fails once for no reason they can see. **Queueing concurrent mutations behind the pass** — leaves the contract's `recovery-pending` variant dead, and queues a caller behind a pass that may be resuming a whole composite.
Reversibility: cheap — the ordering is contained in `dispatchMutating`.

### 2026-08-08 — A hand-rolled JSON Schema subset validates tool input/output, not a library
Context: The dispatch pipeline's acceptance criteria ("input failing the declared schema returns `validation`", "a handler returning a value the output schema rejects returns `infrastructure`") need something to actually evaluate a `JsonSchema` against a `JsonValue`. `AGENTS.md`'s "no new dependencies" rule needs a decision-log entry naming the alternatives rejected.
Chosen: `src/contract/json-schema.ts`, a small recursive validator supporting `type` (including nullable via a type array), `properties`, `required`, `additionalProperties`, `items` and `enum` — exactly what every schema through S6 needs, and what a plain-data tool result is likely to keep needing.
Rejected: **A full JSON Schema library (ajv or similar)** — correct and complete, but a new dependency for a need five tools' worth of schemas do not exercise (`$ref`, `oneOf`, string patterns, numeric bounds). Deferred until a real schema needs one of those, at which point the alternatives can be weighed against an actual requirement instead of a hypothetical one. **Zod, matching the prior art's tool schemas** — `blog-mcp` authors tool schemas as Zod objects passed straight to the MCP SDK; this contract fixes `ToolDeclaration.inputSchema`/`outputSchema` as `JsonSchema` (a branded `JsonObject`), and Zod schemas are not JSON objects, so adopting it would mean either widening the contract type or maintaining Zod-to-JSON-Schema translation — more moving parts than the validator this decision ships.
Reversibility: cheap — every schema authored so far is valid JSON Schema and would validate identically against a real library; swapping the implementation later changes nothing at any call site.

### 2026-08-08 — `.config/subzerodev-git.json` is `RepositoryConfig`'s file name and format
Context: `GitOperations.loadRepositoryConfig` (S6) needs a real path to read from. The design fixes that `RepositoryConfig` is read from the working tree on every call with no cache (D3) and that it carries no capability-shaped field (A8), but not a filename or format — U1's scope covers tool schemas, not this. `STRIPPED_FOR_UNATTENDED` (`declarations/types.ts`) already reserves `.config/` as a write-protected prefix for exactly this kind of file, which the prior art's own `.config/blog.json` confirms as the right directory.
Chosen: `.config/subzerodev-git.json`, plain JSON, one key per `RepositoryConfig` field. A missing file is `REPOSITORY_CONFIG_DEFAULTS`, not an error; an unparseable one is `config-unparseable` with findings; a present-but-empty object fills every field from the defaults independently, so a config naming only `baseBranch` still gets default `requiredChecks`/`deployWorkflow`/`branchPrefixes`.
Rejected: **YAML, matching `blog.json`'s sibling `authors.yml`/`tags.yml`** — no YAML dependency exists in this repository yet, and adding one for four scalar/array fields is a dependency this decision would have to justify alone. **A name scoped to the product** (`.config/git-service.json` or similar) — the repository name itself is unsettled (see the "Naming is unsettled" open item above), so tying the config filename to it now would need renaming every existing clone's config file the day naming resolves.
Reversibility: cheap until a real repository ships a config file under this name; expensive after, since renaming it silently reverts every existing declaration to defaults.

### 2026-08-08 — Tool dispatch reaches the HTTP API under `/declarations/:id/tools*`, ahead of U4
Context: S6's own `Touches` line names Surfaces in scope and its acceptance criteria require the pipeline to be "reachable over the HTTP API", but U4 — the full route table — is gated to land at S18, and the gate table (`30-slices.md` § Contract gates) lists U4 as blocking only S18, not S6. This is the same shape of gap S4 hit for `/auth/*`.
Chosen: `GET /declarations/:id/tools` (visible tools for that declaration) and `POST /declarations/:id/tools/:toolName` (dispatch a call), both behind the existing console session (`requireSession`), matching the design's own statement that "every route takes a repository dimension" and "each view calls a repository-scoped API route, which calls the same dispatch pipeline... as the MCP path" (`10-design.md` § Control flow). Checked for a route-table collision against `/declarations`, `/auth/*` and the three pre-U4 paths first, per the 2026-08-04 `/auth/*` decision's own reasoning, which this one follows directly.
Rejected: **Wait for U4** — leaves S6's own "reachable over the HTTP API" acceptance criterion untestable at the HTTP layer, exactly the reasoning the `/auth/*` decision already rejected for the same shape of gap. **A flat `/tools/:toolName` with the declaration id in the body** — works, but contradicts the design's stated "repository dimension is in the route" rule and would need renaming once U4 arrives, where the nested form likely does not.
Reversibility: cheap — a route to rename or fold into U4's table later, none of it load-bearing outside this slice's own tests.

### 2026-08-08 — An authenticated operator console session dispatches tools with the full contract capability set, pending Authorization (S13)
Context: `Session.grant` (Layer 4, `SessionGrant`) is meant to be computed by `Authorization` from an OAuth grant's scopes intersected with the actor profile — a module S6 does not touch and S13 has not built yet. Something has to populate `Session` for the interim `/declarations/:id/tools*` routes today. `declaration-routes.ts` already set this precedent for `declaration.manage`: "Nothing distinguishes that from 'has a valid operator session' yet."
Chosen: The operator console session's `grant` is the registry's whole `contractCapabilitySet` — i.e., layer 4 contributes no narrowing of its own for an authenticated operator, and `effectiveGrant`'s remaining three layers (contract, ceiling, declaration grant) do all the real work. `frozenAtEpoch` is stamped fresh per request rather than persisted, since nothing yet holds a session across calls to freeze.
Rejected: **Leave `Session.grant` empty until Authorization exists** — makes every tool invisible to the operator console, which the acceptance criteria ("reachable over the HTTP API") rules out as a way to ship this slice. **Invent a narrower interim scope model** — extending `declaration-routes.ts`'s precedent is cheaper and the two surfaces would otherwise disagree about what an authenticated operator session can reach.
Reversibility: cheap — S13 replaces this with a real per-grant `SessionGrant` computed from actual scopes; nothing downstream depends on today's session being maximal, since `effectiveGrant`'s other three layers already do the narrowing that matters.

### 2026-08-04 — Kit catch-up from `ed870be` to `8d4ffdb`
Context: This repository was installed from kit `ed870be` and predates `.claude/kit.json`, so the installed commit had to be recovered by comparing its eight command files against the kit's history — all eight matched `ed870be` byte for byte, as did the four that had since diverged upstream. Fifteen kit commits had accumulated.
Chosen: Take the whole catch-up. Seven commands arrive (`/track`, `/verify`, `/pr`, `/resolve`, `/make-human-docs`, `/refine`, `/kit-help`), four are overwritten with no local edits to lose, and `AGENTS.md` gains session boundaries, the model-work tiers, and the `Tracking work` section. `.claude/kit.json` now records the commit so the next upgrade is a `git log` rather than a file-hashing exercise.
Rejected: **Take only the new commands and skip the `AGENTS.md` sections** — smaller diff, but `/track`, `/pr` and `/resolve` all cite rules that would then not exist here; a command referring to a section its own contract lacks is worse than not installing it. **Re-derive the installed commit from dates** — rejected as guesswork when the file comparison is exact.
Reversibility: cheap

### 2026-08-04 — Local rules kept where the kit states the same rule differently
Context: This repository's `AGENTS.md` had already been written past `ed870be` in three places — a four-row model table with named families, a bullet-list command routing, and a `Red-team stopping rule` section with eight rules the kit does not have. The kit's versions of the first two are tables covering the same ground.
Chosen: Keep all three as written. New commands were added as bullets to the existing routing list rather than converting it to the kit's table, and the kit's terser budget-discipline list was dropped in favour of the local one, which is a superset. `Session boundaries` carries one sentence saying the red-team stopping rule is a different kind of boundary and both apply.
Rejected: **Adopt the kit's tables** — consistent with the sibling repositories; rejected because the installer's rule is that the target's wording wins where both state a rule, and converting prose to a table is a reformat this upgrade has no business making. **Keep both** — two copies of a rule is a promise they will diverge.
Reversibility: cheap

### 2026-08-04 — Open: criterion ids are cited by the tests but defined nowhere
Context: The kit's `/track` compares criterion ids (`S3.1`) rather than prose, so a reworded criterion does not read as drift. `design/30-slices.md` states acceptance criteria as plain bullets across all 22 slices and contains **no `S<n>.<m>` token at all** — established by search, not by reading. The test suite nonetheless names them: `S3.4 — the authenticated health report shows an AuditChainBreak`, `S4.7`, `S4.8`. Those ids were derived positionally by whoever wrote the tests, so the mapping from a test to the criterion it proves exists in no artifact. Reordering a slice's bullets silently re-points every test name citing it, and nothing fails.
Chosen: Install `/track` and record this rather than resolving it here. Drift reported against S1–S22 is unreliable until it is decided, and is checked by hand.
Rejected: **Number all 22 slices' criteria now** — makes `/track` work as designed and gives the existing test names something real to refer to, but rewrites a ratified design document as a side effect of a tooling install, which is not this change's to make. **Number only S1–S5, which are merged and whose tests already cite ids** — smaller, but leaves the document internally inconsistent and still edits ratified content. **Say nothing** — leaves `/track`'s first run producing drift reports nobody can trust, and leaves the test-name gap undiscovered until a slice is reordered.
Reversibility: cheap either way; deciding it is the point, and it needs a `/slices` session, not an install.

### 2026-08-04 — `CREDENTIAL_MOUNT_ROOT` is a second, separate mount, alongside `VOLUME_ROOT`
Context: S4 needs somewhere to read the TOTP sealing key from that is not the data volume — the contract already requires this (`operator_credential.totp_secret_sealed`'s note: "its key is a file in the credential mount, never on the data volume"), and the design's own credential-resolution section describes "a mounted secrets directory" for `CredentialRef` lookups (S9), but neither names how a deployment tells the service where that mount is. `VOLUME_ROOT` already exists as the equivalent seam for the data volume.
Chosen: A second environment variable, `CREDENTIAL_MOUNT_ROOT`, read in `server.ts` alongside `VOLUME_ROOT` and defaulted the same way (a sibling directory under the repo root when unset, for local runs). `OperatorIdentity` takes `credentialMountRoot` as a constructor dependency and reads `_totp-sealing-key` from it. S9's `CredentialResolver` will read `CredentialRef`-named files from the same directory when it lands — one mount, one env var, both consumers.
Rejected: **Fold the sealing key into `VOLUME_ROOT`** — simplest, and it is exactly the arrangement invariant S5 and the TOTP-sealing decision already ruled out: the key and the secret it opens would share every pre-migration backup. **A hardcoded path with no env var** — fewer moving parts, and it does not survive a real deployment where the mount point is the operator's choice, unlike the repo-relative default that only makes sense for local runs.
Reversibility: cheap — an env var rename before any deployment exists; a deployment-visible break afterwards.

### 2026-08-04 — `OperatorIdentity` opens a connection per call rather than holding one behind a `close()`
Context: Every method needs the structured store (`operator_credential`, `operator_recovery_code`, `operator_session`), and `Audit` — the only precedent for an L1 module opening its own `DatabaseSync` alongside `StructuredStore`'s own — holds one connection for its lifetime and releases it through a `close()` method the contract fixes on `Audit`. `20-contract.md`'s `OperatorIdentity` interface (§ L4 — operator identity) has no `close()`. Adding one would be signature drift on a slice's say-so, which `/slice`'s own rules forbid — "no signature drift... if you need one, stop and ask for a contract amendment."
Chosen: Every method opens a fresh `DatabaseSync` against `store.sqlite`, does its work, and closes it before returning (`withDb` in `operator-identity.ts`). Login, enrolment and session touches are operator-driven, not a hot path, so the per-call open cost is immaterial, and no handle ever outlives a single call for a test runner — or a Windows host, which refuses to unlink a file with an open handle — to trip over. Whichever slice gives `OperatorIdentity` a `close()` (a contract amendment, not an implementation detail) can switch to a held connection then without this decision blocking it.
Rejected: **Hold a connection for the module's lifetime, mirroring `Audit`** — matches precedent, and it needs a `close()` the contract does not have; inventing one silently is exactly the drift `/slice` is written to catch. **Route through `StructuredStore.transaction`** — the contract fixes `StoreTransaction` as `{ id: string }` with no query surface, so this does not give a caller anything to run SQL against; whatever eventually fills that gap is a separate contract question, not S4's to answer by fiat.
Reversibility: cheap — an internal implementation swap behind the same public interface, once a `close()` signature exists to swap it into.

### 2026-08-04 — Console session routes land under `/auth/*`, ahead of U4
Context: S4's `Touches` line names "console session, cookie, CSRF, enrolment and login routes" as in scope, but U4 — the full HTTP API route table — is gated to land at S18, and the gate table (`30-slices.md` § Contract gates) lists U4 as blocking only S18, not S4. Enrolment and login need *some* path to answer requests on now.
Chosen: `POST /auth/enrol`, `POST /auth/login`, `POST /auth/login/recovery-code`, `POST /auth/login/break-glass`, `GET /auth/session`, `POST /auth/logout` — a small, self-contained namespace that does not collide with the three paths the contract already fixes ahead of U4 (`/healthz`, `/version`, `/health`). Chosen now, rather than left unrouted, because an acceptance criterion ("every console route answers 401", CSRF and cookie behaviour) needs real routes to test against, and U4's own note says three early paths "must accept them rather than rename a live endpoint" — the same reasoning extends to whatever U4 finds already shipped here.
Rejected: **Wait for U4 before writing any route** — leaves S4's own acceptance criteria untestable at the HTTP layer, and the module-level `OperatorIdentity` tests alone do not exercise the cookie, CSRF or `401` behaviour the criteria actually name. **Invent the full route table now, folding U4 into this slice** — U4 covers every future repository-mutating route, not just session establishment, and answering it here would be scope creep past what S4 touches.
Reversibility: cheap — six paths to rename or fold into U4's table later, none of them load-bearing outside this slice's own tests.

### 2026-08-04 — The TOTP secret is sealed, not hashed, and its key lives in the credential mount
Context: `/slice S4` halted on it. `operator_credential.totp_secret_hash` is typed `NOT NULL` and named as a hash, but TOTP verification recomputes `HMAC-SHA1(secret, timeStep)` on every login and needs the secret's bytes back. A one-way hash makes the factor enrollable once and unverifiable forever after — which would make `totp-invalid` an unreachable error and S4's "TOTP is never optional" untestable. Not an implementation detail: no code can invert a hash.
Chosen: The column becomes `totp_secret_sealed` and holds AES-256-GCM ciphertext (`node:crypto`, no new dependency). The key is a file in the **credential mount**, never on the data volume. Two rules already in the contract force that placement: invariant S5 forbids a secret value in a persisted row, and credential resolution requires the structured store hold no secret "so the pre-migration backups the rollback path depends on carry none either" — and those backups live on the data volume, so a key stored there would put the sealed secret and its key in one copy. The key's reference name begins with `_`, which `CredentialRef`'s pattern cannot produce, so no declaration can name it by construction rather than by convention. A missing key yields a new `totp-key-unavailable`, deliberately **not** fatal at boot, because break-glass is the recovery path and it needs the service running.
Rejected: **Plaintext in the store, on the grounds that volume access is already total via break-glass** — no key management at all, and it violates S5 outright and puts a live secret into every pre-migration backup. **A key file on the data volume** — simplest to operate, and it defeats the backup property that motivated keeping secrets out of the store in the first place. **A deployment environment variable** — strongest separation, and the design explicitly rejects credentials from the container environment, since definition-of-done item 5 fails outright if they come from there. **Derive the secret from a master key and the subject** — stores nothing, and re-enrolment after a burnt recovery code must change the secret, so a per-enrolment salt has to be stored anyway; same key problem, more moving parts.
Reversibility: expensive once an operator has enrolled — the sealed value cannot be re-read without the key, and re-enrolment is the only migration path.
Consequence: the sealing key is now a **required deployment artifact**. Losing it costs TOTP verification, and the way back in is break-glass, which is already the design's defined path for a lost second factor.

### 2026-08-04 — Migration 0001 is amended, not superseded, because no store exists yet
Context: Sealing the TOTP secret changes `operator_credential`, and migration 0001 is generated from the contract. The earlier decision called 0001 immutable "once released", which reads as a date; the property it actually protects is a store in the field whose `schema_migration` records 0001's checksum and whose retained pre-migration backup restores against exactly that schema.
Chosen: Regenerate 0001. Nothing is deployed, no store exists anywhere, and the contract's own migration story says of existing data "there is none" for the first release — so there is no checksum to contradict and no backup to strand. The earlier entry is amended to say "once any store exists", which is the condition it meant. `check:migration` was verified to fail before regenerating and pass after, so the guard held rather than being worked around.
Rejected: **Write migration 0002** — honours the rule literally, and ships a first release whose schema needs a migration to reach a state no deployed store was ever in, leaving permanent evidence of a decision taken before anything ran.
Reversibility: cheap now, impossible after the first deployment — which is precisely why it is being done now rather than deferred.

### 2026-08-03 — The audit segment files are the trail; `audit_chain_head` is an advisory mirror
Context: Found by `/reconcile` after S3. The implementation read the chain head from `audit_chain_head` and treated it as the source of truth, so a corrupt structured store stopped the audit log entirely — `append` returned `{appended:false}` and `verify` threw. Verified directly. That contradicts S3's own Delivers line ("survives corruption of the structured store"), which is the reason the log is a separate storage kind rather than another table. The design says the head is "mirrored into the structured store"; it never says which side wins, and the implementation guessed wrong.
Chosen: The segment files are authoritative. The head is re-derived from the last parseable record of the highest-numbered segment whenever the mirror is absent or unreadable, and every read of the store from the audit module is best-effort. The mirror keeps two jobs — a fast head read, and detecting a cleanly truncated tail, which leaves no torn line for the parser to catch. Both documents now state the direction explicitly.
Rejected: **Keep the store authoritative and only stop `verify` throwing** — satisfies the contract's no-error-type signature and leaves the trail unwritable while the store is corrupt, so the stated property stays false. **Amend S3 to drop the survival claim** — cheapest, and it discards a property the design chose deliberately and paid for with a separate storage kind. **Mirror into a second file instead of the store** — removes the dependency, and duplicates the trail's own tamper surface for a fast read that re-derivation already provides.
Reversibility: cheap in code; expensive in consequence, since the failure it fixes is invisible until the store is actually corrupt.

### 2026-08-03 — `verify` resumes from a `RetainedAnchor` when a prefix has been pruned
Context: `verify` assumed the chain begins with `previousHash === null`. S17's retention will prune early segments, after which the first surviving record has a non-null `previousHash` — so the first pruning run would have produced a false tamper alert on a trail nobody touched. Invariant S2 already requires a segment's terminal hash to be written as a `RetainedAnchor` before deletion, and `audit_retained_anchor` is already in migration 0001, so the mechanism existed and was simply unread.
Chosen: When the earliest segment on disk is not segment 1, `verify` looks for the anchor of the segment immediately before it and resumes from its terminal hash and sequence. `AuditChainState.retainedAnchors` is populated from the table rather than hardcoded empty. A pruned prefix with **no** anchor is still a break, so the fix cannot be mistaken for a licence to delete segments.
Rejected: **Leave it for S17** — keeps S3 tight, and buries a landmine that surfaces as a spurious tamper alert on the day retention first runs, which is exactly when trust in the signal matters. **Assert loudly instead of resuming** — makes the gap undeniable, and turns a solved problem into a startup failure.
Reversibility: cheap.

### 2026-08-03 — No route handler may take the process down
Context: `createSurfacesServer` invoked its async handler as `void handleRequest(...)`. `createServer` takes a synchronous callback, so a rejection had nowhere to go and became an unhandled rejection — which exits the process. Combined with the bug above, an attacker able to corrupt the structured store could stop the service with an authenticated health check. Verified directly. Introduced while refactoring a `.then/.catch` chain to `async/await`: the `.catch` was dropped and nothing failed, because no test made a handler throw.
Chosen: Catch at the handler boundary and answer `500`, independent of any individual handler's own error handling. The contract now states it as a rule for every surface. A regression test makes a handler throw and asserts both the `500` and that the server still serves afterwards — without the fix that test hangs the whole run, which is the same failure mode it is guarding against.
Rejected: **Rely on the audit fix making the throw unreachable** — true today, and it leaves every future route one unguarded throw from the same crash. **A process-level `unhandledRejection` handler** — catches everything, and converts a specific bug into a swallowed class of them.
Reversibility: cheap.

### 2026-08-03 — `chainState()` is a full `verify()`, and segments are streamed
Context: The contract gives `chainState` and `verify` the same return type and says nothing about cost or freshness. `/health` calls `chainState` on every request, and `verify` walks every segment.
Chosen: `chainState` re-derives from disk exactly as `verify` does, so the health report can never serve a cached state that predates a corruption. Segment reading is streamed line-by-line rather than slurped, so peak memory is constant instead of a function of `auditSegmentBytes` (64 MiB by default). The remaining cost is proportional to trail length, bounded in practice by S17's `auditDays` of 90.
Rejected: **Cache the verified state and invalidate on append** — much cheaper per request, and a corruption arriving between appends would not surface until the next one, which defeats the point of reporting it. **Have `chainState` return only the mirrored head** — cheapest, and it reports a head without verifying anything, so a broken chain would read as healthy.
Reversibility: cheap.

### 2026-08-03 — Audit holds its own connection to the structured store
Context: The audit module needs `audit_chain_head` and `audit_retained_anchor`. `StructuredStore` exposes no query interface — `StoreTransaction` is opaque (`{id: string}`), and four contract signatures that take one are synchronous, which reads as "each module holds its own handle" rather than "the store hands out a cursor".
Chosen: A second `DatabaseSync` handle to the same file, opened lazily and treated as optional throughout. This also falls out of the advisory-mirror decision: a module that must keep working when the store is unreadable cannot depend on another module's successfully-opened handle.
Rejected: **Add a query method to `StructuredStore`** — the tidier dependency, and it invents public contract surface the contract does not have, which `AGENTS.md` forbids without an amendment. **Pass the head in and out through `Lifecycle`** — no new handle, and it puts the chain's integrity in a caller's hands.
Reversibility: cheap.

### 2026-08-03 — Audit segment layout is fixed in the contract
Context: The segment layout is an on-disk format a reimplementation must match to read an existing trail — the same class of fact as U9, which was worth a contract amendment for the same reason. The contract fixed the lease files precisely but said only "one `AuditRecord` JSON per line" about segments.
Chosen: `audit/NNNNNN.jsonl` under the volume root, six zero-padded digits from `000001`, one compact record per line with a trailing newline, and rotation **before** writing a record that would exceed the cap — so a segment only exceeds `auditSegmentBytes` when a single record does. Recorded in the contract's file table beside the lease.
Rejected: **Leave it to the code** — nothing else parses these files today, and "today" is the whole problem with unbackfillable formats. **Rotate after exceeding the cap** — one fewer branch, and it makes the cap advisory rather than a bound.
Reversibility: expensive once a trail exists — every segment path and the trailing-newline convention are baked into files on disk.

### 2026-08-03 — A failed mirror write never fails the append it describes
Context: The file append is the durable record; the `audit_chain_head` update follows it. If the store write fails, the record is already on disk.
Chosen: Swallow the mirror failure. The append is reported as succeeded because it did succeed, and the next `verify` — or the next append's re-derivation — recovers the head from the files.
Rejected: **Fail the append** — keeps the two in lockstep, and would discard a record already written, turning a store problem into a hole in the audit trail. **Roll back the file write** — impossible on an append-only log without violating what append-only means.
Reversibility: cheap.

### 2026-08-03 — `NO_PREDECESSOR_SENTINEL` for a break with no real predecessor
Context: `AuditChainBreak.expectedHash` is a non-nullable `Sha256Hex`, but a break at the very first record has no predecessor hash to expect.
Chosen: The SHA-256 of the empty string, the same well-known constant used for `NO_CONSOLE_FINGERPRINT`. It is a valid `Sha256Hex`, so the brand's invariant holds, and it is recognisable as a sentinel to anyone who looks it up.
Rejected: **Widen `expectedHash` to nullable** — most honest, and it changes a contract type to accommodate one edge case. **An all-zero string** — obviously a placeholder, and not a valid SHA-256, so it would have to bypass the brand's own validator.
Reversibility: cheap.

### 2026-08-03 — U9 is resolved: the audit record's canonical serialisation
Context: `30-slices.md` gates S3 on U9 explicitly, and states the trail is unbackfillable — two implementations that disagree about what the hash covers make every chain unverifiable across an upgrade, permanently, the same class of consequence as U8. `/slice S3` halted on it rather than inventing a serialisation silently.
Chosen: `hash = SHA256_hex(canonical(record))`, where `record` is the full flattened `AuditRecord` — `AuditRecordBase` merged with whichever `AuditRecordBody` variant applies — with only its own `hash` field omitted; `sequence` and `previousHash` are included like every other field. `canonical()` is deep key-sorted JSON, array order preserved, reusing the compiler's registry-fingerprint canonicalisation rather than inventing a second one. The genesis record (`previousHash: null`) hashes the same way, with no special case. File storage is unconstrained by this: each line is plain `JSON.stringify(record)`, and `verify` re-derives the canonical form from the parsed object before re-hashing.
Rejected: **Hash `AuditRecordBase` and each `AuditRecordBody` variant separately** — the type is a flat intersection at the value level, so splitting it back into two hash inputs is a seam with no benefit. **Treat `previousHash` as a separate concatenation rather than an ordinary hashed field** — near-identical in effect, and it's an extra rule to get right on reimplementation for no detection gain, since it's already a field of the record. **A binary or CBOR canonical form** — deterministic and smaller, and it would be a new dependency and a second serialisation format in a codebase that otherwise has exactly one.
Reversibility: expensive once any record is appended in production — every retained segment's hashes are computed against this rule.

### 2026-08-03 — The instance-lease handle is held from module scope, because GC releasing it is silent dual ownership
Context: Found while implementing S2, by a test that spawns a real holder process and probes it from outside. The first implementation kept the open lock handle reachable only through the object `acquire` returned. Every short test passed — the process exits before any collection — but a holder that reached the event loop and idled lost the lock within a fifth of a second, while alive, healthy, and still reporting itself ready. A separate process was then granted the same volume. The design's stale-lock reasoning covers process *death* and correctly concludes the kernel cleans up; it does not cover the handle being finalised under a living process, which produces the same dual ownership with no kill, no log line and a self-test that passed minutes earlier.
Chosen: Open lock handles are held in a module-scoped set for the process's lifetime, removed only on explicit release. The lifetime of the OS lock is tied to the lifetime of the process by construction rather than by reachability. `10-design.md` boot step 1 now names the failure, so it cannot be reintroduced by someone reimplementing the lease from the design alone.
Rejected: **Rely on the returned guard keeping the handle alive** — the natural reading, and what was written first; it makes a correctness-critical OS resource depend on an optimisation detail nobody controls, and the bug it produces is invisible to any test whose process exits promptly. **A keep-alive timer or periodic re-acquire** — would paper over collection without preventing it, and turns a structural guarantee into a race. **A finaliser that re-acquires** — re-acquisition after release is exactly the window a second instance uses.
Reversibility: cheap in code, expensive in consequence — reverting reintroduces a failure that testing did not catch the first time.

### 2026-08-03 — SQLite is both the structured store and the advisory-lock primitive; no new dependency
Context: S2 needs a transactional store and an exclusive advisory OS lock that the kernel releases on death. Node ships no `flock` binding, and `AGENTS.md` requires a decision-log entry naming rejected alternatives before any new dependency.
Chosen: `node:sqlite`, a runtime builtin, for both. The store is an ordinary database; the lease lock is a `BEGIN EXCLUSIVE` transaction held open on a dedicated file that exists only to be locked, which is a real `fcntl`/`LockFileEx` advisory lock. Both properties the design depends on were verified directly against real processes before anything was built on them: a second process is refused while the holder lives, and the lock is released by the kernel on `SIGKILL`.
Rejected: **`better-sqlite3`** — the usual choice and faster, and it is a native dependency needing a compiler in the image for a workload that is not throughput-bound. **A lock file created with `wx`** — no dependency, and it leaves a stale file after an unclean kill, which is precisely the case the brief demands be handled. **A native `flock` binding** — the most literal reading of "advisory OS lock", for one syscall, at the cost of a compiled dependency.
Reversibility: expensive — the schema, the migration story and the lease mechanism all sit on it.

### 2026-08-03 — The lease is two files: one carries the lock, one carries the contents
Context: The design said "open the lease file and take the exclusive advisory OS lock", implying one file. Without a `flock` binding the lock has to be carried by something the platform will lock, and that cannot also be a file being rewritten as JSON.
Chosen: `lease.lock` holds the advisory lock and is never read; `lease.json` holds `InstanceLease` and is written while the lock is held. A reader that finds the JSON has learned who *claims* the volume; only the lock decides who holds it. Both documents are amended to describe the split.
Rejected: **Lock the JSON file itself** — one file and matches the original wording, and it requires a native binding or locking a file that is concurrently rewritten. **Put the holder's identity inside the lock database** — also one file, and it makes reading "who holds this?" require opening a database that is deliberately locked.
Reversibility: cheap — the split is internal to the lease module.

### 2026-08-03 — Migration 0001 is generated from the contract, and immutable once released
Context: The contract's § Persisted schemas already states the full schema. Retyping it into a migration invites a typo that no test would catch, since the tests would be written against the typo.
Chosen: `scripts/generate-migration-0001.ts` transcribes the contract's SQL blocks mechanically, and `npm run check:migration` fails the build if the committed migration and the contract disagree. The generator is **not** part of `npm run build`: **once any store exists**, migration 0001 is immutable, because its checksum is recorded in `schema_migration` and a retained pre-migration copy is restored against exactly that schema. A contract amendment after that point needs migration 0002, written by hand. *(Amended 2026-08-04: this said "once released", which read as a date rather than a condition. The property it protects is a store in the field with a recorded checksum and a backup to restore against — where there is none, regenerating 0001 breaks nothing. See "Migration 0001 is amended, not superseded" below.)* The drift check was verified in both directions — exit 1 against a hand-edited migration, exit 0 when matching.
Rejected: **Hand-write the migration** — normal practice, and it puts a silent transcription error between the contract and the database. **Regenerate on every build** — keeps them in step automatically, and would silently rewrite a released migration when the contract changes, breaking every retained backup's restore path.
Reversibility: cheap for the generator, expensive for the immutability rule once a store exists in the field.

### 2026-08-03 — Boot verifies the registry artifact by raw-byte hash, not by recompiling its fingerprint
Context: Boot step 2 must refuse to start when the registry does not match what was built. The obvious implementation recomputes the compiler's fingerprint and compares — but invariant B8 keeps the compiler out of the runtime image entirely, so the runtime cannot recompute anything.
Chosen: The build emits `registry.json` alongside `registry.json.sha256`, and boot compares a SHA-256 of the artifact's raw bytes. A byte-for-byte tamper is exactly as detectable this way, and the artifact's own semantic `fingerprint` field travels through unmodified for the version route to report. `scripts/check-no-compiler-in-runtime.ts` enforces B8 against the real module graph, and was verified to fail when the compiler is imported.
Rejected: **Recompile the fingerprint at boot** — the strongest check, and it violates B8 and puts the whole compiler in the deployed image. **Trust the artifact** — nothing to build, and it forfeits definition-of-done item 1.
Reversibility: cheap.

### 2026-08-03 — `no-executor` and `multiple-executors` are decided within the declaration array alone
Context: The contract named both variants without saying what triggers them. `compile` receives only the declarations, and B1 forbids L0 from importing the layer that implements a target, so the compiler cannot know what is actually implemented.
Chosen: `no-executor` is an `ExecutionTarget` naming an empty identifier — nothing could ever execute it. `multiple-executors` is two or more declarations claiming the identical target. A target that is well-formed but unimplemented is boot's problem, and boot already owns `executor-missing`. The contract now states this.
Rejected: **Give `compile` a second parameter listing implemented targets** — makes `no-executor` mean what it sounds like, and either breaks B1 or pushes build wiring into the contract's signature. **Leave both unreachable** — honest about the closed world, and ships two error variants that definition-of-done item 2 counts but nothing can ever produce.
Reversibility: cheap.

### 2026-08-03 — Every `CompilerError` is `validation`, not `infrastructure`
Context: The first implementation stamped every compiler error `infrastructure`. Raised by an automated reviewer on PR #3.
Chosen: `validation` for all eight. A rejected declaration set is caller input failing the contract, which is the envelope's own definition of `validation`. `infrastructure` would make `isError` true for all eight, telling a consumer the service was broken when the declarations were.
Rejected: **Keep `infrastructure`** — a build failure is fatal either way, and it corrupts the one rule the envelope exists to express.
Reversibility: cheap.

### 2026-08-03 — The contract fingerprint is invariant to the order of set-like fields
Context: Raised by an automated reviewer on PR #3. `capabilities` and `scopes` are sets in every sense but their TypeScript type, so authoring the same two capabilities in a different order changed the fingerprint and would have failed a boot that should have passed.
Chosen: Both are sorted before hashing, in a projection used only for the fingerprint; the emitted entries keep the author's original order, which is a readability choice rather than a content one. Array order is preserved everywhere else, and entry order is normalised by tool name.
Rejected: **Sort every array during canonicalisation** — one rule, no special cases, and it would silently make a genuinely ordered field order-insensitive. **Change the types to `Set`** — expresses it properly, and changes a contract type for a hashing concern.
Reversibility: cheap, but it changes every fingerprint, so it is cheap only before a deployment exists.

### 2026-08-03 — Node's native TypeScript execution and `node:test`; no bundler, no test framework
Context: The contract fixes TypeScript on Node with ESM. Nothing else about tooling was decided, and `AGENTS.md` requires a decision entry for any new dependency.
Chosen: Run `.ts` directly on Node's built-in type stripping, test with `node:test`, type-check with `tsc --noEmit`. The only dev dependencies are `typescript` and `@types/node`; the runtime has none.
Rejected: **Vitest or Jest** — better watch mode and richer assertions, for a dependency tree larger than the service. **esbuild or tsx** — faster startup, and a build step between source and what runs, which is exactly what makes a fingerprint harder to trust.
Reversibility: cheap.

### 2026-08-03 — The version route's bearer check is a placeholder until S13
Context: S1 needed an authenticated route to satisfy "the version route answers 401 without a credential", but the L4 authorization module is S13.
Chosen: A shared-secret bearer token from `OPERATOR_API_TOKEN`, compared in constant time over SHA-256 digests so the credential's length does not affect control flow. The server refuses to start without it. It proves the route is authenticated; it is not the OAuth surface and does not pretend to be.
Rejected: **Leave the route unauthenticated until S13** — less pretence, and it would ship a route serving fingerprints in violation of E8. **Build part of S13 now** — no placeholder, and it starts the authorization module without the store, grants or clients it depends on.
Reversibility: cheap — it is one function behind the surfaces module.

### 2026-08-03 — `consoleFingerprint` is the SHA-256 of the empty string until S19
Context: `BootReport` and `VersionReport` both carry a console asset fingerprint, and the console does not exist until S19.
Chosen: The SHA-256 of the empty string, named `NO_CONSOLE_FINGERPRINT`. It is a well-known constant that reads as a placeholder to anyone who looks it up, rather than a plausible-looking hash that would be mistaken for a real manifest.
Rejected: **A zero or all-`f` string** — obviously fake, and not a valid SHA-256, so it would have to bypass the brand's own validator. **Make the field nullable** — most honest, and it changes a contract type to accommodate a temporary absence.
Reversibility: cheap.

### 2026-08-03 — The liveness probe is split from the health report; E8 is about data, not routes
Context: `/slices` found contract invariant E8 ("no HTTP route is unauthenticated at any point in the lifecycle") contradicting `10-design.md`, which has definition-of-done item 15's companion check polling `/healthz` unauthenticated until the commit SHA is stable. Presented as two defensible readings — exempt the health route, or authenticate the check. Both are wrong, and the framing hid the actual defect: `HealthReport` had fused two different things onto one payload. The design's sentence was written inside the provisioning section arguing about enrolment and never considered `/healthz`; the contract generalised it to every route; and the contract's own `HealthReport` then put `failingCredentialRefs`, `auditChain`, `volume` and `parkedOperations` on the endpoint the design polls unauthenticated. On a publicly reachable origin that is an inventory of declaration ids and credential reference names, plus whether audit tampering was detected and how close the volume is to full.
Chosen: Split the payload. `/healthz` serves `LivenessReport` — `ready` and `commitSha`, nothing else — and is the single unauthenticated route in the service. The operator health report and the version report, fingerprints included, move to authenticated console routes. E8 is restated as a rule about **data** rather than about routes: no route exposing repository, credential, audit, volume or operator state is unauthenticated, enrolment included. The design's sentence is amended to match, since the design outranks the contract and it was the document making the over-broad claim in the first place. Item 15 is unaffected — it polls only the commit SHA, and reaches the catalogue through the authenticated `tools/list` it already runs. S1 carries a test asserting the serialised probe body has exactly two keys, so operator data cannot accrete back onto it.
Rejected: **Exempt the health and version routes as written** — the smallest edit, and it leaves credential reference names and chain-break state public on a publicly reachable origin, which is the opposite of what E8 exists to prevent. **Authenticate the companion check's poll and keep E8 unqualified** — the most literal reading, and it gives the reverse proxy no liveness signal it can use, so either the proxy gets a credential or readiness stops being observable from outside. **A second internal listener for the probe** — the conventional answer, honours E8 with no payload change, and adds a listener, a port and a deployment concern to solve a problem that splitting one type solves without new mechanism.
Reversibility: cheap now; expensive once anything external polls the endpoint and depends on its shape.

### 2026-08-03 — U1 is answered per slice, not up front; the riskiest two bets are slices 1 and 2
Context: `/slices` had to sequence work against a contract with nine Unresolved items, one of which — the registry tool inventory — looks like a single blocking amendment covering roughly twenty-nine generic tools plus the blog consumer's sixteen. Fixing it wholesale before slicing would put the largest undecided piece of the project ahead of every proof that the runtime works at all, and would fix schemas for tools whose handlers are eleven slices away.
Chosen: U1 is amended incrementally — each slice writes into `20-contract.md` only the tools it ships, as its first acceptance criterion, so no slice introduces a signature the contract lacks and no schema is fixed long before the code that has to satisfy it. The two cross-cutting serialisations are the opposite and are fixed whole, each in the slice that first writes bytes in that format: U9 in S3 before the first audit line, U8 in S7 before the first journal entry, because both are unbackfillable and disagreement across an upgrade breaks chain verification and recovery classification respectively. Ordering puts the contract-first spine at S1 and the volume's advisory-lock behaviour at S2, ahead of everything else: the first is what deliverable 1 rests on and is unimplemented anywhere, and the second is a property of a Linux-container-on-Windows filesystem that this code cannot control and that definition-of-done item 9 assumes.
Rejected: **Resolve U1 in full before slicing** — `/slices` would then size against real declarations rather than placeholders, and it front-loads the project's largest undecided design work ahead of any evidence the runtime holds together, while fixing schemas for handlers not written for months. **Fix U8 and U9 per slice like U1** — consistent and simpler to state, and it is wrong for the same reason U1 is right: a tool schema affects one handler, whereas a serialisation affects every record ever written and cannot be changed once data exists. **Order by layer, bottom-up** — the obvious reading of a six-layer design, and it produces slices that cannot be run, which is what the vertical rule exists to prevent.
Reversibility: cheap for the ordering, expensive for the U8 and U9 placement once either format has written bytes.

> The four entries below were produced by `/contract` on 2026-08-03. Each records something
> `20-contract.md` fixes that `10-design.md` did not imply, per the rule that anything the contract
> adds gets a decision entry. Everything else in that document is derived rather than decided.

### 2026-08-03 — The contract is TypeScript, with branded nominal types and a typed failure carrier
Context: `/contract` must be written in the project's actual language, and no code exists yet. The brief pins the MCP TypeScript SDK v2 and the prior art is TypeScript throughout, so the language was determined; the two conventions inside it were not. A contract full of bare `string` fields would let a raw value reach `DeclarationId`, `CredentialRef` or `RepoRelativePath` without ever meeting the regex that is the whole point of those types, and the design says nothing about how a module below L2 signals failure — L2 returns `ToolResult` and the rest was silent.
Chosen: TypeScript on Node with ESM. Every constrained string is a branded type with a constructor that is the only way to make one, so the invariant lives at the boundary rather than in a convention. Everything outside L2 returns `Outcome<T, E>` with an enumerated `E`; nothing throws as control flow and no function returns a bare `Error` or a string. `null` means absent for anything persisted or crossing a boundary, and optional members appear only in `ToolResult`, whose shape the design fixes verbatim.
Rejected: **Plain `string` aliases with the regex checked at the edges** — no ceremony, and it makes every downstream function trust that someone upstream remembered. **Exceptions for module failures** — idiomatic, and it puts the retryability and envelope-kind decision at each `catch` rather than in one enumerated table, which is exactly what "no bare exceptions, no string errors" rules out. **`ToolResult` everywhere, including L1** — one carrier instead of two, and it forces `precondition` and `authorization` — envelope kinds that are about a caller's request — onto modules like locks and the store that have no caller to describe.
Reversibility: cheap for the brands, expensive for the carrier once every module has a signature.

### 2026-08-03 — The structured store's schema is fixed in the contract, with design rules as constraints
Context: The design names what the store holds and who prunes it, but no table, key or index. Two implementers reading the same prose would key `clone` differently — by `declarationId` or by the pair — and the answer is load-bearing: the directory is deliberately shared across generations while journal entries are deliberately not.
Chosen: Sixteen tables, keys and indexes fixed in `20-contract.md`, with the design's rules written as constraints wherever SQLite can carry them. `declaration` is keyed `(id, generation)` with a partial unique index enforcing at most one active generation per id; `clone` is keyed by `declaration_id` alone; `journal_unsettled` is a partial index on the pair, so "an entry from a previous era never matches" is a property of the query rather than of a filter someone remembered; `journal_by_job` is unique so boot's lookup cannot find two; `credential_failure_mark` has a composite primary key, which is the schema-level statement that a failing credential is marked per declaration and never reference-wide; `operator_credential` is a singleton by `CHECK`, which is what makes "one operator identity, no accounts table" enforceable. Migration story stated once: forward-only, numbered, pre-migration copy first, `0001` creates everything against an empty store.
Rejected: **Leave the schema to the implementing slice** — the smallest contract, and it puts the `clone` keying decision and the unsettled-entry selection in the hands of whoever writes the first migration, with no reviewer looking at the two together. **Model the rules in application code only** — portable across stores, and a constraint that lives only in code is one an untested path can violate silently.
Reversibility: expensive once data exists, which is why it is fixed before any is written.

### 2026-08-03 — `ToolExecutionClass` is one three-valued annotation; the host adapter returns `Outcome`
Context: Two shapes the design implies without naming. The concurrency section distinguishes three behaviours a tool can have — mutating takes the global lock and holds materialisation throughout, reads take neither, monitoring waits are lock-free and capped at 1800 s — and the pipeline has to know which before dispatching. Separately, the host adapter is described as "a host-shaped interface a second implementation could satisfy" while everything else at L2 returns `ToolResult`.
Chosen: `ToolExecutionClass` is `'read' | 'mutating' | 'monitoring-wait'`, one field the pipeline switches on. The host adapter returns `Outcome<T, HostError>` and the git operations and composites above it map to the envelope, so the classification rule that turns a rate limit into `upstream` rather than `precondition` lives in one place instead of at each call site.
Rejected: **Three independent booleans on `ToolAnnotations`** — additive and familiar, and it admits `mutating && readOnly`, which is a state the compiler would then need a rule to reject. **The host adapter returns `ToolResult`** — consistent with its L2 neighbours, and it makes a second host implementation responsible for the envelope's generating rule, which is the one thing the interface exists to keep out of it.
Reversibility: cheap.

### 2026-08-03 — `AuditRecord` is a discriminated union over the seven events the design names
Context: The design says an audit line carries "timestamp, `operationId`, `declarationId`, `generation`, `tool`, `actorRef`, `context`, result kind and changed paths" — and then requires lines for six things that do not fit it: a `git.raw` intent line carrying an argument vector and no result, its outcome line, a capability rejection with no handler and no changed paths, one line per content-drop file, a recovery-code or break-glass use with no declaration, and a lease takeover naming the previous holder. One flat record would make most fields nullable and leave the reader guessing which combination means what.
Chosen: `AuditRecordBase` carries the common fields and the chain fields; a `form` discriminator selects one of seven bodies. The trail is append-only and unbackfillable by design, so the enumeration has to be right before the first line is written — the same argument the design makes for `context` existing at all.
Rejected: **One flat record with everything nullable** — no union to maintain, and it makes "which fields are meaningful here" a fact the reader reconstructs per line. **A separate log per form** — each shape stays tight, and it multiplies the hash chain, which the design already rejected for exactly that reason.
Reversibility: expensive after lines exist, since nothing can rewrite a chained trail.

> The block below was produced by triaging a fourth `/redteam` pass on 2026-08-03, run against
> the design as repaired by the first three. Twenty-nine findings, reviewed one at a time with a
> recommendation each. Twenty-seven took the recommendation; two took a stricter alternative and
> are marked as such. Newest first.

### 2026-08-03 — Fifth redteam pass: twenty-one findings, all resolved
Context: A fifth adversarial pass, on a different model, scoped at the fourth pass's own 750-line repair rather than at the document as a whole. Twenty-one findings: two blocking, ten structural, nine local. Six concerned the content-drop watcher and are answered by the entry below; the other fifteen are here.
Chosen: Resolve all of them. Both blocking findings were defects the fourth pass introduced while fixing something else, which is the same self-blindness the third pass documented and the reason this pass was scoped the way it was. **The adoption refusal and `clone.remove` shared one predicate**, so an orphan holding unpushed work was refused adoption *and* refused removal, with grants already revoked — a dead end created by one fix whose remedy was the other fix. **The http adapter's consumer was given a failure set it cannot produce**, by conflating verification of a managed repository's published URL with definition-of-done item 15's verification of this service's own deployment; the four classifications belong to the latter, which was left with no owner at all.
Rejected: **Treating the two blocking findings as watcher fallout and deferring them** — both were reported against sections the watcher does not touch, and both would have reached `/contract` as schema-level contradictions. **Cutting the watcher rather than fixing it** — offered once the six watcher findings landed, and declined; see below.
Consequence: The cross-cutting observation the reviewer made is the one worth keeping: five of its findings were instances of a single pattern — a mechanism was added and an enumeration that should have gained a row did not. The notifier gained callers but no dependency edge, the lattice gained instance-scoped capabilities but no scoping rule, the capability table never gained push, the retention pass gained owners it does not drive, and the orphaning table never gained the drop directory. That pattern is now worth checking for directly rather than rediscovering.
Reversibility: mixed. Two schema additions (`context` on audit and journal entries, `scheduledJobId` replacing `ScheduledJob.operationId`) are expensive after data exists; the rest are cheap.

### 2026-08-03 — Capabilities are typed declaration-scoped or instance-scoped; `git.remote.write` exists
Context: Two gaps in the same table, found together. The lattice states the effective set is "the intersection of all four" layers, one of which is the declaration grant — but `declaration.manage`, `auth.manage`, `audit.read` and `attention.resolve` are not operations on a declaration, so read strictly a declaration could put itself permanently beyond management by omitting `declaration.manage` from its own grant. Separately, the git-operations module owns push while no capability named push, fetch or base-sync at all; the prior art keeps a distinct `remote` flag precisely so a profile can hold local write without remote reach.
Chosen: Capabilities carry a scope. Declaration-scoped ones intersect all four layers; instance-scoped ones intersect layers 1, 2 and 4 and take their target as a parameter. And `git.remote.write` joins the vocabulary as a git-level capability, so a `generic` declaration can hold it — local git works against any host, and only pull requests and checks are GitHub-only.
Rejected: **Every declaration grant implicitly contains the four operator capabilities** — one sentence, no new concept, and it fills the field with entries that mean nothing while weakening the "most consequential field in a declaration" framing `git.raw` rests on. **Operator sessions skip layer 3 entirely** — neat, and a declaration grant could then never narrow the operator, `git.raw` included. **Fold push into `git.local.write`** — one fewer capability, and it hands push to every profile that can commit, including the unattended ones. **Fold push into `host.pr.write`** — leaves a `generic` declaration unable to push at all.
Reversibility: expensive after grants exist — a capability split is a migration, which is why it was worth catching before `/contract`.

### 2026-08-03 — The notifier moves to L1; lifecycle becomes a checked module
Context: Two boundary findings with the same shape. The notifier sat at L2 and had to fire from the dispatch pipeline at L4, which may not import L2, and from boot recovery at L1, which sits below it — neither declared it. And the composition root had accreted the boot sequence, the maintenance-pass order and the snapshot cadence on top of its wiring, while remaining the one path exempt from the dependency-direction check; the design had already rejected widening that exemption "from a file into a subsystem" and had then done it by accretion.
Chosen: The notifier is L1 — it holds no git or host knowledge, takes a terminal state and a reason as values, and depends only on the store and the clock, which is the test that places audit and journal there. Both callers then point downward with no injection, and the outbox-row-in-the-settle-transaction rule becomes an intra-L1 write. A separate lifecycle module at L1 owns the boot sequence, the retention order and the snapshot cadence, receives its collaborators by injection, and is checked like everything else; the composition root goes back to registration and injection only.
Rejected: **Inject the notifier, as the pipeline is injected into the scheduler** — consistent with a mechanism already used three times, and a fourth wiring job for a module with no domain knowledge to justify staying at L2. **Split enqueue from delivery across layers** — satisfies the same-transaction rule cleanly and gives "who notifies" two answers. **Widen the exemption and say so** — zero restructuring, and it leaves ordering decisions with failure modes in the one place no check looks.
Reversibility: cheap now.

### 2026-08-03 — Recovery resumes as an ordinary locked operation, ahead of its trigger
Context: A resume step is a domain mutation and no lock was stated for it. Nested inside a triggering caller's operation it would re-enter a promise-chain mutex that is not reentrant; outside one it would be a second repository mutation in flight, breaking the invariant that a crash leaves exactly one half-done operation. Boot's targeted job recovery compounded it: a composite's resume can touch the host, which would put host reachability and a live credential on the boot path — the exact cost for which probing the host during recovery was rejected.
Chosen: Recovery is a caller like the scheduler and the watcher. A resume dispatches through the pipeline and takes the global mutation lock for itself; recovery-on-first-use completes before the triggering call acquires anything, never within it. Boot's step classifies from the journal alone and runs no resume steps, leaving them to the lazy pass. The lock protocol is now five rules rather than four.
Rejected: **Forbid resume steps from touching the host** — removes the boot question entirely, and weakens recovery for composites, which span local and host steps by definition. **Hold the global mutex across the whole recovery pass** — nothing to interleave, and it serialises recovery against all traffic, which is what lazy recovery exists to avoid.
Reversibility: cheap now, expensive once recovery and dispatch each encode an answer.

### 2026-08-03 — The provisioning file carries a secret, and readiness passes without an operator
Context: First provisioning, added hours earlier, contradicted itself: readiness was said not to pass while no operator exists, *and* the file was said to arm a login — but behind the reverse proxy the brief mandates, failed readiness is exactly what withholds traffic from that login. It also never said what the armed login checks, so presence of the file alone could open enrolment on a publicly reachable origin.
Chosen: The file carries a secret the enrolment route demands, so its presence authorises nothing and there is no race. Readiness passes, because it reports whether the service can serve rather than whether an operator exists; the service comes up, answers `401` everywhere except enrolment, and says it is waiting to be provisioned.
Rejected: **Out-of-band enrolment through a CLI subcommand, with no HTTP route at all** — the strongest reading of "no HTTP route is ever unauthenticated", and it requires container exec while the design treats the console as the only operator surface. **Presence of the file is the authorisation** — nothing to manage, and it is an open enrolment window for as long as it lasts.
Consequence: The claim "no HTTP route is ever unauthenticated" now holds literally, enrolment included, which is what the secret buys.
Reversibility: cheap.

### 2026-08-03 — Orphaned declarations stay operable; the dead end between refusal and remedy
Context: The fourth pass added an adoption refusal for unclean orphaned clones and, as its remedy, `clone.remove`. Both use the safe-to-evict predicate, so an orphan holding an unpushed branch was refused adoption *and* refused removal, its override covering only corrupt trees. Orphaning had already revoked every grant naming the resource, so no MCP route existed either. The remedy refused in exactly the cases the refusal fired.
Chosen: An orphaned declaration still serves the console under `declaration.manage` — reads plus the typed write and push tools. Orphaning withdraws a repository from ordinary service; it does not strand what is in its tree. The exit is push, then `clone.remove`, then `declaration.remove`. The same shape as the repair session: a state that blocks ordinary traffic still admits the operator's recovery path.
Rejected: **A second `clone.remove` override that discards unpushed work** — simplest, and it puts the one refusal the brief and the prior art both treat as absolute behind a flag. **A narrower adoption predicate than the removal predicate** — removes the trap for the commit case, and re-opens what the adoption refusal closed, since the adopting grant would inherit commits it never authorised.
Reversibility: cheap.

### 2026-08-03 — Published-URL verification and item 15's self-verification are two different checks
Context: The fourth pass gave the http adapter a consumer and justified it by a classified failure set — `stale-runtime`, `mixed-runtime`, `verification-credential`, `unexpected-profile-or-catalog`. Those come from the brief's companion script, which verifies *this service's own* deployment by polling `/healthz` and running an authenticated `initialize → tools/list → repo_status` session. An unauthenticated GET of a managed repository's published URL can produce none of them, and definition-of-done item 15 was left with no owner anywhere in the design.
Chosen: Separate them. The http adapter's consumer is published-URL verification of a managed repository, with the failure set an unauthenticated GET can actually distinguish — unreachable or non-2xx, a 200 serving the wrong commit, and the declared timeout. Item 15 stays what the brief calls it: an executable check shipped alongside the service rather than a registry tool, keeping all four classifications.
Rejected: **Point the adapter at this service's own verification instead** — exercises it hardest and keeps the four classifications, and it needs a credential at L3, which is why published-URL verification was chosen over deploy-status polling in the first place. **Defer the adapter entirely** — the option already declined once; re-offered because the consumer it was given turned out not to fit, and declined again.
Reversibility: cheap now.

### 2026-08-03 — Smaller corrections from the fifth pass
Context: Findings whose resolution carries no rejected alternative worth preserving.
Chosen: The recovery ladder gains a branch for a missing recovery descriptor, and boot's re-validation sweep extends from pending scheduled jobs to unsettled journal entries — an upgrade can remove a descriptor an entry depends on, and both are store queries that cost nothing against lazy recovery. Operator identity, the scheduler, the structured store and the watcher each gain `runRetention`, since each owned a window nothing was driving; snapshot keeping folds into the structured-store module rather than becoming a second module with raw file access. Store retention ends with an incremental vacuum, because SQLite returns deleted pages to its freelist rather than the volume — without it a pass could delete a year of tokens, free nothing, and escalate to evicting clones. The volume-consumer list drops from seven to five: journal and outbox were counted as peers of the store they live inside, so one file was attributed three ways; the store is now reported once with a breakdown by table. `AuditEntry` and the journal entry gain `context` — `normal`, `repair`, `recovery`, `hatch` — without which "audited as repair" was not representable and a recovery-driven settle was indistinguishable from a caller's. The path-allowlist boundary splits by cause: malformed paths stay `validation`, while a well-formed path refused by the declaration ceiling or the actor strip returns an audited `authorization`, which is the envelope's own generating rule and the signal an unattended actor probing its limits should leave. `ScheduledJob.operationId` is removed in favour of the journal entry carrying `scheduledJobId`, since a job cannot record the id of an entry that does not exist yet. And the repair session's boundary is stated: it does not resolve an unmerged index, which is coherent because the base tool surface cannot create one — there is no merge or rebase tool and by design never will be, so that state is reachable only through the hatch or from outside, and the hatch is the way back out.
Reversibility: cheap except the two schema additions.

### 2026-08-03 — The watcher is specified from `blog-mcp`'s running one, not designed fresh
Context: A fifth redteam pass returned six findings against the content-drop watcher the fourth pass had added — more than against any other component, and unsurprising, since it was the only wholly new scope and had been designed in one sitting without reading the prior art's implementation. `SubZeroDev.Blog/tools/blog-mcp/src/watcher/engine.ts` is ~450 lines with its own test file, running in production. It should have been the input to that design and was not.
Chosen: Respecify from the running implementation. Inherited whole: the four-directory state machine (inbox, `processing/`, `processed/`, `failed/`) with **claim-by-rename before any git or host action**; `processing/` as the crash marker, moved to `failed/` at startup and **never reprocessed**, because a claimed file may already have an open pull request; a link-preserving stat so a symlink dropped into a bind-mounted directory cannot have its target's content published; a clean-tree precondition making a tick a no-op rather than an error; polling rather than inotify, because bind mounts under Docker Desktop and WSL2 are unreliable for change notification; the full sequence through to a pull request with auto-merge; a pending-pull-request list re-derived from the host each tick so an unattended publish is still reconciled once it merges; temp-then-rename for that list; three independent off-by-default switches; and `WATCHER_CAPABILITIES`'s stripped write prefixes. Two things are generalised rather than copied: the drop is per declaration rather than per container, and the operation it dispatches is **named by the declaration and must be a registry tool annotated as a drop target**, rather than hardcoded to `blog_create_post`.
Rejected: **Deliver to a local commit and stop, so the watcher needs no host capability** — what the fourth pass specified, and the reasoning was backwards: an unpushed commit is invisible to the producer, is the case the volume-loss table calls genuinely unrecoverable, and permanently fails the safe-to-evict predicate, so every drop-enabled declaration becomes a standing eviction blocker. **A quiet period before a file is considered ready** — also the fourth pass's; it answers when a file looks finished and never answers whose tick it belongs to. **The watcher copies dropped files to repository paths under the write allowlist** — the obvious reading of "file delivery", and it makes the watcher the only actor choosing repository paths, with the allowlist the sole guard. **Cut the watcher entirely** — offered when the fifth pass's findings landed, and declined: the feature is wanted and the prior art shows it works.
Consequence: Five of the six watcher findings are resolved by inheritance rather than by invention, which is the point — every one of them had already been encountered and answered once. The sixth, that the drop directory was missing from the orphaning-dependents table, is fixed directly. The episode is the strongest argument yet for `AGENTS.md`'s standing instruction that `blog-mcp` is load-bearing prior art rather than inspiration: the fourth pass wrote a watcher without reading the watcher.
Reversibility: cheap as text; the mechanisms are inherited rather than novel, which is what makes them cheap to implement too.

### 2026-08-03 — Fourth redteam pass: twenty-nine findings, all resolved, two adding scope
Context: A fourth adversarial pass, on a fourth vendor, against a design three passes had already repaired. Six findings were BLOCKING, eleven STRUCTURAL, twelve LOCAL. The proportion in text written by earlier repair passes stayed high, which is the standing lesson: a repair pass introduces defects at roughly the rate it fixes them, and the only thing that catches them is another adversarial read.
Chosen: Resolve all twenty-nine in `10-design.md`. The load-bearing ones have their own entries below. The pattern across the six blocking findings is worth naming on its own: **five of the six were internal contradictions rather than missing thought** — a recovery ladder whose first branch contradicted a claim made two paragraphs later, a boot step depending on a step the same list defers, a self-test asserted to satisfy a definition-of-done item it does not test, a constraint claimed to close a non-goal it does not close, and an identity mechanism whose escalation inventory stopped one item short. Each was fully described in the document and wrong only when two sections were read together.
Rejected: **Triaging by severity and deferring the LOCAL findings** — the obvious economy, and four of the twelve LOCAL findings were schema or entity gaps that `/contract` would have had to guess at, which is more expensive to unpick after the contract exists than to fix now. **Recording the two scope additions as open questions** — honest about their size, and it would have reopened `## Open questions` and blocked `/contract` for work that is specified rather than undecided.
Consequence: Two additions the earlier drafts did not carry — a content-drop watcher and an http-adapter consumer — plus three new operator surfaces (an audit view, a repair session, removal operations) and two new capabilities. None is large; together they are not nothing, and `/slices` should size them rather than treat them as review tidying.
Reversibility: mixed. The schema changes are expensive after data exists; the rest are cheap.

### 2026-08-03 — Host-side mutations journal a step before the call
Context: Recovery's first branch settles an entry when pre-state matches and no step is `applied`. Every field in `preState` is local — branch, `HEAD`, upstream, index and worktree digests — so a push the remote accepted, or a `gh` call that opened a pull request, leaves all of them untouched if the process dies before the local remote-tracking ref updates. The design separately asserted that a host mutation "leaves no local trace at all" and therefore lands in the "neither matches" branch, which is exactly backwards: no local trace is the condition that *satisfies* branch one.
Chosen: Every operation that mutates something outside the local clone journals a step marked `applied` before making the call, not composites alone. The existing "no step is `applied`" guard then does the work it was written for, and an interrupted host mutation parks as `attention` instead of settling as a non-event.
Rejected: **Recovery probes the host before classifying** — the strongest answer, since it asks the remote what actually happened; rejected because it makes boot recovery depend on host reachability and a valid credential, and puts a rate-limit consumer on the restart path. **Park every unsettled host-mutating entry unconditionally** — safest and simplest to state, and it turns every ordinary interrupted push into operator toil.
Consequence: A step marked `applied` whose call never in fact left the process now parks too. That errs toward operator attention rather than toward a silent settle, which is the correct direction for this failure.
Reversibility: cheap now; expensive once composites and host operations are written against the old rule.

### 2026-08-03 — `git.raw` remote operands must match the declaration's own remote
Context: The hatch's operand rule required any URL-shaped operand to resolve to a host on the deployment's remote-host allowlist, and the design claimed that rule plus the remote-persisting-subcommand refusals "close" the brief's binding non-goal that a caller can never hand the service a repository URL. They do not. `github.com` is necessarily on the allowlist, because every GitHub declaration clones from it, so `git push https://github.com/attacker/sink.git` satisfies both rules while exfiltrating the repository — with the declaration's credential attached.
Chosen: An operand that parses as a URL or an scp-style remote must normalise to this declaration's `cloneUrl`. The allowlist keeps its job at declaration time, where the question is which hosts the deployment may talk to at all; the operand check answers which repository.
Rejected: **No remote operands in the hatch at all** — strongest and easiest to verify, and it narrows "full git is reachable" to exclude everything that talks to a remote. **Record as known-and-retained** — consistent with the hatch's already-accepted code execution, and it leaves a stated non-goal stated as closed while open.
Consequence: This is the second time the hatch has violated the same binding non-goal in plain sight, after the third pass found the operand gap itself. The pattern is that each fix constrained the *form* of the argument and not the *target*.
Reversibility: cheap now; it is the validator `/contract` will emit.

### 2026-08-03 — Adopting an orphaned clone is refused unless the tree is clean
Context: Orphaning leaves the clone on disk and re-declaring the same `id` adopts it when the remote matches. Two other rules meet that badly: recovery selects journal entries by `(declarationId, generation)`, so a previous era's unsettled entry structurally cannot match; and clone state derives `dirty` rather than `recovery-pending` when no entry matches. A new declaration with a narrower `writablePathPrefixes` therefore serves mutations over a tree holding the previous era's uncommitted work and half-applied side effects, and the next commit and push carry them.
Chosen: Adoption runs the same predicate eviction uses — clean tree, nothing ahead of upstream, no stash — plus a check for unsettled journal entries across **every** generation rather than the current one, and refuses with a `precondition` naming what blocks it.
Rejected: **Carry the previous generation's unsettled entries forward** — preserves the record rather than refusing, and it reopens the "re-declaring inherits nothing" property that `generation` was introduced to make enforceable. **Never adopt; always re-clone to a fresh path** — cleanest isolation, at the cost of a full re-clone and an orphaned directory that needs removing anyway.
Consequence: Re-declaring a dirty orphan now requires clearing it first, which is what forced `clone.remove` to become a real operation rather than a referenced one.
Reversibility: cheap.

### 2026-08-03 — The first operator credential is provisioned from a file on the volume
Context: Every part of the identity design assumed an operator already existed. Recovery codes are generated "at first enrolment", break-glass is "consumed at the next login", OIDC matches a subject "against the allowlist" — and nothing described how any of them come to exist. On a publicly reachable origin the interval between first boot and first enrolment is either an open setup route or a service nobody can log into, and the design said which it was nowhere.
Chosen: A provisioning file written by an operator with host access, looked for only when no operator credential exists. While neither is present readiness does not pass and the log names what is missing. The file arms exactly one login, which enrols the password and the mandatory TOTP factor, shows the ten recovery codes once, and burns the file. No HTTP route is ever unauthenticated at any point in the lifecycle.
Rejected: **A one-time setup token printed to the container logs** — the conventional shape, and it puts an unauthenticated setup route on a public origin until consumed, and depends on log access being both available and private. **OIDC-only bootstrap** — no local secret to place, and it makes the identity provider load-bearing at the one moment there is no local fallback.
Consequence: Volume access was already the ultimate authority here, via break-glass; provisioning introduces no new trust root, and adds one more thing hatch-reached code can write. That is recorded in the residual-risk consequence below rather than treated as separate.
Reversibility: cheap.

### 2026-08-03 — The lease self-test uses a real second process; the stale-lock case is named, not denied
Context: The design asserted that because the kernel releases an advisory lock on death, `SIGKILL` included, "an unclean kill leaves no stale lock to reason about" — while the brief requires stale-lock handling explicitly and definition-of-done item 9 names it. The design's own concurrency section then conceded the case where the assertion is false: a bind-mounted Windows path, where two instances can both believe they hold the lease. Worse, the mitigation offered — a second acquire from the same process must fail — tests a property of the locking API rather than of the filesystem, and can pass on the broken volume and fail on a sound one.
Chosen: Boot spawns a short-lived child that must be refused the same lock, and startup is fatal if it is granted. The bind-mount configuration is named as the stale-lock case the brief asks about, with the named-volume requirement as the answer, rather than being denied.
Rejected: **A lease heartbeat as corroborating evidence** — gives the timestamp field a purpose and would have caught a lying filesystem a second way; rejected because it reintroduces the staleness heuristic the OS lock exists to replace. **Record as known-and-retained** — accept that protection holds only on a named volume and state item 9 as satisfied by kernel release; rejected because the item explicitly names the case that reading excludes.
Consequence: The unread lease timestamp had no remaining purpose and was removed — see below.
Reversibility: cheap.

### 2026-08-03 — Recovery descriptors live in an L1 catalogue registered at composition time
Context: The acyclicity argument cut two edges carefully — `actorRef` passed by value so L1 never imports identity, and the pipeline injected into the scheduler — and missed the edge recovery actually needs. Boot compares observed state against "the operation's expected post-state" and runs "the operation's resume step", both of which are L2 domain knowledge, while the two modules that drive recovery are at L1. No module in the stated graph held that knowledge, so the first recovery implementation would have closed the cycle the CI dependency check exists to catch.
Chosen: A recovery catalogue at L1 holding per-tool descriptors — expected post-state predicate, optional resume step — keyed by registry tool name and populated by the composition root. The same mechanism as the module adapter's handler catalogue and the scheduler's injected pipeline, now used for the third time.
Rejected: **Store the expected post-state in the journal entry** — no catalogue and no registration, and resume steps still have nowhere to live, and the recorded value's correctness is checked by nothing. **Hoist recovery into the composition root** — honest about what it needs, and it widens the one path exempt from the dependency-direction check from a file into a subsystem.
Reversibility: cheap now; expensive once composites encode resume behaviour some other way.

### 2026-08-03 — Each module prunes its own rows; the maintenance pass is a schedule, not an owner
Context: The clone store owned "the maintenance pass that applies eviction and retention", and retention covers audit segments with their chain anchors, journal rows, outbox rows, store backups, expired tokens, revoked grants and clients, terminal scheduled jobs and orphaned declarations. Its declared dependencies were exec, declarations, locks, journal and audit — not the outbox, not the scheduler, and not authorization, which is at L4 and owns the tokens and grants. An L1 module was deleting L4's rows in the one place the dependency-direction check would be pointed.
Chosen: The pass is driven from the composition root with no mutation lock held and calls a `runRetention()` on each owning module in turn, then asks the clone store to evict if that was not enough. Each deletion happens where its invariants are known — audit writes its retained anchor as it drops a segment, authorization walks the revocation cascade before deleting a grant.
Rejected: **One retention module owning every window** — a single place to read the policy, and it knows the schema of tables belonging to four other modules. **Keep it in the clone store and declare the dependencies** — the smallest edit to the document, and it writes the L1→L4 edge into the layering rather than removing it.
Reversibility: cheap now.

### 2026-08-03 — Write path prefixes intersect the declaration with the acting profile
Context: The brief carries over as an inherited principle that unattended actors must not be able to unlock themselves, citing `blog-mcp`'s cron and watcher profiles stripping `.github/workflows/`, `.config/`, `tools/` and `build/` from their writable prefixes. The design had exactly one path allowlist, on the `Declaration`, shared by the operator, every MCP session and the scheduler. The principle had no representation in the data model at all, and it compounds with the knowingly-accepted `RepositoryConfig` exposure, where a caller with `git.local.write` authors the `requiredChecks` its own run waits for.
Chosen: The effective allowlist is the declaration's set intersected with the acting profile's, on the same narrowing-only principle as the capability lattice. The operator profile is unrestricted; `mcp`, `scheduler` and `watcher` strip the four prefixes.
Rejected: **A per-declaration deny list, actor-independent** — one axis instead of two, and it cannot express "the operator may edit the deploy workflow and the scheduler may not", which is the distinction the prior art actually drew. **One shared set, recording the principle as knowingly dropped** — no new field, and it hands unattended actors the operator's write surface.
Consequence: It does not close the `RepositoryConfig` exposure, which remains accepted per the ratified decision above; it keeps the two unattended profiles out of it.
Reversibility: expensive after the path predicate is written, because the actor has to be threaded into a check that currently needs only a declaration.

### 2026-08-03 — Audit appends go through a single writer inside the audit module
Context: The audit log is hash-chained — sequence number, previous line's hash, own hash over both — with the head mirrored into the structured store. Nothing serialised the appends. Mutations are globally serialised, but audit is not written only by mutations: capability rejections at dispatch are audited and happen on lock-free read paths, and the `git.raw` outcome line lands after a child that may have run for its whole timeout. Two overlapping appends read the same head, claim the same sequence number and hash over a predecessor the other did not write.
Chosen: A single-writer promise-chain queue owned by the audit module, the same mechanism as the mutation mutex and sufficient for the same reason. Sequence number, previous hash, file append and the mirrored head all happen inside it. Callers are unchanged and the best-effort contract is intact.
Rejected: **Drop the chain entirely** — the design already concedes it is defeated by service-privileged rewriting, so it only detects non-service tampering; rejected because that detection is still the strongest claim available without a second service. **A chain per stream** — avoids the race without a queue, doubles the verification surface, and leaves inter-stream ordering unprovable.
Consequence: Without this the chain diverges under ordinary unattacked load and boot reports tampering that never happened — and routine false positives are exactly how a tamper signal stops being read.
Reversibility: cheap now; the chain format is unchanged.

### 2026-08-03 — Revocation reaches queued scheduled work, checked at fire time
Context: The console claims "revoke everything and re-authenticate is one screen during an incident". Orphaning a declaration cancels its pending jobs; revoking a grant or client did not. `ScheduledJob.frozenGrant` was re-intersected at fire time against the declaration grant and the deployment ceiling, and against nothing about the creator. A compromised client's 06:00 job would fire under a grant frozen at 02:00 and revoked at 03:00 — for the one actor that runs unwatched.
Chosen: The creating grant is a fourth term in the fire-time intersection. If it or its client is revoked the intersection is empty, and the job moves to `cancelled` with a reason naming the revocation — never fired, never silently dropped.
Rejected: **Cascade at revocation time** — more visible at the moment the operator acts, and it is a written batch, where every other cascade here is deliberately check-time so there is no partially applied state to recover from. **List each grant's pending jobs in the grants view and leave cancellation manual** — no new invariant, and it depends on the operator noticing during an incident.
Reversibility: cheap.

### 2026-08-03 — The hatch's escalation inventory names console authority
Context: The residual-risk section enumerates what code reached through `git.raw` can touch — every clone, the structured store, the audit log, whatever a credential resolver resolves — and draws three consequences. It omitted the largest. Break-glass is a file on the volume; recovery-code hashes and operator credentials are rows in the store; the new provisioning file is on the volume too. Code running as the service writes any of them and authenticates at the console as the operator, with `declaration.manage`, `auth.manage`, `audit.read` and `attention.resolve`.
Chosen: State it as a fourth consequence. The structural claim that declaration and authorization management are unreachable from MCP is true of the **session model** and not of a **process** the hatch starts, and the enforced TOTP factor is no barrier on this path because the mechanisms being written are precisely the ones that exist to work around a lost factor. No mechanism changes.
Rejected: **Move break-glass and the recovery-code hashes off the volume**, to the read-only secrets mount — narrows the path materially, and it makes lockout recovery depend on the mount, while the store stays writable anyway. **Require a second factor break-glass cannot supply** — closes the escalation properly, and directly contradicts break-glass's purpose, which is the path for a lost second factor.
Consequence: This is the third time the accepted `git.raw` risk has grown without being re-decided. It is still accepted. What changed is that the written inventory now reaches the end of what the execution actually touches, which is what a future session will reason from when deciding whether to grant the capability to a repository.
Reversibility: n/a — this is a statement of an accepted position, not a mechanism.

### 2026-08-03 — A daily store snapshot, distinct from the pre-migration copy
Context: The corrupt-store failure said "refuses to start, naming the pre-migration backup". That copy is taken only before a migration, so on a store that has not migrated since the last image upgrade the newest restore point is months old — reverting every declaration, grant, token, journal entry and scheduled job written since, orphaning clones from the declarations that named them and making their in-flight work unclassifiable. The design presented this as a recovery.
Chosen: A daily snapshot on the maintenance pass, seven retained, alongside the pre-migration copy at three. Two copies for two different failures: rollback for a bad image, recovery point for corruption. The boot refusal names the snapshot **and its age**.
Rejected: **State the loss honestly and ship no new backup** — consistent with volume loss being an accepted risk, and it makes the routine corruption case as expensive as the volume loss it is not. **Treat a corrupt store as a re-provision** — no backup depended on at all, and it discards the journal, which is the one thing nothing else can reconstruct.
Consequence: Both copies are on the same volume. Volume loss remains accepted and uncovered; the wording in that section was corrected from "no online-backup operation ships" to "no off-volume backup operation ships", which is what was actually meant.
Reversibility: cheap.

### 2026-08-03 — A parked clone admits the typed write tools to a repair session
Context: The parked-operations view offered two resolutions and told the operator to "fix the tree with ordinary git operations first". There were none available: the declaration refuses mutations while parked, the console has no file view or shell, and `git.raw` is default-deny per declaration. The documented exit required host access, or granting the single most consequential field in a declaration under incident pressure — for a state reachable from every mutating operation, in a design where definition-of-done item 13 requires every terminal state to be reachable without supervision.
Chosen: A clone in `needs-attention` admits the existing typed write tools — stage, restore-paths, commit, branch — to a session holding `attention.resolve`, audited as repair, while ordinary traffic still gets reads only. No new mutation surface: the same operations under the same path allowlist the declaration permits when healthy.
Rejected: **A console file view for parked declarations** — directly addresses inspect-and-fix, and it is both the content editor the brief left open and the arbitrary-mutation route the non-goals push against. **Host access is the documented exit** — no new surface, and it fails item 13.
Reversibility: cheap.

### 2026-08-03 — Notification severity; eviction summarised per pass
Context: The storage decision above sized the volume for roughly a dozen declarations, called eviction exceptional, and fired the notifier on every eviction. The brief states repository count as unbounded and assumed to grow, and says eviction and disk-pressure handling are in scope rather than deferrable. At a hundred declarations on the same volume, eviction is steady state, and it shares its only channel with merge conflicts, failed checks and wait timeouts — so the rational operator response is to mute the channel that carries the 03:00 terminal state.
Chosen: Outbox rows carry a severity — `attention` for a terminal state a caller could not see, `info` for maintenance. A maintenance pass emits one `info` summary naming what it released rather than one notification per clone. Nothing suppresses `attention`. The sizing is restated as a premise with its scaling behaviour rather than as an assumption that eviction stays rare.
Rejected: **Drop the eviction notification entirely** — smallest change, one severity retained, and the earlier decision's argument that outgrowing the disk is worth hearing about goes unserved. **Keep per-clone notification and record the sizing as a premise** — honest, and it defers what the brief says is not deferrable.
Consequence: This narrows, but does not overturn, "Volume provisioned generously; eviction is exceptional and notifies" above. Eviction still notifies; it notifies once per pass, at a severity that can be routed.
Reversibility: cheap — the outbox already models delivery.

### 2026-08-03 — `git.raw` carries its own timeout
Context: The hatch is mutating, so it takes the estate-wide mutation mutex, and its argument vector is caller-authored. The throughput analysis bounded fetch, push and clone at 300 s each and said nothing about the hatch, so one caller could hold every repository for a duration of its own choosing, repeatedly — and the brief forbids rate limiting on the grounds that serial mutation already bounds throughput, which bounds the operator's throughput and not a caller's choice of a slow command.
Chosen: A declared timeout in the registry, well under the transfer caps. Exceeding it kills the child, returns `timeout`, and parks the journal entry, since what the command achieved before the kill is not knowable.
Rejected: **Classify raw subcommands so only remote ones take the global lock** — raises throughput materially, and it requires deciding which subcommands are local on the one surface whose premise is that its effects are not anticipated. **Record as known-and-retained** — consistent with the hatch being deliberately granted authority, and an estate-wide stall is a different thing from a per-repository one.
Reversibility: cheap.

### 2026-08-03 — The http adapter ships with published-URL verification as its consumer
Context: `MCP-NEXT.md` specifies two adapters. This design used one: every operation executes `git` or `gh` through exec behind the module adapter, and the http adapter had no caller in the git domain, the blog consumer, the scheduler or the console. It would have shipped inside the contract fingerprint — reviewed, locked and never exercised by a slice — against this design's own standard that a validator which has never failed is not known to constrain anything.
Chosen: Published-URL verification becomes its consumer. It is genuinely an HTTPS GET rather than a `gh` call, it is unauthenticated so the adapter needs no credential dependency and its L1-only dependency list stands, and it already has a classified failure set, so response mapping is exercised beyond a success case. Check and deploy status polling stay on the host adapter through `gh`.
Rejected: **Defer the adapter and keep the contract's execution-target union open** — the recommended option, and nothing unexercised would sit inside the fingerprint; not taken, because it departs from the specified two-adapter shape and makes the first http target a later contract change. **Move deploy-status polling off `gh`** — exercises the adapter hardest on real authenticated calls, and it puts credentials at L3 and cuts against keeping `gh` behind the host interface through the parity migration.
Consequence: The one deliverable-1 component with no consumer now has one, and deployment verification's final step moves off exec. `/slices` should size that move rather than treating it as review tidying.
Reversibility: cheap.

### 2026-08-03 — A watcher exists, and it watches per-declaration content drops
Context: `watcher` appeared as a `Session.kind` and as an actor contending for the mutation lock, with no module, capability, trigger, failure mode or retention policy anywhere. The brief mentions `blog-mcp`'s directory watcher only as prior art. An actor named twice and specified nowhere is either dead text or undesigned scope.
Chosen: Specify it, as headless file delivery. A directory per declaration on the volume, watched only when `Declaration.contentDrop` is present. A settled file dispatches one operation through the same pipeline as every other caller, as a `watcher` session bound to that declaration, which copies it into the working tree, stages and commits it on a branch. It does not push and does not open a pull request, so it holds no host capability and needs no credential. Rejected paths move to `rejected/` with a reason and notify at `attention`; nothing is silently discarded.
Rejected: **Remove both references and drop the actor kind** — the recommended option and the smallest design; not taken. **Watch the managed clone working trees**, as the prior art does — carries the inherited cron-and-watcher pair over literally, and it observes the service's own writes, needing a suppression rule that solved one repository and does not generalise to many. **Watch a drop directory for declarations**, GitOps-style onboarding — appealing against item 5, and declaration management is deliberately console-only and structurally so.
Consequence: This is new product scope neither deliverable asked for, accepted deliberately. It is also the newest unattended actor, which is what the per-actor prefix intersection above now covers — the watcher is structurally incapable of altering the deploy workflow, the repository config or the tooling. Its "does it commit or only stage" answer is a design call made here rather than by the brief: staging alone would leave clones permanently dirty, which fights eviction and the adoption refusal.
Reversibility: expensive as scope, cheap as mechanism — it is one L2 module with an injected pipeline.

### 2026-08-03 — `RepositoryConfig` is read at point of use; the cache is dropped
Context: The cache was keyed by declaration and `HEAD` and invalidated by "any operation that moves `HEAD` or changes the tree". Since the config is read from the working tree, an uncommitted edit leaves `HEAD` where it was — and that is not a corner case but the accepted exposure the ratified decision above describes, where a caller authors the configuration its own call reads. Correctness rested on every mutating path invalidating by hand, `git.raw` included, whose premise is that its effects are not anticipated.
Chosen: No cache. Read the file at point of use, as the credential resolver already resolves at point of use, for the same reason.
Rejected: **Key the cache on the config file's content hash** — keeps the cache and makes it correct, and the key computation is itself the file read the cache existed to avoid. **Keep the `HEAD` key and require unconditional invalidation** — smallest edit, and correctness then rests on every future handler remembering.
Consequence: This supersedes the closing note on "‘RepositoryConfig’ is read from the working tree; both guards stay declined" above, which retained the cache-invalidation rule as a correctness rule. There is now no cache to invalidate. Neither declined guard is affected.
Reversibility: cheap.

### 2026-08-03 — Journal pre-state digests the index, not the tree it would write
Context: `indexTreeHash` was defined as "the tree object the index would write", which means `git write-tree`. That has two properties the field cannot afford: it writes objects into the object database, so capturing pre-state would itself be a side effect taken before the record whose purpose is to precede the first one; and it fails on an unmerged index. The second is worse — a declaration with a conflicted index could never capture pre-state, so the intent write fails, so per the boundary table every mutating tool aborts, permanently, on the declaration that most needs an operator to reach it.
Chosen: Hash the index's own entries — path, mode, blob id, stage number. Nothing is written, conflict stages are part of what is hashed, and the field still changes exactly when the staged content changes.
Rejected: **Keep `write-tree` and make an unmerged index an explicit `precondition`** — honest about the limit, and it leaves a conflicted declaration unable to run any mutating tool until the repair session clears it. **Keep as written** — no change, and the abort path is reached before any mutation was possible.
Reversibility: cheap now, expensive once entries exist — the same reasoning that made the digest decision urgent in the third pass.

### 2026-08-03 — The HTTP API accepts a cookie session or an operator API token
Context: The brief lists three surfaces with distinct consumers, one of them "HTTP API — Me, directly". The design described two authentication paths: a browser cookie session with CSRF, and OAuth bearer tokens bound to `/mcp/{declarationId}`. Direct API use had no described credential, and the two schemes shared an origin with no statement of which routes accept which.
Chosen: Both, stated per route. A browser presents the cookie with the `Origin` check and the double-submit token. A script presents a bearer operator API token — an `operator-api` grant issued from the grants view, verified by the same stored hash and revoked in the same place. Bearer routes take no cookie and cookie routes take no bearer.
Rejected: **Cookie only, with direct use scripting a login** — one mechanism, and scripting an enforced-TOTP login for routine use is friction an operator routes around. **Direct programmatic use goes through MCP** — one authenticated surface for scripts, and it demotes a surface the brief lists as first-class.
Reversibility: cheap.

### 2026-08-03 — Removal operations exist: `clone.remove` and `declaration.remove`
Context: Both were referenced as existing — "orphaned declarations are retained until the operator removes them", "removing that clone is a separate, explicitly flagged, audited operation" — and neither appeared in `declaration.manage`, any capability, any view or the route table. Separately, a corrupt clone is refused at materialisation and cannot have the safe-to-evict predicate computed, so it was unevictable, unremovable and permanently blocking its declaration.
Chosen: Two operations under `declaration.manage`, console-only, audited. `clone.remove` refuses unless the clone is safe to release, with an explicitly flagged override that permits a corrupt tree and still refuses when commits are unreachable from `origin/<base>`. `declaration.remove` deletes an orphaned record and refuses while a clone for it remains.
Rejected: **Clone removal only** — gives disk and the adoption refusal an exit, and orphaned declaration records then never go away. **Remove the two references and treat removal as host access** — no new tools, and the adoption refusal above would have no in-product remedy.
Reversibility: cheap.

### 2026-08-03 — Smaller corrections applied without a separate decision
Context: Findings whose resolution has no rejected alternative worth preserving, recorded together so the pass is fully accounted for rather than partially.
Chosen: `generation` added to `Clone` and `Grant`, which the text already claimed carried it. Operator sessions become a persisted entity, without which server-side logout and grants-view revocation are both gestures. The unread lease timestamp is dropped, since the takeover rule reads only the lock and a periodic write nothing consumes invites a staleness heuristic later. `mutationInFlight` is scoped to the declaration being read rather than derived from a process-wide mutex, where it would be true whenever any repository in the estate was mutating. `audit.read` and a console audit view are added, without which definition-of-done item 8's attributability is checkable only with host access to the volume. The retention prose said "four" over an eight-row table while the disk-full path said "six"; the windows are now eleven, the volume consumers seven, and the two lists are stated as deliberately different. The hatch's credential channel is described as service-injected configuration, resolving an apparent contradiction with "system and global configuration disabled" — what is excluded is caller- and repository-supplied configuration, not configuration as such, and without that distinction the hatch could not reach a remote at all.
Reversibility: all cheap; the two schema additions become expensive once data exists.

---

> The block below was produced by triaging a second `/redteam` pass (Fable) on 2026-08-03.
> Seventeen of its nineteen findings were confirmed against the text; two were adjusted. The
> design changes they forced are recorded here, newest first.

### 2026-08-03 — Third redteam pass: thirteen defects fixed, one accepted risk enlarged
Context: A third `/redteam` pass, on a third vendor, against the design as repaired by the first two. Fifteen findings: thirteen genuine defects, one restatement of an accepted position, one re-raising the ratified `requiredChecks` question. Eight of the thirteen were in text written earlier the same day by the repair pass for the second review — the repairs introduced roughly as many defects as they fixed, which is the reason this entry exists rather than a note.
Chosen: Fix all thirteen. The load-bearing ones: `git.raw` operands are now allowlist-checked and remote-persisting subcommands refused, closing a **binding non-goal** the hatch violated in plain sight; `(id, generation)` replaces `id` as declaration identity, so re-declaration eras are separable by key rather than by intention; journal pre-state becomes content digests instead of clean/dirty booleans, which could classify a real side effect as a non-event; the materialisation lock is held for the whole operation by mutating callers only, resolving a contradiction the repair pass introduced between the control flow and the lock protocol; the notification outbox row is written in the same transaction as the journal settle, closing a crash window where a terminal state could never reach anyone; and tokens gain a stored verifier hash, without which item 12's reconnection could not work at all.
Rejected: **Signed tokens** — stateless verification this design never needs, at the cost of a key lifecycle and a second revocation mechanism. **Per-path journal digests** — cheaper on large repositories, and `git.raw` declares no paths, so the widest operation would get the weakest record. **Narrowing the recovery claim to clean trees only** — honest and free, and it makes the common case on a long-lived clone the manual one. **Forbidding id reuse** instead of a generation counter — no new field and no ambiguity, at the cost of stable naming and a changed resource URI.
Consequence: The accepted `git.raw` risk grew today without being re-decided. The residual-risk section already stated that hatch-reached code can read every clone, credential, grant row and audit file; making the hatch reachable from MCP by default put that within reach of prompt injection against any granted declaration, rather than the console alone. Still accepted, now recorded as enlarged.
Reversibility: mixed. The identity change and the token verifier are expensive after data exists; the rest are cheap.

### 2026-08-03 — `git.raw` is reachable from MCP; the declaration layer carries the default-deny
Context: The last open question in `10-design.md`. The design had recommended withholding the hatch from every MCP session profile and granting it to the operator console only — which, checked against the ratified brief, is the "hatch restricted to the console, never MCP" alternative that the brief had already considered and rejected. The recommendation had drifted toward a position the brief closed.
Chosen: `git.raw` sits in the deployment ceiling and MCP session profiles do not exclude it, so an agent may hold it. It stays **default-deny at the declaration layer** — `capabilityGrant` must name it explicitly and a newly declared repository does not have it. Three of the four lattice layers admit it; the per-repository one is where the decision is made.
Rejected: **Withheld from every MCP profile, console only** — the design's own prior recommendation, and console-only wearing different clothes, which the brief rejected. **On everywhere with per-declaration opt-out** — the most literal reading of "available by default for all git access", and it makes a newly declared repository immediately reachable by arbitrary git from any authorised session, which is a decision better made once per repository than inherited silently. **No per-declaration control at all** — simplest to document, and it removes the only layer still enforcing anything for this capability.
Consequence: The prompt-injection property now rests entirely on one field per repository. Where the grant is absent it is structural and intact — the tool is not in the listing, so text in a PR comment cannot summon it. Where the grant is present it is gone. `capabilityGrant` naming `git.raw` is the most consequential entry in a declaration, and the design says so where the risk is described rather than only here.
Reversibility: cheap as configuration; the property it trades away is not recoverable for any repository where the grant was live.

### 2026-08-03 — Credentials resolve from a mounted secrets directory
Context: Open question 1, the last one blocking `/contract` — the declaration format cannot be written until the reference syntax the resolver accepts is fixed. Item 5 requires onboarding by declaration alone with no restart, which rules out credentials arriving through the container environment.
Chosen: A read-only mount whose file names are reference names, matched by `^[a-z0-9][a-z0-9._-]{0,63}$`, read at point of use and passed into a child process's environment by name. No restart to onboard, no secret in the structured store (so the pre-migration backups carry none), and rotation is a file write the next operation observes — which is what lets a failing credential reference clear itself.
Rejected: **Encrypt at rest in the structured store** — one storage system instead of two and fully self-describing declarations; rejected because the store backups would then contain secrets, so backup handling inherits secret handling, and key rotation becomes its own operation. **An external secret store** — the only option with real per-reference access control, and the only one that would let per-declaration credential isolation become an enforced boundary rather than a lookup convention; rejected for now because it adds a runtime dependency an unwatched instance would depend on, and a network round trip inside every credentialed operation. Held as the upgrade path if isolation is ever promoted.
Reversibility: cheap to swap the resolver behind the interface; expensive to change the reference *syntax* once declarations exist.

### 2026-08-03 — Volume loss is an accepted risk; no online backup ships
Context: Open question 4. Item 18's rollback is covered by the pre-migration store copy, but that copy is on the same volume and protects nothing against losing it. Item 20 requires backup and recovery documentation, which requires knowing what the recovery actually is.
Chosen: Accept it, and write down exactly what it costs — clones re-cloned from remotes with unpushed work lost, declarations re-declared by hand, every MCP client re-authorising, and the audit log and journal gone. Documentation names that as the recovery path rather than describing a backup that does not exist.
Rejected: **The host snapshots the volume** — the recommended option and the cheapest if true; not taken, so nothing in the design may assume it. **An online-backup operation** — makes the service responsible for its own durability, and is scope neither the brief nor the design allocated.
Consequence: The audit trail does not survive the instance, and the hash chain cannot help — a chain proves a surviving trail was not edited, not that a destroyed one existed. This is the same requirement the deferred external audit sink would satisfy; if either is revisited, both should be, together.
Reversibility: cheap to add a backup operation later; the data lost before that point is not recoverable.

### 2026-08-03 — Console views are parameterised by the selected repository, never bound to one
Context: Open question 5. Under the lattice a view renders for the selected repository when its grant permits, which implies parameterising it — but `ComposeView` is 38 KB of repository-implicit code, and pinning the blog views to the blog declaration is defensible because blog authoring genuinely applies to exactly one repository.
Chosen: A registered view receives the selected declaration and never declares one it belongs to. One rule in the seam, answered by capabilities alone.
Rejected: **Pin views to a declaration** — much less work, and it puts a second mechanism into the seam competing with the capabilities that already answer "may this render here", which every future consumer would then have to learn. **Support both, with blog pinning initially** — most flexible, and it ships two answers to one question before either is proven.
Reversibility: expensive — it is the shape of a seam published as a versioned package to consumer builds.

### 2026-08-03 — One notification transport: an HTTP webhook
Context: Open question 3. The brief put outbound notification in scope with the mechanism undecided, because an unwatched run stopping at a terminal state has to be able to reach the operator.
Chosen: An HTTP webhook, and only that. It covers Slack, Discord, Teams and most else that accepts an incoming hook, and it is what the design already assumed.
Rejected: **Webhook plus an email relay** — email reaches you when a chat client is closed overnight, which is exactly the 03:00 case; rejected for now as SMTP configuration and a second delivery path for a benefit one webhook already mostly provides. **Ship the interface and decide at deployment** — honest, and it defers a question that is cheap to answer now.
Reversibility: cheap — the outbox already models delivery, so a second transport is additive.

### 2026-08-03 — The audit log is hash-chained: tamper-evident, not tamper-proof
Context: Open question 5, raised when triaging the first redteam pass. Item 8 wants hatch use attributable, and `git.raw` is the one surface that can rewrite the log recording it. The answer had to land before `/contract`, because it fixes the audit line format and retrofitting a chain over a written trail is a migration.
Chosen: A per-line hash chain — sequence number, previous line's hash, own hash over the canonical serialisation plus that previous hash — spanning rotated segments, with the chain head mirrored into the structured store and verified end to end at boot. A broken chain is reported and never fatal, because refusing to start on a corrupt trail would hand anyone able to corrupt it a denial of service. The claim is precise: truncation and edited lines are detectable; a service-privileged rewrite of both the log and the mirrored head is not, so this is detection rather than prevention.
Rejected: **An external append-only sink** — genuinely tamper-proof rather than tamper-evident, and it survives volume loss too; deferred because it adds a deployment dependency the brief never scoped and makes an unwatched instance depend on a second service being reachable. Worth revisiting if such a target ever exists. **Accept refusal-time attributability as the whole claim** — free and honest, and it leaves item 8 claiming materially less than it appears to for the one surface that can rewrite its own evidence. **Refuse to start on a broken chain** — the strongest reading of an audit guarantee, and a self-inflicted outage trigger.
Reversibility: cheap now, expensive once lines exist — which is exactly why it was answered before `/contract`.

### 2026-08-03 — Volume provisioned generously; eviction is exceptional and notifies
Context: Open question 6. The eviction machinery, the watermark values and the four retention windows all depended on a number only the operator has.
Chosen: A volume of the order of 100 GB for roughly a dozen declarations — several times the working set. Watermarks at 85 % (request a maintenance pass, retention first, eviction only if that was not enough) and 95 % (refuse operations needing space). Eviction fires the notifier, because at this sizing a released clone means the estate is outgrowing its disk rather than that housekeeping ran. Retention defaults: audit 90 days at 64 MB segments, settled journal 30 days, delivered outbox 14 days, three pre-migration backups. All four are configuration.
Rejected: **Tight volume with routine eviction** — right for a small or shared volume, and it makes unpinned clones re-clone often, paying network time on first use and making eviction ordinary enough that its notification would become noise. **A volume so large eviction never fires** — simplest operationally, and it leaves the eviction path untested until the day it finally runs, which by then is the worst day to discover it.
Reversibility: cheap — every value is configuration, and the interlock's behaviour does not change with the thresholds.

### 2026-08-03 — The lock protocol is four rules, not one ordering
Context: The design's deadlock argument rested entirely on "materialisation before mutation, never the reverse". Review found the design's own disk-pressure path violating it: the watermark check fires after each mutation, eviction is covered by the materialisation mutex, so the post-mutation check acquires materialisation after mutation. Bounded waits would have degraded the resulting cycle into spurious `conflict`s rather than a hang, which is worse — the failure would have looked like contention, at disk pressure, in production.
Chosen: Four rules. The order stands; a caller holds the materialisation lock for the whole operation and releases in reverse; eviction never runs while the global mutation lock is held, so the watermark check requests a maintenance pass instead of evicting inline; and eviction refuses while a per-declaration active-operation count is non-zero. The counter is a non-blocking pin, not a third lock.
Rejected: **Order alone** — what the document said, and it is unsound. **Release the materialisation lock after the ensure step** — the intuitive scope for it, and it opens a window where eviction removes a clone between the ensure and the journal write, producing an intent record with an unre-derivable pre-state. **Make reads take the materialisation lock** — closes the read-versus-eviction race correctly and reintroduces exactly the blocking the read exemption exists to remove.
Reversibility: expensive — the clone store, dispatch, journal recovery and the eviction interlock are all written against it.

### 2026-08-03 — An unmaterialised declaration is servable; the concurrency argument was wrong, not the control flow
Context: Two statements could not both be implemented. The concurrency section justified concurrent clone-of-A-with-mutation-of-B by asserting no session can name a declaration until its clone is `ready`; the control flow made a session's `tools/call` the thing that triggers the clone.
Chosen: The control flow reading, because definition-of-done item 5 forces it — clone-on-demand means the call is the trigger, and the other reading leaves headless onboarding with no trigger at all. The safety argument is redone on the real property: a clone takes only that declaration's materialisation lock and never the global mutation lock. Discovery against a treeless declaration is now analysed rather than assumed away, and three states are distinguished — no clone, materialising, and `recovery-pending`.
Rejected: **Keep the unservable reading and add an explicit materialise operation** — restores the original safety argument verbatim, and it fails item 5's "a running instance picks it up and clones it" by requiring an operator step the item exists to remove.
Reversibility: cheap now, expensive once session establishment, discovery filtering and the clone store each encode an answer independently.

### 2026-08-03 — Grants, tokens and revocation are modelled; a grant epoch makes a frozen session narrowable
Context: Durable grants are definition-of-done item 12's headline departure and item 20 requires revocation documentation, yet OAuth clients, grants and tokens appeared once as a phrase in a storage-kinds row and were never modelled. No revocation existed anywhere — no capability, route, view or entity. Combined with a session grant frozen for the session's lifetime, the operator's only revocation mechanism during an incident was restarting the container.
Chosen: Three entities with `revokedAt` timestamps rather than deletes, cascade evaluated at check time, plus a `grantEpoch` per declaration that dispatch compares against the epoch a session froze at. A moved epoch forces a recomputation that can only narrow, so both properties hold at once: nothing at runtime widens a live session, and a revocation lands on the very next call. Revocation is console-only under a new `auth.manage`.
Rejected: **Recompute the grant on every call** — simplest, and it discards the prior art's fixed-at-`initialize` rule, letting a widened declaration grant reach a live session. **Keep the freeze and accept revocation-at-session-end** — what the document said, and it is a hole exactly where it matters operationally. **Delete revoked rows** — smaller store, and a store that forgets what was revoked cannot answer the question the revocation was raised to answer.
Reversibility: expensive — revocation cuts across authorization, session lifecycle, the store schema, the console and the contract.

### 2026-08-03 — The global mutation mutex stays; the throughput ceiling is stated instead
Context: Fetch and push take the global mutex, and the lock table claimed a hold time of "milliseconds to seconds" — false for a network transfer, and unenforced, since only the clone had a cap. At a hundred declarations a one-line commit can queue behind a transfer on an unrelated repository.
Chosen: Keep global serialisation. Correct the table, give fetch and push their own 300 s caps, and record the ceiling as an honest limit naming the condition to revisit it.
Rejected: **Per-declaration mutation locks** — raises throughput and breaks the invariant every other part of the design is written against, that a crash leaves exactly one half-done operation, which is what makes recovery classification tractable. Revisit only with that invariant reopened. **Leave the column as written** — an unenforced assertion that reads as a guarantee.
Reversibility: expensive to change later, which is why the revisit condition is named rather than left implicit.

### 2026-08-03 — Boot starts transports before recovering; recovery is per-declaration and lazy
Context: The boot path re-derived every clone's state and ran the recovery pass for every declaration before transports started, both involving git subprocesses per clone. At a few hundred clones a restart means minutes of total unavailability, to recover state concerning at most one declaration — so the thing the journal makes safe becomes the thing the operator avoids.
Chosen: Readiness and transports first. A declaration with unsettled entries is `recovery-pending`, serves reads, refuses mutations, and recovers on first use or a background sweep. Boot also gained a pending-scheduled-job re-validation sweep, so an image upgrade that renames a tool or changes a schema surfaces next to the fingerprint checks that caused it rather than weeks later at fire time.
Rejected: **Eager recovery before readiness** — the stronger guarantee, kept where it is load-bearing (no mutation on an unrecovered declaration) and dropped where it was only tidy.
Reversibility: expensive — servability, readiness semantics and the `needs-attention` blocking model move together.

### 2026-08-03 — `RepositoryConfig` is read from the working tree; both guards stay declined
Context: A `/redteam` finding observed that the design never said which ref the config is read from, and that `requiredChecks` defines what "green" means to the unwatched flow of item 13. Acting on it, this session added the `origin/<base>` read and a default exclusion of the config path from `writablePathPrefixes` — then discovered on verification that "Repository config is descriptive; no permission-ceiling mechanism" had already considered **both** guards and declined both, recorded verbatim as "No, none of that is needed, not today" and "Irrelevant now." That entry also names its own reopen condition: a permission-shaped field being *added* to repository config. No field was added, so the condition had not fired and the change had reversed a ratified decision without saying so.
Chosen: Revert both. Config is read from the working tree, as the prior art does; the cache is keyed by declaration and `HEAD` and invalidated when either moves. The exposure is restated in `10-design.md` as known and retained, pointing here rather than re-arguing it.
Rejected: **Keep the guards and supersede the earlier decision** — the recommended option, on the grounds that item 13's unwatched flow is a standing property a caller-authored gate defeats; not taken, and the earlier decision's own note already saw that reach and chose not to act. **Base ref for `requiredChecks` only** — targets the one field that matters, at the cost of a per-field source rule every future config consumer has to know.
Consequence: A branch can still alter which checks its own run waits for. That was true before this session and is true after it; what changed is only that the design now says so in the open rather than leaving it to be found.
Reversibility: cheap — both guards sit outside the config format, which is why the original decision could defer them without cost.
Note: The cache-invalidation rule is retained, since it is a correctness rule about stale reads rather than one of the two declined guards.
Superseded in part 2026-08-03 by "`RepositoryConfig` is read at point of use; the cache is dropped" above — there is no longer a cache to invalidate. **Both declined guards remain declined**, and the working-tree read is unchanged; only the caching decision moved.

### 2026-08-03 — Nine contained gaps closed together
Context: The same review found nine defects that were each a missing paragraph rather than a missing design: no exit from `attention`, lockout recovery present only as the word "break-glass", notifications dropped silently, reads racing eviction, `declaration.manage` described as a configurable default when the session model forbids it structurally, no retention policy for four append-only stores, no console CSRF or session lifecycle, a credential-failing mark with no clearing rule, and scheduled-job validation described as creation-only.
Chosen: Close all nine in one pass — `attention.resolve` and `auth.manage` capabilities with the three operator views that exercise them; recovery codes plus break-glass, stated as independent of each other and of the identity provider; failed outbox rows surfaced rather than dropped, and a notify-on-recovery rule; eviction gated on the active-operation count; structural rather than configurable phrasing for the operator-only capabilities; a retention table covering audit, journal, outbox and pre-migration backups; cookie, CSRF, timeout and logout rules in L5; a credential mark that clears on observed rotation or by hand; and fire-time plus boot-time job re-validation.
Rejected: **Defer them to `/contract` or `/slices`** — each is small enough to look deferrable, and together they are the difference between a design that survives its first incident and one that discovers its gaps during it.
Reversibility: cheap individually; the retention and revocation halves become migrations once data exists.

### 2026-08-03 — `git.raw` writes two audit lines
Context: The audit entry carries result kind and changed paths — post-execution facts — while the hatch was specified to refuse to run if its line could not be written, and the boundary table claimed no state left behind. One line cannot both precede execution and contain its result. An earlier edit the same day narrowed the durability claim but left this sequencing untouched.
Chosen: An intent line carrying the argument vector before the child process starts, and an outcome line carrying the result afterwards, correlated by `operationId`. Only the intent append can abort the call. A failed outcome append is a gap in the trail, not an unlogged execution, and the boundary table now says so.
Rejected: **One line written after execution** — keeps the entry shape, and forfeits the only property item 8 claims for the hatch. **One line written before, without the result** — preserves the refusal guarantee and makes the hatch the one operation whose outcome the audit trail never records.
Reversibility: cheap — a sequencing decision in one module.

### 2026-08-03 — `git.raw` redteam finding triaged: audit integrity is the defect, the rest is already claimed
Context: A `/redteam` pass by Codex filed one BLOCKING finding — that `git.raw` collapses the repository and authority boundaries, because command execution reached through git's extension points can touch a sibling clone, the structured store, the audit log, or another declaration's credential resolver, and pinning the working directory does not confine a child process. The execution premise is correct and the design already concedes it. What had to be settled was which of the named consequences the documents actually claim to prevent.
Chosen: STRUCTURAL, scoped to audit integrity. One consequence is a genuine defect: the boundary table claimed durable attributability for the hatch while the same hatch can rewrite the JSONL afterwards, which is a document contradicting itself rather than a risk the brief accepted. The claim is narrowed to refusal at call time, the reachable surface is now stated explicitly in `10-design.md` § The escape hatch's residual risk, and tamper-evidence becomes open question 5 — it wants answering before `/contract`, because the answer fixes the audit line format.
Rejected: **BLOCKING as filed** — would carry a blocking finding into `/contract`; rejected because the blast radius claimed rests on two boundaries the documents never asserted. **Per-declaration credential isolation as a violated boundary** — the brief defers this explicitly and claims only that a credential is not *given* to an operation outside its declaration, not that it cannot be reached, so reaching one via the hatch is inside what is claimed. **The no-cross-repository non-goal as a containment guarantee** — it is a scope statement about operations never being treated as one unit, not a security boundary. **Reopening the hard floor** — considered and declined in the ratified brief; a redteam finding does not reopen a brief decision. **Recording the triage without changing the design text** — leaves "pinned working directory" reading as more confinement than it delivers.
Reversibility: cheap for the wording; the tamper-evidence answer behind open question 5 is expensive once the audit format is written.

---

> The block below was produced by `/design` on 2026-08-03 and is what `10-design.md` stands on.

### 2026-08-03 — Capability authority is a four-layer lattice that only narrows
Context: The brief flagged build-time-versus-deploy-time locking as something `/design` must settle: `MCP-NEXT.md` fixes the contract at build time and fingerprints it, while the brief describes the lock as fixed at deploy time, per instance. A separate open item recorded that the prior art's per-consumer profiles and the brief's per-deployment lock are different granularities with an undesigned relationship.
Chosen: Four layers, each a subset of the one above — contract set (image build, fingerprinted), deployment ceiling (deploy configuration), declaration grant (runtime data, per repository), session grant (actor profile intersected with OAuth scopes). The effective set for any call is the intersection. No operation anywhere adds a capability to a set. Both timings are true because build time sets a maximum and every later layer only narrows.
Rejected: **Compile the contract per deployment** — makes the lock literally what the brief describes, and breaks the fingerprint, since a contract baked at build cannot enumerate repositories declared later. **Let deploy-time configuration widen what the image ships** — the obvious way to make one image serve differently-privileged deployments, and it destroys default-deny, because the running tool set would stop being a subset of the reviewed one. **Two unrelated mechanisms, one per-deployment and one per-consumer** — closest to the prior art, and it leaves the per-repository dimension with nowhere to live.
Reversibility: expensive — every enforcement point, the declaration format and the contract's capability field all sit on it.

### 2026-08-03 — MCP sessions are repository-scoped; the resource indicator is the repository
Context: `MCP-NEXT.md` §9.4 omits a tool from `tools/list` when the session lacks its capabilities, and §13 requires capability filtering to affect discovery and dispatch. With one instance serving many repositories and one listing per session, a per-repository grant could only be enforced at dispatch — weaker than the rule, and it forfeits the registration-is-the-boundary property that carries the prompt-injection threat model.
Chosen: An MCP session binds to exactly one declaration at `initialize`. The canonical MCP URI is `/mcp/{declarationId}`, so the OAuth resource indicator *is* the repository. Discovery and dispatch both filter on the full intersection. The operator console session is unscoped and spans every declaration, because it has to aggregate. The repository stays a required field in every tool's input schema on every surface.
Rejected: **Repository-agnostic sessions, repository as a parameter only** — simpler and identical to the HTTP surface; rejected because per-repository narrowing then reaches dispatch only. **An optional repository field defaulted from the session binding** — better agent ergonomics, and the input schema would mean different things on different surfaces. A scoped session that passes the wrong repository gets `authorization` instead.
Reversibility: expensive — it sets the MCP URI shape, the OAuth resource identifiers, and therefore every issued grant.
Consequence: This also settles the logged tension about per-declaration tool sets varying by host. A `generic` declaration's grant cannot contain `host.*` capabilities, so the host-specific tools are filtered out of that session's listing. The contract still fixes one tool list per image.

### 2026-08-03 — One composed image, one deployment
Context: The brief left deployment topology explicitly open, bearing on what "a common place" means and on what the console aggregates. The layered-image decision (base plus derived) reads naturally as one container per consumer.
Chosen: One composed image carrying every layer the operator wants, deployed once. One login, one console, one storage volume, one instance lock. Consumer tools and views ship in the image for every repository and are withheld per declaration by the capability lattice.
Rejected: **A base deployment plus one container per derived consumer** — cleaner separation of consumer code, and it produces two consoles, two logins and two URLs, which is the "no common place" problem the project exists to solve; it also fragments one-instance-many-repositories into one instance per consumer. **A base deployment plus an aggregating console above it** — preserves separation and keeps one surface, at the cost of building an aggregation layer whose only job is to undo the split.
Reversibility: expensive — the storage lock, the console's information architecture and the session model all assume a single owner.
Consequence: The blog consumer's ~16 authoring tools and its two views are present in the image for repositories they make no sense for. That cost is paid by the lattice rather than by a second mechanism, which is the reason the lattice covers views as well as tools.

### 2026-08-03 — The escape hatch is a capability inside the lock, not a bypass
Context: Two logged open items. Deployment-time locking and the hatch were unreconciled — either the hatch is a capability granted or withheld per deployment, or it sits outside the lock. And the hatch conflicts with the prior art's central property, that the tool surface itself is the safety boundary.
Chosen: `git.raw` is a declared tool in the contract requiring its own capability and scope. It is withholdable at deploy, per declaration and per session, and wherever withheld it is **not registered** — preserving registration-as-boundary for every session that lacks it. It refuses to run if its audit line cannot be written, since attributability is the only property the definition of done claims for it. It runs a fixed executable with an argument vector, no shell, pinned working directory, system and global git configuration disabled, and a neutral home.
Rejected: **The hatch sits outside the lattice** — the literal reading of "full git is reachable", and it gives the deployment lock an exception large enough to contain every operation the safety gate blocks. **A hard floor no surface can cross** — the most falsifiable guarantee, already considered and declined in the brief; recorded as known and retained, not re-litigated. **Restrict the hatch to the console** — also already declined in the brief; the operator can now reach that posture by configuration without the design mandating it.
Reversibility: cheap to tighten (withhold it), expensive to loosen once sessions hold grants naming it.
Known and retained: an argv-level git hatch remains reachable to command execution through git's own extension points. The design says so plainly rather than implying the constraints are sufficient.

### 2026-08-03 — Clones are an evictable cache with a safety interlock
Context: The brief left the storage policy to `/design` — evictable cache, retained until the operator intervenes, or a per-declaration cap — with repository count unbounded and the standing refusal that no clone holding uncommitted or unpushed work may be discarded.
Chosen: Evictable, LRU by last operation, gated by a safe-to-evict predicate recomputed at eviction time: clean tree and index, no branch ahead of its upstream, no commits unreachable from `origin/<base>`, no stash, no open journal entry, and not `pinned`. When nothing is safe to evict, the operation that needed the space is refused and names what is blocking it. The service never deletes to make room.
Rejected: **Retained until the operator intervenes** — never surprises anyone, and it turns unbounded repository count into a disk outage that arrives as a write error mid-operation. **A per-declaration size cap** — bounds total size predictably, and evicts by an arbitrary rule rather than by what is safe to lose.
Reversibility: cheap — the predicate and the trigger are separable, and pinning everything reproduces the retained policy.

### 2026-08-03 — Restart recovery is an intent journal, not state inference
Context: Definition-of-done item 14 requires that a restart mid-operation *recovers* rather than merely detecting that something was interrupted. The brief notes that this needs intent recorded before an operation acts, which nothing in the prior art does.
Chosen: A durable journal entry written under the mutation lock, before the first side effect, carrying pre-state and per-step progress. At boot, every entry not settled is re-classified against actual repository state as not-started, completed, or partial; partial either runs the operation's declared resume step or parks the declaration in `needs-attention` with mutations blocked. Failing to write the intent record aborts the operation.
Rejected: **Infer state at boot from the repository alone** — no new persistence, and it cannot distinguish "never started" from "half applied" for any operation whose first step is idempotent, which is most of them. **Detect and report only** — the prior art's behaviour, and explicitly what item 14 rules out.
Reversibility: expensive — every mutating operation acquires an obligation to declare pre-state capture and resume behaviour.
Note: recovery never discards work to reach a clean state. "Recovers" means deterministically classified and either resumed or safely parked.

### 2026-08-03 — stdio sessions own no storage; the instance lock is an advisory OS lock
Context: The brief requires an always-on container plus a short-lived process per stdio MCP session, "two lifecycles that must stay consistent with each other", and separately requires that two instances against one storage volume are prevented rather than discouraged, including after an unclean kill left a stale lock.
Chosen: The instance lock is an exclusive advisory OS lock held open on a lease file at the volume root for the process's lifetime; the kernel releases it on death including `SIGKILL`, so there is no stale lock to reason about. The lease contents are diagnostic — they name the holder in the refusal message. A stdio process is a thin transport proxying to the always-on instance over HTTP; it never opens the volume, never takes a lock and holds no clone.
Rejected: **A lease-timestamp file with a staleness threshold and no OS lock** — works across hosts, and it has to guess how long is too long, which is wrong in both directions. **Each stdio process opens the volume** — matches the prior art, and it is the second-instance case wearing a different hat: either it defeats the lock or the lock defeats it. **stdio gets its own volume** — no contention, and two divergent sets of clones and grants for the same repositories.
Reversibility: cheap for the lock, moderate for the stdio proxy.
Note: the advisory lock protects one host. A volume bind-mounted from two hosts is unprotected, which is the "no distributed or multi-node concurrency" non-goal restated where it bites.

### 2026-08-03 — Two lock classes with a fixed order; a bounded queue, not reject-on-contention
Context: Two live options were retained for `/design`: rejecting the second caller rather than queueing, and the earlier decision that mutations serialise globally while reads and waits do not. Definition-of-done item 5 additionally requires that a running instance clones a newly declared repository *while continuing to serve every other repository*, which a global lock held for a 300-second clone cannot do.
Chosen: A global mutation mutex covering working-tree, index, `HEAD`, ref, fetch and pull-request mutations, plus a per-declaration materialisation mutex covering the initial clone and eviction. Acquisition order is always materialisation before mutation, never the reverse, which is the whole deadlock argument. Contention on the mutation lock queues FIFO with a bounded wait and a bounded depth; exceeding either returns `conflict` naming the holding operation.
Rejected: **Reject the second caller immediately** — better for agents, which handle an explicit error more gracefully than a long block, and pure friction for the console's short bursts of quick mutations. The bounded queue is both. **One lock for everything including clones** — simplest failure model, and it makes item 5 unreachable. **Per-repository mutation locks** — the natural fit for one-instance-many-repositories, and it reverses the global-serialisation decision and makes the failure model several half-done operations rather than one.
Reversibility: cheap for the queue bounds, expensive for the lock classes.
Note: a lock-free read can observe a repository mid-mutation. Read results carry the last settled `operationId` and a `mutationInFlight` flag rather than being made atomic, because taking the lock to read reintroduces the blocking the exemption exists to avoid.

### 2026-08-03 — Declaration management is operator-only, behind a remote-host allowlist
Context: The brief names `repo_declare` as an example generic tool while a binding non-goal states that a caller can never hand the service a token or a repository URL at call time. A caller able to declare a repository could attach an existing credential reference to a remote it controls and harvest the token from the first push.
Chosen: Declaration management requires `declaration.manage`, which the deployment default withholds from every MCP session profile; it is reachable from the operator console and API. Independently, a declaration's clone URL host must be on a deployment-level remote-host allowlist, and each credential reference carries its own allowed-host constraint. Two independent guards, so the property does not rest on the capability alone.
Rejected: **Declaration tools exposed over MCP** — the symmetric reading of "one canonical domain service per operation", and it opens exactly the credential-redirection route the non-goal exists to close. **Declarations held only in deployment configuration** — closes it absolutely, and makes definition-of-done item 5 (onboard by declaration alone, no restart) unreachable.
Reversibility: cheap for the capability default, moderate for the allowlist.

### 2026-08-03 — Credential isolation is scoped lookup, not an enforced boundary
Context: Deferred by an earlier decision. One process holding every credential can deliver "not given to", not "cannot be reached", and the brief's wording was softened accordingly rather than left asserting something undelivered.
Chosen: A declaration names a credential *reference*, never a value. A broker resolves the reference at the moment of use, checks it against the target host, and hands the value only into a child process's environment by name, so it never appears in a process listing and never reaches a handler. The claim stays "not given to an operation outside its declaration".
Rejected: **A process or user boundary per declaration** — the only thing that makes "cannot be reached" true; rejected because it multiplies memory across an unbounded repository count and breaks the in-process global mutation mutex, which would then need a cross-process lock the non-goals exclude. **An external secret store fetched per operation** — strongest and keeps secrets out of the container entirely; retained as a live option and now narrowed to a resolver choice (see `10-design.md` open question 1). **One shared credential** — already rejected when per-declaration credentials were chosen.
Reversibility: moderate — the reference-and-resolver shape is what a later enforced boundary would slot into.

### 2026-08-03 — Structured state in SQLite; the audit log stays a separate append-only file
Context: The design needs atomic multi-row updates for journal classification, durable OAuth grants across restarts (definition-of-done item 12), declarations, clone metadata, scheduled jobs and a notification outbox. `MCP-NEXT.md` §12.2 already prefers SQLite for durable token storage unless a spike shows its container cost disproportionate. This is a new dependency and needs the alternatives named.
Chosen: SQLite on the named volume for structured state, with explicit forward-only migrations and a timestamped backup taken before each migration runs. The audit log stays JSONL on the volume, separate.
Rejected: **JSON files for everything** — no new dependency and matches the prior art's `schedule.json`; rejected because recovery classification and grant rotation need atomic multi-row updates that a write-temp-then-rename file cannot give. **SQLite for the audit log too** — one store to back up, and it makes the audit trail share a failure mode with the thing it audits. **An external database** — a deployment prerequisite the brief never asked for, against a single-operator container app.
Reversibility: expensive — the schema and the migration policy propagate into backup, restore and rollback procedure.
Note: forward-only migrations plus definition-of-done item 18's tested rollback are only compatible because of the pre-migration backup. Without it, rolling back the image cannot roll back the store.

### 2026-08-03 — One result envelope, widened to eight kinds, with a rule that generates `isError`
Context: The prior art's envelope has four kinds (`success`, `validation`, `precondition`, `infrastructure`) and sets `isError` only for `infrastructure`, because a gate correctly reporting three bad tags executed perfectly. `MCP-NEXT.md` §9.3 defines seven categories including `authorization`, `conflict`, `upstream` and `timeout`. Two vocabularies cannot both be the contract.
Chosen: One envelope, eight kinds, `isError` derived from a single rule — true when the failure is about the service or its dependencies (`upstream`, `timeout`, `infrastructure`), false when it is about the request or the repository state (`validation`, `precondition`, `conflict`, `authorization`). Token, audience and issuer failures never enter the envelope; they are transport-level `401` with a resource-metadata challenge, because the caller has to be told where to authenticate. Scope and capability failures at dispatch do produce an `authorization` envelope, and are audited.
Rejected: **Keep the prior art's four and map the rest onto them** — no migration for existing consumers, and it collapses distinctions the runtime pipeline needs to make. **Adopt §9.3's seven verbatim** — no reconciliation work, and it drops `success` and the `validation`-as-normal-result semantics that make the gate tools honest. **Per-kind `isError` decided case by case** — flexible, and it guarantees drift, because nobody can restate the rule from the table.
Reversibility: expensive — it is the client-visible shape of every result on every surface.

### 2026-08-03 — The scheduler holds one registry-named operation, not a publish
Context: The brief calls for the scheduler to be generalised into a hold-and-act mechanism taking the operation as a parameter, and calls it a redesign rather than a move. "The operation as a parameter" sits close to both the workflow-engine non-goal and the no-runtime-module-resolution rule.
Chosen: A job names one tool from the compiled registry, annotated schedulable, with input validated against that tool's schema at creation. It dispatches through the same pipeline as any caller under a scheduler actor profile. The creator's effective capability set is frozen on the job and re-intersected with the current grant at fire time, so a job can lose capability but never gain it. The prior art's explicit per-job missed-tick policy is inherited whole.
Rejected: **An ordered sequence of tools** — enough for stage/commit/push/PR/wait without becoming a language, and it is the flows layer the brief defers. **Keep a publish-shaped tool and parameterise it** — smallest change, and it carries the blog's shape into the generic surface, which is the coupling this extraction exists to remove. **Re-derive capability at fire time only** — simpler, and it lets a job created under a narrow grant execute under a later wider one.
Reversibility: cheap.

### 2026-08-03 — Console extension via a versioned package consumed at the derived build
Context: Logged as deferred to `/design`. Extension happens at image build, but the console is a separate frontend project and a bundle must be built to gain routes.
Chosen: The base publishes its console as a versioned package — sources, view-registration types, build entry. The derived image's build consumes it and produces the bundle. The bundle's asset manifest is hashed into a console fingerprint, separate from the contract fingerprint; both are verified at startup and reported by the version endpoint, and a mismatch is fatal. A registered view declares the capabilities it needs and renders for a selected repository only when that repository's grant contains them.
Rejected: **A prebuilt bundle that discovers views at runtime** — no consumer build step, and it puts the UI outside anything fingerprinted, defeating the reason image-build extension was chosen. **The derived image rebuilds from base sources copied out of the base image** — no extra publishing step, and no version pinning and no type checking across the seam. **The consumer forks the base console** — nothing to maintain across the seam, and every base improvement becomes a merge.
Reversibility: expensive — an extension seam is hard to retrofit, and this one is also a published package boundary.

### 2026-08-03 — `gh` kept, behind a host-adapter interface
Context: Retained as a live option by an earlier decision, which noted the unbounded-targets decision would force the question. Roughly a third of the generic tool set is GitHub-shaped.
Chosen: One host-adapter interface with a single implementation, GitHub via `gh`, isolated in one module. A declaration states its host; `generic` gets local git only and no `host.*` capabilities. A per-credential request budget with jittered backoff sits in front of the adapter, because unbounded repositories multiplied by polling monitors reaches the host's rate limits before disk becomes binding.
Rejected: **Call GitHub's REST and GraphQL APIs directly** — one less binary in the image and honest for a GitHub-only feature set; rejected because parity against captured fixtures is a definition-of-done item and swapping the host client during that migration adds risk with no stated benefit. The interface keeps the swap additive. **A host abstraction proven against a second implementation** — the only thing that makes "no assumptions about host" fully true, and materially the largest option with no second host in evidence.
Reversibility: cheap — the interface is the seam, and the prior art already isolates `gh` in one module.

### 2026-08-03 — Federation is OIDC with a subject allowlist; TOTP recovery is codes plus volume break-glass
Context: The brief requires one operator identity provable two ways, federation over "one standard protocol with a configurable issuer", and enforced TOTP with a working lockout-recovery path and no second operator to let you back in. A logged open item noted that an external provider will happily assert many identities and something must reduce that to one authorised subject.
Chosen: OIDC as the protocol, matching `MCP-NEXT.md` §5.4's preferred external-authorization-server mode. The deployment configures an issuer and an allowlist of acceptable subject claims, all of which map to the single operator identity — many credentials, one identity. Recovery is single-use codes generated at enrolment and stored hashed with the remaining count reported, plus an out-of-band break-glass: a one-time reset token placed in the storage volume by whoever has host access, consumed at next login and audited.
Rejected: **SAML** — broader enterprise reach, and a second protocol family alongside the OAuth the service already speaks in both directions. **Accept any subject the configured issuer asserts** — simplest, and it makes the identity provider's user list the service's; a single-operator system with an implicit multi-user door. **Recovery codes alone** — no host-access dependency, and it fails exactly the case item 10 names: codes lost along with the authenticator.
Reversibility: cheap for the allowlist, expensive for the protocol.
Note: break-glass reduces recovery to volume access, which is the operator's real root of trust. That is stated rather than hidden — anyone who can write to the volume can already replace the image.

### 2026-08-03 — Outbound notification is a webhook-first outbox on terminal states
Context: The brief reopened outbound notifications as in scope with the mechanism undecided, on the grounds that an unwatched run stopping at a terminal state must be able to reach the operator, otherwise "unwatched" means "unnoticed".
Chosen: A notifier module behind one port with a single shipped transport — an HTTP webhook POST to an operator-configured URL — fired on terminal states an unwatched caller cannot see: merge conflict, failed required check, wait timeout, recovery parked in `needs-attention`, and eviction refused for disk pressure. Delivery goes through a durable outbox with bounded retry, never blocks the operation it describes, and logs on exhaustion.
Rejected: **Email first** — reaches the operator without another service, and it needs SMTP configuration and carries deliverability failure modes that are themselves silent. **An MCP server-initiated notification to the connected client** — no extra transport, and no client is guaranteed connected, which is the definition of unwatched. **No notifier, rely on the console** — smallest, and it makes item 13's standing property depend on the operator looking.
Reversibility: cheap — one port, one adapter.

### 2026-08-03 — `.gitattributes` pins LF; `core.autocrlf` overridden per repository
Context: Every commit warned "LF will be replaced by CRLF the next time Git touches it". `core.autocrlf` is `true` on the primary Windows host, so checkouts would carry CRLF while the house convention in `AGENTS.md` is LF. This project ships a container with an entrypoint script, and a shell script checked out with CRLF fails inside a Linux container with a bad-interpreter error naming neither the script nor the line endings.
Chosen: `* text=auto eol=lf` in `.gitattributes`, plus explicit `binary` for raster and archive types. One file, effective on every host and every clone regardless of local git configuration.
Rejected: **Force LF for scripts only** — narrower, and it leaves two rules to remember whenever a new file type appears. **Defer until the first script exists** — which is exactly when someone is already debugging a container that will not start. **Set `core.autocrlf=input` globally on the host** — fixes every repository at once and silently changes behaviour for the other twelve in the estate.
Reversibility: cheap, though a later change would rewrite the working tree of every clone.

### 2026-08-03 — Tool renaming is a clean break at cutover, no aliases
Context: Roughly 30 repository-generic tools carry a `blog_` prefix. `MCP-NEXT.md` §7.5 makes tool names public API identifiers and requires a documented deprecation period or an explicit major version change to rename one. `SubZeroDev.Blog` is a live consumer of every one of them.
Chosen: Operation-descriptive names from first release, with `SubZeroDev.Blog` migrating in the same coordinated cutover. No aliases, no deprecation window. Gated as definition-of-done item 21: no tool ships under a name intended for removal.
Rejected: **Aliases for a stated window, then removed** — follows §7.5 literally and lets the two repositories move independently; rejected because every alias is a removable name sitting in `tools/list` for an agent to pick, and doubling the tool list during the window works against the registration-is-the-boundary principle. **Aliases kept permanently** — nothing ever breaks, and the generic surface carries `blog_` names forever, which is the coupling this extraction exists to remove. **Defer to `/contract`** — naming is a contract concern, but the policy determines how the Blog cutover is sequenced and was needed sooner.
Reversibility: expensive after release — a shipped name is a published identifier.
Note: §7.5's protection exists for consumers an author does not control. Here both repositories and the sole operator are the same person, so a deprecation window buys nothing that a coordinated change does not.

### 2026-08-03 — Deliverable 1 is new construction; `MCP-NEXT.md` is a plan, not a codebase
Context: `/brief-check` found the brief asserting "both are extractions of working code, not new invention" while `MCP-NEXT.md` opens with "Status: proposed; no behavior described in this document is implemented until the corresponding phase is merged and validated." The contract, compiler, registry, fingerprint, adapters and resource server do not exist anywhere.
Chosen: Build MCP Next in this repository. Deliverable 1 is eight phases of new construction carrying design risk; deliverable 2 remains extraction of proven code carrying migration risk. The false claim has been struck from the brief rather than softened.
Rejected: **Extract the working v1 structure and leave contract-first as a plan** — keeps the extraction framing honest and defers default-deny indefinitely. **Extract now, migrate to contract-first later in this repository** — two migrations for `SubZeroDev.Blog` instead of one, each small enough to finish. **Contract and registry new, everything else reused** — default-deny early without all eight phases; the closest rejected option and worth revisiting at `/slices` if the full build proves too large.
Reversibility: expensive — it sets the size and sequencing of the entire project.
Consequence: The two deliverables have different risk profiles and must not be planned as one kind of work. `/slices` should not interleave them as though both were transcription.

### 2026-08-03 — The mutex covers mutations only, not reads or waits
Context: The brief said "one operation at a time, globally across all repositories". `blog-mcp` serialises repo-mutating calls only — `blog_diff` and every read tier run outside the mutex — and every `wait_*` tool caps at 1800 seconds. Under the literal reading a single CI wait would hold every repository for up to half an hour.
Chosen: Repo-mutating operations serialise globally. Reads and monitoring waits run outside the lock.
Rejected: **Everything including waits** — simplest failure model, and unusable past one repository. **Waits yield between polls** — keeps long monitors from blocking at the cost of a wait observing state changing underneath it. **Per-repository mutation locks** — would reverse the global-serialisation decision and make the failure model several half-done operations rather than one.
Reversibility: cheap.

### 2026-08-03 — Any host for local git; pull-request tooling is GitHub-only
Context: "Any git repository, unbounded" sat against a generic tool set of which roughly a third is GitHub-shaped — `create_pr`, `auto_merge`, `pr_status`, `check_status`, `deploy_status`, `verify_published_url` — plus `required_checks` and `deploy_workflow` in the declaration format.
Chosen: Local git works against any host. Pull requests, checks, merges and deploy monitoring are GitHub-only and unavailable elsewhere. A declaration states its host and gets the tool set that host supports.
Rejected: **GitHub-only, "unbounded" meaning count alone** — smallest and most honest, rejected as too narrow. **A host abstraction proven against a second implementation** — the only reading that makes "no assumptions about host" fully true, and materially the largest. **GitHub-only now with a seam kept for later** — costs design discipline and no second implementation; retained as a live option for `/design`.
Reversibility: moderate — adding a host later is additive if the seam exists, invasive if it does not.
Open: A per-declaration tool set varies by host, while the contract fixes the tool list per image and `tools/list` is decided per session. This is the same shape as the per-repository capability-narrowing question already logged, and the two should be resolved together.

### 2026-08-03 — Each managed repository carries its own endpoint configuration
Context: Generalises `blog-mcp`'s `.config/blog.json`, which already carries `clone_url`, `base_branch`, `required_checks`, `deploy_workflow` and `branch_prefixes` inside the target repository. Stated verbatim: "This will be built in such a way that the local repo will specify the config for it's endpoints."
Chosen: The managed repository declares the configuration for its own endpoints.
Rejected: **Configuration held entirely operator-side** — removes the escalation-by-commit risk outright, and forces every repository-specific detail through deployment configuration, which does not scale to unbounded targets and contradicts "onboarded by declaration alone".
Reversibility: expensive — it sets where the declaration format lives and therefore who can change it.

### 2026-08-03 — Repository config is descriptive; no permission-ceiling mechanism
Context: A concern was raised that repository-controlled config confers authority by commit — an actor able to write the file widens its own permissions. Two guards were proposed: a two-layer split allowing repository config to narrow but never widen beneath an operator ceiling, and reading config from `origin/<base>` rather than the working tree. Both were declined: "No, none of that is needed, not today" and "Irrelevant now."
Chosen: Repository config is descriptive only — base branch, required checks, deploy workflow, branch prefixes, as `.config/blog.json` already is. Authority stays operator-side in deployment configuration and capability profiles, matching how `blog-mcp` already separates repository facts from `BLOG_MCP_ALLOW_REMOTE` and `BLOG_MCP_READ_ONLY`. No ceiling mechanism, no authoritative-ref rule.
Rejected: **Two-layer split with narrowing only** — would make repo config safe to treat as untrusted, at the cost of machinery not needed while config carries no permissions. **Config read from `origin/<base>`** — would stop a feature branch changing the rules governing it, same cost, same reason. Both retained here as known and available, not lost.
Reversibility: cheap to add later — both guards sit outside the config format rather than inside it.
Reopen when: any permission-shaped field is added to repository config — anything a caller could set that widens what the service will do. At that point commit access becomes authority and both guards return. The concern was never about the config format; it was about whether the format carries permissions. It does not.
Third sighting, 2026-08-03: a third independent reviewer, and the second in succession, filed repository-controlled `requiredChecks` as BLOCKING — an agent setting it to `[]` on its own branch redefines "green" for its own change. Re-confirmed declined, unchanged. The reopen condition is a permission-shaped field being *added* to repository config, and none has been; three reviewers agreeing about the same unchanged facts is not new evidence, and the exposure below already named this exact field. Recorded so a fourth reviewer's finding is recognisable as knowingly held rather than missed. Options offered and not taken: the base-ref read, the write exclusion, and moving `requiredChecks` into the `Declaration` where operator-owned authority lives — the last of which would fire the reopen condition honestly, and remains available.
Known and retained: `blog-mcp`'s `loadConfig(repoRoot)` reads `.config/blog.json` from the working tree, so the file can differ per branch. With descriptive config the practical reach of this is limited to repository facts — though `required_checks` is one of them, so a branch can still alter which checks its own workflow waits for. Reported for the record; no action taken.

### 2026-08-03 — Workflow sequencing moves server-side as transactional composites
Context: The publishing sequence currently runs in the browser — `ComposeView` calls `/api/branch`, `/api/posts`, `/api/stage`, `/api/commit`, `/api/push`, `/api/pr` in order. `TODO-NEXT.md` §7.1 records the resulting incident (a commit stranded on `main` when branch creation re-based from `origin/main`) and §7.3 prescribes replacing client orchestration with one transactional preparation tool.
Chosen: The base exposes transactional composites that perform several git steps atomically, `prepare_publish_branch` being the worked example. A caller invokes one operation rather than sequencing six.
Rejected: **Primitives only, consumer orchestrates** — consistent with "workflows stay domain code" and carries forward exactly the pattern that stranded the commit. **Both, composites over primitives** — composites for known-dangerous sequences and primitives elsewhere; rejected as two ways to do the same thing with different safety properties. **Composites only, primitives behind the escape hatch** — the strongest safety reading; retained as a live option for `/design` since it follows naturally from the hatch decision.
Reversibility: expensive — it decides the shape of the public operation surface.
Note: This does not reopen the workflow-engine non-goal. A transactional composite is handwritten domain code with a fixed reviewed sequence — no declarative definition, no conditionals, not authored by a caller. The non-goal forbids the engine, not the composites.
Consequence: The safety gate becomes enforceable rather than advisory. A client cannot skip a step it never orchestrates.

### 2026-08-03 — The base ships an extensible console, not just a console
Context: `SubZeroDev.Blog` keeps `PostsView` and `ComposeView` (~42 KB, `ComposeView` alone 38 KB) while everything beneath them moves here. Those views need somewhere to live.
Chosen: The base console exposes routing, navigation and layout seams into which a consumer registers its own views. One UI, one login, consumer pages appearing as additional views.
Rejected: **Consumer runs its own separate UI** — clean separation, but two applications and two logins to operate. **Base console only, blog UI retired** — smallest scope, and discards a 38 KB authoring view that is in use.
Reversibility: expensive — an extension seam is hard to retrofit onto a console built as a closed application.
Note: This makes the base console a framework rather than an application, which is a real scope increase and has no precedent in the prior art.

### 2026-08-03 — Consumers extend by building a downstream image from the base
Context: An extensible console appeared to conflict with `MCP-NEXT.md`'s build-time contract fingerprint, which is verified at startup and fatal on mismatch — consumer views arriving later would sit outside the contract. Stated verbatim: "i can user docker to build from base."
Chosen: The base ships as a container image. A consumer builds its own image `FROM` that base, adding its views and its domain tools. Its contract is compiled and fingerprinted during *its* build, with the consumer's additions already present. Extension happens at image build time, never at runtime.
Rejected: **Runtime plugin registration** — would place consumer views and tools outside the fingerprinted contract, making the immutability guarantee cover only part of the running system. **Consumer forks the base console** — no shared seam to maintain, and every base improvement becomes a merge.
Reversibility: cheap — it follows the container model the prior art already uses.
Consequence: The apparent conflict was not real, and the contract-versus-declaration tension recorded in `## Open` was overstated. The contract enumerates which operations exist and is fixed per image; declarations enumerate which repositories exist and are runtime data; operations take a repository as a parameter. The two are orthogonal, and "onboard a repository by declaration alone, no rebuild" survives.
Open: If each consumer is its own image and container, the deployment topology is no longer obviously "one instance". See `## Open`.

### 2026-08-03 — Scope is two extractions, and the split is three ways
Context: Scope stated verbatim as "two fold. 1 extract the generic mcp server. 2. implement a generic git access, already proven in the blog repo." Counting the running implementation's 46 registered tools showed roughly two-thirds are already repository-generic and merely carry a `blog_` prefix.
Chosen: Two deliverables — the generic contract-first MCP runtime specified in `MCP-NEXT.md`, and the generic git operations proven in `blog-mcp`. Both are extractions of working code rather than new invention. The resulting split is three ways: generic runtime here, generic git here, and ~16 blog-domain authoring tools remaining in `SubZeroDev.Blog`, which becomes a consumer.
Rejected: **Extract the runtime only** — leaves the git operations duplicated the next time a repository needs them, which is the original problem restated. **Take everything including authoring** — would make this repository own blog content operations, contradicting the `AGENTS.md` line that it does not own the contents of the repositories it manages.
Reversibility: expensive — it sets the package boundary and which repository owns which public tool surface.
Note: `blog_repo_status` is registered in `authoring.ts` despite being repository-generic. The extraction therefore cuts across files rather than between them, and a move-the-file migration will not work. Expect the seam, not the behaviour, to carry the risk.

### 2026-08-03 — This repository is the `mcp-next` extraction
Context: `blog-mcp/MCP-NEXT.md` specifies a generic, contract-first MCP runtime and states in §1 that "a second consumer is required before the reusable pieces move to a separate repository or independently versioned package." Its Phase 8 is an explicit extraction decision gated on duplicated needs, versioning requirements and independent release value. `SubZeroDev.Git` supplies all three.
Chosen: This repository hosts the generic runtime that document anticipates, plus the git domain operations built on it. `SubZeroDev.Blog` becomes a consumer of the runtime rather than its owner.
Rejected: **Second consumer, runtime stays in the Blog repository** — least disruption, and leaves a generic runtime living inside a repository whose subject is a blog, which is the same category error that made `blog-mcp` unable to serve a second repo. **Independent build, borrowing ideas only** — full freedom, at the cost of re-deriving a contract compiler, adapter layer and OAuth resource server already specified in detail. **Defer to `/design`** — the largest structural question in the project; leaving it open means design cannot size anything.
Reversibility: expensive — it decides which repository owns the runtime's release cycle and public contract.

### 2026-08-03 — Not a general workflow engine; flows deferred to a later layer
Context: `MCP-NEXT.md` §3 states as a non-goal that it "will not become a general workflow engine. Multi-step publishing remains Blog-Bot domain behavior rather than a generic contract feature." The brief's problem statement asks to "lock deployments to pre defined worflows", which read as crossing exactly that line. Clarified verbatim: "It is really SubZero.Gittify or .Git, and on top of that I will layer flows."
Chosen: Inherit the boundary. Each repository's workflow stays handwritten domain code behind the contract. What this project generalises is serving and locking, not authoring workflows. A flows layer sits on top later and is out of scope until the brief changes.
Rejected: **Workflows are the product** — generic declarative multi-step workflows across any repository; the most literal reading of the problem statement, and it would cross a boundary someone drew deliberately. **Declarative steps without branching** — an ordered sequence of existing tools, no conditionals or expressions; enough for stage/commit/push/PR/wait without becoming a language. Retained as the most likely shape of the future flows layer. **Defer to `/design`** — the most consequential scope question in the brief; design could not size the project without it.
Reversibility: cheap to add later by design — layering flows on top is the stated plan. Expensive to retrofit if the contract hardcodes single-step assumptions.
Consequence: "Lock deployments to predefined workflows" resolves to the contract deciding which *operations* an instance exposes, not to a workflow engine enforcing step order.

### 2026-08-03 — One operator identity; local credentials plus pluggable auth providers
Context: Authentication moved three times across the interview — multi-user auth chosen, then dropped for single operator, then restated as "user/password, or user/2fa, and oauth too", then extended to "user/password here, and generic auth providers". Reading `blog-mcp/src/serve/oauth.ts` showed its OAuth is an authorization server for MCP clients whose login delegates to the single-operator password, so it never conflicted with single-operator at all.
Chosen: One operator identity with a username. Provable two ways, both required: local username and password with 2FA available, and federation to a generic, vendor-pluggable external identity provider. Separately the service remains an OAuth authorization server for MCP clients. No accounts table, no roles.
Rejected: **Real accounts without roles** — several logins, all equal; contradicts the multi-tenancy non-goal. **Accounts with roles** — per-user reach over repos, workflows and the escape hatch; coherent with one-instance-many-repos and a substantially larger project that reopens concurrency. **Keep `blog-mcp`'s bare password** — nothing new to build, and no route to federation.
Reversibility: cheap for the local half, expensive for the provider half — a pluggable provider abstraction is hard to retrofit onto a hardcoded one.
Note: The two OAuth roles are distinct and must not be conflated. As authorization server the service authenticates MCP *clients*; as relying party it authenticates the *operator*. Only the first exists in the prior art.
Open: Federation and single-operator are in mild tension. An external identity provider will happily assert many identities, so something must reduce that to one authorized subject — an allowlist, a claim match, or similar. Recorded rather than re-asked; single operator has been stated four times and is not in doubt.

### 2026-08-03 — Credentials are per-declaration and isolated
Context: A consequence of one-instance-many-repos that no interview answer had reached. `blog-mcp` needed exactly one credential and took it from the environment; per-repo containers gave credential isolation for free. A single instance removes that property silently.
Chosen: Each repository declaration names its own credential. A workflow acting on one repository cannot reach another's.
Rejected: **One shared credential across every declared repository** — simplest and closest to the prior art, but any workflow on any repo could push anywhere that token reaches, which is precisely the blast radius the single-instance topology creates. **Per-declaration via an external secret store** — strongest, keeps secrets out of both the declaration and the container environment; rejected for now as a dependency and deployment prerequisite, and retained as a live option for `/design`. **Defer to `/design`** — would have left the sharpest security question in the project unanswered going in.
Reversibility: expensive — it constrains the declaration format and the storage layout.

### 2026-08-03 — One instance serves many repositories; `blog-mcp`'s one-repo-per-container model dropped
Context: `blog-mcp` binds one container to one repository — a single `BLOG_MCP_CLONE_URL`, a single `/workspace/repo`. The brief asks for "a common place" for all repositories, which that topology cannot provide without an aggregator above it. The two readings were logged as open and then resolved directly.
Chosen: One instance serving many declared repositories. Per-repo declarations, per-repo capability profiles, per-repo credentials in one process, and a console that aggregates across repositories.
Rejected: **One instance per repository** — follows the proven model exactly, makes deploy-time locking trivially coherent (the instance *is* the repo binding), and keeps serial operation true by construction; rejected because "a common place" then means only a consistent way to deploy, not one surface. **One instance per repository now, aggregating console later** — defers the hard problem without designing it out. **Many repos with per-repo locks and parallel operation** — the most capable reading; rejected in favour of global serialisation, see below.
Reversibility: expensive — credential scoping, storage layout, the declaration format and the console's information architecture all follow from it.

### 2026-08-03 — Globally serialised by an in-process lock; "no locking" retracted
Context: An earlier interview answer made "no queue, no locking, no contention handling" a binding non-goal. Reading `blog-mcp/src/exec/repoLock.ts` contradicted it: that lock exists because the UI, external MCP clients and the scheduler share one working tree and one HEAD, and without it concurrent branch switches corrupt HEAD and `git add` hits `index.lock`. This project has the same three surfaces, and now serves many repositories from one process.
Chosen: One operation at a time, globally across all repositories, enforced by an in-process lock. `blog-mcp`'s promise-chain queue is the precedent. The non-goal narrows to distributed and multi-node concurrency.
Rejected: **Genuinely no lock** — the reference's own comments record that this corrupts HEAD in practice. **Reject the second caller rather than queue** — arguably better for agent callers, which handle an explicit error better than a long blocking wait; retained as a live option for `/design`. **Per-repo locks with parallel operation across repositories** — the natural fit for one-instance-many-repos and the most capable; rejected to keep the failure model at exactly one half-done operation.
Reversibility: cheap to tighten, expensive to loosen — the serial assumption will spread through the workflow layer.
Note: The retracted non-goal was a category error worth naming. One-operation-at-a-time is the *outcome a lock produces*, not the absence of one.

### 2026-08-03 — `gh` CLI kept; only Actions-as-mechanism rejected
Context: An earlier decision recorded Actions and the `gh` CLI as dropped together, because the interview option that was chosen bundled them. `blog-mcp` depends on `gh` throughout — `src/exec/gh.ts` wraps `gh pr list` and `gh api graphql`, and `config.ts` carries `required_checks` and `deploy_workflow` naming Actions workflows it monitors. The bundled non-goal would have deleted the proven PR mechanism.
Chosen: Split them. The non-goal is "not a workflow dispatcher" — the container performs git itself rather than triggering a runner and waiting. `gh` stays as the route to pull requests, checks and merges.
Rejected: **Both out, call GitHub's REST/GraphQL API directly** — one less binary in the image and better aligned with "any git repository, unbounded" since `gh` is GitHub-only; retained as a live option for `/design`, since the unbounded-targets decision will force the question anyway. **Both out, pure git with no host API** — would gut the definition-of-done item requiring an agent to complete a change through a merged PR. **Drop the non-goal entirely** — loses a constraint that was genuinely meant.
Reversibility: cheap — `gh` is already isolated behind one module in the prior art.

### 2026-08-03 — Container service performs git directly; Actions and `gh` dropped
Context: The setup interview left the shape genuinely open, and it was logged above as `/design`'s first question — a service that dispatches workflows, or workflows that are the whole product. The brief interview answered it: the project builds a container app, and the container does the git work itself.
Chosen: A containerised service performing git operations directly. GitHub Actions and the `gh` CLI are non-goals, not implementation detail.
Rejected: **Workflows as the product, no service** — cannot serve an operator console or hold an MCP session, both of which the brief requires. **Service that dispatches Actions** — keeps the runner in the critical path for no stated benefit once the container can act directly, and makes every operation's latency and failure mode GitHub's rather than ours.
Reversibility: expensive — it sets the execution model the entire contract sits on.
Note: This contradicts the `AGENTS.md` identity section, which still names Actions and `gh` as the mechanism. Left standing deliberately; see `## Open`.
**Superseded in part** by "`gh` CLI kept; only Actions-as-mechanism rejected" (same date, above). The Actions half stands. The `gh` half does not — reading the prior art showed `gh` is load-bearing. Left in place rather than rewritten, per append-only.

### 2026-08-03 — Target repositories cloned on demand, not mounted from the host
Context: With Actions out, the container needs its own route to target repositories. `SubZeroDev.Blog`'s server works against a local working copy, so inheriting that was the obvious default.
Chosen: The container clones from the remote when a declaration is exercised, and manages its own storage lifecycle. Nothing pre-existing on the host is assumed.
Rejected: **Mount local clones from the host** — how the Blog server works today, but it ties the container to one machine's directory layout and contradicts "any git repository, unbounded". **Remote git protocol only, no working copies** — constrains which operations are expressible at all, for a saving the brief never asked for.
Reversibility: expensive — storage lifecycle, disk pressure, and clone caching all follow from it.

### 2026-08-03 — Single operator; multi-user auth rejected after being chosen
Context: Multi-user authentication was selected during the interview, then withdrawn when its cost was made explicit: real accounts mean two callers can act at once, which is exactly the contention the serial answer had already excluded. Both could not stand in a binding brief.
Chosen: Single operator. No accounts, roles, sessions, or per-user permissions. One caller, one repository at a time — no queue, no locking. Both are non-goals.
Rejected: **Many users, globally serialised operations** — the coherent reconciliation and the recommended option; makes auth meaningful while preserving the single-operation failure model, at the cost of building concurrency control. **Multi-user with real concurrency** — per-repo locking and conflict detection; a substantially larger project. **Accounts as login only, second caller rejected** — keeps the serial guarantee but pays for an auth system that buys nothing beyond a shared secret.
Reversibility: cheap to add auth later; expensive to add concurrency later, because the serial assumption will have spread through the workflow by then.

### 2026-08-03 — Full git behind an escape hatch, workflow as the default path
Context: `AGENTS.md` frames the product as git operations "behind a pre-defined workflow", which reads as workflow-only. The interview declined that non-goal and asked for full git with the workflow as default.
Chosen: The pre-defined workflow is the default path. Lower-level git is reachable by deliberately taking an escape hatch. The workflow path rejects unsafe operations; the hatch may reach anything, and every use is logged and attributable.
Rejected: **Workflow only** — the strongest safety story, and what `AGENTS.md` implies; rejected as too confining in practice. **A hard floor no surface can cross** — a named set (force-push, history rewrite) unreachable even via the hatch; the most falsifiable guarantee, not taken. **Hatch restricted to the console, never MCP** — would have made the guarantee absolute for agent callers specifically.
Reversibility: expensive — it decides what the safety gate can honestly claim, and the definition of done is written against it.
Consequence: "Unsafe operations provably blocked" now asserts something narrower than it appears to. It tests the default path only and makes no claim about the hatch. Stated as such in the brief so the gate stays falsifiable.

### 2026-08-03 — Any git repository, unbounded
Context: The alternatives ranged from proving it against two repositories to accepting any repository at all. The estate is twelve repositories, which would have been a defensible bound.
Chosen: Unbounded. No assumptions about structure, host, or conventions; the declaration format must not encode `SubZeroDev.*` habits.
Rejected: **The ~12 `SubZeroDev.*` repositories** — a knowable, enumerable set that would let the declaration format lean on shared conventions. **Start with one or two** — lets the format tighten around real cases before generalising, and is the cheaper path to a working system. Both rejected in favour of the demanding reading, which most constrains the declaration format.
Reversibility: expensive — narrowing later is easy, but the format will already have been designed against the general case and paid for it.

### 2026-08-03 — Three rules deduplicated out of `agent.md`, `AGENTS.md` keeps them
Context: Post-install verification found three rules stated in both files, inherited from the kit, which carries them in both — the broad-`git add` rule (whose consequence clause "present locally, green locally, missing in CI, with nothing saying why" is verbatim in both), the regression-test-by-reverting rule, and the CP1252-on-import rule. `AGENTS.md` forbids exactly this: two copies of a rule is a promise they diverge. Two of the three carry no cost in `agent.md`, failing that file's own admission bar, and the third had already been absorbed into the `AGENTS.md` rule evidence and all.
Chosen: Drop all three from `agent.md`; `AGENTS.md` keeps them as standing instructions. Six lines removed from the file that is paid for on every session.
Rejected: **Drop only the two costless ones** — leaves the git-add duplicate standing on the technicality that it names a cost, when the surviving `AGENTS.md` rule already carries that cost in the same words. **Leave all three and record as known** — keeps this repository byte-identical to the kit, which is worth less than obeying the contract the kit itself ships.
Reversibility: cheap — the kit at `D:\Downloads\agent-kit` still holds the originals.
Open: This is a defect in the kit, not in this install. Worth fixing upstream so the next target does not inherit it.

### 2026-08-03 — `agent.md` seed installed intact rather than pruned
Context: `INSTALL.md` says to prune the inherited lessons on a fresh install and propose the deletions, because the file loads into context every session. This repository was empty at install time — no code, no stack, no dependencies — so no lesson could be shown not to apply without guessing at decisions `/design` has not made yet. Two of the seeded lessons are already live: `core.autocrlf=true` on this host makes the prettier/CRLF lesson concrete, and a repository whose product is CI-driven git operations makes the workflow-permissions and required-check lessons concrete.
Chosen: Install the seed whole. Prune at the end of stage 2, when the stack is settled and inapplicability is demonstrable rather than assumed.
Rejected: **Prune now on the likely stack** — deletes lessons against a guess, and the ones most likely cut are the CI lessons that this project's own subject matter suggests keeping. **Never prune** — the file's whole cost model is that length is paid every session; a seed nobody revisits is the rot `agent.md`'s own header warns about.
Reversibility: cheap

### 2026-08-03 — `codex/PROFILES.md` not installed
Context: `INSTALL.md` skips profiles by default and installs only on evidence of Codex use in the target. The target was empty, so there is no target-side evidence. There is host-side evidence — `C:\Users\Ben\.codex` exists — but no `.codex/` directory and no profile reference in any of the twelve `SubZeroDev.*` repositories.
Chosen: Skip, and report the skip. The kit's stage-3 cross-vendor rule still stands and can be satisfied by invoking Codex without a repo-local profile file.
Rejected: **Install it because `~/.codex` exists** — profiles are a per-host concern that belongs in `~/.codex`, and a repo-local copy is a second home for the same configuration. **Ask at install time** — `INSTALL.md` explicitly calls that noise, and the answer is recoverable by copying one file later.
Reversibility: cheap

### 2026-08-03 — `AGENTS.md` holds the contract; `CLAUDE.md` is a pointer
Context: Both files were absent, so the direction was genuinely open rather than inherited. `INSTALL.md` treats either arrangement as correct and cares only that one file holds one answer.
Chosen: The kit's arrangement — `AGENTS.md` is the contract and carries a project identity section; `CLAUDE.md` is a three-line pointer with `@AGENTS.md`.
Rejected: **Invert it, contract in `CLAUDE.md`** — works, but `AGENTS.md` is the vendor-neutral name and this repository's subject matter (endpoints consumed by more than one agent runtime) makes tool-neutrality the safer default. **Both hold content** — the failure the kit exists to prevent.
Reversibility: cheap

### 2026-08-03 — Repository initialised on `main`
Context: `INSTALL.md` phase 0 stops when the target is not a git repository, because the kit assumes version control throughout. The target was an empty directory, and the stated intent was that it becomes a repository, so initialising was the resolution rather than aborting. The host's `init.defaultBranch` is `master`; the estate's convention is `main` (`SubZeroDev.Blog` confirmed).
Chosen: `git init -b main`. Nothing staged and nothing committed by the install.
Rejected: **`master`, following the host default** — leaves this repository as the only outlier in a twelve-repository estate and breaks any workflow template that assumes `main`, which is a poor start for a repository whose product is workflow templates. **Abort per phase 0** — technically correct, useless in practice.
Reversibility: cheap now, expensive once a remote exists and branch protection references the name.

### 2026-08-03 — Design docs at `design/`, path checked not assumed
Context: The kit defaults to a repository-root `design/` because 8 of 10 surveyed repositories root a documentation site at `docs/`, where a `COPY . .` in `docs/Dockerfile` would bake internal design documents into a published image. The path had to be checked here regardless of that default.
Chosen: `design/` at the repository root. The directory was absent, no `docs/` exists, and there is no competing home for long-form reasoning — no `plans/`, `adr/`, `decisions/` or `rfc/`.
Rejected: **`docs/design/`** — this repository has no documentation site *yet*, but it is expected to be maintained for years and adding one later would silently move the design docs into a build context. **Relocate to something project-specific** — no reason to, and every cross-reference in `AGENTS.md`, `agent.md` and the seven command files names `design/`.
Reversibility: expensive — moving it later breaks every cross-reference in the commands and the contract.

### 2026-08-03 — Project identity written from interview; the brief left unauthored
Context: `INSTALL.md` requires a project identity section in `AGENTS.md` and says to source it from the target's README and existing instructions rather than invent it. The target had neither. A setup interview supplied the scope, target set, mechanism and lifespan instead.
Chosen: Write the identity section from the interview answers, mark it explicitly as unratified, and state that `design/00-brief.md` outranks it. Seed only the brief's title and `Lifespan` line — both direct transcriptions of stated answers — and leave Problem, Non-goals, Definition of done and Environment empty.
Rejected: **Author the brief from the interview** — the brief is the one artifact the pipeline says a model must not write, because models converge on the median of the training distribution and the brief is where originality has to come from. **Omit the identity section** — leaves `AGENTS.md` silent on what the repository is, which is the one thing every session needs first. **Treat the interview as ratified** — it is four multiple-choice answers, and one of them (mechanism) is already in tension with another (endpoints); recording it as settled would launder a guess into a contract.
Reversibility: cheap

### 2026-08-11 — /install re-reconciliation: AGENTS.md governance sections, agent.md lessons, three stale kit-owned files
Context: A re-install (kit `8d4ffdb`→`af610a6`) found `AGENTS.md`'s governance sections (model/effort banners, command routing, session boundaries, `/resolve` and issue-tracking delegation breadth, `/done` deletion language) describing an older, narrower policy than the one already implemented by this repository's own installed commands — `resolve.md`, `track.md`, `slice.md` and `pr.md` are all byte-identical to kit HEAD and each cites `AGENTS.md` sections for authorization the doc no longer stated correctly. Separately, `Sync-Kit.ps1`'s dry run reported the sync as clean (only `freeze.md`/`unfreeze.md` new), but three kit-owned files — `.claude/commands/done.md`, `tools/Invoke-DoneHousekeeping.ps1`, `tools/Measure-Session.ps1` — were found substantially behind kit HEAD by direct diff. Cause: `Sync-Kit.ps1` only compares kit's content at the recorded sha vs. HEAD and skips a file entirely if nothing changed upstream in that window, never checking whether the target's on-disk copy actually matches the recorded sha. All three files' last kit-side changes predate the recorded `syncedCommit` (`8386545`), so this target's copies were apparently never actually brought current at a prior sync even though `syncedCommit` was advanced — a gap in `Sync-Kit.ps1` itself (it advances `syncedCommit` unconditionally, including runs that left files `Divergent-Skipped`), not something to fix from inside `/install`.
Chosen: Merged `AGENTS.md`'s governance/process sections to kit's current text (matching what `resolve.md`/`track.md`/`slice.md`/`pr.md` already do), preserving three target-only passages verbatim (the "This repository" project-identity section, the legacy S1–S22 issue-id handling paragraph, and the "this repository is itself a bet on that distinction" line), and folding in three target-only `Budget discipline` bullets kit's current version lacks (full-document-reads-for-boundaries, targeted-search-for-routine-work, don't-invoke-a-skill-merely-because-available). Moved the inline red-team stopping rule out of `AGENTS.md` in favour of `redteam.md`'s own `## Stopping rule` section, which already carries it. Took kit's current `done.md`, `Invoke-DoneHousekeeping.ps1` and `Measure-Session.ps1` wholesale (no target customization found in any of the three — pure staleness). Added a `UserPromptSubmit` hook running `Measure-Session.ps1 -Watch` to `.claude/settings.json`, now that the updated script supports it (`SessionEnd` hook was already present and untouched). Added two of four candidate `agent.md` lessons from the kit's seed ("broad `git add` near-miss", "a fix that only changed the odds is not a fix") — the other two ("verify a regression test by reverting the fix", "imported Markdown arrives CP1252") were dropped as already stated in this repository's own `AGENTS.md`.
Rejected: **Keep `AGENTS.md`'s existing wording and accept the contradiction with already-installed commands** — leaves the contract document actively wrong about what `/resolve` and `/track` already do unasked, which is worse than either being consistently narrow or consistently broad. **Merge `agent.md`'s seed wholesale** — the file is target-maintained per `INSTALL.md`'s own rule; only demonstrably-absent, demonstrably-applicable lessons were offered, one at a time.
Reversibility: cheap — every changed section is one file each, and the pre-merge text for all of them is this session's own transcript.

### 2026-08-13 — `SchedulerError` gains a `store-failed` variant
Context: Implementing S16's `Scheduler` module (`20-contract.md` § L2 — scheduler), `create`/`cancel` need to persist and read back rows in `scheduled_job` the same way `Declarations.amend`/`Authorization.issueMcpGrant` write `declaration`/`grant` — through a fallible SQLite open. `SchedulerError` (fixed 2026-08-10) had no variant to carry that failure honestly: every sibling module with the same store-backed shape (`JournalError`, `DeclarationError`, `AuthorizationError`) carries a `store-failed` variant, and `SchedulerError`'s seven variants were all either creation-time validation or fire-time authority outcomes — none fits an unrelated disk fault.
Chosen: Add `{ code: 'store-failed'; cause: StoreError }` to `SchedulerError`, mapping to `infrastructure`, matching the existing three modules' shape exactly.
Rejected: **Let it throw uncaught** — no other module in this codebase lets a store failure escape as an unhandled exception; `module-adapter.invoke` and `dispatch-pipeline.ts`'s `invokeAndEnvelope` have no catch-all around a handler call, so this would risk crashing the request path rather than returning a typed result. **Reuse an existing variant** (e.g. `tool-not-in-registry`) — every existing variant's fields and the callers that switch on `code` assume a specific cause; mislabelling a disk fault as a validation or precondition outcome is the same anti-pattern the contract's own host-error table calls out and fixes for `rate-limited` (§ Host adapter error semantics: "never `precondition` — an unavailable dependency is not a repository state").
Reversibility: cheap — one variant on a union fixed three days ago, with no caller yet depending on the union being exactly seven-wide.

### 2026-08-13 — `scheduled_job_list` carries a new `scheduler.read` capability, split from `scheduler.manage`
Context: Compiling the production registry (`scripts/build-registry.ts`) against S16's three scheduler tools failed the compiler's own `annotation-contradiction` check: `scheduled_job_list` is `executionClass: 'read'`, but its sole capability, `scheduler.manage` (fixed 2026-08-10), does not end in `.read` — `isReadCapability`'s naming heuristic (`compiler.ts`), the same one every other read/write pair in the contract already satisfies (`repo.read`; `host.pr.read` next to `host.pr.write`), classifies it as a write capability and refuses the build. The 2026-08-10 decision settled the tool names, shapes and one shared management capability without running the compiler against the result, so this collision went unnoticed until the registry was actually compiled.
Chosen: A new declaration-scoped capability, `scheduler.read`, carried only by `scheduled_job_list`; `scheduled_job_create` and `scheduled_job_cancel` keep `scheduler.manage`. The `schedule` `McpScope`/`OperatorScope` (`authorization.ts`'s `SCOPE_CAPABILITIES`) expands to both, so a session or token holding `schedule` still reaches all three tools exactly as before — the split is invisible above the capability layer.
Rejected: **Relax the compiler's read/write heuristic for this one capability** — `isReadCapability`/`annotation-contradiction` is a shared, contract-fixed, build-failing invariant (`20-contract.md` § Compiler) every other tool in the registry already depends on; carving an exception into it to avoid renaming one tool's capability is the wrong side of that trade. **Change `scheduled_job_list`'s execution class away from `read`** — it performs no mutation; relabelling it would misrepresent what it does to fix a naming collision.
Reversibility: cheap — one capability name added to an open union, three days after the union it splits from was itself fixed.

### 2026-08-13 — `Scheduler.tick` is driven by a composition-root timer, not a contract-level start/stop
Context: A code review of S16 found `Scheduler.tick` had no caller anywhere outside `scheduler.test.ts` — nothing in `src/server.ts` ever invoked it on a schedule, so a created job would sit `pending` forever in the deployed service. `Watcher` (§ L2 — watcher) solves the identical "drive me on an interval" problem by exposing `start()`/`stop()` in its own contract-fixed interface, wrapping an internal `setInterval`. `Scheduler`'s contract interface (`20-contract.md` § L2 — scheduler) has no such members — adding them would be a new public interface not in `20-contract.md`, which `AGENTS.md`'s hard rules require stopping for a contract amendment to add. `Notifier`'s own delivery pass (`src/server.ts`'s `deliveryTimer`) already solves this exact shape without touching `Notifier`'s contract at all: the composition root owns the timer, with its own comment stating why — "the contract's interface has no start/stop, and a module that owns its own timer cannot be driven deterministically by a test."
Chosen: Mirror `deliveryTimer` exactly for `Scheduler.tick`: a `setInterval` in `src/server.ts` (`resolveSchedulerIntervalSeconds`, default 15 s, matching `Watcher`'s own default poll interval — the `SCHEDULER_TICK_INTERVAL_SECONDS` env var overrides it), reentrancy-guarded by a tracked `schedulerTickInFlight` promise, `unref`'d so it never keeps the process alive alone, and joined into `shutdown`'s wait alongside `deliveryInFlight` and `watcher.stop()` before the volume lease is released. No change to `Scheduler`'s contract interface — `tick(now)` already existed there and is simply called periodically now, the same way `Notifier.deliverPending` already was.
Rejected: **Add `start()`/`stop()` to `Scheduler`'s contract interface, mirroring `Watcher`** — a new public interface member outside `20-contract.md`'s already-fixed `Scheduler` shape, which is a contract amendment this fix is not authorized to make unattended. **Leave `tick` unwired and only flag it** — the finding is that scheduled jobs silently never fire, which is a correctness defect in what S16 already claims to deliver (S16.3/S16.4's fire-time behavior), not a follow-on feature to defer.
Reversibility: cheap — one `setInterval` and one env-resolution function in the composition root; reversing it back to "no driver" is deleting both.

### 2026-08-13 — `Declarations.orphan` cancels pending scheduled jobs through an injected function, not an imported `Scheduler` type
Context: A code review found S16's own acceptance criterion S16.5 ("Orphaning a declaration moves its pending jobs to `cancelled` naming the orphaning") unmet: `Declarations.orphan` unconditionally returned `cancelledJobs: []`, and `Scheduler.cancelForDeclaration` (which exists for exactly this cascade) had no caller. `Declarations` is L1 and `Scheduler` is L2 — `Scheduler` already depends on `Declarations` (`SchedulerDependencies.declarations`), so `Declarations` importing `Scheduler`'s own type to type its dependency would be the cycle the L1/L2 split exists to prevent.
Chosen: A new optional `DeclarationsDependencies.cancelScheduledJobsForDeclaration` field — a plain function matching `Scheduler.cancelForDeclaration`'s call shape (`(declarationId, reason, tx) => readonly ScheduledJobId[]`), naming no `Scheduler` type. `orphan` now writes its state flip and calls this function inside one `withLocalTransaction`, the same "commit or roll back together" shape `amend`'s `bumpGrantEpochImpl` already uses. `src/server.ts` closes it with the same mutable-forward-reference pattern already used for `cloneStoreRef`/`dispatchRef` (`schedulerRef`, set once `Scheduler` is constructed — `Scheduler` itself is built after `Declarations` because it depends on it).
Rejected: **Import `Pick<Scheduler, 'cancelForDeclaration'>` from `scheduler.ts` into `declarations.ts`** — compiles today (TypeScript tolerates the type-only cycle), but is exactly the L1-depends-on-L2 direction `10-design.md`'s module table and its acyclicity argument exist to prevent, and `scripts/check-no-compiler-in-runtime.ts`'s sibling layering intent would be the wrong place to first notice it. **Move `cancelForDeclaration`'s cascade into `Scheduler` itself, called from the composition root after `orphan` returns** — splits one cascade across two non-atomic writes (the state flip and the job cancellation could then commit independently), reintroducing the exact "orphan succeeded, cascade partially failed" case the in-transaction version exists to avoid.
Reversibility: cheap — one optional dependency field and one call site; removing both returns `orphan` to its previous honest-empty behavior.

### 2026-08-13 — boot step 7 skips `revalidatePending` entirely when `registryEntries` is not supplied, rather than defaulting to an empty registry
Context: A code review found `LifecycleDependencies.scheduler` and `.registryEntries` are independently optional with no enforced pairing, and boot step 7 defaulted a missing `registryEntries` to `[]` before calling `Scheduler.revalidatePending`. Against a real `Scheduler`, an empty `entries` array is indistinguishable from "every tool was removed by an image upgrade" — `revalidatePending` would force every pending job to `needs-attention`, naming an upgrade that never happened. The diff's own new boot test asserted this defaulting as expected behavior (`seenEntryCount === 0` from a `lifecycleFor` call that never passed `registryEntries` at all), which is what let the gap ship unnoticed.
Chosen: Build the `CompiledRegistry` passed to `revalidatePending` only when `deps.registryEntries` is actually present; when it is absent, `jobsParked` reports its honest empty value and `revalidatePending` is not called at all — "no registry was supplied" and "the registry is empty" are different facts, and only the second is revalidation's to act on. Step 6 (`resolveRunningAtBoot`) and step 7's gated call now run concurrently via `Promise.all`, since the accompanying comment already stated neither depends on the other's result. The existing boot test that asserted the old defaulting behavior now passes `registryEntries: []` explicitly (so it tests a genuinely empty registry, which is a real and already-covered case), and a new test asserts the missing-`registryEntries` path calls `revalidatePending` zero times.
Rejected: **Make `registryEntries` required whenever `scheduler` is supplied, enforced by a discriminated union on `LifecycleDependencies`** — every other optional dependency group in this interface (`recovery`, `notifier`, `journal`, `authorization`) is independently optional by the same "a `Lifecycle` built before X existed still compiles" convention; singling out this one pair for a type-level coupling is inconsistent with the rest of the interface for a gap a runtime check closes just as well. **Leave the default as `[]` and only fix `revalidatePending`'s wording** — the mass-park itself is the defect, not just its message; a real deployment that forgets to wire `registryEntries` alongside `scheduler` must not silently orphan every pending job's status.
Reversibility: cheap — one conditional and one `Promise.all`; reverting restores the unconditional default and the sequential awaits.

### 2026-08-19 — `BootError` gains `console-unreadable`, mirroring `registry-unreadable`
Context: S18 implements boot's console asset check (Lifecycle L1), the twin of the registry-fingerprint check `verifyRegistryArtifact` already performs. The contract fixed `console-manifest-mismatch` (`20-contract.md` § Boot) for a byte-tamper mismatch — two real digests to compare — but named no variant for a missing or unparseable console build artifact, the case `registry-unreadable` exists to cover on the registry's side for the identical reason: "here there is nothing to compare, and reporting it as a mismatch would mean inventing them." Confirmed with the user rather than decided unilaterally, since a new `BootError` variant is a new public interface `AGENTS.md`'s hard rules require a contract amendment for.
Chosen: Add `{ code: 'console-unreadable'; readonly reason: string }` to `BootError`, and fold its row into the existing `registry-unreadable` row in the error table (`registry-unreadable`, `console-unreadable`) since both name the same shape of failure for their own artifact. `verifyConsoleArtifact` (`src/lifecycle/console-integrity.ts`) mirrors `verifyRegistryArtifact` exactly: a manifest file plus a companion `.sha256` hash file, written atomically by the console build, read and compared the same way.
Rejected: **Leave `consoleDir` optional and skip verification when absent, with no new variant** — defers the gap rather than closing it: an explicitly-supplied but unreadable console directory still has no honest way to report `expected`/`found` without fabricating a digest. **Fold "unreadable" into `console-manifest-mismatch` by reporting a sentinel digest for the missing side** — exactly the invented-digest anti-pattern the registry's own split exists to avoid; the brand `Sha256Hex` is a real hash of real bytes and a sentinel value defeats the type's purpose.
Reversibility: cheap — one variant on a union fixed on this branch, before any caller depends on the union's width.

### 2026-08-19 — The console bundle is React, built with Vite; Playwright drives the S18.13 browser run
Context: S18 stands up the console bundle from nothing — `package.json` carried no UI dependency and no bundler before this slice. U7 (`20-contract.md` § Unresolved) leaves the framework binding, the build entry and the asset-manifest hashing open, naming them exactly what this slice must fix. `ConsoleViewRegistration<TElement>` (`20-contract.md` § L5 — console view registration) is generic over the element type for exactly this reason. Confirmed with the user rather than decided unilaterally, since a UI framework choice sets policy for the life of the console (`AGENTS.md`, "Ask before any choice that sets policy... a major information-architecture change") and is expensive to reverse once S19 publishes it as a package a consumer extends.
Chosen: React + Vite for the console bundle (new `console/` workspace), matching `blog-mcp`'s own operator console — `AGENTS.md` names `blog-mcp` "load-bearing prior art, not inspiration" whose declaration format, capability profiles and other patterns are inherited, and its console is React (`design/00-brief.md`, twice). Vite emits a build manifest natively, which is what S18.11's asset-hash-into-fingerprint check reads. Playwright is added as a devDependency for S18.13's real-browser run, driving enrolment, all three sign-in paths and the landing view against the actual built bundle and a real HTTP server — nothing here stands in for the browser the criterion names.
Rejected: **Preact + Vite** — same build tooling, smaller runtime, but diverges from the prior art's actual framework for no offsetting benefit once the choice is React's to make freely; nothing in this repository's own conventions prefers a smaller bundle over matching inherited patterns. **Vanilla TypeScript, no framework** — zero new runtime dependency, closest to the backend's own zero-framework convention (`90-decisions.md`, 2026-08-03's "no bundler, no test framework" for the *service*) — but that decision was scoped to what runs the backend process, not what a browser bundle needs; a framework-free console would hand-rolled view mounting and reactivity S19's pluggable `ConsoleViewRegistration` needs for free, for a repository already committed to years of maintenance.
Reversibility: expensive once S19 publishes `ConsoleViewRegistration<TElement>` bound to React's element type — a later framework swap would be a breaking change for every consumer view. Cheap today, before any consumer exists.

### 2026-08-21 — S35's tool half of the consumer-extension seam is a published function (`composeAndStart`), not a refactored contract type
Context: S35.1 requires fixing "what the base publishes for a consumer's build to compile against... and how its build emits one registry over both sets" — the tool-side counterpart to S19's console seam (`§ Console view registration`, a published package with a `createConsole(views)` build entry). Unlike the console half, there was no existing seam to extend: `src/server.ts` was a single 1000-line composition root with `PRODUCTION_TOOL_DECLARATIONS`, the module adapter, the recovery catalogue and every base registration all inlined into one `main()`, with no importable entry point a consumer's own composition root could call to get "the base's wiring plus mine."
Chosen: Extracted `main()` into `src/composition-root/compose.ts`'s exported `composeAndStart(options?: ComposeOptions)`, additive-only (`extraToolDeclarations`, `extraModuleHandlers`, `extraRecoveryDescriptors`, and `buildDir`/`consoleDir` overrides so a derived image points at its own build artifacts). `src/server.ts` becomes a two-line caller — `composeAndStart()` with no options — the same relationship `console/src/main.tsx` has to `createConsole()`. Extras are registered strictly after every base registration, so a name collision surfaces as the same fatal `duplicate-registration` an internal base collision already produces, rather than silently shadowing it. Verified behavior-preserving: the base's own registry fingerprint is byte-identical before and after the refactor, and the full 520-test suite plus both layering gates pass unchanged.
Rejected: **A generic-but-untyped hook (e.g. a single `extend(base) => base` callback)** — hides what a consumer can actually add behind a callback signature the contract can't state declaratively; `ComposeOptions`'s four fields are exactly enumerable in `20-contract.md` § *Tool registry extension*, matching how `ConsoleViewRegistration` is stated as data, not a callback. **Publish `compose.ts` as a second private npm workspace package (mirroring `console/`'s exact shape)** — the backend has no bundler and no build step analogous to Vite's; every backend module here is already consumed by direct relative import (the whole repo runs TypeScript straight through Node's type stripping), so a package boundary would add `package.json`/`tsconfig.json` ceremony around files a consumer already imports by path, for no capability a workspace package would add that plain exports don't already provide.
Reversibility: cheap — `composeAndStart`'s options are additive; a later field can be added without breaking `src/server.ts`'s no-argument call.

### 2026-08-21 — S35's example consumer's capability is named `content.exampleNote.read`, not `content.exampleNote`
Context: Building `example-consumer/scripts/build-registry.ts` against the compiler for the first time, `compiler.ts`'s `annotation-contradiction` check rejected the example's one read-only tool: `isReadCapability` classifies a capability as read-only purely by whether its name ends in `.read` (`compiler.ts`'s `isReadCapability`, matching `repo.read`/`host.pr.read` next to their `.write` siblings), and `content.exampleNote` does not end in `.read`, so the compiler treated it as a write capability on a `executionClass: 'read'` tool.
Chosen: Renamed the capability to `content.exampleNote.read`, matching the naming convention every other read capability in the production registry already follows. No compiler change — the same `isReadCapability` heuristic S13 already fixed for the base's own tools, unmodified, is exactly what S35.5 exists to exercise against a consumer-declared `content.*` capability.
Rejected: **Relax or special-case `isReadCapability` for `content.*` capabilities** — `content.${string}` is deliberately open precisely so a consumer can name capability families the base's own naming conventions still constrain (`20-contract.md`'s own text on `ContentCapability`); carving a compiler exception for the one family a consumer uses defeats the point of proving the *existing* compiler handles consumer capabilities with no new code path. **Give the tool `executionClass: 'mutating'` instead of renaming the capability** — would misrepresent a tool that performs no mutation, and pulls in journal/recovery-descriptor machinery the example has no reason to exercise.
Reversibility: cheap — one capability string, in one file, with no other consumer of the name yet.

### 2026-08-23 — A `content.*` capability's scope is derived from its name; the fixed nine keep their table
Context: S20.8's parity capture measured, rather than assumed, what each profile can see, and found the `mcp` profile seeing 25 tools against the legacy blog server's 42. All 21 of the blog's own tools carry `content.*` capabilities and every one of them is unreachable from MCP. The cause is structural, not a missing row: `authorization.ts`'s `SCOPE_CAPABILITIES` is an enumeration keyed by scope listing capability names, and `ContentCapability` is `content.${string}`, an open template — an enumeration cannot be total over an open type. `operator`, `scheduler` and `watcher` build their grant *from* the contract set and were unaffected, which is why the gap survived every previous review: it is invisible from three of four profiles and from reading the types, which admit `content.*` correctly at every layer. `design/30-slices.md`'s claim that "S20's content capabilities are already admitted by the open `content.*` template type. None of them opens with an amendment criterion" is falsified by this — admitted by the type, unreachable through the expansion.
Chosen: `expandScopes` becomes total in the same two-branch shape as `capabilityScopeOf` — a closed table for the nine fixed declaration-scoped literals, unchanged, plus a rule for the open remainder: a `content.*` capability's final segment, `read` or `write`, selects the `read` or `write` scope. `ContentCapability`'s declaration constrains the tail so a malformed literal fails to typecheck. This imposes nothing new on consumers: `compiler.ts`'s `isReadCapability` already decides read-ness by that suffix, `annotation-contradiction` already rejects declarations failing it, the 2026-08-21 S35 entry above already resolved exactly this collision by renaming the consumer's capability to conform, and all 21 of the blog's existing capability names already satisfy it. The rule states a convention the compiler had been enforcing against for a class it could not name.
Rejected: **A fifth `content` scope matching by prefix** — needs a `/design` amendment first, since `10-design.md` enumerates exactly four scopes and calls them coarse and orthogonal; they are verbs keyed on the operation and `content` would be a noun keyed on a capability family. It also collapses content read and write into one grant, so a resource owner could no longer grant read-only access to a consumer domain, and because `OperatorScope` aliases `McpScope` it would land on the HTTP API at the same time. **Accept the MCP restriction as intended architecture** — contradicts brief definition-of-done 3 ("no loss of capability") and 13 (an agent completes a change end-to-end unwatched for the blog; agents reach this service through MCP), so it needs a brief amendment rather than a contract one, and it leaves the MCP surface unable to author, which is the surface authoring exists for. **Let each declaration name the scope for its own content capabilities** — a declaration could then map a write capability into the `read` scope, widening what a read-scoped token reaches. Scope policy inside the unit of authority is the hole A1 and A8 exist to close. **Derive all nine fixed literals from their tails too, for uniformity** — `scheduler.read` ends in `read` and belongs to `schedule`; a uniform tail rule silently moves it and `scheduler.manage` into `read` and `write`. The fixed literals' scope follows their operation family, which coincides with the tail only seven times out of nine.
Reversibility: cheap — the blog is the only consumer holding `content.*` capabilities, all of its names already conform, and no persisted record stores a derived scope. Reversing means restoring an enumeration and accepting the reachability gap it implies.

### 2026-08-23 — The unplaceable-capability case fails the build rather than expanding to nothing
Context: `10-design.md` fixes the four scopes, marks `content.*` declaration-scoped and reserved for consumer domains, and does not determine which scope reaches it. The decision above fills that gap, but a rule over an open type has a failure mode a table does not: a name the rule cannot place. Left alone it expands to the empty set, which is indistinguishable at runtime from a scope the resource owner declined to grant — precisely the silent failure that let the original gap survive to a measurement pass. Neither the error variant nor the invariant is implied by the design doc, so both are recorded here.
Chosen: A ninth `CompilerError` variant, `capability-unscopable`, carrying the tool name and the offending capability, failing the build like every other variant and counting toward definition-of-done 2's rejection counts. Paired with invariant **A10**: every capability in the contract set is placed in at least one scope, stated as an equality — `expandScopes(['read','write','raw','schedule'], contract)` equals the declaration-scoped members of `contract` — so it can become an assertion rather than an instruction, and the existing parity harness can run it directly.
Rejected: **Rely on the tightened `ContentCapability` type alone** — it rejects a malformed name written as a literal, which covers how declarations are authored here, but not one that reached the declaration array as a widened `string`, which is the one way a published consumer package can deliver one. **Reuse `capability-scope-mismatch`** — that variant means a declared `capabilityScope` disagreeing with `capabilityScopeOf`, a different question; overloading it would make its own rejections unreadable. **Add a `DeclarationError` variant instead, at grant time** — `capability-outside-ceiling` already refuses a grant naming a capability the ceiling lacks, and the deployment ceiling is read unvalidated from `DEPLOYMENT_CEILING`, so a malformed name can enter the ceiling but never the contract set and is therefore inert rather than dangerous. The build is where it should be caught, because that is where a consumer can still fix it.
Reversibility: cheap for the variant, expensive for A10 — an invariant that has been relied on is not withdrawn without re-auditing every reader.

### 2026-08-23 — Scopes are enforced only at session establishment; the plan tool's "gate" is withdrawn
Context: Found while fixing the `content.*` scope gap above. `20-contract.md` § *Contract types (L0)* said of the file-watcher plan entry — which has an empty capability array by design — that "the `write` scope is the plan tool's only gate". `dispatch-pipeline.ts` reads `ToolDeclaration.scopes` nowhere, and `Session` (`src/shared/session.ts`) has no `scopes` field at all: it carries `grant`, a capability set. Scopes are consumed once, by `expandScopes`, at establishment. So the claimed gate has never existed and there is nothing at dispatch it could be compared against. Per *Hard rules* this is an invariant not held rather than descriptive drift, so it was escalated rather than reconciled in place.
Chosen: The tree is right and the prose was aspirational. Withdrew the sentence at its source in § *Contract types (L0)*, and stated positively there and in § *Scopes* that a capability-less entry is gated by nothing at dispatch and that this is the intended reading. `ToolDeclaration.scopes` is compile-time shape — the compiler does enforce `scopes must be exactly ['write']` for both watcher phases — plus published `SanitisedManifest` metadata, and is not a runtime gate. The contract's own adjacent reasoning already supported this: "a pure parse of an already-claimed file reaches nothing a capability guards."
Rejected: **Add the dispatch check and make the field mean what the prose said** — requires giving `Session` a `scopes` field it does not have, and `operator`, `scheduler` and `watcher` sessions are issued no scopes whatsoever (they build a grant from the contract set), so the check would need a "no scopes means unrestricted" rule — a second hole in place of the first, for three of the four profiles. It also creates an enforcement path parallel to the capability lattice, which **A9** exists to prevent. **Leave it open for a later `/reconcile`** — the contradiction was already located, and both sides read; deferring would leave a known-false sentence in the document for a reader who reaches § *Contract types (L0)* without reaching § *Scopes*.
Reversibility: cheap — prose only, and the rejected alternative remains available if a capability-less entry ever needs gating.

### 2026-08-30 — `pr_enable_auto_merge` detects a merge conflict with a bounded preflight read, not a direct merge or a schedule
Context: Issue #198, found proving S21. GitHub's `--auto` merge API always exits 0 and leaves auto-merge queued, even against a pull request that can never merge — `enableAutoMerge`'s only detection path was that command's own failure, which a genuine conflict never produces. `PullRequestStatus.mergeable` can read `UNKNOWN` for a few seconds right after a push while GitHub computes it in the background, which is why the adapter could not simply trust one read.
Chosen: Before calling `gh pr merge --auto --squash`, `enableAutoMerge` now reads the pull request (`readPullRequest`, the same call the existing failure-path fallback already made) up to four times, sleeping briefly between reads, stopping as soon as `mergeable` resolves away from `null`. A resolved `false` returns `merge-conflict` immediately, without ever attempting the merge. A resolved `true`, an exhausted poll still reading `null`, or a failed read all fall through to the `--auto` call exactly as before. No `HostAdapter` signature changes — `enableAutoMerge` still returns `Outcome<void, HostError>`, and `merge-conflict` was already a `HostError` variant.
Rejected: **A direct (non-`--auto`) merge attempt first**, the issue's other suggested option — GitHub does return an immediate mergeability error from a direct attempt, but on success it merges the pull request outright rather than enabling auto-merge, which would make `PrEnableAutoMergeData.autoMergeEnabled: true` a false description of what happened, and adds a second merge invocation on the one interface path `10-design.md` deliberately keeps to a single merge method. **A scheduled re-check**, using the tool's own `schedulable: true` annotation — defers the same detection problem to a later fire of the same tool rather than resolving it, and still needs the mergeability read to run somewhere; it does not remove the need for this change, only relocates when it runs.
Reversibility: cheap — internal to `github-adapter.ts`'s `enableAutoMerge`, no contract or schema surface.

---

### 2026-08-31 — A JSON-RPC notification is answered `202 Accepted`, below the session checks
Context: Found by `/reconcile`; shipped in #181 and corrected in #183, with no entry written for either. A JSON-RPC message with no `id` member must never receive a response, and `notifications/initialized` is the one the MCP spec has every client send immediately after `initialize` — the transport answered it as an unknown method, which a client SDK treats as fatal and which aborted the connection before `tools/list` was ever reached. #181's first fix then got two things wrong: it answered `204`, and it accepted the notification *above* `resolveLiveSession()` and the repository-binding check, so any POST omitting `id` got a 2xx with no live session or grant.
Chosen: `202 Accepted` with no body, and the accept sits below both checks. The status is fixed by MCP's Streamable HTTP transport and clients branch on that exact number rather than the 2xx class — the official SDK client starts its server-initiated stream for `notifications/initialized` only inside its `202` arm — so `204` is a silent protocol downgrade, not an equivalent. `initialize` is a request and never a notification: one arriving without an `id` is accepted and dropped rather than minting a session whose result has no `id` to answer. Recorded in `20-contract.md` § *L5 — surfaces* beside the route table, because neither the number nor the placement is recoverable from the tree.
Rejected: **`204 No Content`** — the intuitive "no body" status, and the one #181 shipped; it satisfies JSON-RPC and violates the MCP transport, and the failure is silent rather than an error. **Accept the notification before the session checks**, as the first fix did — an omitted `id` then becomes an unauthenticated 2xx entrypoint on a route that exposes repository state, against **E8**; a notification is not an exemption from authentication, only from a response body. **Answer notifications with a JSON-RPC error naming them unsupported** — protocol-illegal, and it is the behaviour that made the client abort in the first place.
Reversibility: expensive — clients branch on the status, so changing it later is a compatibility break rather than an internal edit.

---

### 2026-08-31 — `awaitChecks` fails closed on the required-check judgement, and judges on every poll
Context: Found by `/reconcile`; shipped as the #47 fix and its review pass (#189), with no entry written. `RepositoryConfig.requiredChecks` was parsed and never consulted, so a failed declared-required check was reported as a successful wait. The first fix consulted it but ran the judgement only once every check had concluded, and answered "nothing is required" for a config it could not read.
Chosen: The judgement runs on every poll, before the pending count — a required check that has failed is terminal the moment it concludes, and waiting for the rest turns the terminal state into a `timed-out` whenever a slower informational check outlives the deadline. The reader the wait consults answers three values, not two: a list, an empty list, and `null` for "could not be read". `null` refuses; `[]` is a declaration that requires nothing. A required failure with no attributable open pull request refuses too, and a failed pull-request lookup propagates as the host error it was rather than being read as "no pull request". A failure not named in `requiredChecks` leaves the outcome unchanged.
Rejected: **Treat an unreadable config as `[]`** — the two-value shape, and it inverts a safety judgement on a stray comma: a repository-controlled file that fails to parse would silently redefine green. **Judge once, after the last check concludes** — simpler, and it loses the terminal state to a timeout exactly when the pipeline is slowest. **Report success when no pull request can be attributed** — the pre-fix behaviour for that branch; a clean wait over a red required check is the one answer that is certainly wrong, which is why every branch that cannot reach a verdict refuses instead.
Reversibility: cheap — internal to `host-operations.ts`'s `requiredCheckFailure`, no signature or schema surface; the contract text in § *L2 — host adapter* changes with it.

---

### 2026-08-31 — Host operations reach `RepositoryConfig` by injection, not by importing git operations
Context: Found by `/reconcile`. The #47 fix needs the declaration's `requiredChecks`, which is read from the managed repository's working tree by `GitOperations.loadRepositoryConfig`. Both modules are L2, so an import is not a layering violation — but `10-design.md`'s module table gives the host adapter Exec and credentials only, and its acyclicity argument enumerates the injected edges rather than leaving the set open.
Chosen: `HostOperationsDependencies` takes an optional `requiredChecksFor` function, supplied by the composition root from `gitOperations.loadRepositoryConfig`. This is the third use of the pattern the design already fixes for the scheduler's and the watcher's `Dispatch`: a capability resolved at startup rather than a symbol resolved at compile time. Absent — the default — means no check is declared required; the tri-state above is what distinguishes that from unreadable.
Rejected: **Import `GitOperations` into `host-operations.ts`** — legal within L2 and the shortest edit, and it makes the host adapter's dependency list a thing that grows silently, which is what the enumerated-edge argument exists to stop. **Move `requiredChecks` out of `RepositoryConfig` onto the `Declaration`** — removes the cross-module read entirely and fires the reopen condition on "Repository config is descriptive; no permission-ceiling mechanism" (2026-08-03), which is a ratified decision a bug fix has no business reversing. **Pass the resolved list through `ChecksAwaitInput`** — makes the caller state what is required of its own run, which is the caller-authored-gate exposure that decision knowingly accepted for the config file and should not be widened into the tool surface.
Reversibility: cheap — one dependency field and one wiring line.

---

### 2026-08-31 — The hatch refuses remote-helper transports, and audits a refused vector
Context: The two items `design/` still owed after the S15 hatch hardening (issue #70), deferred at the time because `design/FROZEN.md` existed and written now that it does not. Both are behaviour shipped in `1619b84` and reviewed then; neither had an entry, and the 2026-08-10 hatch entry above covers the config-write and remote-operand halves only. Git's remote-helper syntax `<transport>::<address>` never parses as a URL, so the remote-operand rule could not see it at all, and `git archive --remote=ext::<command>` ran the address as a command. Separately, the `hatch-intent` line was written after validation, so a refused vector produced no audit record.
Chosen: The `<transport>::<address>` form is refused outright rather than parsed, and `--template` with it, since a template directory carries hooks and a hook is an executable the vector never has to name. The intent line moves ahead of the judgement, so a refusal writes the same intent/outcome pair an execution does, both carrying the scrubbed vector and the actor. Both are now stated in `20-contract.md` § *L2 — git operations*, in the `argv-rejected` row, and in **S9**, which previously fixed the ordering only against the child process.
Rejected: **Parse the helper form and allow it when the address normalises to the declared remote** — the address is helper-defined, not a URL, so there is nothing general to normalise; it would be a per-transport parser that has to stay correct as git adds transports. **Allowlist the known-safe helpers** — the same enumeration problem the config-write decision above already rejected, one layer down. **Audit refusals to the journal instead of the audit log** — splits one question ("what did this actor attempt?") across two trails, and the journal is about intent to mutate, which a refused vector never reached.
Reversibility: cheap for the audit ordering; narrowing the argv rules later would be a compatibility break, same as the 2026-08-10 entry.

---

### 2026-09-05 — Retire the work-mirror direct-to-main carve-out; refresh commits go through the ordinary branch-PR delegation
Context: Logged to `## Open` earlier the same day after three consecutive `/track` runs attempted the `AGENTS.md` § *Git and delivery* direct-push exception for the derived design-state record and were blocked before reaching a merge every time — `/track` on 2026-09-02 hit GitHub's branch ruleset (GH013) and fell back to a PR (#221); `/track` on 2026-09-05 hit the same ruleset and fell back again (#236); a third run the same day was blocked earlier still, by the session's tool-use classifier, before the push reached GitHub, and fell back a third time (#238). The exception's justification — skip a PR-per-refresh to avoid a self-triggering merge → `/clean` → `/track` loop — was never realized in practice.
Chosen: Drop the exception. The work-mirror refresh now follows the same branch-commit-push-PR delegation as any other change (`AGENTS.md`, `.claude/commands/track.md`, `.claude/commands/kit-help.md`). The self-triggering loop the exception was meant to break is accepted rather than engineered around — `/next` (added since the exception was first written) already breaks it by checking what is owed before running anything, and `/track` is idempotent, so a run this triggers is a no-op.
Rejected: **Relax `main`'s branch protection for this one path** — trades a repository-wide safety property for a convenience that a working alternative (`/next`'s owed-work check) already covers, and the classifier block observed on 2026-09-05 would not be lifted by a ruleset change on GitHub's side anyway. **Leave the exception in place as a documented-but-dormant fallback** — a carve-out that has never once fired is worse than no carve-out: it tells a future reader to expect a code path that doesn't survive contact with either enforcement layer that guards `main`.
Reversibility: cheap — reinstating the exception is a doc edit, not a schema or code change, if `/next`'s loop-breaking is later found insufficient.

---

### 2026-09-07 — The tracker is reorganised around the work that remains, not the work that was planned

Context: All thirty-nine slices are landed and `## Open` above is empty, so the thirty-six open issues *are* the remaining backlog — there is nothing left in prose. The tracker did not reflect that. The `MVP` milestone still held twenty-three open issues although MVP is defined as the thirty-nine slices and every one had closed; thirteen issues carried no milestone at all; and the label set was GitHub's defaults plus `slice` and `open`, neither of which routes work. Two issues also misreported the backlog by describing as unstarted work that had since shipped under other slices.
Chosen: Four milestones named for what the work *is* — **Watcher parity** (13), **Correctness** (8), **Open decisions** (5), **Tooling & kit** (8) — with every open issue in exactly one, and `MVP` and `Post-MVP Hardening` closed as achieved. A type-plus-priority label taxonomy: `watcher`, `decision`, `tooling`, `refactor`, `platform` alongside the existing `bug`/`enhancement`, and `P1`/`P2`/`P3`; `open` is retained as provenance (tracks a `90-decisions.md` item) rather than repurposed as a type. The watcher cluster is sequenced W1–W5 in its milestone description, rooted on #76 — the two-phase drop protocol is a contract-level change that #77, #82 and #87 all depend on, so it cannot be worked in parallel with them. #73 and #74 are closed as superseded: #74's five criteria are all met in `boot.ts`'s maintenance pass, landed by S25/S26/S27 after #74 was written, and #73's content now lives entirely in #76–#88, every one of which describes a defect in a watcher that exists rather than its absence.
Rejected: **Keep `MVP` and merely re-file the thirteen orphans** — the least churn, and it leaves a milestone whose name asserts something untrue, which is the failure mode that let twenty-three issues accumulate under it unnoticed. **One milestone for the watcher cluster and a flat labelled backlog for the rest** — lighter, and it gives the four decisions and the seven correctness defects no ordering at all, when the decisions specifically gate code that cannot start without them. **Type labels with no priority** — avoids a P-level nobody maintains, and it puts the boot-time lease leak (#104) and the agent kit's staging path (#41) at the same visual weight. **Delete #73 and #74 rather than closing them** — they carry the reasoning for why the work moved, and a closed issue with that comment is the record; deletion is also not cheaply reversible.
Reversibility: cheap — milestones reopen, labels are removable, and both closed issues reopen with their comments intact.

---

### 2026-09-22 — A file-watcher path-set mismatch parks the clone; strict UTF-8 failure is `watched-file-unreadable`
Context: #76 asked for a fixed plan/apply drop protocol. Its premise, that the drop input still carries only `{ fileName, content }`, predates U10 (2026-08-11): the plan/apply pair, the opaque `plan`, `permittedPaths`, the two independent post-apply observations and the no-outer-lock sequence are already fixed in `20-contract.md` and present in `src/watcher/`. Two criteria were not covered. W01.15 requires a path-set mismatch to mark the clone `needs-attention`; the contract only failed the file, which leaves apply's writes in the tree and every later tick skipping as `clone-not-clean` — an operator is told to tidy a tree rather than that a consumer broke its contract, and other actors may keep mutating on top of unexplained writes. W01.16 requires malformed bytes to be rejected with zero dispatch; the contract said the plan tool consumes the file "after strict UTF-8 decoding" but gave the decode failure no error semantics.
Chosen: A readable observation that mismatches — post-apply set differs from `changedPaths` or leaves `permittedPaths`, or post-stage set differs or has any unstaged entry — raises a new `WatcherError` variant `apply-paths-mismatch` carrying the declared, observed, unstaged and permitted sets, `infrastructure`, not retryable. The watcher calls the existing `CloneStore.markAttention`, leaves the tree untouched, and moves the file to `failed/`; the audit outcome stays `rejected` naming the observation. An unreadable observation stays `step-failed`. Decode failure is `watched-file-unreadable`, raised before `planTool`. No new public interface: `markAttention` is already `CloneStore`'s.
Rejected: **Failed-only, as before** — no change, and W01.15 stays unmet while the dirty tree is misreported as ordinary untidiness. **Restore the observed paths, then fail** — self-cleaning, but restores paths the mismatch has just shown are untrustworthy, destroys the only evidence, and adds a mutating step to a failure path. **Widen `step-failed` to cover the mismatch** — it would carry a `success` `result` from a step that did not fail, and has no room for the path sets. **A new `WatchedFileOutcome` variant carrying the sets** — a typed audit record is better evidence, but it changes an audit body form for a case the error file and the notification already describe; revisit if an operator needs to query mismatches from the trail. **A distinct `watched-file-not-utf8` variant** — more precise, but the caller's action is identical to an unreadable file.
Reversibility: cheap until the watcher slice implementing #76 lands; the mark's effect on other actors is operator-visible from then on.

---

### 2026-09-25 — Watcher state-directory tamper is refused uniformly, gated before claim, and paged once (D18, D19)
Context: PR #298 (issue #83) shipped a tamper refusal for `processing/`, `processed/` and `failed/` citing `20-contract.md § L2 — watcher, W08.3`/`W08.4`, neither of which exists; `/reconcile` parked it in § *Open* on 2026-09-20 as a missing invariant plus an unexplained skip/throw asymmetry. Reading the five sites showed the asymmetry was not a trade-off anyone made but a set of accidents. `claim()`'s refusal surfaced as `claim-failed` ("the claim into processing/ failed"), which is false, and re-notified every tick. Recovery skipped silently. `moveToProcessed` and `moveToFailed` threw a bare `Error` — against the contract's "nothing throws as a control-flow mechanism" — which escaped the tick to a console line, skipped the file's audit record, and skipped writing the pending pull-request record for a pull request the protocol had already opened, so the watcher never reconciled it. A tampered `processed/` left `claim` unaffected, so every later tick would open a pull request and strand its file. A tampered `failed/` made `recoverInterruptedClaims` throw out of `start`. Accepted S50.1 already requires a tamper refusal at a terminal move to be audited and notified and never to escape the tick unrecorded; it left the behaviour itself to `/contract`.
Chosen: One refusal applied at every site, stated as D18 with a per-site table under *L2 — watcher*: a tampered state directory is never followed and never thrown, the refusal is data, and it never stops another declaration or fails `start`. A pre-claim gate over all three directories, checked before D17's two so a dirty clone cannot mask it, reported as a new `WatchTickReport.skipped` value `state-directory-tampered`. A new `WatcherError` variant of the same name. D19: a watcher-opened pull request enters the pending list before its file's terminal move is attempted, so a refused move cannot lose it. A refused terminal move leaves the file in `processing/` for D8, amending D6's "every terminal path moves it" accordingly. The two file-less refusals (the gate, and a tampered `processing/` at startup) enqueue a new `TerminalState` variant `watcher-state-directory-tampered` at `attention` with no audit record, at most once per declaration per process through an in-memory latch re-armed when a tick finds all three sound; file-level refusals keep the file's existing `file-watcher` audit record and `file-watcher-failed` notification. The directory mode (owner-only on POSIX) is required only where the watcher creates the directory; an existing real directory is accepted as found. The `W08.3`/`W08.4` citations in `src/watcher/` are to be repointed to D18 by the implementing slice.
Rejected: **Ratify the as-built asymmetry** with a rationale (nothing irreversible before claim, side effects after) — cheapest and no code change, but it contradicts S50.1 and the no-throw rule and keeps the lost pull request and the stranded-file loop. **Typed refusal without the pre-claim gate** — fixes the escapes with a smaller surface, and still lets a tampered `processed/` publish one pull request per poll interval until someone reads the notifications. **Report the gate skip only, like D17** — consistent, and a security-relevant tamper that halts delivery pages nobody. **Notify every tick** — an operator paged every 15 s, the routine noise that stops a signal being read. **Audit the file-less refusals under a new `AuditRecordBody` form** — puts the refusal in the hash chain, and changes the audit record format for a case the durable outbox already records, as the 2026-09-22 entry declined for a comparable case; revisit if an operator needs to query tamper refusals from the trail. **Check and correct an existing real directory's mode or ownership** — the inbox's writer already writes the inbox root, so narrowing what it can write inside a real subdirectory buys nothing, and correcting modes on a bind mount from a Windows host is unreliable.
Reversibility: cheap until the implementing slice lands; the new `skipped` value and `TerminalState` variant are observable to operators and webhook consumers from then on.

---

### 2026-09-25 — `/sync` upgrade to kit v2026.09.24; one harvested lesson added to `agent.md`
Context: Routine `/sync` run. The machine-wide kit checkout advanced v2026.09.20 → v2026.09.24 (12 commits — `Test-DesignState.ps1` module-prefixed sort fix, PR-branch checkout behaviour, new `/autoupdate`/`/autoupdate-env` skills, among others); none of those commits touch this repository's own files. Reconciliation against `INSTALL.md` found every per-repo artifact (`.git/hooks/commit-msg`, `codex/PROFILES.md`, the `AGENTS.md`/`CLAUDE.md` pointer arrangement, `.github/ISSUE_TEMPLATE/*`, `design/`) identical or already correctly diverged in the target's favour, except `agent.md`, where the kit's seed carries lessons this repo's copy does not. Per `INSTALL.md` phase 2, an already-maintained `agent.md` wins wholesale; only a lesson that is both demonstrably absent and demonstrably applicable is offered back, one at a time. One qualified: "checking a table for missing rows has not checked the table" (staleness by narrowing, not just by omission) — this repo's `design/10-design.md` § *Failure modes* is exactly that kind of table. The kit's own worked example cited a defect shape and date that do not appear anywhere in this repo's history, so that illustration was dropped rather than kept as if it happened here; the general principle was kept.
Chosen: Add the one lesson to `agent.md` § *Drift*, generalised (no borrowed incident details). Update `.claude/kit.json` to the new kit commit/version and today's date, and drop its legacy `syncedCommit` field — not part of the current `INSTALL.md`/`sync` spec, which now write `source`, `version`, `branch`, `commit`, `installed` only.
Rejected: **Merge the full kit/agent.md diff** — the rejected rule the reconciliation procedure exists to prevent; the target's own lessons (OS-resource-lifetime lease bug, Windows temp-cleanup `EPERM`, `void somethingAsync()`, backgrounding servers from Git Bash) are this repo's earned cost and the kit's competing lessons on the same topics are generic restatements, not improvements. **Skip the lesson entirely** — defensible, but the table-narrowing failure mode is a real, cheap-to-state risk against a table this repo actually maintains, and declining it costs nothing to reverse later if it turns out not to bite. **Keep `syncedCommit` in `kit.json`** — no current command reads or writes it; keeping a field nothing maintains is the exact two-copies-diverge risk `AGENTS.shared.md` § *Single ownership* warns about.
Reversibility: cheap — both are single-file edits with no downstream reference.

---

### 2026-09-28 — A monitoring wait's terminal state is taken from the sink by the pipeline and enqueued in its own transaction (S41.7, R12)
Context: `design/30-slices.md` § *Contract gates* gated S41 on 2026-09-28. `S41.2` assumed that every terminal state a host call observes reaches the operator through that operation's `Journal.settle`. `checks_await` is the only producer of `required-check-failed` and `wait-timeout`, and as a `monitoring-wait` it begins no journal entry and never settles. So the sink entry PR #326 writes for those two kinds had no reader, and nothing cleared it, which breaks **R11**'s "no sink entry survives the operation that wrote it". The contract did not say how such a wait's terminal state reaches the outbox, or what clears the entry. The adapter raises `merge-conflict` only from `enableAutoMerge`, a mutation, so that kind already has its settle.
Chosen: Keep the sink. The pipeline's monitoring-wait branch takes the entry for the wait's `operationId` exactly once on every exit after the handler is invoked, a throw and a cancelled wait included. When it finds one, it enqueues one `attention` `NotificationRequest` naming it, in a store transaction holding only that row, before `dispatch` resolves. The sink, not the envelope, decides whether a row is written. A failed enqueue is logged with the `operationId` and kind, and it leaves the envelope unchanged. `DispatchPipelineDependencies` gains `notifier` (`enqueue`) and `store` (`transaction`) alongside S41.1's `terminalSink`. The composition root wires all three or none, and a taken entry with no delivery path is logged as a composition defect, never dropped silently. **R11** now names the take as the reader for a wait. New **R12** states the take-once, enqueue-at-most-one rule and that no monitoring wait journals. It carries a *specified, not yet held* note until S41 lands. The read branch neither takes nor enqueues, because no read tool can observe a terminal state today. `10-design.md` control-flow step 11 still says the row is written "in the same store transaction that marks the entry `settled`" as though every terminal state had an entry. S41.6 already touches step 11, and the slice scopes that sentence to journalled operations when it lands.
Rejected: **Journal the wait**, so that it settles and its row falls under **R6** with no crash window. A crash mid-wait would leave an unsettled entry with no recovery descriptor. That entry parks, and a parked entry refuses every ordinary mutation on the declaration until an operator resolves what was a read. Avoiding that would need a `checks_await` descriptor and exemptions from the recovery-pending and parked gates, and it would add a journal row for every wait, all to protect a notification whose loss contradicts no durable record. **Enqueue from `HostOperations`**, with no sink for waits. That gives the L2 host adapter store and notifier dependencies, and it gives terminal states two outbox-writing paths that can disagree about the same kind, which undoes the sink's one-producer, one-consumer shape. **Derive the state in the pipeline from the `timeout` or `precondition` envelope**, which was already rejected for mutations in § *L4 — dispatch pipeline*. For waits it would also page on a cancelled wait, which PR #326 made deliberately silent.
Reversibility: cheap until S41 lands. After that, the outbox rows are observable to webhook consumers, so removing them would be a visible change, while adding durability by journalling later remains possible.

### 2026-09-30 — Auto-merge is pinned to the pushed commit; the watcher carries that SHA and discards records without one (S49.1, A13, D20)
Context: `design/30-slices.md` § *Contract gates* names S49.1 as the live gate. Issue #77 found that the watcher drops the SHA `git_push` returns. `pr_enable_auto_merge` takes only a pull-request number, so auto-merge is enabled on whatever the branch holds when the host acts. The pending record stores no head, so the watcher passes `reconcile_after_merge` the head its own `pr_status` read just returned. That compares the branch with itself, and the check always passes. A push by anyone else between the watcher's push and the merge would be merged and reconciled as the watcher's own work. The contract had no input to pin auto-merge, no error for a moved head, and no migration story for pending lists written before a head was stored.
Chosen: `PrEnableAutoMergeInput` gains `expectedHeadSha: GitSha | null`. The property is always present and null means unguarded, the same shape as `ReconcileAfterMergeInput`. When it is non-null, the adapter compares its own preflight read of the head and refuses with no request, and the request it does make carries `--match-head-commit` so that a push in the window is refused by the host. A mismatch is the new terminal `HostError` `head-moved`, which becomes a `precondition` envelope. It pages through the terminal sink, written by `HostOperations` as `merge-conflict` is, as a new `TerminalState` of the same name. The contract relies on nothing the host does after enabling auto-merge: a head moved later is caught by `reconcile_after_merge`'s existing `expectedHeadSha`. `PendingPullRequest` gains a non-nullable `headSha` taken from the push result. A push result without a valid SHA is `step-failed` at `git_push`. The watcher pins both auto-merge and every reconcile to that SHA and never uses a host-read head. A pending entry that fails validation, which includes every entry written before this change, reaches no dispatch. The tick that reads it removes it and pages once through the new `TerminalState` `watcher-pending-record-discarded`. If that rewrite fails, the next tick pages again. A stored scheduled `pr_enable_auto_merge` job without the property fails boot re-validation as `input-invalid` and goes to `needs-attention` under the scheduler's existing rule. New **A13** and **D20** each carry a *specified, not yet held* note until S49 lands.
Rejected: **A required non-null `expectedHeadSha`**. It would make every manual and scheduled caller name a head, and a scheduled job cannot know at creation time which head it will fire against. The watcher is the only caller that has a head it produced. **An optional, absent-allowed property**. Absent and null would then mean the same thing by two spellings, and a caller that forgot the property would be indistinguishable from one that chose to leave it unguarded. The present-but-nullable shape makes the choice visible in every stored input. **Silently dropping pre-S49 pending entries**. Each is a pull request the watcher opened and is supposed to follow to its end, so losing one without a page contradicts "a local commit nobody is told about is not delivery". **Keeping pre-S49 entries and reconciling them unpinned, or pinned to a host read**. That is exactly the behaviour #77 is a defect report about, kept alive for as long as any old entry survives. **Reusing `merge-conflict`**. It means the pull request cannot merge cleanly, which calls for a rebase, while a moved head calls for finding out who pushed. The operator acts differently on each, so they need distinct pages. **Plain `precondition` with no terminal notification**. The only caller that relies on the guard is the unattended watcher, which ignores the enable result by design, so an unpaged refusal would leave an open, unmerged pull request that nobody is told about.
Reversibility: cheap until S49 lands. After that, `head-moved` and `watcher-pending-record-discarded` outbox rows are observable to webhook consumers, and the nullable input property is part of every stored scheduled job, so removing either is a visible change.


### 2026-10-03 — A merged branch is deleted by a sha-guarded `update-ref -d`; `currentBranch` stays in L1 and is re-exported from `git/primitives.ts` (S45.1, S45.5)
Context: S45.1 requires that `reconcile_after_merge` delete the local branch only when its tip equals the merged pull request's head, and never with a force flag. A squash-merged branch is never an ancestor of the base, so `git branch -d` refuses every one of them, and `-D` is the force flag the slice forbids. S45.5 requires `revParse`, `isAncestor` and `currentBranch` to live in `src/git/primitives.ts`, but `clone-store.ts` (L1) already uses `currentBranch` and `scripts/check-layer-direction.ts` refuses an L1 import of anything under `git/` (L2).
Chosen: The delete is `git update-ref -d refs/heads/<branch> <merged head sha>`. Git checks the expected old value at the moment of deletion, so a commit landing between the service's read and the delete makes the delete refuse instead of losing the commit. The composite also compares the tip itself first, so it can say why it kept the branch: the success summary reads "no branch was deleted: ..." and `deletedBranch` is `null`. `branch.<name>.*` settings are removed best-effort afterwards, since `update-ref` leaves them behind. `currentBranch` keeps its one implementation in `exec/primitives.ts` and `git/primitives.ts` re-exports it, so both composites and `git-operations.ts` import it from the S45.5 location and no copy exists.
Rejected: **`git branch -d`** — refuses squash-merged branches, so the branch would almost never be deleted. **`git branch -D` behind a tip comparison** — a time-of-check/time-of-use gap, and it keeps the force flag the slice's non-goal excludes. **Moving `currentBranch` into `git/primitives.ts`** — breaks `clone-store.ts` or forces an upward import. **Duplicating it in L2** — the private copy S45.5 exists to remove.
Reversibility: cheap — a one-function change in `composites.ts` and a re-export line.

### 2026-10-03 — Three error variants so a fault is named for where it happened: `ExecError` `signalled`, `CredentialError` `allowed-hosts-unreadable` and `store-failed`, `NotifierError` `store-failed` (S46.2, S46.3, S46.5)
Context: S46 stopped before writing any code. Its scope excludes adding variants the contract does not declare, and three criteria had no variant to use. S46.2: a child killed by a signal it did not expect was reported as `spawn-failed`, and `ExecError` had nothing else that fits. S46.3: an unreadable failure-mark store and an unreadable `_allowed-hosts.json` were both reported as `reference-unreadable`, which sends an operator to look at one reference's files. `CredentialError` had four variants, and none of them covers a store or a manifest. S46.5: every outbox read, claim, sweep, write-back and clear failure was reported as `delivery-failed`. `NotifierError` had no variant for a store fault.
Chosen: `ExecError` gains `signalled { signal: string | null }`, `infrastructure`. On a mutating call the journal entry is parked, as it is for `timed-out`. `spawn-failed` is restricted to a child that never started. `CredentialError` gains `allowed-hosts-unreadable` with no fields, `infrastructure`, failing closed. It also gains `store-failed { cause: StoreError }`, `infrastructure`, failing closed. `NotifierError` gains `store-failed { cause: StoreError }`, `infrastructure`. Both `store-failed` variants follow the shape `DeclarationError`, `CloneStoreError` and `AuthorizationError` already use for the same kind of fault.
Rejected: **Folding the manifest into `store-failed`.** The manifest is a file in the secrets mount, not the structured store. The variant would carry a `StoreError` invented for it and would send an operator to the data volume, which is the same mislabel S46.3 exists to remove. **`allowed-hosts-unreadable` carrying the `ref`.** The manifest is mount-wide, and naming the reference whose lookup happened to hit it suggests the fault belongs to that reference. **Mapping a signal kill to `nonzero-exit` with a made-up exit code of 128 plus the signal number.** Callers classify `nonzero-exit` by its streams (auth rejection becomes `upstream`, a refused push becomes `precondition`), so a fabricated code would be classified as something it is not. **Mapping it to `timed-out`, or giving it envelope kind `timeout`.** No cap was hit, and the `timeout` envelope carries the limit that was hit. Reporting one would tell an operator to raise a limit that played no part. **`signalled` with no park requirement, labelling only.** That would keep S46.2 inside its `Touches` line. But a killed child leaves the tree exactly as unaccounted for as a timed-out one, and the `timed-out` row already decides what that requires. The labelling-only option was offered and declined. **Per-operation notifier variants such as `claim-failed` or `sweep-failed`.** No caller acts differently on them, and `cause` already says what failed.
Reversibility: cheap until S46 lands. After that, each variant appears in envelopes and logs that operators read, and removing one is a visible change.
Note for `/slices`: dispatch parks only on `kind === 'timeout'`, and parking on `signalled` needs either dispatch or the domain module that ran the child to act on it. Neither `src/dispatch/dispatch-pipeline.ts` nor `src/git/git-operations.ts` is on S46's `Touches` line, and S46.2's acceptance criterion does not yet mention the park.

### 2026-10-03 — A signalled mutating call reaches its park through a `ParkSink` the pipeline takes; `HostError` gains `signalled` (S46.10, R13)
Context: `design/30-slices.md` § *Contract gates* gated S46 on S46.10. The entry above requires a mutating call whose child ended `signalled` to park its journal entry, and fixes its envelope as `infrastructure`. Dispatch parks only on a `timeout` envelope. `ToolResult` carries nothing else that could ask for a park. `TerminalSink` carries only a `TerminalState`. `HostError` had no variant for a signalled `gh` child, so `gh()` fell through to `unreachable` and the call settled. S46 excludes parking on any `infrastructure` result other than a signalled child.
Chosen: A second per-operation map, `ParkSink = Map<OperationId, ParkCause>`, where `ParkCause` has the one member `{ kind: 'signalled', signal }`. It is owned by the composition root and handed to `GitOperations`, `Composites`, `HostOperations` and the pipeline, all or none. The mutating handler that started a child that ended `signalled` writes the entry and returns `infrastructure`. A preflight read or best-effort cleanup child on that call counts. `classifyRemoteFailure` maps a signalled push, fetch or base sync to `infrastructure` with an entry, never `upstream`. The pipeline takes the entry once on every exit of the mutating branch. When it finds one, it follows the timeout path in the same order: audit, `Journal.park` with the envelope's summary, then `markAttention` with that same reason. It never settles. A `TerminalState` from the same call is dropped unread, and the park's `operation-parked` row is the notification. `git_raw` parks a signalled child through its own journal completion, even when the post-state observation succeeded, and writes nothing to the sink. Reads, monitoring waits and `CloneStore.ensure` never write one. `HostError` gains `signalled { signal }`, which is `infrastructure` and not retryable. It is raised before stderr classification and is never `unreachable`. New **R13** carries a *specified, not yet held* note until S46 lands. `src/composites/composites.ts` runs git children through exec directly, so it is a writer, but it is not on S46's `Touches` line. The slice corrects that line as descriptive drift. S46.11 already covers composites, since they are mutating calls with git children.
Rejected: **Parking on every `infrastructure` envelope from a mutating call.** It would park declarations for faults that changed nothing, and S46 excludes it by name. **A new `TerminalState` kind in `TerminalSink`.** That union is the outbox subject webhook consumers observe, a park request is control flow, and the park already writes its own row, so the operator would be notified twice. **Each handler parking its own entry, as `git_raw` does.** That gives every mutating module the journal, the audit trail and the clone store, and the pipeline would still need to be told not to settle. **Exec writing the entry.** Exec runs every child, including reads and materialisation clones, and it does not know whether its caller is a mutation. **A presence-only `Set<OperationId>`.** It carries no cause, so a cause added by a later amendment could not be told apart from this one. **A `ToolResult` member, or parsing the findings.** Both were already rejected for `TerminalSink`, for the same reasons. **Mapping a signalled `gh` child to `unreachable` and leaving it there.** `unreachable` says the host was never reached, but a killed `gh` may already have opened a pull request or enabled auto-merge.
Reversibility: cheap until S46 lands. After that, a parked signalled call is a visible `operation-parked` row and a blocked declaration, and `signalled` appears in envelopes, so removing either is a visible change.

### 2026-10-04 — A file-less watcher-tick exception is audited as `watcher-tick-failed` and paged through a per-declaration latch (S50.2, D21)
Context: #351 merged S50 with S50.2 unmet, and #318 was reopened. S50.2 requires an exception escaping a watcher tick to be audited and notified at `attention`, not only written to the console. A claimed file's exception already had a home in its `file-watcher` record. An exception with no file did not: `declarations.list` failing, a throw before claim (the gate, the clone checks, materialisation), or a throw after the protocol finished. Every `AuditRecordBody` form named a file or a call, so there was nothing to write. `tick()` also had no per-declaration catch, so one declaration's throw stopped every declaration after it, and `start()`'s interval only wrote a console line. Separately, a `pr_status` throw while following a pending pull request was audited and paged against its `sourceFile` on every tick, so a host outage paged once per poll interval for each pending entry.
Chosen: A new `AuditRecordBody` form `watcher-tick-failed { reason }`, with `operationId` and `tool` null and `context` `normal`. `declarationId` and `generation` are null only when the exception came before any declaration was selected. It is written only for a caught exception, never for a failure attributable to a file. A matching `TerminalState` variant `watcher-tick-failed { reason }` at `attention`. Exceptions are caught at two boundaries. Per declaration, the report is `skipped: 'tick-failed'` with nothing established, and the other declarations still run. At the tick itself (`declarations.list`), no reports are returned. Every occurrence is audited. The page is latched in memory: one key per declaration, shared by file-less exceptions and pending-PR follow throws, plus one tick-level key. A declaration's key re-arms when its tick completes with no caught exception. The tick-level key re-arms when `declarations.list` succeeds. A failed enqueue releases the key. The latch is separate from D18's tamper latch. A claimed file's exception keeps its per-file `file-watcher` record and page, unlatched. The pending-PR throw keeps its per-occurrence `file-watcher` audit record, but its page now goes through the declaration's latch. New **D21** carries a *specified, not yet held* note until S50 lands, and **S8** is widened to cover every caught exception.
Rejected: **A nullable `file` on the `file-watcher` form.** It weakens an existing meaning that the audit routes and the console already rely on, since every consumer would have to handle a record that names no file. **Notify only, with no audit record**, as D18 does for tamper. That contradicts S50.2's accepted "audited" and would need `/slices`, not `/contract`. **A single tick-level catch.** It is simpler, but one declaration's throw would still stop every declaration after it. **Paging every occurrence.** That is the per-poll noise D18 rejected. **Latching the audit record as well.** Repeats would then reach only the console, which is what S50.2 exists to remove. **Leaving the pending-PR throw paging on every poll.** That keeps the one remaining every-tick page in the watcher.
This departs from the D18 entry (2026-09-25) and the 2026-09-22 entry, which both declined a new audit form for a file-less case because the outbox already recorded it. The difference: a tamper refusal is a known condition with no side effects, while an exception interrupts work whose effects are unknown, so the trail is the only record that the work may have half-happened. S50.2 also asks for the audit by name.
Reversibility: cheap until S50 lands. After that, the audit form is in the hash chain and the `TerminalState` variant is observable to webhook consumers, so removing either is a visible change.

### 2026-12-26 — MCP client sign-in: loopback `http` callbacks, full resource URLs, and a form-carried CSRF token
Context: No unmodified MCP client could sign in. Registration refused the `http` loopback callback an installed client listens on; `/oauth/authorize` refused the absolute `resource` that RFC 8707 requires, and the protected-resource metadata published a relative one the official SDK rejects; and the consent form could not pass the CSRF check, which wants a header a form submission cannot set. In a real browser the page's `form-action 'self'` also blocked the redirect to the client. Tests passed because they drove the routes with hand-built requests.
Chosen: Accept `http` redirect URIs for `127.0.0.1`, `[::1]` and `localhost`, matching any port; accept and publish the resource as a full URL on `PUBLIC_ORIGIN`, storing `/mcp/{declarationId}` as before; take the double-submit token from a hidden field on `POST /oauth/authorize` only; and name the callback's origin in that page's `form-action`. The loopback policy was approved by the owner on 2026-12-26.
Rejected: **`https` callbacks only** — an installed client has no certificate for its own machine, so none can register. **A script that adds the header** — the page allows no script, and allowing one widens it further than a hidden field does. **Dropping the CSRF check on this route** — it is the one place a grant is approved. **`form-action` with no restriction** — naming the one registered callback is as narrow as the flow allows; a host a CSP source cannot name (an IPv6 literal, or one with `_` in it) falls back to the scheme.
Reversibility: cheap for the form and the metadata; expensive for the loopback rule once installed clients have registered.

---

### 2026-12-26 — A `POST` with a good bearer and no `Mcp-Session-Id` is answered `400`, not `401`
Context: A client that negotiates the protocol version first sends `server/discover` with its bearer and no session, before `initialize`. The transport answered every sessionless method with `401 invalid_token`, which such a client takes as a rejected credential rather than an unsupported method. Observed against a harness driving `handleMcpRoute`: the TypeScript SDK client in `auto` negotiation mode and the C# SDK clients 2.2.0 and 2.5.0 with default options all failed to connect; the TypeScript 1.x client, which does not probe, connected.
Chosen: A request with no session header other than `initialize` verifies the bearer with `establishMcpSession`, keeping no session, then answers `400` with `-32000`, the status the 2025-06-18 Streamable HTTP transport gives for a missing session id and the code the official SDK server uses. A missing or rejected bearer is the same `401` challenge as before, so **E8** holds. An unknown or closed session id is unchanged at `401`, and so is the `GET` stream.
Rejected: **Answer `server/discover` alone** — a method-name special case that the next pre-`initialize` method would miss. **`400` without verifying the bearer** — a client with an expired token would lose the challenge that sends it to re-authorize. **Implement `server/discover`** — adopts the newer protocol, far more than a connection failure asks for. **`404` for an unknown session id while here** — the transport specification's status for a terminated session, but `20-contract.md` fixes `401` for a session lost to a restart, and nothing observed fails on it.
Reversibility: expensive — clients branch on the status.

---

### 2026-12-26 — Every MCP `POST` verifies the bearer, against the session's resource
Context: only `initialize` and the `GET` stream verified the bearer. Every other `POST` was authorised by `Mcp-Session-Id` alone, against the route table's "bearer, audience-checked against the path".
Chosen: every `POST` requires a live bearer of the grant that minted the session. The audience is the session's bound resource, so a session crossed to another repository's path still answers with S14.2's `authorization` result. A client that sends the bearer only at `initialize` is now refused. The stdio proxy holds one static `SZG_BEARER_TOKEN` and cannot refresh it, so its calls fail once that token expires (one hour by default, `MCP_ACCESS_TOKEN_TTL_SECONDS`) until it is restarted with a new one.
Rejected: **Audience-check against the request path** — it turns S14.2's result into a `401`. **Compare the token with the one that initialized the session** — a refresh would end every session.
Reversibility: cheap

---

### 2026-12-26 — The stdio proxy signs itself in and keeps its token pair in a user file

Context: the proxy took a fixed `SZG_BEARER_TOKEN`, which expired with the access token, and nothing
obtained one for it.

Chosen: `proxy.ts login` runs the authorization-code flow with PKCE and a loopback redirect, and saves
the pair in the user's configuration directory, mode `0600`, one file per server and repository.
Refresh happens in the proxy, under a lock file, before a request when under 60 seconds remain and once
after a `401`. Refresh tokens rotate, so the lock is what stops two proxies spending the same one. The
default scope is `read write`; `SZG_SCOPE` widens it. `SZG_BEARER_TOKEN` still wins and is never
refreshed. The server is unchanged.

Rejected: **the SDK's `OAuthClientProvider`** — it refreshes only in answer to a `401`, with no
single writer across processes. **An OS keychain** — a new native dependency. **Client credentials** —
a long-lived secret that no operator approval stands behind. **Signing in from the running proxy** — a
browser opening because an agent made a call.

Reversibility: cheap

---

### 2026-12-26 — The shared MCP contract and packages belong to `SubZeroDev.MCP`; this service keeps its own runtime

Context: *This repository is the `mcp-next` extraction* (2026-08-03) made this repository the owner of
the generic runtime, on `MCP-NEXT.md`'s rule that reusable pieces move out only once a second consumer
needs them. That need is now wider than this repository: five repositories each declare tools in a
format of their own, in TypeScript and .NET.

Chosen: [`SubZeroDev.MCP`](https://github.com/The-Running-Dev/SubZeroDev.MCP), MIT-licensed, owns the
neutral tool contract, the shared TypeScript and .NET packages and their conformance suite. This
supersedes the 2026-08-03 entry for those only. This service keeps its own runtime, and no code here
changes; adopting a shared package later is a separate decision.

Rejected: **This repository hosts the shared contract** — it matches the earlier entry, but the package
is private, has no licence and is coupled to git, so a .NET consumer would depend on a git service.
**The existing contract repository** — its schemas are generated from the code that owns the types, and
a contract with two native implementations has no owning language.

Reversibility: cheap while `SubZeroDev.MCP` publishes nothing, expensive once consumers depend on a
published package.

---

### 2026-12-29 — The public site is a separate `website/` package built with Docusaurus and the shared landing-page package

Context: the project had no public presentation, and Pages is configured for
`git-service.subzerodev.com` with nothing deployed. The site needs a front page and the quick start and
operator guide, without a second copy of either.

Chosen: `website/`, its own npm package and lockfile, outside the service's dependencies and excluded
from the image: `@docusaurus/core`, `@docusaurus/preset-classic`, `react`, `react-dom` and
`subzerodev-platform-ui-landing-page`, the arrangement `SubZeroDev.MemoryKit` uses. It publishes
through the shared `pages.yml` workflow in `GitHub-ActionTemplates`. The docs pages are built from
`docs/`; the quick start moved there from `README.md`.

Rejected: **hand-written HTML** — no new dependencies, but the operator guide would need a second copy
or a converter of our own. **GitHub Pages' built-in Markdown rendering** — no front page of its own,
and it would not fail on a broken link. **Adding the packages to the root `package.json`** — the
service's install, image and dependency audit would carry a site generator. **Keeping the quick start
in `README.md` and generating the site page from it** — needs a build step that cuts a file apart by
its headings.

Reversibility: cheap

### 2026-12-31 — The history dashboard reads Git and GitHub independently (S67)

Context: The existing console needs commit activity, committed diff previews, and the latest merged
and open PRs. The same repository view may later show observations from other checkouts.

Chosen: Compose the managed clone's history and GitHub's PR summaries in the console. Add the
capability-gated reads in the registry tables in `20-contract.md`. Use first-parent commit diffs and
host-generated PR diffs, and expose bounded previews on demand. A host failure stays within its own
section of the page.

Rejected: Deriving PRs from commit messages loses open PRs, metadata, and squash/rebase history.
Combining both sources in a new server route makes unrelated reads share one access check and failure
path. Loading every patch with the overview adds traffic to a view that can answer most questions
with totals.

Reversibility: cheap

## Open
<Things noticed mid-slice that were deliberately not acted on. Move them out or delete them; do not let this section rot.>

Emptied 2026-08-21 — the heading previously sat mid-log with 201 resolved decisions trapped
beneath it (2026-08-03 through 2026-08-19), an artifact of where it was first inserted rather than a
backlog of unactioned items. Moved here, to the true end of the append-only log, with nothing under
it.

Emptied again 2026-08-30 by `/track` — both S21 entries added 2026-08-30 (the `CloneStore.ensure()`
fresh-clone credential gap; the `pr_enable_auto_merge` merge-conflict detection gap) are now tracked as
issues #178 and #198 respectively.

Added 2026-08-31 by `/reconcile`, one noticed while adjudicating the drift above and deliberately
not acted on in that pass; the other tracked as an issue by `/track` the same day. The remaining one
— `DispatchPipelineDependencies.journal` still carrying the exec/authorization members' expired
"required only once S7 ships" justification — was tracked as issue
[#216](https://github.com/The-Running-Dev/SubZeroDev.GitService/issues/216) by `/track` on
2026-09-01.

Emptied again 2026-09-05 — the work-mirror direct-to-main carve-out item is now decided and recorded
above rather than left as an open question.

Added 2026-09-13 by `/reconcile` at `bbfd3d2` — places where the code falls short of a contract or
design statement that stays as written. Direction is decided (code changes to match the document);
each was confirmed by reading the cited code.

Filed by `/track` on 2026-09-17 as issues
[#263](https://github.com/The-Running-Dev/SubZeroDev.GitService/issues/263)–[#292](https://github.com/The-Running-Dev/SubZeroDev.GitService/issues/292)
(30 of the 31 bullets — CSRF check, unpushed-commit eviction blind spot, stuck-attention clone,
silent parking, resumed-operation re-classification, host credential marking, MCP `isError`,
`isSafeToEvict`'s ignored parameter, composite config-parse error kind, unaudited timeout park,
unaudited lease takeover, the boot-step race, the OAuth client cap, recovery-code re-enrolment,
the zeroed volume figure, the missing outbox-transport health field, the unenforced module timeout,
the HTTP adapter's short timeout, the missing store busy-retry, the crash-mid-clone adoption gap,
the lock-refusal error kind, the batch of mis-mapped error variants, the force-delete on
`reconcile_after_merge`, the watcher's clone-materialisation gap, the `permitCorruptTree` quarantine
design change, the generation-number reuse, the missing background recovery sweep, the anonymous
credential-resolution-failure fallback, the `/oauth/revoke` audit gap, and the missing MCP-grant
approver). The 31st bullet — "`orphan` reports a failed journal read as nothing retained"
(`src/declarations/declarations.ts:628`) — duplicated closed issue
[#248](https://github.com/The-Running-Dev/SubZeroDev.GitService/issues/248), which the code still
regressed; reopened 2026-09-17 rather than filed as a new issue.

Emptied again 2026-09-25 by `/contract` — the 2026-09-20 W08/D18 item (watcher state-directory
tamper refusal and its skip/throw asymmetry) is now decided and recorded above as D18 and D19.

### 2026-12-31 — Bind external operator sign-in to the authorization request with PKCE

Context: The production operator realm requires S256 PKCE. The console sent state and protected the token exchange with a client secret, but the issuer expects a verifier specific to the authorization request.

Chosen: Send S256 PKCE with operator authorization requests and keep each verifier in the pending, single-use state until the callback exchanges its code.

Rejected: Disabling the issuer's PKCE requirement would remove the code binding. Persisting verifiers would keep abandoned sign-ins across restarts without making them necessary to recover.

Reversibility: cheap

### 2026-12-31 — Use repository history for dashboard charts

Context: The console needs selectable charts for each repository and can derive the first charts
from the managed clone and GitHub's PR history.

Chosen: Derive the calendar from the bounded history used for commit details. Use an opt-in on
`pr_dashboard` for PR activity so existing callers do not incur more GitHub reads. Store chart
preferences per declaration in the browser.

Rejected: Always reading activity would add GitHub requests for callers who only need the latest
PRs. Server-side preferences would introduce a migration for a presentation choice.

Reversibility: cheap
