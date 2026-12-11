#!/usr/bin/env node
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from './config.ts';
import { db } from './db.ts';
import { providers } from './providers.ts';
import { seedBuiltinSkills } from './skills.ts';
import { killAllChildren } from './tools.ts';
import { SessionManager } from './manager.ts';
import { buildApp } from './app.ts';
import { log, logWarn } from './util.ts';

const WEBUI_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'webui');

const main = () => {
  seedBuiltinSkills(); // create <home>/skills/<name>/SKILL.md for each built-in on first run
  // The web UI assets are pre-built into webui/vendor/ by `npm run build`;
  // the API works without them, but the UI shell would 404 its assets.
  for (const f of ['bundle.js', 'tailwind.css']) {
    if (!existsSync(join(WEBUI_DIR, 'vendor', f))) logWarn(`webui/vendor/${f} missing — run 'npm run build'`);
  }
  const manager = new SessionManager();
  const app = buildApp({ manager });

  const server = app.listen(config.port, config.host, () => {
    log(`home: ${config.home} | providers: ${providers.list().map((p) => p.id).join(', ') || '(none)'}`);
    log(`sessions: ${manager.sessions.size}`);
    log(`clown-circus listening on http://${config.host}:${config.port}`);
  });

  let closing = false;
  const shutdown = (sig) => {
    if (closing) return;
    closing = true;
    log(`${sig} received, shutting down`);
    killAllChildren(); // don't orphan in-flight or backgrounded commands
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
};

main();
