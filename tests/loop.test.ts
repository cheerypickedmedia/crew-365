// The whole loop: signing in, locking in, saving workouts in Hevy, and what everyone then sees. Hevy is the stand-in.

import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { test } from 'node:test';
import { FakeHevy, type Account } from '../dev/fake-hevy.ts';
import { openDb } from '../dev/local.ts';
import { pushToken } from '../src/alerts.ts';
import { handle } from '../src/app.ts';
import { b64url, unb64url, type Env } from '../src/env.ts';
import { drawYear } from '../src/picture.ts';
import { tick } from '../src/sync.ts';

const ORIGIN = 'https://crew.test';
const HOUR = 3_600_000, DAY = 24 * HOUR;

async function world(at = '2027-01-01T09:00:00Z') {
  const w = { time: Date.parse(at) };
  const now = () => w.time;
  const hevy = new FakeHevy({ now, id: 'app', secret: 'shh', redirect: `${ORIGIN}/auth/callback` });
  const alerts: string[] = [];
  let work: Promise<unknown>[] = [];
  const errors: string[] = [];
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const env: Env = {
    db: openDb(), now, origin: ORIGIN, hevyWeb: 'https://hevy.com', hevyApi: 'https://api.hevyapp.com', hevyOpen: 'https://hevy.com/?u={user}',
    clientId: 'app', clientSecret: 'shh', secret: 'key', contact: '',
    wait: p => { work.push(p.catch(e => errors.push(e.message))); },
    fetch: (async (url: string, init: RequestInit) => {
      if (/hevy/.test(new URL(url).hostname)) return hevy.handle(new Request(url, init));
      alerts.push(url);
      return new Response(null, { status: 201 });
    }) as typeof fetch,
    vapid: { publicKey: b64url(await crypto.subtle.exportKey('raw', pair.publicKey)), privateJwk: await crypto.subtle.exportKey('jwk', pair.privateKey) },
  };
  const settle = async () => { while (work.length) { const now = work; work = []; await Promise.all(now); } };
  const ask = async (path: string, init: RequestInit = {}) => { const r = await handle(new Request(ORIGIN + path, init), env); await settle(); return r; };

  class Phone {
    cookie = '';
    a: Account;
    constructor(name: string) { this.a = hevy.add(name); }
    async signIn(invite = '') {
      const go = await ask(`/auth/start${invite && `?invite=${invite}`}`);
      const state = new URL(go.headers.get('location')!).searchParams.get('state');
      const res = await ask(`/auth/callback?code=${hevy.code(this.a.id)}&state=${state}`, { headers: { cookie: go.headers.getSetCookie()[0].split(';')[0] } });
      this.cookie = res.headers.getSetCookie().find(c => c.startsWith('session='))!.split(';')[0];
      return res.headers.get('location');
    }
    /** Starts with a name only, without Hevy. */
    async begin(name = this.a.username) {
      const res = await ask('/api/start', { method: 'POST', body: JSON.stringify({ name, tz: 'UTC' }), headers: { origin: ORIGIN } });
      this.cookie = res.headers.getSetCookie()[0].split(';')[0];
    }
    /** Connects Hevy while signed in. */
    async connect() {
      const go = await ask('/auth/start');
      const state = new URL(go.headers.get('location')!).searchParams.get('state');
      return (await ask(`/auth/callback?code=${hevy.code(this.a.id)}&state=${state}`, { headers: { cookie: `${go.headers.getSetCookie()[0].split(';')[0]}; ${this.cookie}` } })).headers.get('location');
    }
    uid = async () => (await env.db.all('SELECT id FROM users WHERE hevy_id = ?', this.a.id))[0].id as string;
    get = async (path: string) => (await ask(`/api/${path}`, { headers: { cookie: this.cookie } })).json() as Promise<any>;
    post = async (path: string, body: object = {}, origin = ORIGIN) => {
      const r = await ask(`/api/${path}`, { method: 'POST', body: JSON.stringify(body), headers: { cookie: this.cookie, origin } });
      return { status: r.status, ...(await r.json() as any) };
    };
    lock = (more: object = {}) => this.post('challenge', { push: true, squat: true, mode: 'climb', level: 'hard', share: true, name: 'Morning Crew', start: '2027-01-01', tz: 'UTC', ...more });
    /** Saves a workout in Hevy, which tells the app. */
    async train(reps: Record<string, number[]>, ago = 0) {
      const workout = hevy.make(reps, w.time - ago);
      this.a.workouts.push(workout);
      const body = JSON.stringify({ type: 'workout.created', workoutId: workout.id, userId: this.a.id });
      const res = await ask('/hevy-webhook', { method: 'POST', body, headers: { 'Hevy-Signature': hevy.sign(body) } });
      assert.equal(res.status, 200);
      return workout;
    }
    /** Logs reps here. Gives the copy in Hevy. */
    async did(push: number, squat: number, more: object = {}) {
      const res = await this.post('log', { key: crypto.randomUUID(), push, squat, ...more });
      assert.equal(res.status, 200);
      return this.a.workouts.at(-1)!;
    }
    both = (n: number) => this.did(n, n);
    async row(name: string) { return (await this.get('state')).group.people.find((p: any) => p.name === name); }
  }
  /** Maya's group, with Leo in it. */
  const pair2 = async () => {
    const maya = new Phone('Maya'), leo = new Phone('Leo');
    await maya.signIn(); await maya.lock();
    const { code } = (await maya.get('state')).group;
    await leo.signIn(code); await leo.lock({ invite: code });
    return { maya, leo, code };
  };
  return { w, env, hevy, ask, settle, Phone, pair2, alerts, errors };
}

