// Talking to Hevy: sign-in tokens and workouts.

import { seal, unseal, type Env } from './env.ts';

/** The person has cut the connection in Hevy. */
export class Disconnected extends Error {}
export class HevyError extends Error {
  status: number;
  constructor(status: number, what: string) { super(`Hevy answered ${status} to ${what}`); this.status = status; }
}

type Tokens = { access_token: string; refresh_token: string; expires_in: number };

export async function askForTokens(env: Env, fields: Record<string, string>) {
  const res = await env.fetch(`${env.hevyWeb}/api/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...fields, client_id: env.clientId, client_secret: env.clientSecret }).toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const data: any = await res.json().catch(() => ({}));
  // Only this exact answer means the person left. Anything else could be our own mistake or an outage.
  if (!res.ok && data?.error === 'invalid_grant') throw new Disconnected();
  if (!res.ok || !data.access_token || !data.refresh_token) throw new HevyError(res.status, 'a token request');
  return data as Tokens & { user_id?: string; username?: string };
}

export async function saveTokens(env: Env, user: string, t: Tokens) {
  await env.db.run(
    `INSERT INTO tokens (user_id, access, refresh, expires, lock_until) VALUES (?, ?, ?, ?, 0)
     ON CONFLICT (user_id) DO UPDATE SET access = excluded.access, refresh = excluded.refresh, expires = excluded.expires, lock_until = 0`,
    user, await seal(env.secret, t.access_token), await seal(env.secret, t.refresh_token), env.now() + t.expires_in * 1000,
  );
}

/** Each refresh token works once, so only one request at a time may use it. */
async function accessToken(env: Env, user: string, rejected?: string): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const [row] = await env.db.all('SELECT * FROM tokens WHERE user_id = ?', user);
    if (!row) throw new Disconnected();
    const access = await unseal(env.secret, row.access);
    if (access !== rejected && row.expires > env.now() + 60_000) return access;
    const mine = await env.db.run(
      'UPDATE tokens SET lock_until = ? WHERE user_id = ? AND refresh = ? AND lock_until < ?',
      env.now() + 30_000, user, row.refresh, env.now(),
    );
    if (mine) {
      const fresh = await askForTokens(env, { grant_type: 'refresh_token', refresh_token: await unseal(env.secret, row.refresh) });
      await saveTokens(env, user, fresh);
      return fresh.access_token;
    }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new HevyError(0, 'a token refresh that never finished');
}

async function call(env: Env, user: string, method: string, path: string, body?: object | Uint8Array): Promise<any> {
  let token = await accessToken(env, user);
  for (let retry = false; ; retry = true) {
    const picture = body instanceof Uint8Array;
    const res = await env.fetch(`${env.hevyApi}/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': picture ? 'image/png' : 'application/json' }) },
      body: picture ? (body as BodyInit) : body && JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401 && !retry) { token = await accessToken(env, user, token); continue; }
    if (!res.ok) throw new HevyError(res.status, `${method} ${path.split('?')[0]}`);
    return res.json().catch(() => ({}));
  }
}

export type Workout = { id: string; start_time: string; end_time: string; created_at?: string; exercises: unknown };

export const getWorkout = async (env: Env, user: string, id: string): Promise<Workout> => {
  const data = await call(env, user, 'GET', `/workouts/${encodeURIComponent(id)}`);
  return data.workout ?? data;
};

export type NewWorkout = {
  title: string; description: string; start_time: string; end_time: string; is_private: boolean;
  exercises: { exercise_template_id: string; sets: { type: 'normal'; reps: number }[] }[];
};
/** Adds a workout to the person's Hevy account. Gives its id. */
export async function addWorkout(env: Env, user: string, workout: NewWorkout): Promise<string> {
  const data = await call(env, user, 'POST', '/workouts', { workout });
  const made = Array.isArray(data.workout) ? data.workout[0] : data.workout ?? data;
  if (typeof made?.id !== 'string') throw new Error('Hevy saved a workout without an id');
  return made.id;
}

/** Everything saved, edited or deleted since then, with only the newest event for each workout. */
export async function changesSince(env: Env, user: string, since: string) {
  const newest = new Map<string, Workout | null>();
  for (let page = 1, pages = 1; page <= pages; page++) {
    if (page > 200) throw new Error('Too many workout pages');
    const data = await call(env, user, 'GET', `/workouts/events?page=${page}&pageSize=10&since=${encodeURIComponent(since)}`);
    pages = Number(data.page_count) || 0;
    for (const e of data.events ?? []) {
      const id = e.type === 'deleted' ? e.id : e.workout?.id;
      if (typeof id === 'string' && !newest.has(id)) newest.set(id, e.type === 'deleted' ? null : e.workout);
    }
  }
  return newest;
}

/** Hevy's own ids for the two exercises. They are the same for everyone, so they are looked up once. */
export async function exerciseIds(env: Env, user: string): Promise<{ push: string; squat: string }> {
  const [saved] = await env.db.all("SELECT v FROM kv WHERE k = 'exercises'");
  if (saved) return JSON.parse(saved.v);
  const found: Record<string, string> = {};
  for (let page = 1, pages = 1; page <= pages && !(found.push && found.squat); page++) {
    const data = await call(env, user, 'GET', `/exercise_templates?page=${page}&pageSize=100`);
    pages = Math.min(Number(data.page_count) || 0, 30);
    for (const t of data.exercise_templates ?? []) {
      if (t.is_custom) continue;
      if (/^push[\s-]?ups?$/i.test(t.title)) found.push = t.id;
      if (/^(squat \(bodyweight\)|(bodyweight|air) squat)$/i.test(t.title)) found.squat = t.id;
    }
  }
  if (!found.push || !found.squat) throw new Error('Push-ups or squats are missing from Hevy\'s exercise list');
  await env.db.run("INSERT OR REPLACE INTO kv (k, v) VALUES ('exercises', ?)", JSON.stringify(found));
  return found as { push: string; squat: string };
}

export const addPicture = (env: Env, user: string, workout: string, png: Uint8Array) =>
  call(env, user, 'POST', `/workouts/${encodeURIComponent(workout)}/images`, png);
