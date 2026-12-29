// The Cloudflare entry point. dev/server.ts is the same thing for running on a computer.

import { handle } from './app.ts';
import { HEVY_APP, type Db, type Env } from './env.ts';
import { tick } from './sync.ts';

type Bindings = Record<string, any>;

const d1 = (db: any): Db => ({
  all: async (sql, ...args) => (await db.prepare(sql).bind(...args).all()).results,
  run: async (sql, ...args) => (await db.prepare(sql).bind(...args).run()).meta.changes,
});

function makeEnv(b: Bindings, ctx: any): Env {
  for (const k of ['ORIGIN', 'SECRET']) if (!b[k]) throw new Error(`${k} is not set`);
  return {
    db: d1(b.DB), now: () => Date.now(), fetch: (...a) => fetch(...a),
    wait: work => ctx.waitUntil(work.catch((e: Error) => console.error('Background:', e.message))),
    origin: b.ORIGIN, hevyWeb: 'https://hevy.com', hevyApi: 'https://api.hevyapp.com',
    hevyOpen: HEVY_APP,
    clientId: b.HEVY_CLIENT_ID ?? '', clientSecret: b.HEVY_CLIENT_SECRET ?? '', secret: b.SECRET, contact: b.CONTACT ?? '',
    vapid: b.VAPID_PUBLIC && b.VAPID_PRIVATE ? { publicKey: b.VAPID_PUBLIC, privateJwk: JSON.parse(b.VAPID_PRIVATE) } : undefined,
  };
}

export default {
  fetch: (req: Request, b: Bindings, ctx: any) => handle(req, makeEnv(b, ctx)),
  scheduled: (_event: any, b: Bindings, ctx: any) => { ctx.waitUntil(tick(makeEnv(b, ctx))); },
};
