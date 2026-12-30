import { createHash, timingSafeEqual, randomBytes } from 'node:crypto';
import { parse } from 'cookie';
import { rateLimit } from 'express-rate-limit';
import { requireMarketing } from '../src/planner/review.js';
import { transaction } from './database.js';

const digest = value => createHash('sha256').update(value).digest();
const lifetime = 8 * 60 * 60 * 1000;

export function installSessions(app, db, { marketingPassword, advisorPassword, secure }) {
  if (![marketingPassword, advisorPassword].every(p => typeof p === 'string' && p.trim().length >= 12)
      || marketingPassword === advisorPassword) {
    throw new Error('Configure distinct MARKETING_PASSWORD and ADVISOR_PASSWORD values (12+ characters). Run npm run setup locally.');
  }
  const credentials = new Map([
    ['marketing@example.edu', digest(marketingPassword)],
    ['advisor@example.edu', digest(advisorPassword)],
  ]);
  const cookie = secure ? '__Host-edmo' : 'edmo';
  const options = { httpOnly: true, secure, sameSite: 'strict', path: '/' };
  const sessions = db.collection('sessions');
  const userFor = filter => db.collection('users').findOne(filter, {
    projection: { _id: 0, id: '$_id', email: 1, role: 1 },
  });

  app.use(async (req, _res, next) => {
    const token = parse(req.headers.cookie ?? '')[cookie];
    if (token) {
      req.sessionHash = digest(token).toString('hex');
      const active = await sessions.findOne({ _id: req.sessionHash, expiresAt: { $gt: new Date() } });
      if (active) req.actor = await userFor({ _id: active.userId });
    }
    next();
  });
  app.get('/api/session', (req, res) => res.json({ user: req.actor ?? null }));
  app.post('/api/session', rateLimit({
    windowMs: 60_000, limit: 20, skipSuccessfulRequests: true,
    message: { error: 'Too many attempts. Try again in one minute.' },
  }), async (req, res) => {
    const { email, password } = req.body ?? {};
    const expected = credentials.get(email);
    if (!expected || typeof password !== 'string' || !timingSafeEqual(expected, digest(password))) {
      return res.status(401).json({ error: 'Check the account and password, then try again.' });
    }
    const user = await userFor({ email });
    const token = randomBytes(32).toString('base64url');
    await transaction(db, async session => {
      if (req.sessionHash) await sessions.deleteOne({ _id: req.sessionHash }, { session });
      await sessions.insertOne({
        _id: digest(token).toString('hex'), userId: user.id, expiresAt: new Date(Date.now() + lifetime),
      }, { session });
    });
    res.cookie(cookie, token, { ...options, maxAge: lifetime }).json({ user });
  });
  app.delete('/api/session', async (req, res) => {
    if (req.sessionHash) await sessions.deleteOne({ _id: req.sessionHash });
    res.clearCookie(cookie, options).sendStatus(204);
  });
}

export function marketingOnly(req, res, next) {
  if (!req.actor) return res.status(401).json({ error: 'Sign in to continue.' });
  try {
    requireMarketing(req.actor);
  } catch {
    return res.status(403).json({ error: 'Marketing access required.' });
  }
  next();
}
