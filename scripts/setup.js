import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const password = () => randomBytes(15).toString('base64url');
try {
  writeFileSync('.env', `MARKETING_PASSWORD=${password()}\nADVISOR_PASSWORD=${password()}\n`,
    { flag: 'wx', mode: 0o600 });
  console.log('Generated separate local demo passwords. Open .env to sign in.');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log('Keeping the existing .env file.');
}