test('logging the day\'s reps finishes day 1, and copies them to Hevy', async () => {
  const { Phone, errors } = await world();
  const maya = new Phone('Maya');
  assert.equal(await maya.signIn(), '/setup');
  assert.equal((await maya.lock()).status, 200);

  await maya.did(40, 0);
  let me = await maya.row('Maya');
  assert.deepEqual([me.push, me.squat, me.done], [40, 0, false]);
  await maya.did(10, 50);
  const s = await maya.get('state');
  assert.deepEqual([s.group.score, s.group.people[0].done, s.group.days], [1, true, 'd']);
  assert.equal(maya.a.workouts.length, 2);
  assert.deepEqual(errors, []);
});

test('friends see each other finish, and a nudge arrives once', async () => {
  const { pair2, ask, alerts } = await world();
  const { maya, leo, code } = await pair2();
  assert.deepEqual(await (await ask(`/api/invite/${code}`)).json(), { name: 'Morning Crew', start: '2027-01-01', size: 2, level: 'hard', host: 'Maya', full: false, push: true, squat: true, mode: 'climb', perDay: 50 });
  await maya.both(50);
  assert.deepEqual((await leo.get('state')).group.people.map((p: any) => [p.name, p.done]).sort(), [['Leo', false], ['Maya', true]]);
  assert.equal((await leo.post('alerts', { endpoint: 'https://fcm.googleapis.com/fcm/send/x' })).status, 200);
  assert.equal((await maya.post('nudge', { to: await leo.uid() })).status, 200);
  await maya.post('nudge', { to: await leo.uid() });
  assert.equal(alerts.length, 1);
  assert.deepEqual((await leo.get('state')).nudgedBy, ['Maya']);
  assert.deepEqual(await leo.get('alert'), { title: 'Maya nudged you', body: '50 push-ups and 50 squats to go before midnight.' });
  await leo.both(50);
  assert.equal((await maya.get('state')).group.score, 1);
  assert.equal((await maya.post('nudge', { to: await leo.uid() })).status, 409);
});

test('missing a day resets the streak for everyone and names who missed', async () => {
  const { w, env, pair2 } = await world();
  const { maya, leo } = await pair2();
  await maya.both(50); await leo.both(50);
  w.time += DAY; await maya.both(51); await leo.did(11, 0);
  const row = await maya.row('Leo');
  assert.deepEqual([row.push, row.squat, row.target], [11, 0, 51]);
  assert.equal((await leo.get('alert')).body, '40 push-ups and 51 squats to go before midnight.');
  w.time += DAY; await maya.both(52); await leo.both(52);
  let s = await maya.get('state');
  assert.deepEqual([s.group.waiting, s.group.score], [['Leo'], 2]);
  w.time += DAY; await tick(env);
  s = await maya.get('state');
  assert.deepEqual([s.group.score, s.group.days, s.group.misses], [1, 'dmdo', [{ day: 2, names: ['Leo'] }]]);
});

test('the timer reminds only people who are not done', async () => {
  const { w, env, pair2, alerts } = await world();
  const { maya, leo } = await pair2();
  await maya.post('alerts', { endpoint: 'https://web.push.apple.com/maya' });
  await leo.post('alerts', { endpoint: 'https://web.push.apple.com/leo' });
  await maya.both(50);
  w.time = Date.parse('2027-01-01T18:55:00Z');
  await tick(env);
  assert.deepEqual(alerts, []); // not before 7 PM
  w.time = Date.parse('2027-01-01T19:05:00Z');
  await tick(env); await tick(env);
  assert.deepEqual(alerts, ['https://web.push.apple.com/leo']);
  w.time = Date.parse('2027-01-02T00:05:00Z');
  await tick(env);
  // Joining day is forgiven, so day 1 isn't held against Leo. Day 2 is.
  assert.deepEqual((await maya.get('state')).group.waiting, []);
  w.time += HOUR; await maya.both(51);
  w.time = Date.parse('2027-01-03T00:05:00Z');
  await tick(env);
  assert.deepEqual((await maya.get('state')).group.waiting, ['Leo']);
});

test('a reminder that could not be sent is tried again, and a sent one is not', async () => {
  const { env, w, pair2, alerts } = await world();
  const { leo } = await pair2();
  await leo.post('alerts', { endpoint: 'https://web.push.apple.com/leo' });
  w.time = Date.parse('2027-01-01T20:05:00Z');
  const send = env.fetch;
  env.fetch = async (url, init) => String(url).includes('push.apple.com') ? new Response('', { status: 503 }) : send(url, init);
  await tick(env);
  assert.equal(alerts.length, 0);
  env.fetch = send;
  await tick(env); await tick(env);
  assert.equal(alerts.length, 1);
});

test('changing or deleting a workout in Hevy changes nothing here', async () => {
  const { w, env, Phone } = await world();
  const maya = new Phone('Maya');
  await maya.signIn(); await maya.lock();
  const copy = await maya.both(50), own = await maya.train({ 'Push Up': [20] });
  const see = async () => { const r = await maya.row('Maya'); return [r.finished, r.push, r.squat]; };
  for (const x of [copy, own]) { x.exercises.forEach(e => { e.sets.forEach(y => { y.reps = 1; }); }); x.updated_at = new Date(w.time).toISOString(); }
  w.time += HOUR; await maya.post('sync');
  assert.deepEqual(await see(), [1, 50, 50]);
  maya.a.workouts = []; for (const x of [copy, own]) maya.a.deleted.push({ id: x.id, at: new Date(w.time).toISOString() });
  w.time += HOUR; await maya.post('sync'); await tick(env);
  assert.deepEqual(await see(), [1, 50, 50]);
  assert.equal(maya.a.workouts.length, 0); // and it isn't sent again
});

test('a workout belongs to the day on the person\'s own clock', async () => {
  const { w, Phone } = await world('2027-01-01T22:30:00Z');
  const maya = new Phone('Maya');
  await maya.signIn(); await maya.lock({ start: '2027-01-02', tz: 'Africa/Nairobi' });
  await maya.both(50);
  const s = await maya.get('state');
  assert.deepEqual([s.today, s.challenge.day, s.group.people[0].done], ['2027-01-02', 1, true]);
  assert.ok(w.time);
});

