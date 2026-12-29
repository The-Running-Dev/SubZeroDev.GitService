# Quick start

SubZeroDev.Git is a preview: there is no release or published image, so you build it from a clone of the
[repository](https://github.com/The-Running-Dev/SubZeroDev.GitService).

## First run

You need Docker (with Compose v2.24 or later), Node.js 22.18 or later, and git.

```bash
npm install
```

```bash
npm run deploy
```

The first run takes a few minutes, because it builds the image. It also creates `deploy.config.json` with defaults and no repositories, then:

1. Builds and starts the container, and waits for `/healthz` to report the commit it was built from.
2. Generates the TOTP sealing key in `credentials/`.
3. Enrols the first operator, and prints the console URL, a username, a generated password and a TOTP secret. Add the secret to an authenticator app, then sign in at <http://localhost:8080>.

Next, add a repository to `deploy.config.json`, put its access token in an environment variable, and run the script again. For example:

```json
{
  "repositories": [
    {
      "id": "my-app",
      "cloneUrl": "https://github.com/acme/my-app.git",
      "tokenEnv": "MY_APP_TOKEN",
      "capabilities": ["repo.read", "git.local.write", "host.pr.read"],
      "writablePaths": ["docs/", "src/"]
    }
  ]
}
```

On macOS or Linux:

```bash
MY_APP_TOKEN=ghp_your_token npm run deploy
```

In PowerShell, set the variable first and then run `npm run deploy`:

```powershell
$env:MY_APP_TOKEN = 'ghp_your_token'
```

Re-running is safe. Each run does the following:

- Rebuilds and restarts the container.
- Signs in as the saved operator.
- Declares any new repositories and amends any whose settings changed.
- Prints how to connect an MCP client to each repository.

A repository that is declared on the service but missing from the config is reported and left alone. The console cannot remove it. With an operator session, send `POST /declarations/<id>/orphan`, then
`DELETE /declarations/<id>/clone` if it was ever cloned, then `DELETE /declarations/<id>`.

## Configuration

`deploy.config.json` is per-machine and gitignored. [`deploy.config.example.json`](../deploy.config.example.json) shows every setting. The script rejects unknown settings, and lists every problem in one go.

**Top-level settings**

| Setting | Default | Meaning |
|---|---|---|
| `port` | `8080` | Host port the service is published on |
| `publicOrigin` | `http://localhost:<port>` | The origin clients reach the service at. Set it to your HTTPS address when it sits behind a reverse proxy |
| `remoteOperations` | `false` | Read only by the file watcher, which does not start when it is `false`. It does **not** restrict MCP or HTTP calls: to stop push and pull-request operations, do not grant `git.remote.write` or `host.pr.write` |
| `operator` | `admin` | Username of the first operator |
| `gitIdentity` | your `git config user.name` / `user.email` | Author identity for commits the service makes |
| `environment` | none | Extra container variables, passed through as-is; see the [operator guide](operator-guide.md#configuration). Variables the script derives are refused here |
| `repositories` | `[]` | The repositories to declare |

**Repository settings**

| Setting | Default | Meaning |
|---|---|---|
| `id` | required | Lower-case name, which becomes the MCP path `/mcp/<id>` |
| `cloneUrl` | required | `https://host/owner/repo.git` or `git@host:owner/repo.git` |
| `host` | `github` for github.com, otherwise `generic` | A `generic` repository gets no `host.*` (pull request / checks) tools |
| `credential` | the `id` | The token's file name under `credentials/` |
| `tokenEnv` | none | An environment variable to copy the token from. Without it, the file `credentials/<credential>` must already exist |
| `username` | `x-access-token` | The username git sends with the token. The default suits GitHub; other hosts may want another, such as `oauth2` for GitLab |
| `capabilities` | `["repo.read"]` | The capability grant |
| `writablePaths` | `[]` | The path prefixes writes may touch |
| `gitIdentity` | the top-level one | A per-repository author identity |

The script derives two settings so you don't keep them by hand:

- The **remote host allowlist** is the set of hosts in your clone URLs.
- The **deployment ceiling** is the union of your capability grants, so it is never wider than what some repository was actually given.

Both are written to `.deploy/service.env`, which `docker-compose.yml` reads. The script also writes `credentials/_allowed-hosts.json`, which lists the hosts each credential may reach. The service refuses to send a credential to any host not listed there, as a second guard independent of the allowlist.

Tokens are read by the service at the moment of use, never baked into the image. Git receives the token as a password through a credential helper, and `gh` receives it as `GH_TOKEN`.

A managed repository whose default branch is not `main` names its base branch in its own `.config/subzerodev-git.json`, as `{ "baseBranch": "master" }`. That file belongs to the repository, not to this deployment, so that the repository's policy travels with it.

## Connecting an MCP client

Each repository has its own MCP endpoint at `<publicOrigin>/mcp/<id>`. To connect Claude Code:

```bash
claude mcp add --transport http my-app http://localhost:8080/mcp/my-app
```

Use the same origin the service publishes (`PUBLIC_ORIGIN`): a client refuses to sign in to `127.0.0.1` when the service names itself `localhost`.

Authorization uses OAuth with dynamic client registration:

1. On first connect, the client opens an approval page in your browser.
2. Sign in to the console in that browser, reload the approval page if it asked you to, then approve the client.
3. The client receives a token scoped to that one repository and the capabilities its declaration grants.

You can revoke the client at any time from the console. The tools a client sees are listed in the registry tables of [`design/20-contract.md`](../design/20-contract.md#public-signatures). Examples include `repo_status`, `git_diff`, `git_commit`, `git_push`, `pr_open` and `checks_await`.

### A client that only speaks stdio

`src/mcp-proxy/proxy.ts` relays stdio to the same endpoint. From a clone with `npm ci` done, sign in once:

```bash
SZG_ORIGIN=http://localhost:8080 SZG_DECLARATION_ID=my-app node src/mcp-proxy/proxy.ts login
```

It opens the approval page, or prints its address. If your browser is on another machine, paste the address it ends up at back into the terminal. Then give your client `node <clone>/src/mcp-proxy/proxy.ts` as its command, with the same two variables. The proxy refreshes its tokens by itself; run `login` again if it says it is not signed in.

`login` asks for `read write`. Set `SZG_SCOPE` to ask for others, for example `read write raw schedule`. Tokens are saved in `subzerodev-git` under `~/.config`, readable only by your user, or under your own `%APPDATA%` on Windows. A file elsewhere, named by `SZG_TOKEN_FILE`, takes that folder's permissions on Windows. Over `http` to another machine, the tokens travel unencrypted. `SZG_BEARER_TOKEN`, if set, is used instead and is never refreshed.

## Day-to-day commands

| Command | What it does |
|---|---|
| `npm run deploy` | Build, start, enrol and declare (the same as `npm run deploy -- up`) |
| `npm run deploy -- status` | Show the container and its `/healthz` answer |
| `npm run deploy -- logs` | Follow the service's logs |
| `npm run deploy -- down` | Stop the service. The data volume, which holds clones, declarations, grants and the audit log, is kept |
| `npm run deploy -- --config other.json` | Use another config file |

Backup, rollback, revocation, break-glass recovery and supported storage are covered in the [operator guide](operator-guide.md). The data must live on a Docker-managed named volume, never a bind mount or a network share, because the mutation lock depends on local advisory locking.

### What the script keeps on disk

All of these are gitignored:

| Path | Contents |
|---|---|
| `credentials/` | One token file per credential, `_allowed-hosts.json`, and `_totp-sealing-key`. Never delete or replace the key: every enrolled TOTP secret is sealed with it |
| `.deploy/service.env` | The container environment, rewritten on every run |
| `.deploy/operator.json` | The operator's password, TOTP secret and ten recovery codes, in plain text |

`.deploy/operator.json` is what lets a re-run sign in without you. If that is the wrong trade-off for the machine, move its contents to a password manager and delete the file. The service keeps running. The script then stops before declaring, and you declare repositories with `POST /declarations` and an operator session instead.
