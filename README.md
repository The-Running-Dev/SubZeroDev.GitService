# SubZeroDev.Git

A containerised service that gives agents and people controlled access to many Git repositories through one place. You declare the repositories you want it to manage. It clones each one when it is first used, and serves the same operations over three surfaces:

- **MCP**, so an agent such as Claude Code can read, commit, push and open pull requests in a repository through tools rather than a shell.
- **An HTTP API**, which the deploy script uses. It takes the operator's console session cookie and CSRF token.
- **An operator console** (a web UI) for approving and revoking access, reading the audit trail and health, and settling parked operations. Repositories are declared by the deploy script or the HTTP API, not in the console.

Repositories are **declared, not hardcoded**: any Git remote can be managed, on GitHub or elsewhere. Local git operations work against any host. Pull requests, checks and auto-merge go through the `gh` CLI and are GitHub-only.

**The tool surface is the boundary.** An MCP client never gets a shell or a filesystem. It gets a fixed set of operations, each needing a named capability (`repo.read`, `git.local.write`, `git.remote.write`, `host.pr.write`, …). It can only call the operations whose capabilities appear in all three of these:

- the contract compiled into the image,
- the deployment's ceiling,
- the grant on that repository's declaration.

Staging and restoring files are also checked against the repository's writable path prefixes. Calls that change something, authorization refusals and operator sign-in events are written to a hash-chained audit log; successful reads are not.

## Quick start

[`docs/quick-start.md`](docs/quick-start.md) covers the first run, `deploy.config.json`, connecting an MCP client
and the day-to-day commands. The [operator guide](docs/operator-guide.md) covers configuration variables, backup,
rollback and revocation. Both are published at <https://git-service.subzerodev.com/>.

## Your own tools

The image is meant to be extended. [`example-consumer/`](example-consumer/) builds `FROM` the base image and adds its own tools and console views. The layering check keeps those additions on the consumer side of the boundary.

## Development

```bash
npm test
```

```bash
npm run build
```

- **`npm test`** runs every `*.test.ts` file with `node --test`.
- **`npm run build`** runs the type checks, compiles the tool registry and runs the structural gates. CI runs both.

Browser tests (`npm run test:e2e`) use Playwright.

The design is the specification. Read the documents in this order:

1. [`design/00-brief.md`](design/00-brief.md): the problem and the non-goals
2. [`design/20-contract.md`](design/20-contract.md): invariants, error semantics and the public surface
3. [`design/10-design.md`](design/10-design.md): architecture and failure modes
4. [`design/30-slices.md`](design/30-slices.md): how it was built
5. [`design/90-decisions.md`](design/90-decisions.md): why it is the way it is

[`AGENTS.md`](AGENTS.md) is the contract for agents working in this repository.