test('webhooks need Hevy\'s signature, and other sites cannot act for someone', async () => {
  const { ask, Phone, hevy } = await world();
  const maya = new Phone('Maya');
  await maya.signIn();
  const body = JSON.stringify({ type: 'workout.created', workoutId: 'x', userId: maya.a.id });
  assert.equal((await ask('/hevy-webhook', { method: 'POST', body })).status, 401);
  assert.equal((await ask('/hevy-webhook', { method: 'POST', body: `${body} `, headers: { 'Hevy-Signature': hevy.sign(body) } })).status, 401);
  assert.equal((await maya.post('leave', {}, 'https://evil.test')).status, 403);
  assert.equal((await ask('/api/state')).status, 401);
  assert.equal((await ask('/auth/callback?code=x&state=y')).headers.get('location'), '/?problem=expired');
  assert.equal((await maya.post('alerts', { endpoint: 'https://localhost/x' })).status, 400);
});

test('starting needs an exercise, a sensible number and agreement to share', async () => {
  const { Phone } = await world();
  const maya = new Phone('Maya');
  await maya.signIn();
  for (const bad of [{ share: false }, { push: false, squat: false }, { mode: 'steady', perDay: 5000 }, { level: 'brutal' }]) assert.equal((await maya.lock(bad)).status, 400);
  assert.equal((await maya.lock({ level: undefined })).status, 200);
  assert.equal((await maya.get('state')).level, 'easy');
  assert.equal((await maya.lock()).status, 409);
});

test('exercises can be switched on and off, from today on', async () => {
  const { w, env, Phone } = await world();
  const maya = new Phone('Maya');
  await maya.signIn(); await maya.lock({ squat: false });
  await maya.did(50, 0);
  w.time += DAY; await tick(env);
  assert.equal((await maya.post('plan', { squat: true })).status, 200);
  // Day 1 had push-ups only, and still counts.
  let me = await maya.row('Maya');
  assert.deepEqual([me.finished, me.push, me.squat], [1, 0, 0]);
  await maya.post('plan', { push: false, mode: 'steady', perDay: 30 });
  assert.equal((await maya.post('plan', { squat: false })).status, 400);
  await maya.did(0, 30);
  me = await maya.row('Maya');
  assert.deepEqual([me.done, me.finished, me.streak], [true, 2, 2]);
  assert.equal((await env.db.all('SELECT * FROM plans')).length, 2);
});

test('a missed day resets nothing on Easy, your own streak on Medium, and everyone\'s on Hard', async () => {
  const { w, env, pair2 } = await world();
  const { maya, leo } = await pair2();
  for (let d = 0; d < 5; d++) { await maya.both(50 + d); if (d !== 2) await leo.both(50 + d); w.time += DAY; await tick(env); }
  const see = async (p: typeof maya) => (await p.get('state')).group.score;
  assert.deepEqual([await see(maya), await see(leo)], [2, 2]);
  assert.equal((await leo.post('level', { level: 'medium' })).status, 403);
  assert.equal(await see(leo), 2);
  await maya.post('level', { level: 'medium' });
  assert.deepEqual([await see(maya), await see(leo)], [5, 2]);
  await maya.post('level', { level: 'easy' });
  assert.deepEqual([await see(maya), await see(leo)], [4, 4]);
  const who = async (p: typeof maya) => { const x = await p.get('state'); return [x.canChange, x.starter]; };
  assert.deepEqual([await who(leo), await who(maya)], [[false, 'Maya'], [true, 'Maya']]);
  // On Easy, the missed day can be filled in late.
  await leo.did(52, 52, { day: 3 });
  assert.equal(await see(maya), 5);
  assert.equal((await maya.post('level', { level: 'x' })).status, 400);
  // When the starter leaves, the group is not stuck: it passes on.
  await maya.post('leave');
  assert.deepEqual(await who(leo), [true, 'Leo']);
  assert.equal((await leo.post('level', { level: 'hard' })).status, 200);
  assert.equal((await maya.get('state')).canChange, true);
  await leo.post('settings', { share: false });
  assert.equal((await leo.post('level', { level: 'easy' })).status, 409);
});

test('reps logged here become one workout in their own Hevy account', async () => {
  const { pair2, hevy } = await world();
  const { maya, leo } = await pair2();
  const save = { key: 'press-number-1', push: 50, squat: 50, private: true };
  const both = await Promise.all([maya.post('log', save), maya.post('log', save)]);
  assert.deepEqual(both.map(r => r.status), [200, 200]);
  assert.equal(maya.a.workouts.length, 1);
  assert.equal(leo.a.workouts.length, 0);
  const [w] = maya.a.workouts;
  assert.deepEqual([w.title, w.is_private, w.exercises.map(e => [e.title, e.sets.map(s => s.reps)])],
    ['Day 1 of 365', true, [['Push Up', [20, 20, 10]], ['Squat (Bodyweight)', [20, 20, 10]]]]);
  assert.equal((await maya.row('Maya')).done, true);
  assert.equal((await leo.row('Maya')).done, true);
  // Hevy's own message about the same workout changes nothing.
  assert.equal((await maya.get('state')).group.people.find((p: any) => p.you).push, 50);
  for (const bad of [{ push: 0 }, { push: -5 }, { push: 2.5 }, { push: 9999 }, { push: 'x' }]) assert.equal((await leo.post('log', { key: 'press-number-2', ...bad })).status, 400);
  assert.equal(hevy.log.filter(l => l === 'POST /v1/workouts 201').length, 1);
});

