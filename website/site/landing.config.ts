import { defineLandingPage } from "subzerodev-platform-ui-landing-page";

const repository = "https://github.com/The-Running-Dev/SubZeroDev.GitService";

const shot = (file: string, width: number, height: number, alt: string, caption: string) => `
    <figure>
      <a href="/screenshots/${file}.png"><img src="/screenshots/${file}.png" width="${width}" height="${height}" loading="lazy" alt="${alt}"></a>
      <figcaption>${caption}</figcaption>
    </figure>`;

const body = `
<header class="bar">
  <span class="mark"><img src="/mark.svg" width="26" height="26" alt="">SubZeroDev.Git</span>
  <nav>
    <a href="/docs/quick-start/">Quick start</a>
    <a href="/docs/operator-guide/">Operator guide</a>
    <a href="${repository}">GitHub</a>
  </nav>
</header>
<main>
  <section class="hero">
    <div>
      <p class="eyebrow">Preview &middot; no release yet</p>
      <h1>Give agents git, not a shell</h1>
      <p class="lead">SubZeroDev.Git is a service you run in a container. Declare your repositories once, and agents work on them through a fixed set of named git operations. You call the same operations over an HTTP API and manage access from an operator console.</p>
      <p class="actions">
        <a class="button" href="/docs/quick-start/">Quick start</a>
        <a href="${repository}">Read the source</a>
      </p>
    </div>
    <figure class="transcript">
<pre><code><i># repository grant: repo.read</i>
<i># client approved for: read</i>

<b>tools/list</b>
  repo_status  git_log
  git_branches repo_health
  git_diff

<b>tools/call</b> git_push
  <em>refused:</em> session lacks
  capabilit(y/ies) for 'git_push'
  <em>audit:</em> authorization-rejection</code></pre>
      <figcaption>Abridged from a run against made-up repositories.</figcaption>
    </figure>
  </section>

  <section>
    <h2>The problem</h2>
    <div class="columns">
      <div>
        <h3>A server per repository</h3>
        <p>A tool server built around one repository has to be copied and kept up to date for every other one.</p>
      </div>
      <div>
        <h3>A shell and a token</h3>
        <p>An agent holding both can do whatever the token can, including things you never meant it to do.</p>
      </div>
      <div>
        <h3>No one place to look</h3>
        <p>Who has access to what, how to take it away and what was changed end up spread across machines.</p>
      </div>
    </div>
  </section>

  <section>
    <h2>Four things must allow a call</h2>
    <p class="intro">The tool surface is the boundary. A client is only offered the tools that pass all four.</p>
    <ol class="gates">
      <li><h3>The contract</h3><p>The operations built into the service. There are 25.</p></li>
      <li><h3>The deployment ceiling</h3><p>The most this instance may ever do, fixed when you deploy it.</p></li>
      <li><h3>The repository grant</h3><p>The capabilities you give one declared repository.</p></li>
      <li><h3>The client&rsquo;s scopes</h3><p>What you approved for this client on this repository.</p></li>
    </ol>
    <table>
      <thead><tr><th scope="col">Capability</th><th scope="col">Tools</th></tr></thead>
      <tbody>
        <tr><th scope="row">repo.read</th><td><code>repo_status</code> <code>git_log</code> <code>git_branches</code> <code>repo_health</code> <code>git_diff</code></td></tr>
        <tr><th scope="row">git.local.write</th><td><code>git_stage</code> <code>git_commit</code> <code>git_restore_paths</code></td></tr>
        <tr><th scope="row">git.remote.write</th><td><code>git_push</code> <code>git_fetch</code> <code>sync_base</code></td></tr>
        <tr><th scope="row">host.pr.read</th><td><code>pr_status</code> <code>pr_list</code> <code>pr_comments</code></td></tr>
        <tr><th scope="row">host.pr.write</th><td><code>pr_open</code> <code>pr_enable_auto_merge</code></td></tr>
        <tr><th scope="row">host.checks.read</th><td><code>checks_status</code> <code>checks_await</code> <code>verify_published_url</code></td></tr>
        <tr><th scope="row">scheduler</th><td><code>scheduled_job_list</code> <code>scheduled_job_create</code> <code>scheduled_job_cancel</code></td></tr>
        <tr><th scope="row">git.raw</th><td><code>git_raw</code></td></tr>
        <tr><th scope="row">several</th><td><code>prepare_branch</code> <code>reconcile_after_merge</code></td></tr>
      </tbody>
    </table>
    <h3>Where the edges are</h3>
    <ul class="edges">
      <li><code>git_commit</code> refuses to commit on the configured base branch.</li>
      <li><code>git_push</code> never forces and <code>sync_base</code> only fast-forwards. No named tool merges or rebases; a pull request is merged by turning on auto-merge.</li>
      <li>Writable path prefixes are checked when files are staged or restored.</li>
      <li><code>git_raw</code> is a deliberate escape hatch. It runs git commands the other tools do not, including a forced push, and writable paths do not limit it. It refuses configuration writes and forms that would run another program or reach a different repository. Grant <code>git.raw</code> only when you mean it.</li>
      <li>Calls that change something, authorization refusals and operator sign-in events go into a hash-chained audit log. Successful reads do not.</li>
    </ul>
  </section>

  <section>
    <h2>Three surfaces</h2>
    <div class="columns">
      <div>
        <h3>MCP</h3>
        <p>One endpoint per repository, at <code>/mcp/&lt;id&gt;</code>. A client registers itself using OAuth with PKCE, you approve it on a consent page, and its token works for that repository only. A stdio proxy is included for clients that need one.</p>
      </div>
      <div>
        <h3>HTTP API</h3>
        <p>Declares repositories, runs tools at <code>POST /declarations/&lt;id&gt;/tools/&lt;tool&gt;</code> and manages grants. It takes a signed-in operator session and a CSRF token. Bearer tokens read only version, health and parked operations.</p>
      </div>
      <div>
        <h3>Operator console</h3>
        <p>Sign in with a password and a one-time code. See each repository&rsquo;s state, revoke access, read the audit log, check health and settle parked operations. It does not declare repositories.</p>
      </div>
    </div>
  </section>

  <section>
    <h2>The console</h2>
    <p class="intro">Every repository, user and client here is made up. The console is plain, unstyled HTML today. Select an image to see it full size.</p>
${shot("console-consent", 700, 303, "Authorize MCP client page: a client requests read and write access to storefront", "Approving a client: the access it asks for, the one repository it covers and where the grant will be sent.")}
${shot("console-repositories", 1016, 276, "Repositories table with state, branch, dirty flag and last operation", "Repositories and their state.")}
${shot("console-grants", 1016, 608, "Grants page listing registered clients, MCP grants and operator sessions with revoke buttons", "Grants: every client, grant and session, each with a revoke button.")}
${shot("console-audit", 1016, 527, "Audit trail with chain state and records of refusals, sign-in events and calls", "The audit trail, including two refused pushes.")}
${shot("console-parked", 1203, 454, "Parked operation showing recorded and observed repository state with a settle button", "An interrupted commit the service would not guess about: recorded state beside observed state, waiting for you to settle it.")}
  </section>

  <section>
    <h2>Quick start</h2>
    <p class="intro">You need Docker with Compose v2.24 or later, Node.js 22.18 or later, and git.</p>
<pre><code><b>$</b> git clone https://github.com/The-Running-Dev/SubZeroDev.GitService.git
<b>$</b> cd SubZeroDev.GitService
<b>$</b> npm install
<b>$</b> npm run deploy</code></pre>
    <p>The first run builds the image, enrols the first operator and prints the sign-in details. Add a repository to <code>deploy.config.json</code>, run it again, then connect a client:</p>
<pre><code><b>$</b> claude mcp add --transport http my-app http://localhost:8080/mcp/my-app</code></pre>
    <p><a href="/docs/quick-start/">The full quick start</a> covers tokens, configuration and day-to-day commands.</p>
  </section>

  <section>
    <h2>Status: preview</h2>
    <ul class="edges">
      <li>There is no release, tag or published image. You build it from a clone.</li>
      <li>The repository has no licence file.</li>
      <li>Pull request and checks tools work with GitHub only. Repositories on other hosts get the git tools.</li>
      <li>Repositories are declared through the deploy script or the HTTP API, not the console.</li>
      <li>No backup leaves the data volume. Arranging one is up to you.</li>
      <li>One instance per data volume. Network shares are not supported.</li>
    </ul>
  </section>
</main>
<footer>SubZeroDev.Git by <a href="https://subzerodev.com/">SubZeroDev</a></footer>
`;

export default defineLandingPage({
  styles: ["site/page.css"],
  routes: [
    {
      path: "/",
      body,
      metadata: {
        title: "SubZeroDev.Git: git for agents, without the shell",
        description:
          "A containerised service that gives agents a fixed set of named git operations on the repositories you declare, over MCP and an HTTP API, with an operator console. Preview.",
        canonicalUrl: "https://git-service.subzerodev.com/",
        icons: [{ rel: "icon", href: "/mark.svg", type: "image/svg+xml" }],
      },
    },
  ],
});
