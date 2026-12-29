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
  const revoke = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const resolve = db.prepare(`SELECT u.id, u.email, u.role FROM sessions s JOIN users u
    ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`);

  app.use((req, _res, next) => {
    const token = parse(req.headers.cookie ?? '')[cookie];
    if (token) {
      req.sessionHash = digest(token).toString('hex');
      req.actor = resolve.get(req.sessionHash, Date.now());
    }
    next();
  });
  app.get('/api/session', (req, res) => res.json({ user: req.actor ?? null }));
  app.post('/api/session', rateLimit({
    windowMs: 60_000, limit: 20, skipSuccessfulRequests: true,
    message: { error: 'Too many attempts. Try again in one minute.' },
  }), (req, res) => {
    const { email, password } = req.body ?? {};
    const expected = credentials.get(email);
    if (!expected || typeof password !== 'string' || !timingSafeEqual(expected, digest(password))) {
      return res.status(401).json({ error: 'Check the account and password, then try again.' });
    }
    const user = db.prepare('SELECT id, email, role FROM users WHERE email = ?').get(email);
    const token = randomBytes(32).toString('base64url');
    transaction(db, () => {
      if (req.sessionHash) revoke.run(req.sessionHash);
      db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
      db.prepare('INSERT INTO sessions VALUES (?, ?, ?)')
        .run(digest(token).toString('hex'), user.id, Date.now() + lifetime);
    });
    res.cookie(cookie, token, { ...options, maxAge: lifetime }).json({ user });
  });
  app.delete('/api/session', (req, res) => {
    if (req.sessionHash) revoke.run(req.sessionHash);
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
