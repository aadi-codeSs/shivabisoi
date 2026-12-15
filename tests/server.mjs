import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [, , port] = process.argv;
const local = path.resolve('.local');
mkdirSync(local, { recursive: true });
const scratch = mkdtempSync(path.join(local, 'playwright-'));
const env = {
  ...process.env,
  NODE_ENV: 'development',
  DATABASE_URL: '',
  PGLITE_DATA_DIR: path.join(scratch, 'postgres'),
  NEXT_TELEMETRY_DISABLED: '1',
  NEXT_DIST_DIR: '.local/playwright-next',
  PAYMENT_MODE: 'simulator',
  SIMULATOR_EMAIL_MODE: 'fail',
  CRON_SECRET: 'playwright-only-maintenance-key',
  SITE_URL: `http://127.0.0.1:${port}`,
};

const future = (days) => new Date(Date.now() + days * 86_400_000).toISOString();
const testingEvent = (slug, days, extra = {}) => ({
  id: `test-${slug}`,
  slug,
  title: 'Test event',
  description: 'This event is used to check booking rules.',
  startAt: future(days),
  endAt: future(days + 0.1),
  timeZone: 'Asia/Kolkata',
  publicLocation: 'Test venue, Mumbai',
  priceMinor: 180000,
  currency: 'INR',
  capacity: 1,
  salesCutoff: future(days - 0.1),
  published: true,
  cancelled: false,
  ...extra,
});

const fixture = path.join(scratch, 'extra-events.json');
writeFileSync(fixture, JSON.stringify([
  testingEvent('single-place', 1500),
  testingEvent('changes-price', 1501),
  testingEvent('bank-return-test', 1502),
  testingEvent('cancelled-test', 1503, { cancelled: true }),
  testingEvent('draft-test', 1504, { published: false }),
  testingEvent('past-test', -2),
]));

for (const args of [['migrate'], ['seed'], ['import', fixture]]) {
  const child = spawnSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/db.ts', ...args], {
    env, stdio: 'inherit',
  });
  if (child.status !== 0) process.exit(child.status || 1);
}

const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', port], {
  env, stdio: 'inherit',
});

app.on('exit', (code) => { process.exitCode = code ?? 1; });
process.on('SIGTERM', () => app.kill());
process.on('SIGINT', () => app.kill());