test('yesterday can be logged here, and a workout just after midnight stays on its day', async () => {
  const { w, Phone } = await world('2027-01-01T20:00:00Z');
  const maya = new Phone('Maya');
  await maya.signIn(); await maya.lock();
  w.time = Date.parse('2027-01-02T00:02:00Z');
  assert.deepEqual((await maya.get('state')).yesterday, { day: 1, target: 50, push: 0, squat: 0 });
  await maya.post('log', { key: 'press-number-1', push: 51, squat: 51 });
  assert.ok(maya.a.workouts[0].start_time.startsWith('2027-01-02'));
  await maya.post('log', { key: 'press-number-2', yesterday: true, push: 50, squat: 50 });
  const s = await maya.get('state');
  assert.deepEqual([s.yesterday, s.group.score, s.group.days], [null, 2, 'dd']);
});

test('reps count at once when Hevy is down, and reach Hevy once later', async () => {
  const { w, hevy, env, Phone } = await world();
  const maya = new Phone('Maya');
  await maya.signIn(); await maya.lock();
  hevy.down = true;
  assert.equal((await maya.post('log', { key: 'press-number-1', push: 50, squat: 50 })).status, 200);
  assert.equal((await maya.row('Maya')).done, true);
  assert.equal((await maya.get('state')).waiting, true);
  hevy.down = false;
  w.time += 15 * 60_000; await tick(env); await tick(env);
  assert.equal(maya.a.workouts.length, 1);
  assert.equal((await maya.get('state')).waiting, false);
  // Disconnected in Hevy: logging still works, and what was logged here stays.
  hevy.revoke(maya.a.id);
  w.time += DAY;
  assert.equal((await maya.post('log', { key: 'press-number-2', push: 51, squat: 51 })).status, 200);
  assert.equal((await env.db.all('SELECT * FROM tokens')).length, 0);
  const s = await maya.get('state');
  assert.deepEqual([s.me.connected, s.me.problem, s.group.people[0].streak], [false, 'gone', 2]);
});

test('only the starter can rename the group', async () => {
  const { pair2, ask } = await world();
  const { maya, leo, code } = await pair2();
  assert.equal((await leo.post('rename', { name: 'Leo rules' })).status, 403);
  for (const name of ['', '   ', 'x'.repeat(25)]) assert.equal((await maya.post('rename', { name })).status, 400);
  assert.equal((await maya.post('rename', { name: '  Night   Owls ' })).status, 200);
  assert.equal((await leo.get('state')).group.name, 'Night Owls');
  assert.equal((await (await ask(`/api/invite/${code}`)).json() as any).name, 'Night Owls');
});

test('hiding works both ways, and a stranger sees nothing of a group', async () => {
  const { pair2, Phone } = await world();
  const { maya, leo } = await pair2();
  await leo.post('settings', { share: false });
  assert.deepEqual((await maya.get('state')).group.people.map((p: any) => p.name), ['Maya']);
  assert.deepEqual((await leo.get('state')).group.people.map((p: any) => p.name), ['Leo']);
  await maya.both(50);
  assert.equal((await maya.get('state')).group.score, 1);
  const x = new Phone('Stranger');
  await x.signIn();
  assert.equal((await x.get('state')).group, null);
  assert.equal((await x.post('nudge', { to: await maya.uid() })).status, 404);
});

test('groups stop at 12 people', async () => {
  const { pair2, Phone } = await world();
  const { code } = await pair2();
  const codes: number[] = [];
  for (let i = 0; i < 11; i++) { const p = new Phone(`P${i}`); await p.signIn(code); codes.push((await p.lock({ invite: code })).status); }
  assert.deepEqual(codes, [...Array(10).fill(200), 409]);
});

test('a full group stays well inside the database limit of the hosting', async () => {
  const { w, env, pair2, Phone, errors } = await world();
  const { maya, code } = await pair2();
  for (let i = 0; i < 10; i++) { const p = new Phone(`P${i}`); await p.signIn(code); await p.lock({ invite: code }); }
  let calls = 0;
  const { all, run } = env.db;
  env.db = { all: (...a) => { calls++; return all(...a); }, run: (...a) => { calls++; return run(...a); } };
  w.time += 2 * HOUR;
  await maya.both(50);
  const save = calls;
  calls = 0;
  w.time = Date.parse('2027-01-02T00:05:00Z');
  await tick(env);
  console.log(`database calls with 12 people: ${save} for a workout, ${calls} for the timer`);
  assert.ok(save < 300 && calls < 700);
  assert.deepEqual(errors, []);
});

test('tokens refresh once even when many requests need them, and are stored encrypted', async () => {
  const { w, env, hevy, pair2, errors } = await world();
  const { maya, leo } = await pair2();
  const [row] = await env.db.all('SELECT * FROM tokens LIMIT 1');
  assert.ok(![...hevy.access.keys(), ...hevy.refresh.keys()].some(t => JSON.stringify(row).includes(t)));
  w.time += 2 * HOUR;
  hevy.log = [];
  await Promise.all([maya.both(50), leo.both(50)]);
  assert.equal(hevy.log.filter(l => l === 'POST /api/token 200').length, 2);
  assert.equal(hevy.log.filter(l => / 40\d/.test(l)).length, 0);
  assert.equal((await maya.get('state')).group.score, 1);
  assert.deepEqual(errors, []);
});

test('disconnecting in Hevy deletes the connection, and the days logged here stay', async () => {
  const { w, env, hevy, pair2 } = await world();
  const { maya, leo } = await pair2();
  await maya.both(50); await leo.both(50); await leo.train({ 'Push Up': [5] });
  const id = await leo.uid();
  const noted = async () => (await env.db.all('SELECT * FROM workouts WHERE user_id = ? AND here = 0', id)).length;
  assert.equal(await noted(), 1);
  hevy.revoke(leo.a.id);
  w.time += DAY; await tick(env);
  assert.equal(await noted(), 0);
  assert.equal((await env.db.all('SELECT * FROM tokens WHERE user_id = ?', id)).length, 0);
  assert.equal((await maya.row('Leo')).finished, 1);
  assert.equal(await leo.signIn(), '/group');
  assert.equal((await leo.row('Leo')).finished, 1);
});

