/**
 * QiuSoft server entry point (`node dist/index.mjs` or `tsx src/index.ts`).
 * All configuration comes from environment variables; see README.md / .env.example.
 */
import { loadConfig } from './config.js';
import { createSoftDockServer, installShutdownHandlers } from './server.js';

async function main(): Promise<void> {
  const config = loadConfig(process.env);

  let instance;
  try {
    instance = await createSoftDockServer(config);
  } catch (err) {
    const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
    console.error(`[softdock] failed to start: ${detail}`);
    process.exitCode = 1;
    return;
  }

  const webPart = instance.spaEnabled
    ? `serving SPA from ${config.webDist}`
    : config.webDist
      ? `WEB_DIST=${config.webDist} not serving SPA (directory or index.html missing)`
      : 'API only (WEB_DIST not set)';
  console.log(
    `[softdock] listening on ${instance.url} | env=${config.nodeEnv} | data=${config.dataDir} | ${webPart} | uploads≤${config.maxUploadMb}MB images≤${config.maxImageMb}MB | oss=${config.ossEnabled ? `on(${config.ossBucket})` : 'off'}`,
  );

  installShutdownHandlers(instance);

  process.on('unhandledRejection', (reason) => {
    console.error(`[softdock] unhandled rejection: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`);
  });
  process.on('uncaughtException', (err) => {
    console.error(`[softdock] uncaught exception: ${err.stack ?? err.message}`);
    process.exit(1);
  });
}

main().catch((err: unknown) => {
  console.error(`[softdock] fatal: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
  process.exit(1);
});
