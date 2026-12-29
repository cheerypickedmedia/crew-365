// `npm start`: the app on this computer against the real Hevy, using the settings in .env.

import { existsSync } from 'node:fs';
import { tick } from '../src/sync.ts';
import { HEVY_APP } from '../src/env.ts';
import { openDb, serveApp } from './local.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const e = process.env;
for (const k of ['SECRET']) if (!e[k]) { console.error(`${k} is missing from .env. See README.md.`); process.exit(1); }
const port = Number(e.PORT ?? 8365);
const env = {
  db: openDb('crew365.sqlite'), now: () => Date.now(), fetch, wait: (p: Promise<unknown>) => { p.catch(x => console.error('Background:', x.message)); },
  origin: e.ORIGIN ?? `http://localhost:${port}`, hevyWeb: 'https://hevy.com', hevyApi: 'https://api.hevyapp.com',
  hevyOpen: HEVY_APP,
  clientId: e.HEVY_CLIENT_ID ?? '', clientSecret: e.HEVY_CLIENT_SECRET ?? '', secret: e.SECRET!, contact: e.CONTACT ?? '',
  vapid: e.VAPID_PUBLIC && e.VAPID_PRIVATE ? { publicKey: e.VAPID_PUBLIC, privateJwk: JSON.parse(e.VAPID_PRIVATE) } : undefined,
};
await serveApp(port, env);
setInterval(() => { tick(env).catch(x => console.error('Timer:', x.message)); }, 15 * 60_000);
console.log(`Crew 365 is running at ${env.origin}`);
