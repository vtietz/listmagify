import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitForTurn, type RequestPriority } from '@/lib/music-provider/spotify/requestPacer';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function send(key: string, priority: RequestPriority, count: number, log: string[]) {
  for (let i = 0; i < count; i += 1) {
    void waitForTurn(key, priority).then(() => log.push(priority));
  }
}

it('lets a normal burst through at once and spreads out the rest', async () => {
  const log: string[] = [];
  send('burst', 'interactive', 24, log);
  await vi.advanceTimersByTimeAsync(0);
  expect(log).toHaveLength(16);

  await vi.advanceTimersByTimeAsync(1000);
  expect(log).toHaveLength(24);
});

it('serves waiting users before background work', async () => {
  const log: string[] = [];
  send('priority', 'background', 20, log);
  await vi.advanceTimersByTimeAsync(0);
  expect(log).toHaveLength(12);

  send('priority', 'interactive', 6, log);
  await vi.advanceTimersByTimeAsync(300);
  expect(log.slice(12)).toEqual(Array(6).fill('interactive'));

  await vi.advanceTimersByTimeAsync(5000);
  expect(log).toHaveLength(26);
});

it('does not let one API key slow down another', async () => {
  const log: string[] = [];
  send('busy', 'interactive', 30, []);
  send('free', 'interactive', 1, log);
  await vi.advanceTimersByTimeAsync(0);
  expect(log).toHaveLength(1);
});

describe('across web server and sync worker', () => {
  async function startProcess() {
    vi.resetModules();
    return (await import('@/lib/music-provider/spotify/requestPacer')).waitForTurn;
  }

  it('shares one budget', async () => {
    const [web, worker] = [await startProcess(), await startProcess()];
    let sent = 0;
    for (let i = 0; i < 16; i += 1) {
      void web('shared', 'interactive').then(() => { sent += 1; });
      void worker('shared', 'interactive').then(() => { sent += 1; });
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toBe(16);

    await vi.advanceTimersByTimeAsync(1000);
    expect(sent).toBe(24);
  });

  it('lets users of the web server go before the worker', async () => {
    const [web, worker] = [await startProcess(), await startProcess()];
    const log: RequestPriority[] = [];
    for (let i = 0; i < 20; i += 1) void worker('yield', 'background').then(() => log.push('background'));
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toHaveLength(12);

    for (let i = 0; i < 12; i += 1) void web('yield', 'interactive').then(() => log.push('interactive'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(log.slice(12)).toEqual(Array(12).fill('interactive'));

    await vi.advanceTimersByTimeAsync(5000);
    expect(log).toHaveLength(32);
  });
});

it('still limits requests when the database cannot be opened', async () => {
  vi.resetModules();
  vi.doMock('@/lib/auth/tokenDb', () => ({ getAuthDb: () => { throw new Error('no database'); } }));
  const { waitForTurn: wait } = await import('@/lib/music-provider/spotify/requestPacer');
  let sent = 0;
  for (let i = 0; i < 20; i += 1) void wait('no-db', 'interactive').then(() => { sent += 1; });
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toBe(16);
  vi.doUnmock('@/lib/auth/tokenDb');
});
