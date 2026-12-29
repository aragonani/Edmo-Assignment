import { spawn } from 'node:child_process';
import { once } from 'node:events';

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
