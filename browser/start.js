import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { test as base } from '@playwright/test';
import { MongoClient } from 'mongodb';
import { localUri } from '../server/database.js';

export const test = base.extend({
  env: async ({}, use) => {
    const uri = localUri('edmo_browser_' + randomUUID());
    try {
      await use({ NODE_ENV: 'test', PORT: '0', MONGODB_URI: uri,
        MARKETING_PASSWORD: randomUUID(), ADVISOR_PASSWORD: randomUUID() });
    } finally {
      const client = new MongoClient(uri);
      try { await client.db().dropDatabase(); }
      finally { await client.close(); }
    }
  },
});

export async function start(env) {
  const child = spawn(process.execPath, ['server/index.js'], {
    windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, ...env },
  });
  const ready = await once(child.stdout, 'data');
  const origin = ready[0].toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  if (!origin) throw new Error('Local server failed to start.');
  return {
    origin,
    async stop() {
      if (child.exitCode !== null || child.signalCode) return;
      const exit = once(child, 'exit');
      child.kill();
      await exit;
    },
  };
}
