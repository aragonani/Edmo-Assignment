import { existsSync } from 'node:fs';
import { isAbsolute, dirname } from 'node:path';
import { openDatabase } from './database.js';
import { createApp } from './app.js';

const production = process.env.NODE_ENV === 'production';
const { DATABASE_PATH, MARKETING_PASSWORD, ADVISOR_PASSWORD, PORT = '3000' } = process.env;
if (production && (!DATABASE_PATH || !isAbsolute(DATABASE_PATH) || !existsSync(dirname(DATABASE_PATH)))) {
  throw new Error('Mount a persistent directory and set DATABASE_PATH to an absolute file path inside it.');
}
if (!existsSync(new URL('../dist/index.html', import.meta.url))) throw new Error('Run npm run build first.');
const db = openDatabase(DATABASE_PATH || './data/planner.sqlite');
const app = createApp(db, {
  marketingPassword: MARKETING_PASSWORD, advisorPassword: ADVISOR_PASSWORD, secure: production,
});
const host = production ? '0.0.0.0' : '127.0.0.1';
const server = app.listen(Number(PORT), host, () => {
  console.log(`EDMO 360 listening on http://${host}:${server.address().port}`);
});
function stop() {
  server.close(() => db.close());
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
