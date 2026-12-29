// `npm run demo`: the whole thing on this computer with a stand-in Hevy and a sample group on day 28. Nothing is saved.

import { syncUser } from '../src/sync.ts';
import { addDays, countReps, localTime } from '../src/rules.ts';
import { b64url, sha256 } from '../src/env.ts';
import { FakeHevy } from './fake-hevy.ts';
import { listen, openDb, serveApp } from './local.ts';

const PORT = Number(process.env.PORT ?? 8365), HEVY = PORT + 1;
const origin = `http://localhost:${PORT}`, hevyAt = `http://localhost:${HEVY}`;
const hevy = new FakeHevy({ id: 'demo', secret: 'demo-secret', redirect: `${origin}/auth/callback`, origin: hevyAt });
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const env = {
  db: openDb(), now: () => Date.now(), fetch, wait: (p: Promise<unknown>) => { p.catch(e => console.error('Background:', e.message)); },
  origin, hevyWeb: hevyAt, hevyApi: hevyAt, hevyOpen: `${hevyAt}/app?user={user}`,
  clientId: 'demo', clientSecret: 'demo-secret', secret: 'demo', contact: '',
  vapid: { publicKey: b64url(await crypto.subtle.exportKey('raw', pair.publicKey)), privateJwk: await crypto.subtle.exportKey('jwk', pair.privateKey) },
};

const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const now = Date.now();
const today = localTime(now, tz).date;
const start = addDays(today, -27);
const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
const { saveTokens } = await import('../src/hevy.ts');
await env.db.run("INSERT INTO groups (id, code, name, start, owner) VALUES ('g', 'morning-crew', 'Morning Crew', ?, 'x')", start);

for (const [name, push, squat, todayDone] of [['Maya', 1, 1, 0.3], ['Ines', 1, 1, 0.45], ['Tunde', 1, 1, 0.6], ['Leo', 1, 1, 0], ['Sam', 1, 1, 0]] as const) {
  // Ines and Leo don't use Hevy.
  const inHevy = name !== 'Ines' && name !== 'Leo';
  const a = inHevy ? hevy.add(name) : { id: '', workouts: [] as ReturnType<typeof hevy.make>[] };
  const id = `demo-${name.toLowerCase()}`;
  const sets = (n: number) => ({ ...(push && { 'Push Up': [25, n - 25] }), ...(squat && { 'Squat (Bodyweight)': [25, n - 25] }) });
  for (let day = 1; day <= 27; day++) {
    if (name === 'Leo' && day === 9) continue;
    const at = new Date(midnight); at.setDate(at.getDate() - 28 + day); at.setHours(7, 10);
    a.workouts.push(hevy.make(sets(49 + day), at.getTime(), at.getTime() + 1_000_000));
  }
  const at = midnight.getTime() + (now - midnight.getTime()) * todayDone;
  if (todayDone) a.workouts.push(hevy.make(sets(77), at, at + 1000));
  if (name === 'Sam') a.workouts.push(hevy.make({ 'Push Up': [20, 20] }, midnight.getTime() + (now - midnight.getTime()) * 0.5));
  await env.db.run('INSERT INTO users (id, name, tz, hevy_id, connected, link_hash) VALUES (?, ?, ?, ?, ?, ?)', id, name, tz, a.id || null, Number(inHevy), await sha256(id));
  // Everyone ticked these off here. For people who use Hevy, the workout is the copy.
  for (const w of a.workouts) {
    const { push, squat } = countReps(w.exercises), date = localTime(Date.parse(w.start_time), tz).date;
    await env.db.run('INSERT INTO workouts (user_id, id, date, logged, began, ended, push, squat, here, hevy_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)', id, `seed-${w.id}`, date, date, w.start_time, w.end_time, push, squat, inHevy ? w.id : null);
  }
  await env.db.run('INSERT INTO challenges (user_id, start) VALUES (?, ?)', id, start);
  await env.db.run("INSERT INTO plans VALUES (?, ?, ?, ?, 'climb', 50)", id, start, push, squat);
  await env.db.run("INSERT INTO members (user_id, group_id, joined) VALUES (?, 'g', ?)", id, start);
  if (name === 'Maya') await env.db.run("UPDATE groups SET owner = ?", id);
  const [me] = await env.db.all("SELECT id FROM users WHERE name = 'Sam'");
  if (me) await env.db.run("INSERT INTO nudges SELECT id, ?, ? FROM users WHERE name = 'Maya'", me.id, today);
}
hevy.add('Newcomer');

await listen(HEVY, hevy.handle);
hevy.webhookUrl = `${origin}/hevy-webhook`;
await serveApp(PORT, env);
for (const a of hevy.accounts.values()) if (a.username !== 'Newcomer') {
  const t = await fetch(`${hevyAt}/api/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code: hevy.code(a.id), client_id: 'demo', client_secret: 'demo-secret' }) });
  await saveTokens(env, `demo-${a.username.toLowerCase()}`, await t.json());
}
for (const { id } of await env.db.all('SELECT id FROM users WHERE connected = 1')) await syncUser(env, id);
console.log(`Crew 365 demo: ${origin} \nSign in as Sam, who uses Hevy: ${origin}/in#demo-sam\nSign in as Leo, who doesn't: ${origin}/in#demo-leo\nJoin as someone new: ${origin}/join/morning-crew`);
