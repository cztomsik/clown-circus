#!/usr/bin/env node
import { config } from './config.ts';
import { db } from './db.ts';
import { providers } from './providers.ts';
import { seedBuiltinSkills } from './skills.ts';
import { killAllChildren } from './tools.ts';
import { SessionManager } from './manager.ts';
import { buildApp } from './app.ts';
import { log } from './util.ts';

const main = () => {
  seedBuiltinSkills(); // create <home>/skills/<name>/SKILL.md for each built-in on first run
  const manager = new SessionManager();
  const app = buildApp({ manager });

  const server = app.listen(config.port, config.host, () => {
    log(`home: ${config.home} | providers: ${providers.list().map((p) => p.id).join(', ') || '(none)'}`);
    log(`sessions: ${manager.sessions.size}`);
    log(`clown-circus listening on http://${config.host}:${config.port}`);
  });

  let closing = false;
  const shutdown = (sig: NodeJS.Signals) => {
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
