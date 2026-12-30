import { existsSync } from 'node:fs';
import { localUri, openDatabase } from './database.js';
import { createApp } from './app.js';

const production = process.env.NODE_ENV === 'production';
const { MONGODB_URI, MARKETING_PASSWORD, ADVISOR_PASSWORD, PORT = '3000' } = process.env;
if (production && !MONGODB_URI) throw new Error('Set MONGODB_URI to a MongoDB replica set with a database name.');
if (!existsSync(new URL('../dist/index.html', import.meta.url))) throw new Error('Run npm run build first.');
const db = await openDatabase(MONGODB_URI || localUri('edmo_native'));
const app = createApp(db, {
  marketingPassword: MARKETING_PASSWORD, advisorPassword: ADVISOR_PASSWORD, secure: production,
});
const host = production ? '0.0.0.0' : '127.0.0.1';
const server = app.listen(Number(PORT), host, () => {
  console.log(`EDMO 360 listening on http://${host}:${server.address().port}`);
});
function stop() {
  server.close(() => db.client.close());
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
