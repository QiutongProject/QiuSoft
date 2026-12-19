import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { installShutdownHandlers } from '../src/server.js';
import { request, startTestServer } from './helpers.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('graceful shutdown: SIGINT/SIGTERM close the HTTP server and DB, exit 0 once, ignore repeats', async () => {
  for (const signal of ['SIGTERM', 'SIGINT']) {
    const t = await startTestServer();
    const events = new EventEmitter();
    const logs: string[] = [];
    const exits: number[] = [];
    let resolveExit!: () => void;
    const exited = new Promise<void>((resolve) => {
      resolveExit = resolve;
    });
    const uninstall = installShutdownHandlers(t.server, {
      events,
      log: (line) => logs.push(line),
      errorLog: (line) => logs.push(line),
      exit: (code) => {
        exits.push(code);
        resolveExit();
      },
    });
    try {
      // The server is live.
      assert.equal((await request(t, 'GET', '/api/health')).status, 200);

      events.emit(signal);
      // A second signal while shutting down is ignored.
      events.emit(signal === 'SIGTERM' ? 'SIGINT' : 'SIGTERM');
      await Promise.race([exited, sleep(3000).then(() => assert.fail('shutdown did not settle within 3s'))]);

      assert.deepEqual(exits, [0], 'exit(0) exactly once');
      assert.ok(logs.some((line) => line === `[softdock] received ${signal}, shutting down…`), logs.join(' | '));
      assert.ok(logs.includes('[softdock] shutdown complete'), logs.join(' | '));
      assert.equal(logs.filter((line) => line.includes('shutting down')).length, 1, 'second signal ignored');

      // HTTP server no longer answers and the DB handle is closed.
      await assert.rejects(() => fetch(`${t.url}/api/health`));
      assert.throws(() => t.db.prepare('SELECT 1 AS x').get(), /database is not open|closed/i);
    } finally {
      uninstall();
      // Idempotent close; temp dir cleanup.
      const { rmSync } = await import('node:fs');
      try {
        rmSync(t.dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      } catch {
        /* best effort */
      }
    }
    // After uninstall, the emitter has no leftover listeners.
    assert.equal(events.listenerCount('SIGTERM'), 0);
    assert.equal(events.listenerCount('SIGINT'), 0);
  }
});

test('graceful shutdown: a failing close logs the error and exits 1', async () => {
  const events = new EventEmitter();
  const logs: string[] = [];
  const exits: number[] = [];
  const uninstall = installShutdownHandlers(
    {
      close: () => Promise.reject(new Error('simulated close failure')),
    },
    {
      events,
      log: (line) => logs.push(line),
      errorLog: (line) => logs.push(line),
      exit: (code) => exits.push(code),
    },
  );
  events.emit('SIGTERM');
  await sleep(20);
  uninstall();
  assert.deepEqual(exits, [1]);
  assert.ok(logs.some((line) => line.includes('error during shutdown') && line.includes('simulated close failure')), logs.join(' | '));
});
