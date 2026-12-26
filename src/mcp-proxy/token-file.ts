/**
 * Where the stdio proxy keeps its sign-in between runs: one JSON file per server
 * and repository in the user's configuration folder, readable by that user only
 * (mode 0600 on Unix; on Windows the profile folder's own permissions). Like the
 * rest of `mcp-proxy`, it touches nothing of the service's volume.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export interface StoredSignIn {
  readonly origin: string;
  readonly declarationId: string;
  readonly clientId: string;
  /** The three below are absent between registration and the first approval. */
  readonly accessToken?: string;
  readonly refreshToken?: string;
  /** Epoch milliseconds. */
  readonly expiresAt?: number;
}

export function tokenFilePath(env: NodeJS.ProcessEnv, origin: string, declarationId: string, platform: NodeJS.Platform = process.platform, home: string = homedir()): string {
  if (env.SZG_TOKEN_FILE) return env.SZG_TOKEN_FILE;
  const base = platform === 'win32' ? env.APPDATA || join(home, 'AppData', 'Roaming') : env.XDG_CONFIG_HOME || join(home, '.config');
  const server = createHash('sha256').update(origin).digest('hex').slice(0, 12);
  return join(base, 'subzerodev-git', `${declarationId}-${server}.json`);
}

/** `null` when there is no usable sign-in, including one issued by another server or for another repository. */
export function readSignIn(file: string, origin: string, declarationId: string): StoredSignIn | null {
  let parsed: StoredSignIn | null;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8')) as StoredSignIn | null;
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  if (!parsed || parsed.origin !== origin || parsed.declarationId !== declarationId || typeof parsed.clientId !== 'string') return null;
  return parsed;
}

/** Windows refuses a rename over a file someone has open, for as long as they do. */
const RENAME_BLOCKED = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RENAME_ATTEMPTS = 40;
const RENAME_RETRY_MS = 25;

/**
 * Written to a temporary file and renamed into place, so a reader never sees
 * half a file. A blocked rename is retried: after a refresh the temporary file
 * holds the only refresh token the server still accepts.
 */
export function writeSignIn(file: string, signIn: StoredSignIn, rename: (from: string, to: string) => void = renameSync): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(signIn, null, 2)}\n`, { mode: 0o600 });
  for (let attempt = 1; ; attempt += 1) {
    try {
      rename(temporary, file);
      return;
    } catch (error) {
      if (attempt < RENAME_ATTEMPTS && RENAME_BLOCKED.has((error as NodeJS.ErrnoException).code ?? '')) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RENAME_RETRY_MS);
        continue;
      }
      rmSync(temporary, { force: true });
      throw error;
    }
  }
}

const LOCK_STALE_MS = 2 * 60_000;
const LOCK_RETRY_MS = 50;

/** Windows reports EPERM, not EEXIST, for a file that is still being deleted. */
function alreadyThere(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'EEXIST' || code === 'EPERM';
}

function isStale(file: string): boolean {
  return Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > LOCK_STALE_MS;
}

/**
 * One waiter at a time, and only after looking again: two that both saw the old
 * lock would otherwise each remove "it", the second removing the first's new one.
 */
function removeStaleLock(lock: string): void {
  const guard = `${lock}.break`;
  try {
    writeFileSync(guard, '', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (!alreadyThere(error)) throw error;
    if (isStale(guard)) rmSync(guard, { force: true });
    return;
  }
  try {
    if (isStale(lock)) rmSync(lock, { force: true });
  } finally {
    rmSync(guard, { force: true });
  }
}

/**
 * Runs `fn` while holding `<file>.lock`, so that two processes sharing one
 * sign-in do not both spend its refresh token. A lock older than any refresh can
 * take belongs to a process that died, and is removed.
 */
export async function withFileLock<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const lock = `${file}.lock`;
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const deadline = Date.now() + LOCK_STALE_MS;
  for (;;) {
    try {
      writeFileSync(lock, `${process.pid}\n`, { flag: 'wx', mode: 0o600 });
      break;
    } catch (error) {
      if (!alreadyThere(error) || Date.now() > deadline) throw error;
      if (isStale(lock)) removeStaleLock(lock);
      await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
    }
  }
  try {
    return await fn();
  } finally {
    rmSync(lock, { force: true });
  }
}
