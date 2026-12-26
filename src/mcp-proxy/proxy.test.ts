import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { browserCommand, createProxyServer } from './proxy.ts';
import { SignInRequiredError } from './sign-in.ts';

test('a new session does not cut off a call still running on the old one', async () => {
  const events: string[] = [];
  let finishSlow: () => void = () => {};
  let refused = false;
  const remote = {
    setNotificationHandler: () => {},
    callTool: async ({ name }: { name: string }) => {
      if (name === 'slow') {
        await new Promise<void>((resolve) => (finishSlow = resolve));
        events.push('slow finished');
      } else if (!refused) {
        refused = true;
        throw new SignInRequiredError('my-app');
      }
      return { content: [{ type: 'text', text: name }] };
    },
    close: async () => void events.push('closed'),
  } as unknown as Client;
  const { server } = createProxyServer({ origin: 'http://git.invalid', declarationId: 'my-app' }, remote, async () => void events.push('connected'));
  const local = new Client({ name: 'test', version: '1' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await local.connect(clientSide);
  try {
    const slow = local.callTool({ name: 'slow' });
    const quick = local.callTool({ name: 'quick' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(events, ['connected'], 'the old session stays open while a call is on it');
    finishSlow();
    assert.deepEqual((await slow).content, [{ type: 'text', text: 'slow' }]);
    assert.deepEqual((await quick).content, [{ type: 'text', text: 'quick' }]);
    assert.deepEqual(events, ['connected', 'slow finished', 'closed', 'connected']);
  } finally {
    await local.close();
  }
});

test('a call the client gave up on while the session was being replaced is not sent', async () => {
  const sent: string[] = [];
  let finishSlow: () => void = () => {};
  let refused = false;
  const remote = {
    setNotificationHandler: () => {},
    callTool: async ({ name }: { name: string }) => {
      sent.push(name);
      if (name === 'slow') await new Promise<void>((resolve) => (finishSlow = resolve));
      if (name === 'refused' && !refused) {
        refused = true;
        throw new SignInRequiredError('my-app');
      }
      return { content: [{ type: 'text', text: name }] };
    },
    close: async () => {},
  } as unknown as Client;
  const { server } = createProxyServer({ origin: 'http://git.invalid', declarationId: 'my-app' }, remote, async () => {});
  const local = new Client({ name: 'test', version: '1' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await local.connect(clientSide);
  const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50));
  try {
    const slow = local.callTool({ name: 'slow' });
    const giveUp = new AbortController();
    // One waiting to be sent again, one waiting to be sent at all.
    const retried = local.callTool({ name: 'refused' }, undefined, { signal: giveUp.signal });
    await pause();
    const queued = local.callTool({ name: 'queued' }, undefined, { signal: giveUp.signal });
    await pause();
    const abandoned = Promise.all([assert.rejects(retried), assert.rejects(queued)]);
    giveUp.abort();
    await abandoned;
    await pause();
    finishSlow();
    await slow;
    await local.callTool({ name: 'after' });
    assert.deepEqual(sent, ['slow', 'refused', 'after']);
  } finally {
    await local.close();
  }
});

test('on Windows the browser is opened by the system rundll32, not one found on the way', () => {
  assert.deepEqual(browserCommand('http://git.invalid/a', 'win32', { SystemRoot: 'C:\\Windows' }), [join('C:\\Windows', 'System32', 'rundll32.exe'), ['url.dll,FileProtocolHandler', 'http://git.invalid/a']]);
  assert.deepEqual(browserCommand('http://git.invalid/a', 'darwin', {}), ['open', ['http://git.invalid/a']]);
  assert.deepEqual(browserCommand('http://git.invalid/a', 'linux', {}), ['xdg-open', ['http://git.invalid/a']]);
});
