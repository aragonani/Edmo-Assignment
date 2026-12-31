import express from 'express';
import helmet from 'helmet';
import { fileURLToPath } from 'node:url';
import { installSessions, marketingOnly } from './auth.js';
import { plansRouter } from './plans.js';
import { createGenerator, GenerationError } from './generator.js';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));

export function createApp(db, config) {
  const app = express();
  app.use(helmet({ contentSecurityPolicy: { directives: {
    'upgrade-insecure-requests': config.secure ? [] : null,
    'frame-ancestors': ["'none'"],
  } } }));
  app.use('/assets', express.static(dist + 'assets', { immutable: true, maxAge: '1y' }));
  app.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.get('/healthz', async (_req, res) => {
    await db.command({ ping: 1 });
    res.json({ ok: true });
  });
  function checkOrigin(req, res, next) {
    if (!['HEAD', 'GET'].includes(req.method) &&
        (req.get('sec-fetch-site') === 'cross-site' || req.get('x-edmo-client') !== 'planner')) {
      return res.status(403).json({ error: 'Use the planner to send changes.' });
    }
    next();
  }
  // Authorization runs before reading any planner body or looking up a record.
  app.use('/api/session', checkOrigin, express.json({ limit: '4kb' }));
  installSessions(app, db, config);
  app.use('/api', marketingOnly, checkOrigin, express.json({ limit: '16kb' }));
  app.use('/api/plans', plansRouter(db, config.generator ?? createGenerator(config.generatorEnv)));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown endpoint.' }));
  app.get('/', (_req, res) => res.sendFile(dist + 'index.html'));
  app.use('/planner', (req, res) => {
    if (!req.actor) return res.redirect('/');
    if (req.actor.role !== 'marketing') res.status(403);
    res.sendFile(dist + 'index.html');
  });
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof GenerationError) {
      // Log only our fixed categories and numeric HTTP status, never prompts, responses or credentials.
      if (error.details?.provider) console.error('Text generation failed', error.details);
      return res.status(503).json({ error: error.message });
    }
    const status = [400, 404, 413, 415].includes(error.status) ? error.status : 500;
    if (status === 500) console.error('Request failed', error.code ?? error.name);
    res.status(status).json({ error: status === 500 ? 'Unable to complete the request.' : 'Invalid request.' });
  });
  return app;
}
