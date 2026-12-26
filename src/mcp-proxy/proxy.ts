/**
 * S14.9: a stdio process that proxies MCP calls to this service's HTTP
 * transport at `/mcp/{declarationId}`. It is a thin transport shim — it
 * opens no volume, takes no lock, and holds no clone. Every git operation
 * happens on the server side; this process only relays JSON-RPC.
 *
 * Configured by environment, since it is what an MCP client's own config
 * (e.g. Claude Desktop's `mcpServers` block) launches directly. The one
 * interactive step is `node proxy.ts login`, run once by the operator.
 */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema, ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { declarationId as parseDeclarationId } from '../shared/brands.ts';
import { createSignedInFetch, login, SignInRequiredError } from './sign-in.ts';
import { tokenFilePath } from './token-file.ts';

/** What `login` asks for unless `SZG_SCOPE` says otherwise: neither raw git nor scheduling. */
const DEFAULT_SCOPE = 'read write';

export interface ProxyOptions {
  /** This service's origin, e.g. `https://git.example.com`. No trailing slash. */
  readonly origin: string;
  readonly declarationId: string;
  /** A fixed access token (`SZG_BEARER_TOKEN`). Never refreshed. Without one the proxy uses the sign-in `login` saved. */
  readonly bearerToken?: string;
}

export function resolveProxyOptionsFromEnv(env: NodeJS.ProcessEnv): ProxyOptions {
  const origin = env.SZG_ORIGIN?.replace(/\/+$/, '');
  const declarationId = env.SZG_DECLARATION_ID;
  const bearerToken = env.SZG_BEARER_TOKEN;
  if (!origin || !declarationId) {
    throw new Error('SZG_ORIGIN and SZG_DECLARATION_ID must both be set');
  }
  // It names a URL path and a file, so it is held to the declaration id's own pattern.
  if (!parseDeclarationId(declarationId).ok) throw new Error(`SZG_DECLARATION_ID is not a declaration id: ${declarationId}`);
  return bearerToken ? { origin, declarationId, bearerToken } : { origin, declarationId };
}

/**
 * Builds the proxy without starting it — `connect()` on the returned server
 * is what opens the stdio transport, so a test can construct one against an
 * injected `Client` without a real process's stdin/stdout.
 *
 * With `connectRemote`, the remote half connects on the first request rather
 * than before this process answers its client, so a missing sign-in is
 * something the client is told, not a process that would not start.
 */
export function createProxyServer(options: ProxyOptions, remoteClient?: Client, connectRemote?: () => Promise<void>): { readonly server: Server; readonly remote: Client } {
  const remote =
    remoteClient ??
    new Client({ name: 'subzerodev-git-proxy', version: '1' });

  const server = new Server({ name: 'subzerodev-git-proxy', version: '1' }, { capabilities: { tools: { listChanged: true } } });

  // The route's `GET` stream tells the remote half its list changed; the
  // local client only hears it if this relays it.
  remote.setNotificationHandler(ToolListChangedNotificationSchema, () => server.sendToolListChanged());

  let connection: Promise<void> | null = null;
  const connected = (): Promise<void> =>
    (connection ??= (connectRemote?.() ?? Promise.resolve()).catch((error: unknown) => {
      connection = null;
      throw error;
    }));

  const running = new Set<Promise<unknown>>();
  async function tracked<T>(request: () => Promise<T>, signal: AbortSignal): Promise<T> {
    // A call can wait here behind a new session. One the client has given up on
    // must not run then: it may already have been asked for again.
    signal.throwIfAborted();
    const pending = request();
    running.add(pending);
    try {
      return await pending;
    } finally {
      running.delete(pending);
    }
  }

  async function relay<T>(request: () => Promise<T>, signal: AbortSignal): Promise<T> {
    const used = connected();
    try {
      await used;
      return await tracked(request, signal);
    } catch (error) {
      if (!(error instanceof SignInRequiredError) || !connectRemote) throw error;
      // A `login` run since is a new grant, which the old session does not belong
      // to: start over once. A 401 is refused before dispatch, so nothing runs twice.
      if (connection === used) {
        connection = (async () => {
          // Closing fails whatever is still on the old session, though the server
          // runs it to the end: an agent would be told a push failed and repeat it.
          while (running.size > 0) await Promise.allSettled([...running]);
          await remote.close();
          await connectRemote();
        })().catch((failure: unknown) => {
          connection = null;
          throw failure;
        });
      }
      await connected();
      return await tracked(request, signal);
    }
  }

  server.setRequestHandler(ListToolsRequestSchema, async (_request, { signal }) => relay(() => remote.listTools(), signal));

  server.setRequestHandler(CallToolRequestSchema, async (request, { signal }) => {
    try {
      return await relay(() => remote.callTool(request.params), signal);
    } catch (error) {
      if (!(error instanceof SignInRequiredError)) throw error;
      return { content: [{ type: 'text' as const, text: error.message }], isError: true };
    }
  });

  return { server, remote };
}