test('a workout saved during an outage at Hevy is still noticed later', async () => {
  const { w, env, hevy, Phone, errors } = await world();
  const maya = new Phone('Maya');
  await maya.signIn(); await maya.lock();
  hevy.down = true;
  await maya.train({ 'Push Up': [50], 'Squat (Bodyweight)': [50] });
  assert.equal(errors.length, 1);
  hevy.down = false;
  w.time += 15 * 60_000; await tick(env);
  assert.equal((await maya.row('Maya')).done, false);
  for (const move of ['push', 'squat']) await maya.post('check', { move, on: true, day: 1 });
  assert.equal((await maya.row('Maya')).done, true);
  assert.equal(maya.a.workouts.length, 1);
});

test('the page knows whether today\'s reps have reached Hevy', async () => {
  const { w, env, hevy, Phone } = await world();
  const maya = new Phone('Maya');
  await maya.begin(); await maya.lock();
  const there = async () => (await maya.get('state')).copy;
  await maya.post('log', { key: 'before-connecting', push: 5 });
  await maya.connect();
  assert.equal(await there(), null);
  hevy.down = true;
  await maya.both(50);
  assert.equal(await there(), 'going');
  hevy.down = false;
  w.time += 15 * 60_000; await tick(env); await tick(env);
  assert.equal(await there(), 'there');
  w.time += DAY;
  assert.equal(await there(), null);
});

test('the app never touches Hevy routines, and a full routine list is no problem', async () => {
  const { w, env, hevy, pair2, errors } = await world();
  const { maya, leo } = await pair2();
  for (let i = 0; i < 4; i++) maya.a.routines.push({ id: `r${i}`, title: i ? 'Mine' : 'Day 1 of 365', notes: null, exercises: [] });
  const mine = JSON.stringify(maya.a.routines);
  await maya.did(20, 0); await leo.both(50); await leo.post('nudge', { to: await maya.uid() });
  await maya.post('plan', { mode: 'steady', perDay: 30 }); await maya.post('rename', { name: 'Night Owls' });
  await maya.did(30, 50); await maya.post('sync');
  w.time += DAY; await tick(env);
  assert.equal((await maya.get('state')).me.problem, null);
  await maya.post('disconnect'); await maya.connect(); await maya.post('erase');
  assert.equal(JSON.stringify(maya.a.routines), mine);
  assert.equal(leo.a.routines.length, 0);
  assert.deepEqual(hevy.log.filter(l => /routine/.test(l)), []);
  assert.ok(hevy.log.length > 10);
  assert.deepEqual(errors, []);
});

test('nothing in Hevy ever ticks a box, and reps done there are not added to Hevy twice', async () => {
  const { w, env, Phone, errors } = await world();
  const maya = new Phone('Maya');
  const check = (move: string, on = true) => maya.post('check', { move, on, day: 1 });
  const see = async () => { await maya.post('sync'); w.time += 60_000; const r = await maya.row('Maya'); return [r.push, r.squat, r.done]; };
  // Finished once, with a copy in Hevy, then ended and started again.
  await maya.begin(); await maya.lock(); await maya.connect();
  await check('push'); await check('squat');
  assert.equal(maya.a.workouts.length, 1);
  await maya.post('erase');
  w.time += 60_000; await maya.begin(); await maya.lock(); await maya.connect();
  assert.deepEqual(await see(), [0, 0, false]);
  maya.a.workouts = [];
  await maya.post('erase');
  w.time += 60_000; await maya.begin(); await maya.lock(); await maya.connect();
  // The reps done in Hevy: still nothing, until she ticks it herself.
  await maya.train({ 'Push Up': [50], 'Squat (Bodyweight)': [20] });
  assert.deepEqual(await see(), [0, 0, false]);
  await check('push');
  assert.deepEqual(await see(), [50, 0, false]);
  assert.equal(maya.a.workouts.length, 1);
  // Unticking and ticking again adds nothing to Hevy either.
  await check('push', false);
  assert.deepEqual(await see(), [0, 0, false]);
  await check('push');
  assert.deepEqual(await see(), [50, 0, false]);
  assert.equal(maya.a.workouts.length, 1);
  // Only the 30 squats Hevy doesn't have are sent.
  await check('squat');
  assert.deepEqual(await see(), [50, 50, true]);
  assert.deepEqual(maya.a.workouts.map(x => x.exercises.map(e => [e.title, e.sets.reduce((n, y) => n + y.reps, 0)])),
    [[['Push Up', 50], ['Squat (Bodyweight)', 20]], [['Squat (Bodyweight)', 30]]]);
  w.time += 15 * 60_000; await tick(env); await tick(env);
  assert.equal(maya.a.workouts.length, 2);
  await maya.post('disconnect');
  assert.deepEqual([(await maya.row('Maya')).push, (await maya.row('Maya')).squat], [50, 50]);
  assert.deepEqual(errors, []);
});

test('the picture is a real PNG, only when asked for, once a day', async () => {
  const { Phone } = await world();
  const maya = new Phone('Maya');
  await maya.signIn(); await maya.lock();
  await maya.post('settings', { picture: true });
  assert.equal((await maya.both(20)).media.length, 0);
  const w: any = await maya.both(30);
  assert.equal(w.media.length, 1);
  const png = Buffer.from(w.media[0].url.split(',')[1], 'base64');
  assert.equal(png.readUInt32BE(16), 800);
  const at = png.indexOf('IDAT');
  assert.equal(inflateSync(png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4))).length, 801 * 800);
  assert.equal((await maya.both(5)).media.length, 0);
});

test('the picture has room for every day of the year', async () => {
  for (const day of [1, 28, 100, 200, 300, 308, 365]) {
    const png = Buffer.from(await drawYear(day, 'd'.repeat(day)));
    const at = png.indexOf('IDAT');
    const px = inflateSync(png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4)));
    for (let row = 0; row < 800; row++) {
      assert.equal(px[row * 801], 0, `day ${day}: row ${row} starts wrong`);
      assert.ok(px.subarray(row * 801 + 761, (row + 1) * 801).every(v => v === 0), `day ${day}: runs into the margin`);
    }
  }
});

