#!/usr/bin/env node
/**
 * Production build: bundle src/index.ts + express/multer + ali-oss into
 * dist/index.mjs. Only Node built-ins (including node:sqlite, kept external)
 * are required at runtime.
 */
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const outfile = path.join(root, 'dist', 'index.mjs');

/**
 * urllib (used by ali-oss) lazily requires the OPTIONAL peer `proxy-agent` only
 * when proxy support is explicitly enabled (URLLIB_ENABLE_PROXY / args.enableProxy).
 * We never enable it, and the package is not installed, so stub it: if anything
 * ever tries to use a proxy the error message is explicit instead of a missing module.
 */
const stubOptionalProxyAgent = {
  name: 'stub-optional-proxy-agent',
  setup(build) {
    build.onResolve({ filter: /^proxy-agent$/ }, () => ({ path: 'proxy-agent', namespace: 'softdock-stub' }));
    build.onLoad({ filter: /.*/, namespace: 'softdock-stub' }, () => ({
      contents:
        "module.exports = function ProxyAgent() { throw new Error('proxy-agent is not bundled in QiuSoft; unset URLLIB_ENABLE_PROXY / proxy env vars to talk to OSS directly'); };",
      loader: 'js',
    }));
  },
};

const result = await build({
  entryPoints: [path.join(root, 'src', 'index.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // node:sqlite is a Node 22+ builtin and must stay external (never bundled/shimmed).
  external: ['node:sqlite'],
  plugins: [stubOptionalProxyAgent],
  sourcemap: false,
  minify: false,
  legalComments: 'none',
  // Some bundled CJS dependencies may still call require() dynamically; give ESM a real require.
  banner: {
    js: "import { createRequire as __softdockCreateRequire } from 'node:module'; const require = __softdockCreateRequire(import.meta.url);",
  },
  logLevel: 'info',
});

if (result.errors.length > 0) {
  console.error(`[softdock] build failed with ${result.errors.length} error(s)`);
  process.exit(1);
}
console.log(`[softdock] built ${path.relative(process.cwd(), outfile) || outfile}`);