export async function runProxy(options: ProxyOptions, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const remote = new Client({ name: 'subzerodev-git-proxy', version: '1' });
  const authentication =
    options.bearerToken !== undefined
      ? { requestInit: { headers: { Authorization: `Bearer ${options.bearerToken}` } } }
      : { fetch: createSignedInFetch({ origin: options.origin, declarationId: options.declarationId, tokenFile: tokenFilePath(env, options.origin, options.declarationId) }) };

  // The SDK's own `Transport` type declares `sessionId` as always-`string`,
  // but `StreamableHTTPClientTransport` reports `string | undefined` before
  // a session is established — a mismatch in the library's own typings
  // under this repo's `exactOptionalPropertyTypes`, not something this file
  // can correct upstream.
  const connect = (): Promise<void> =>
    remote.connect(new StreamableHTTPClientTransport(new URL(`${options.origin}/mcp/${options.declarationId}`), authentication) as unknown as Parameters<typeof remote.connect>[0]);

  // A fixed token cannot be repaired while running, so it still fails at start.
  const { server } = createProxyServer(options, remote, options.bearerToken === undefined ? connect : undefined);
  if (options.bearerToken !== undefined) await connect();

  await server.connect(new StdioServerTransport());
}

/** The program that opens `url` in the default browser, without a shell to interpret it. */
export function browserCommand(url: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): [string, string[]] {
  // By full path: Windows would otherwise look for a bare name in the current folder.
  if (platform === 'win32') return [join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'rundll32.exe'), ['url.dll,FileProtocolHandler', url]];
  return platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
}

/** Best effort: the address is printed too, for a machine with no browser. */
function openInBrowser(url: string): void {
  const [command, args] = browserCommand(url, process.platform, process.env);
  spawn(command, args, { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref();
}

/** `node proxy.ts login` — signs in once, in the operator's browser, and saves the tokens `runProxy` uses. */
export async function runLogin(options: ProxyOptions, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  await login({
    origin: options.origin,
    declarationId: options.declarationId,
    tokenFile: tokenFilePath(env, options.origin, options.declarationId),
    scope: env.SZG_SCOPE || DEFAULT_SCOPE,
    openUrl: openInBrowser,
    print: (line) => console.log(line),
    pasted: (accept) => {
      const lines = createInterface({ input: process.stdin });
      lines.on('line', accept);
      return () => lines.close();
    },
  });
  if (options.bearerToken !== undefined) console.log('SZG_BEARER_TOKEN is set and takes precedence; unset it to use this sign-in.');
}

// `pathToFileURL` produces the platform-correct `file://` form (three
// slashes on Windows, e.g. `file:///D:/foo/bar.ts`) — the naive
// backslash-replace-and-prepend version this replaced never matched
// `import.meta.url` on Windows, so `runProxy()` silently never ran there.
const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const main = async (): Promise<void> => {
    const options = resolveProxyOptionsFromEnv(process.env);
    await (process.argv[2] === 'login' ? runLogin(options) : runProxy(options));
  };
  main().catch((error: unknown) => {
    console.error('mcp-proxy: fatal —', error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