test('ending the challenge deletes every trace', async () => {
  const { env, pair2 } = await world();
  const { maya, leo, code } = await pair2();
  await maya.both(50); await maya.post('nudge', { to: await leo.uid() });
  const id = await maya.uid();
  assert.equal((await maya.post('erase')).status, 200);
  for (const t of ['users', 'tokens', 'sessions', 'challenges', 'plans', 'groups', 'members', 'workouts', 'nudges', 'subs']) {
    const rows = JSON.stringify(await env.db.all(`SELECT * FROM ${t}`));
    assert.ok(!rows.includes(maya.a.id) && !rows.includes(id), t);
  }
  const g: any = (await leo.get('state')).group;
  assert.deepEqual([g.code, g.people.length], [code, 1]);
});

test('notification sign-ins carry a signature phones accept', async () => {
  const { env } = await world();
  const [head, body, sig] = (await pushToken(env, 'https://fcm.googleapis.com/fcm/send/abc')).split('.');
  assert.equal(JSON.parse(Buffer.from(body, 'base64url').toString()).aud, 'https://fcm.googleapis.com');
  const { d: _, ...pub } = env.vapid!.privateJwk as any;
  assert.ok(verify('sha256', Buffer.from(`${head}.${body}`), { key: createPublicKey({ key: pub, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, unb64url(sig)));
});

/** Two people who never touch Hevy. */
async function noHevy() {
  const x = await world();
  const maya = new x.Phone('Maya'), leo = new x.Phone('Leo');
  await maya.begin(); await maya.lock();
  await leo.begin(); await leo.lock({ invite: (await maya.get('state')).group.code });
  const did = async (p: typeof maya, n: number, more: object = {}) => p.post('log', { key: crypto.randomUUID(), push: n, squat: n, ...more });
  return { ...x, maya, leo, did };
}

test('the whole challenge works without Hevy, even when Hevy is not set up', async () => {
  const { w, env, hevy, maya, leo, did, alerts, errors } = await noHevy();
  env.clientId = env.clientSecret = '';
  assert.equal((await maya.get('state')).hevy, false);
  await did(maya, 50);
  const them = (await maya.get('state')).group.people.find((p: any) => p.name === 'Leo').id;
  await leo.post('alerts', { endpoint: 'https://web.push.apple.com/leo' });
  assert.equal((await maya.post('nudge', { to: them })).status, 200);
  assert.deepEqual((await leo.get('state')).nudgedBy, ['Maya']);
  w.time = Date.parse('2027-01-01T20:05:00Z'); await tick(env);
  assert.equal(alerts.length, 2); // the nudge, then the evening reminder
  await did(leo, 50);
  w.time += DAY; await tick(env);
  await did(maya, 51); await did(leo, 51);
  const s = await leo.get('state');
  assert.deepEqual([s.group.score, s.group.days, s.group.people.length], [2, 'dd', 2]);
  await maya.post('plan', { squat: false }); await maya.post('rename', { name: 'Night Owls' }); await maya.post('level', { level: 'easy' }); await maya.post('sync');
  assert.equal((await maya.post('erase')).status, 200);
  assert.deepEqual([hevy.log, errors], [[], []]);
});

test('a private link signs in on another phone, and a newer one replaces it', async () => {
  const { ask, env, maya } = await noHevy();
  const enter = (url: string) => ask('/api/enter', { method: 'POST', body: JSON.stringify({ token: url.split('#')[1] }), headers: { origin: ORIGIN } });
  const first = (await maya.post('link')).url, res = await enter(first);
  assert.equal(res.status, 200);
  const cookie = res.headers.getSetCookie()[0].split(';')[0];
  assert.equal((await (await ask('/api/state', { headers: { cookie } })).json() as any).me.name, 'Maya');
  assert.ok(!JSON.stringify(await env.db.all('SELECT * FROM users')).includes(first.split('#')[1]));
  const second = (await maya.post('link')).url;
  assert.deepEqual([(await enter(first)).status, (await enter(second)).status, (await enter('x#')).status], [404, 200, 404]);
  for (const name of ['', 'x'.repeat(25)]) assert.equal((await ask('/api/start', { method: 'POST', body: JSON.stringify({ name }), headers: { origin: ORIGIN } })).status, 400);
  assert.equal((await ask('/api/start', { method: 'POST', body: '{"name":"Eve"}', headers: { origin: 'https://evil.test' } })).status, 403);
});

test('everyone does what the starter chose, and nobody else can change it', async () => {
  const { w, maya, leo, did, Phone } = await noHevy();
  const plan = async (p: typeof maya) => { const { push, squat, mode, perDay } = (await p.get('state')).challenge; return [push, squat, mode, perDay]; };
  await did(maya, 50); await did(leo, 50);
  w.time += DAY;
  for (const change of [{ squat: false }, { mode: 'steady' }, { perDay: 5 }]) assert.equal((await leo.post('plan', change)).status, 403);
  assert.deepEqual(await plan(leo), [true, true, 'climb', 50]);
  // Hidden members follow along too, so they fit in when they come back.
  await leo.post('settings', { share: false });
  assert.equal((await maya.post('plan', { squat: false, mode: 'steady', perDay: 30 })).status, 200);
  await leo.post('settings', { share: true });
  for (const p of [maya, leo]) assert.deepEqual(await plan(p), [true, false, 'steady', 30]);
  assert.equal((await leo.row('Leo')).finished, 1); // day 1 stays done

  // What a joiner asks for doesn't matter, whether they are new or already on their own 365.
  const { code } = (await maya.get('state')).group;
  const sam = new Phone('Sam'), ines = new Phone('Ines');
  await sam.begin(); await sam.lock({ invite: code, push: false });
  await ines.begin(); await ines.lock({ push: false }); await ines.post('leave');
  assert.deepEqual(await plan(ines), [false, true, 'climb', 50]);
  assert.equal((await ines.get('state')).canChange, true);
  assert.equal((await ines.lock({ invite: code })).status, 200);
  for (const p of [sam, ines]) assert.deepEqual(await plan(p), [true, false, 'steady', 30]);

  // On their own again, it's theirs to change, and the group doesn't follow.
  await leo.post('leave');
  assert.equal((await leo.post('plan', { squat: true })).status, 200);
  assert.deepEqual([(await plan(leo))[1], (await plan(sam))[1]], [true, false]);
  await maya.post('settings', { share: false });
  assert.equal((await maya.post('plan', { squat: true })).status, 409);
});

test('the starter adds and removes administrators, who can change the challenge but not each other', async () => {
  const { maya, leo, Phone } = await noHevy();
  const sam = new Phone('Sam');
  const { code } = (await maya.get('state')).group;
  await sam.begin(); await sam.lock({ invite: code });
  const ids = Object.fromEntries((await maya.get('state')).group.people.map((p: any) => [p.name, p.id]));
  const say = async (p: typeof maya, who: string, on: boolean) => (await p.post('admin', { who: ids[who], on })).status;
  const can = async (p: typeof maya) => { const s = await p.get('state'); return [s.canChange, s.isAdmin, s.isStarter]; };

  assert.equal(await say(leo, 'Leo', true), 403);
  assert.equal(await say(maya, 'Maya', true), 404);
  assert.equal((await maya.post('admin', { who: 'x', on: true })).status, 404);
  assert.equal(await say(maya, 'Leo', true), 200);
  assert.deepEqual([await can(maya), await can(leo), await can(sam)], [[true, false, true], [true, true, false], [false, false, false]]);
  assert.equal((await sam.row('Leo')).admin, true);

  for (const [path, body] of [['plan', { squat: false }], ['level', { level: 'medium' }], ['rename', { name: 'Night Owls' }]] as const) {
    assert.equal((await sam.post(path, body)).status, 403);
    assert.equal((await leo.post(path, body)).status, 200);
  }
  const s = await maya.get('state');
  assert.deepEqual([s.challenge.squat, s.level, s.group.name], [false, 'medium', 'Night Owls']);
  assert.equal((await (await sam.get('invite/' + code))).squat, false); // newcomers get it too
  // Choosing administrators stays with the starter.
  for (const who of ['Sam', 'Leo', 'Maya']) assert.equal(await say(leo, who, who === 'Sam'), 403);
  await leo.post('settings', { share: false });
  assert.deepEqual([(await can(leo))[0], (await leo.post('plan', { squat: true })).status], [false, 409]);
  await leo.post('settings', { share: true });

  assert.equal(await say(maya, 'Leo', false), 200);
  assert.deepEqual([(await can(leo))[0], (await leo.post('plan', { squat: true })).status], [false, 403]);
  // An administrator takes over from the starter, before someone who has been there as long. Coming back starts as a plain member.
  await say(maya, 'Sam', true); await say(maya, 'Leo', false);
  await maya.post('leave');
  assert.deepEqual([await can(sam), await can(leo)], [[true, false, true], [false, false, false]]);
  await say(sam, 'Leo', true); await leo.post('leave'); await leo.lock({ invite: code });
  assert.deepEqual(await can(leo), [false, false, false]);
});

test('visiting keeps someone signed in for good', async () => {
  const { w, ask, maya } = await noHevy();
  const visit = () => ask('/api/state', { headers: { cookie: maya.cookie } });
  assert.equal((await visit()).headers.getSetCookie().length, 0); // just signed in
  for (let i = 0; i < 4; i++) {
    w.time += 300 * DAY;
    const r = await visit();
    assert.equal(r.status, 200);
    assert.match(r.headers.getSetCookie()[0], new RegExp(`^${maya.cookie}; .*HttpOnly.*Max-Age=34560000`));
  }
  w.time += 401 * DAY;
  assert.equal((await visit()).status, 401);
});

test('the app on a Home Screen opens signed in, until that phone signs out', async () => {
  const { ask, env, maya, leo } = await noHevy();
  const start = async (cookie = '') => (await (await ask('/api/app.webmanifest', { headers: { cookie } })).json() as any).start_url as string;
  const enter = (url: string, cookie = '', more = {}) => ask('/api/enter', { method: 'POST', body: JSON.stringify({ token: url.split('#')[1], ...more }), headers: { origin: ORIGIN, cookie } });
  assert.equal(await start(), '/group');
  const url = await start(maya.cookie);
  assert.match(url, /^\/in#.{32,}/);
  assert.equal(await start(maya.cookie), url); // reloading doesn't break an icon made earlier
  assert.ok(!JSON.stringify(await env.db.all('SELECT * FROM sessions')).includes(url.split('#')[1]));
  const res = await enter(url), cookie = res.headers.getSetCookie()[0].split(';')[0];
  assert.equal((await (await ask('/api/state', { headers: { cookie } })).json() as any).me.name, 'Maya');
  // Opening it again changes nothing, and it never quietly replaces someone else.
  assert.deepEqual([(await enter(url, cookie)).status, (await enter(url, cookie)).headers.getSetCookie().length], [200, 0]);
  assert.equal((await enter(url, leo.cookie)).status, 409);
  assert.equal((await enter(url, leo.cookie, { replace: true })).headers.getSetCookie().length, 1);
  await maya.post('signout');
  assert.equal((await enter(url)).status, 404);
  assert.equal((await ask('/api/state', { headers: { cookie } })).status, 200); // the Home Screen app has its own sign-in
});

test('Hevy can be added and removed later without touching reps logged here', async () => {
  const { w, maya, leo, did, env } = await noHevy();
  await did(maya, 50);
  assert.equal(await maya.connect(), '/settings');
  assert.equal(maya.a.workouts.length, 0); // only reps from now on are copied
  assert.equal((await env.db.all('SELECT * FROM users')).length, 2);
  w.time += DAY;
  await did(maya, 51);
  assert.equal(maya.a.workouts.length, 1);
  await maya.train({ 'Push Up': [5] });
  assert.equal((await maya.post('disconnect')).status, 200);
  assert.deepEqual([(await maya.row('Maya')).streak, (await maya.row('Maya')).done], [2, true]);
  // Connecting again must not count the copies a second time.
  await maya.connect();
  assert.equal((await env.db.all('SELECT * FROM workouts WHERE here = 0')).length, 1);
  // Someone else can't take over a Hevy account that has a challenge.
  leo.a = maya.a;
  assert.equal(await leo.connect(), '/settings?problem=taken');
});

test('a save that Hevy took without answering is not sent twice', async () => {
  const { w, env, pair2, hevy } = await world();
  const { maya } = await pair2();
  const real = env.fetch;
  env.fetch = (async (url: string, init: RequestInit) => {
    const res = await real(url, init);
    if (init?.method === 'POST' && String(url).endsWith('/workouts')) throw new Error('timed out');
    return res;
  }) as typeof fetch;
  await maya.post('log', { key: 'press-number-1', push: 50, squat: 50 });
  env.fetch = real;
  for (let i = 0; i < 3; i++) { w.time += 15 * 60_000; await tick(env); }
  assert.equal(maya.a.workouts.length, 1);
  assert.equal((await env.db.all('SELECT * FROM workouts')).length, 1);
  assert.equal((await maya.get('state')).waiting, false);
  assert.ok(hevy);
});

test('a typing mistake can be taken back, also when a copy is in Hevy', async () => {
  const { w, pair2 } = await world();
  const { maya, leo } = await pair2();
  await maya.post('log', { key: 'press-number-1', push: 500, squat: 50 });
  const [l] = (await maya.get('state')).logged;
  assert.deepEqual([l.day, l.push, l.inHevy], [1, 500, true]);
  await leo.post('unlog', { id: l.id });
  assert.equal((await maya.row('Maya')).push, 50);
  await maya.post('unlog', { id: l.id });
  w.time += HOUR; await maya.post('sync');
  assert.deepEqual([(await maya.row('Maya')).push, (await maya.get('state')).logged], [0, []]);
});

test('on Easy, older days can be filled in here, and on other levels they cannot', async () => {
  const { w, maya, did } = await noHevy();
  w.time += 4 * DAY;
  assert.deepEqual((await maya.get('state')).fill, []);
  assert.equal((await did(maya, 51, { day: 2 })).status, 409);
  await maya.post('level', { level: 'easy' });
  assert.deepEqual((await maya.get('state')).fill.map((d: any) => d.day), [3, 2, 1]);
  assert.equal((await did(maya, 51, { day: 2 })).status, 200);
  assert.deepEqual((await maya.get('state')).fill.map((d: any) => d.day), [3, 1]);
  for (const day of [0, 6, 1.5, 'x']) assert.notEqual((await did(maya, 60, { day })).status, 200);
});

test('a tick fills in what is left of today, and taking it back opens the day again', async () => {
  const { maya, leo, did } = await noHevy();
  const see = async () => { const r = await maya.row('Maya'); return [r.push, r.squat, r.done]; };
  const check = (move: string, on: boolean, day = 1) => maya.post('check', { move, on, day });
  await did(maya, 0, { push: 20 });
  await check('push', true); await check('push', true);
  assert.deepEqual(await see(), [50, 0, false]);
  await check('squat', true);
  assert.deepEqual(await see(), [50, 50, true]);
  assert.equal((await leo.row('Maya')).done, true);
  // Only the tick is undone. The 20 logged before it stay.
  await check('push', false);
  assert.deepEqual(await see(), [20, 50, false]);
  await check('squat', false);
  assert.deepEqual(await see(), [20, 0, false]);
  assert.equal((await maya.get('state')).logged.length, 1);
  assert.equal((await check('push', true, 2)).status, 409);
  assert.equal((await check('plank', true)).status, 400);
  await maya.post('plan', { squat: false });
  assert.equal((await check('squat', true)).status, 409);
});

test('ticks reach Hevy as one workout as soon as the day is done, and a slip undone in time never does', async () => {
  const { w, env, pair2, errors } = await world();
  const { maya, leo } = await pair2();
  const check = (p: typeof maya, move: string, on: boolean) => p.post('check', { move, on, day: 1 });
  await check(leo, 'push', true); await check(leo, 'push', false);
  await check(maya, 'push', true); w.time += 30_000;
  assert.equal(maya.a.workouts.length, 0);
  await check(maya, 'squat', true);
  assert.equal(maya.a.workouts.length, 1);
  w.time += 15 * 60_000; await tick(env); await tick(env);
  assert.equal(leo.a.workouts.length, 0);
  assert.deepEqual(maya.a.workouts.map(x => x.exercises.map(e => e.title)), [['Push Up', 'Squat (Bodyweight)']]);
  const off = await check(maya, 'push', false);
  assert.deepEqual([off.inHevy, (await maya.row('Maya')).push, (await maya.row('Maya')).squat], [true, 0, 50]);
  w.time += HOUR; await maya.post('sync');
  assert.equal((await maya.row('Maya')).push, 0);
  // Ticking again brings the reps back without a second workout in Hevy.
  await check(maya, 'squat', false);
  assert.deepEqual((await maya.get('state')).logged, []);
  await check(maya, 'push', true); await check(maya, 'squat', true);
  w.time += 15 * 60_000; await tick(env);
  assert.deepEqual([(await maya.row('Maya')).done, maya.a.workouts.length], [true, 1]);
  assert.deepEqual(errors, []);
});
