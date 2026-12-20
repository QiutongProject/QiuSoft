/**
 * Server lifecycle: open DB → bootstrap admin → optional demo seed → startup
 * sweep → HTTP listen → periodic sweeper → graceful close.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { createApp, resolveSpaDir } from './app.js';
import { bootstrapAdmin } from './bootstrap.js';
import type { Config } from './config.js';
import { openDatabase } from './db.js';
import { createOssService, type OssTransport } from './oss.js';
import { seedDemoCatalog } from './seed-demo.js';
import { SWEEP_INTERVAL_MS, sweepOrphans, type SweepResult } from './sweeper.js';

export interface SoftDockServerOptions {
  log?: (line: string) => void;
  errorLog?: (line: string) => void;
  /** Start the hourly orphan sweeper timer. Defaults to true. */
  sweeper?: boolean;
  /**
   * OSS transport override (tests inject a fake). When omitted and OSS is
   * enabled in config, the real ali-oss transport is used.
   */
  ossTransport?: OssTransport | null;
}

export interface SoftDockServer {
  config: Config;
  db: DatabaseSync;
  server: http.Server;
  url: string;
  port: number;
  host: string;
  spaEnabled: boolean;
  close(): Promise<void>;
}

function listen(server: http.Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error): void => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = (): void => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function sweepSummary(result: SweepResult): string {
  const parts: string[] = [];
  if (result.uploadsDeleted > 0) parts.push(`${result.uploadsDeleted} orphan upload(s) (${result.bytesFreed} bytes)`);
  if (result.tempFilesDeleted > 0) parts.push(`${result.tempFilesDeleted} temp file(s)`);
  if (result.ossUploadsDeleted > 0) parts.push(`${result.ossUploadsDeleted} OSS upload(s)`);
  if (result.ossUploadsFailed > 0) parts.push(`${result.ossUploadsFailed} OSS delete failure(s) kept for retry`);
  if (result.sessionsDeleted > 0) parts.push(`${result.sessionsDeleted} expired session(s)`);
  return parts.join(', ');
}

export interface ShutdownOptions {
  log?: (line: string) => void;
  errorLog?: (line: string) => void;
  /** Emitter to listen on for SIGINT/SIGTERM; defaults to `process` (injectable for tests). */
  events?: Pick<NodeJS.EventEmitter, 'on' | 'off'>;
  /** Called once shutdown settles; defaults to `process.exit`. */
  exit?: (code: number) => void;
}

/**
 * Install graceful-shutdown handlers for SIGINT/SIGTERM: stop accepting
 * connections, finish in-flight requests (short grace), close the DB, exit 0.
 * A second signal is ignored while shutdown is already in progress.
 * Returns an uninstall function.
 */
export function installShutdownHandlers(
  instance: Pick<SoftDockServer, 'close'>,
  options: ShutdownOptions = {},
): () => void {
  const log = options.log ?? ((line: string) => console.log(line));
  const errorLog = options.errorLog ?? ((line: string) => console.error(line));
  const events = options.events ?? process;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  let shuttingDown = false;

  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    log(`[softdock] received ${signal}, shutting down…`);
    instance.close().then(
      () => {
        log('[softdock] shutdown complete');
        exit(0);
      },
      (err: unknown) => {
        errorLog(`[softdock] error during shutdown: ${errorMessage(err)}`);
        exit(1);
      },
    );
  };
  const onSigint = (): void => shutdown('SIGINT');
  const onSigterm = (): void => shutdown('SIGTERM');
  events.on('SIGINT', onSigint);
  events.on('SIGTERM', onSigterm);
  return () => {
    events.off('SIGINT', onSigint);
    events.off('SIGTERM', onSigterm);
  };
}

export async function createSoftDockServer(config: Config, options: SoftDockServerOptions = {}): Promise<SoftDockServer> {
  const log = options.log ?? ((line: string) => console.log(line));
  const errorLog = options.errorLog ?? ((line: string) => console.error(line));

  // OSS service: null unless all four required env vars are set. The real ali-oss
  // transport is only constructed when enabled; tests can inject a fake transport.
  const oss = createOssService(config, options.ossTransport);
  const db = openDatabase(config);
  try {
    await bootstrapAdmin(db, config, log);

    if (oss) {
      // Logs only non-secret configuration; access keys are never logged.
      log(
        `[softdock] OSS enabled: bucket=${oss.bucket} endpoint=${config.ossEndpoint}${config.ossCustomDomain ? ` downloadDomain=${config.ossCustomDomain}` : ''} uploadTTL=${config.ossUploadTtlSeconds}s downloadTTL=${config.ossDownloadTtlSeconds}s`,
      );
    }

    try {
      seedDemoCatalog(db, config, log);
    } catch (err) {
      errorLog(`[softdock] demo seeding failed: ${errorMessage(err)}`);
    }

    // Startup orphan sweep: local uploads + OSS uploads > 24h old, stale .part files, expired sessions.
    try {
      const result = await sweepOrphans(db, config, new Date(), errorLog, oss);
      const summary = sweepSummary(result);
      if (summary) log(`[softdock] startup sweep: removed ${summary}`);
    } catch (err) {
      errorLog(`[softdock] startup sweep failed: ${errorMessage(err)}`);
    }
  } catch (err) {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    throw err;
  }

  const app = createApp(config, db, { oss, log, errorLog });
  const server = http.createServer(app);
  // Long uploads/downloads (up to 2 GB) must not be cut off by Node's default 5-minute request timeout.
  server.requestTimeout = 60 * 60 * 1000;
  server.headersTimeout = 66_000;
  server.keepAliveTimeout = 65_000;

  let timer: NodeJS.Timeout | null = null;
  let closed = false;

  try {
    await listen(server, config.port, config.host);
  } catch (err) {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    throw err;
  }

  const address = server.address() as AddressInfo | null;
  const port = address && typeof address === 'object' ? address.port : config.port;
  const printableHost = config.host === '0.0.0.0' || config.host === '::' ? '127.0.0.1' : config.host;
  const url = `http://${printableHost.includes(':') ? `[${printableHost}]` : printableHost}:${port}`;

  if (options.sweeper !== false) {
    timer = setInterval(() => {
      void sweepOrphans(db, config, new Date(), errorLog, oss)
        .then((result) => {
          const summary = sweepSummary(result);
          if (summary) log(`[softdock] sweep: removed ${summary}`);
        })
        .catch((err: unknown) => errorLog(`[softdock] sweep failed: ${errorMessage(err)}`));
    }, SWEEP_INTERVAL_MS);
    // Do not keep the event loop alive just for the sweeper.
    timer.unref();
  }

  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        clearTimeout(force);
        clearInterval(idleSweep);
        resolve();
      };
      // If a client keeps a connection open, force it closed after a short grace period.
      const force = setTimeout(() => {
        server.closeAllConnections?.();
        finish();
      }, 5000);
      force.unref();
      // A keep-alive socket can become idle a moment after the last response finished; keep
      // sweeping idle sockets so shutdown does not wait on connections that are already done.
      const idleSweep = setInterval(() => {
        server.closeIdleConnections?.();
      }, 25);
      idleSweep.unref();
      server.close(() => finish());
      server.closeIdleConnections?.();
    });
    try {
      db.close();
    } catch {
      /* already closed */
    }
  };

  return { config, db, server, url, port, host: config.host, spaEnabled: resolveSpaDir(config) !== null, close };
}
