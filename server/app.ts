import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { HttpError, mapError } from './errors.ts';
import { config } from './config.ts';
import { listModels } from './llm.ts';
import { providers } from './providers.ts';
import { logWarn } from './util.ts';
import type { SessionManager } from './manager.ts';
import type { Session } from './session.ts';

const HEARTBEAT_MS = 15000;
const WEBUI_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'webui');

export const buildApp = ({ manager }: { manager: SessionManager }) => {
  const app = express();
  app.use(express.json({ limit: '25mb' }));
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    if (req.path === '/' || req.path.startsWith('/vendor/')) res.setHeader('Cache-Control', 'no-cache');
    next();
  });
  app.use(express.static(WEBUI_DIR));

  const sseWrite = (res: Response, str: string) => { if (res.writable && !res.writableEnded) res.write(str); };
  const sseFrame = (res: Response, rec) =>
    sseWrite(res, `id: ${rec.seq}\nevent: ${rec.event}\ndata: ${JSON.stringify(rec.data)}\n\n`);

  app.get('/health', (req, res) => res.json({ ok: true, sessions: manager.sessions.size }));

  app.get('/config', (req, res) =>
    res.json({
      home: config.home,
      timeout_ms: config.timeoutMs,
      host: config.host,
      port: config.port,
    }));

  app.get('/providers', (req, res) => res.json({ data: providers.list() }));

  app.post('/providers', (req, res) => res.status(201).json(providers.create(req.body ?? {})));

  app.get('/providers/:id/models', async (req, res) => {
    res.json({ data: await listModels(providers.get(req.params.id)) });
  });

  app.put('/providers/:id', (req, res) => res.json(providers.update(req.params.id, req.body ?? {})));

  app.delete('/providers/:id', (req, res) => {
    providers.remove(req.params.id);
    res.status(204).end();
  });

  const requireModelEffort = (body) => {
    const model = body?.model;
    if (typeof model !== 'string' || model === '') throw new HttpError(400, 'bad_request', 'model is required');
    providers.resolveRef(model);
    const effort = body?.reasoning_effort;
    if (typeof effort !== 'string' || effort === '') throw new HttpError(400, 'bad_request', 'reasoning_effort is required');
    return { model, effort };
  };

  app.get('/sessions', (req, res) => {
    res.json(manager.list());
  });

  app.post('/sessions', (req, res) => {
    const body = req.body ?? {};
    const { cwd, create } = body;
    if (typeof cwd !== 'string' || cwd === '') throw new HttpError(400, 'bad_request', 'cwd is required');
    if (!isAbsolute(cwd)) throw new HttpError(400, 'bad_request', 'cwd must be an absolute path');
    let st;
    try {
      st = statSync(cwd);
    } catch {
      if (create !== true) throw new HttpError(404, 'not_found', `cwd path does not exist: ${cwd}`);
      try {
        mkdirSync(cwd, { recursive: true });
      } catch (err) {
        throw new HttpError(500, 'internal', `could not create cwd path: ${cwd} — ${err.message}`);
      }
    }
    if (st && !st.isDirectory()) throw new HttpError(400, 'bad_request', `cwd is not a directory: ${cwd}`);

    const { model, effort } = requireModelEffort(body);
    const s = manager.create({ cwd, model, reasoningEffort: effort });
    res.status(201).json(s.detail());
  });

  app.get('/sessions/:id', (req, res) => res.json(manager.require(req.params.id).detail()));

  app.delete('/sessions/:id', (req, res) => {
    if (!manager.delete(req.params.id)) throw new HttpError(404, 'not_found', 'session not found');
    res.status(204).end();
  });

  app.post('/sessions/:id/messages', (req, res) => {
    const s = manager.require(req.params.id);
    const message = req.body?.message;
    const valid =
      (typeof message === 'string' && message !== '') ||
      (Array.isArray(message) && message.length > 0);
    if (!valid)
      throw new HttpError(400, 'bad_request', 'message must be a non-empty string or a non-empty ContentPart[]');
    const { model, effort } = requireModelEffort(req.body);
    s.send(message, model, effort); // throws 409 if busy
    res.status(202).json({ id: s.row.id, status: 'running' });
  });

  const started = (s: Session) => ({ id: s.row.id, status: 'running' });
  const done = (s: Session) => ({ id: s.row.id, status: s.row.status });

  app.post('/sessions/:id/stop', (req, res) => {
    const s = manager.require(req.params.id);
    s.stop();
    res.json({ status: s.row.status });
  });

  app.post('/sessions/:id/undo', (req, res) => {
    const s = manager.require(req.params.id);
    res.json({ undone: s.undo() });
  });

  app.post('/sessions/:id/undo-turn', (req, res) => {
    const s = manager.require(req.params.id);
    s.undoTurn();
    res.json(done(s));
  });

  app.post('/sessions/:id/retry', (req, res) => {
    const s = manager.require(req.params.id);
    s.retry();
    res.status(202).json(started(s));
  });

  app.post('/sessions/:id/retry-turn', (req, res) => {
    const s = manager.require(req.params.id);
    s.retryTurn();
    res.status(202).json(started(s));
  });

  app.post('/sessions/:id/clear', (req, res) => {
    const s = manager.require(req.params.id);
    s.clear();
    res.json(done(s));
  });

  app.post('/sessions/:id/trim', (req, res) => {
    const s = manager.require(req.params.id);
    const keep = Number(req.body?.keep);
    if (!Number.isInteger(keep) || keep < 0)
      throw new HttpError(400, 'bad_request', 'keep must be a non-negative integer');
    res.json(s.trim(keep));
  });

  app.post('/sessions/:id/compact', (req, res) => {
    const s = manager.require(req.params.id);
    s.compact(); // throws 409 if busy; async work runs in background
    res.status(202).json(started(s));
  });

  app.post('/sessions/:id/init', (req, res) => {
    const s = manager.require(req.params.id);
    s.init();
    res.status(202).json(started(s));
  });

  app.post('/sessions/:id/archive', (req, res) => {
    const s = manager.require(req.params.id);
    s.setArchived(true);
    res.json({ id: s.row.id, archived: true });
  });

  app.post('/sessions/:id/unarchive', (req, res) => {
    const s = manager.require(req.params.id);
    s.setArchived(false);
    res.json({ id: s.row.id, archived: false });
  });

  app.post('/sessions/:id/fork', (req, res) => {
    const s = manager.fork(req.params.id);
    res.status(201).json(s.detail());
  });

  app.get('/sessions/:id/events', (req, res) => {
    const s = manager.require(req.params.id);

    const hub = s.hub;
    // Resume rule: no `since` = live only (client loads a snapshot first); ring covering since+1 replays, older = 410.
    let recs = [];
    const sinceRaw = req.query.since ?? req.headers['last-event-id'];
    if (sinceRaw !== undefined && sinceRaw !== '') {
      const since = Number(sinceRaw) || 0;
      recs = hub.eventsSince(since);
      if (recs[0]?.seq > since + 1)
        throw new HttpError(410, 'replay_gap', 'event backlog no longer covered — refetch the session');
    }

    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.flushHeaders();
    if (req.query.ping === 'true' || req.query.ping === '1') sseFrame(res, { seq: hub.seq, event: 'pong', data: {} });
    for (const rec of recs) sseFrame(res, rec);

    const onEvent = (rec) => sseFrame(res, rec);
    const onEnd = () => res.end();
    hub.on('event', onEvent);
    hub.on('end', onEnd);

    const hb = setInterval(() => sseWrite(res, ': keep-alive\n\n'), HEARTBEAT_MS);
    req.on('close', () => {
      clearInterval(hb);
      hub.off('event', onEvent);
      hub.off('end', onEnd);
      if (!res.writableEnded) res.end();
    });
  });

  app.use((req, res) => res.status(404).json({ error: { code: 'not_found', message: 'not found' } }));
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    const e = mapError(err);
    res.status(e.status).json({ error: { code: e.code, message: e.message } });
  });

  return app;
};
