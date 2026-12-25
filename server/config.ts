import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { log, logWarn } from './util.ts';

const parseFlags = (argv: string[]) => {
  const flags: Record<string, any> = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    if (eq !== -1) {
      flags[a.slice(2, eq)] = a.slice(eq + 1);
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      flags[a.slice(2)] = argv[++i];
    } else {
      flags[a.slice(2)] = true;
    }
  }
  return flags;
};

// dflt: any — the raw env/CLI fallback reaches listen()/setTimeout() unchanged; coercing it would change behavior.
const num = (v: any, dflt: any) => (v === undefined || v === '' || v === true ? dflt : Number(v));
const str = (v: any, dflt: string) => (v === undefined || v === true ? dflt : String(v));

const loadConfig = (argv = process.argv) => {
  const f = parseFlags(argv);
  const env = process.env;

  const home = resolve(str(f.home, env.CLOWN_HOME ?? `${homedir()}/.clown`));
  const homeExplicit = f.home !== undefined || env.CLOWN_HOME !== undefined;
  mkdirSync(home, { recursive: true });
  const dbFile = join(home, 'clown.db');

  // One-time legacy migration (default home only): move ~/.clowndb in, never overwriting an existing clown.db.
  const legacy = `${homedir()}/.clowndb`;
  if (!homeExplicit && !existsSync(dbFile) && existsSync(legacy)) {
    try {
      renameSync(legacy, dbFile);
      log(`config: moved legacy ${legacy} -> ${dbFile}`);
    } catch (e) {
      logWarn(`config: could not move legacy ${legacy}: ${e.message}`);
    }
  }

  const cfg = {
    port: num(f.port, env.PORT ?? 8790),
    host: str(f.host, env.HOST ?? '127.0.0.1'),
    home,
    dbFile,
    timeoutMs: num(f.timeout, env.CLOWN_TIMEOUT_MS ?? 900000),
  };
  log(`config: ${JSON.stringify(cfg)}`);
  return cfg;
};

export const config = loadConfig();
