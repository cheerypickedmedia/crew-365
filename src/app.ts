// Every address the server answers. Pages themselves are plain files in public/.

import { alertUser, isPushAddress } from './alerts.ts';
import { randomId, sha256, signedByHevy, type Env, type Row } from './env.ts';
import { askForTokens, Disconnected, saveTokens } from './hevy.ts';
import {
  addDays, dayNumber, daysBetween, groupYear, isDate, isLevel, isZone, localTime, MAX_MEMBERS, planOn, record, STEADY_MAX, STEADY_MIN, tally, targetFor, YEAR, type Plan,
} from './rules.ts';
import { counted, cutOff, loadTeam, nudgesTo, sendToHevy, sharePicture, syncUser, toSecond } from './sync.ts';

/** Long enough for the whole challenge, in seconds. Browsers allow no more. */
const STAY = 400 * 86_400;

class Refused extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
const go = (to: string, cookies: string[] = []) => {
  const h = new Headers({ Location: to, 'Cache-Control': 'no-store' });
  cookies.forEach(c => h.append('Set-Cookie', c));
  return new Response(null, { status: 302, headers: h });
};
const cookie = (env: Env, name: string, value: string, age: number) =>
  `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${env.origin.startsWith('https:') ? '; Secure' : ''}`;
const readCookie = (req: Request, name: string) =>
  (req.headers.get('cookie') ?? '').split(/;\s*/).find(c => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';

export async function handle(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const route = `${req.method} ${url.pathname}`;
  try {
    if (route === 'GET /auth/start') return await signIn(url, env);
    if (route === 'GET /auth/callback') return await signedIn(req, url, env);
    if (route === 'POST /hevy-webhook') return await webhook(req, env);
    const invite = /^GET \/api\/invite\/([A-Za-z0-9_-]{4,40})$/.exec(route);
    if (invite) return await showInvite(invite[1], env);

    if (!url.pathname.startsWith('/api/')) return json({ error: 'Not found' }, 404);
    // Other websites can't make a visitor's browser change anything here.
    if (req.method !== 'GET' && req.headers.get('origin') !== env.origin) throw new Refused(403, 'That request came from somewhere else.');
    const id = await who(req, env);
    if (route === 'POST /api/start' || route === 'POST /api/enter') {
      const body: Row = await req.json().catch(() => ({})) ?? {};
      return await (route.endsWith('start') ? newPerson(env, body) : enter(env, body, id));
    }
    if (route === 'GET /api/app.webmanifest') return await manifest(req, env, id);
    if (!id) return json({ error: 'Sign in first', hevy: !!env.clientId }, 401);
    if (route === 'GET /api/state') return json(await state(env, id, url.searchParams.get('tz')), 200, await staySignedIn(req, env));
    if (route === 'GET /api/alert') return json(await alertText(env, id));
    if (req.method !== 'POST') return json({ error: 'Not found' }, 404);
    const body: Row = await req.json().catch(() => ({})) ?? {};
    const action = ACTIONS[url.pathname.slice(5)];
    if (!action) return json({ error: 'Not found' }, 404);
    return json(await action(env, id, body, req) ?? { ok: true });
  } catch (e) {
    if (e instanceof Refused) return json({ error: e.message }, e.status);
    console.error(route, (e as Error).message);
    return url.pathname.startsWith('/auth/') ? go('/?problem=hevy') : json({ error: 'Something went wrong. Try again in a moment.' }, 500);
  }
}

// ---------- signing in ----------

async function who(req: Request, env: Env): Promise<string | null> {
  const token = readCookie(req, 'session');
  if (!token) return null;
  const [s] = await env.db.all('SELECT user_id FROM sessions WHERE hash = ? AND expires > ?', await sha256(token), env.now());
  return s?.user_id ?? null;
}

async function session(env: Env, user: string) {
  const token = randomId(32);
  await env.db.run('INSERT INTO sessions (hash, user_id, expires, home) VALUES (?, ?, ?, ?)', await sha256(token), user, env.now() + STAY * 1000, await sha256(await homeToken(token)));
  return cookie(env, 'session', token, STAY);
}

/** Every visit pushes the end of the sign-in back, so nobody who uses the app is ever signed out. Saved at most once a day. */
async function staySignedIn(req: Request, env: Env): Promise<Record<string, string>> {
  const token = readCookie(req, 'session');
  const until = env.now() + STAY * 1000;
  const renewed = await env.db.run('UPDATE sessions SET expires = ? WHERE hash = ? AND expires < ?', until, await sha256(token), until - 86_400_000);
  return renewed ? { 'Set-Cookie': cookie(env, 'session', token, STAY) } : {};
}

/** Worked out from the sign-in itself, so it stays the same for as long as that lasts and only its hash is stored. */
const homeToken = (token: string) => sha256(`home:${token}`);

/** An iPhone gives an app on the Home Screen its own empty cookies. Starting it with this keeps the person signed in there. */
async function manifest(req: Request, env: Env, id: string | null) {
  return json({
    id: '/group', name: 'Crew 365', short_name: 'Crew 365', scope: '/', display: 'standalone', background_color: '#ffffff', theme_color: '#ffffff',
    start_url: id ? `/in#${await homeToken(readCookie(req, 'session'))}` : '/group',
    icons: [180, 512].map(n => ({ src: `/icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png' })),
  }, 200, { 'Content-Type': 'application/manifest+json' });
}

/** A name is all it takes. No Hevy, email or password. */
async function newPerson(env: Env, b: Row) {
  const name = readName(b.name, 'Enter a name of up to 24 letters.');
  const id = randomId();
  const signedIn = await session(env, id);
  await env.db.run('INSERT INTO users (id, name, tz) VALUES (?, ?, ?)', id, name, isZone(b.tz) ? b.tz : 'UTC');
  return json({ ok: true }, 200, { 'Set-Cookie': signedIn });
}

/** Signs in from a Home Screen icon, or with the link someone made for another phone. */
async function enter(env: Env, b: Row, here: string | null) {
  const hash = typeof b.token === 'string' && b.token ? await sha256(b.token) : '';
  const [u] = await env.db.all('SELECT id FROM users WHERE link_hash = ? UNION SELECT user_id FROM sessions WHERE home = ? AND expires > ?', hash, hash, env.now());
  if (!u) throw new Refused(404, "That link doesn't work any more.");
  if (u.id === here) return json({ ok: true });
  if (here && b.replace !== true) throw new Refused(409, 'Someone else is signed in here.');
  return json({ ok: true }, 200, { 'Set-Cookie': await session(env, u.id) });
}

async function signIn(url: URL, env: Env) {
  if (!env.clientId) return go('/?problem=hevy');
  const invite = url.searchParams.get('invite') ?? '';
  const state = randomId();
  const to = new URL(`${env.hevyWeb}/oauth/authorize`);
  to.search = new URLSearchParams({ client_id: env.clientId, redirect_uri: `${env.origin}/auth/callback`, state }).toString();
  const safe = /^[A-Za-z0-9_-]{4,40}$/.test(invite) ? invite : '';
  return go(to.href, [cookie(env, 'signin', `${state}.${safe}`, 600)]);
}

async function signedIn(req: Request, url: URL, env: Env) {
  const [state, invite] = readCookie(req, 'signin').split('.');
  const clear = cookie(env, 'signin', '', 0);
  const here = await who(req, env);
  const back = here ? '/settings' : invite ? `/join/${invite}` : '/';
  if (!state || state !== url.searchParams.get('state')) return go(`${back}?problem=expired`, [clear]);
  const code = url.searchParams.get('code');
  if (url.searchParams.get('error') || !code) return go(`${back}?problem=declined`, [clear]);
  let t;
  try { t = await askForTokens(env, { grant_type: 'authorization_code', code }); } catch (e) {
    if (e instanceof Disconnected) return go(`${back}?problem=expired`, [clear]);
    throw e;
  }
  if (typeof t.user_id !== 'string' || !t.user_id) throw new Error('Hevy sent no user id');
  const started = async (user: string) => (await env.db.all('SELECT 1 FROM challenges WHERE user_id = ?', user)).length > 0;
  const [owner] = await env.db.all('SELECT id FROM users WHERE hevy_id = ?', t.user_id);
  // Someone already signed in here is adding Hevy to their challenge. Otherwise this is a way to sign in.
  const adding = !!here && here !== owner?.id && await started(here);
  if (adding && owner && await started(owner.id)) return go('/settings?problem=taken', [clear]);
  const id: string = adding ? here : owner?.id ?? randomId();
  const cookies = [clear, ...(here === id ? [] : [await session(env, id)])];
  if (adding) {
    if (owner) await env.db.run('UPDATE users SET hevy_id = NULL, connected = 0 WHERE id = ?', owner.id);
    // They may be moving from another Hevy account.
    await cutOff(env, id);
  }
  await env.db.run(
    `INSERT INTO users (id, name, hevy_id, connected) VALUES (?, ?, ?, 1)
     ON CONFLICT (id) DO UPDATE SET hevy_id = excluded.hevy_id, connected = 1, problem = NULL, name = CASE WHEN name = '' THEN excluded.name ELSE name END`,
    id, String(t.username ?? '').slice(0, 24), t.user_id,
  );
  await saveTokens(env, id, t);
  const has = await started(id);
  if (has) env.wait(syncUser(env, id));
  if (here === id) return go(has ? '/settings' : '/setup', cookies);
  const [inGroup] = await env.db.all('SELECT 1 FROM members WHERE user_id = ?', id);
  return go(inGroup ? '/group' : invite ? `/setup?invite=${invite}` : has ? '/group' : '/setup', cookies);
}

// ---------- Hevy telling us about a new workout ----------

async function webhook(req: Request, env: Env) {
  const raw = await req.text();
  if (!await signedByHevy(env.clientSecret, raw, req.headers.get('hevy-signature'))) return json({ error: 'Bad signature' }, 401);
  let event: Row;
  try { event = JSON.parse(raw); } catch { return json({ error: 'Bad body' }, 400); }
  if (event?.type === 'workout.created' && typeof event.userId === 'string' && typeof event.workoutId === 'string') {
    // Marked first: if the work below is cut short, the timer picks it up.
    const [u] = await env.db.all('SELECT id FROM users WHERE hevy_id = ? AND connected = 1', event.userId);
    if (u) {
      await env.db.run('UPDATE users SET dirty = 1 WHERE id = ?', u.id);
      env.wait(syncUser(env, u.id, event.workoutId));
    }
  }
  return json({ ok: true });
}

// ---------- reading ----------

async function showInvite(code: string, env: Env) {
  const [g] = await env.db.all(
    `SELECT g.*, (SELECT COUNT(*) FROM members WHERE group_id = g.id) AS size,
       (SELECT u.name FROM users u JOIN members m ON m.user_id = u.id WHERE u.id = g.owner AND m.group_id = g.id AND m.share = 1) AS host
     FROM groups g WHERE code = ?`, code,
  );
  if (!g) throw new Refused(404, "That invite doesn't work any more. Ask your friend for a new link.");
  return json({ name: g.name, start: g.start, size: g.size, level: g.level, host: g.host ?? null, full: g.size >= MAX_MEMBERS, ...await groupPlan(env, g) });
}

async function state(env: Env, id: string, tz: string | null) {
  const [user] = await env.db.all('SELECT * FROM users WHERE id = ?', id);
  if (!user) throw new Refused(401, 'Sign in first');
  if (isZone(tz) && tz !== user.tz) {
    await env.db.run('UPDATE users SET tz = ? WHERE id = ?', tz, id);
    user.tz = tz;
  }
  const today = localTime(env.now(), user.tz).date;
  const me = {
    name: user.name, connected: !!user.connected, nudges: !!user.nudges_on, remind: !!user.remind_on, picture: !!user.picture_on,
    problem: user.problem, share: true, hadHevy: !!user.hevy_id, hasLink: !!user.link_hash,
  };
  const base = { me, today, hevy: !!env.clientId, year: YEAR, pushKey: env.vapid?.publicKey ?? null, hevyUrl: env.hevyOpen.replace('{user}', encodeURIComponent(user.hevy_id ?? '')) };
  const team = await loadTeam(env, id);
  if (!team) return { ...base, challenge: null, group: null };

  const mine = team.people.find(p => p.user.id === id)!;
  me.share = !team.group || !!mine.member?.share;
  // Someone who hides their own reps doesn't get to watch everyone else's.
  const visible = team.group && !me.share ? [mine] : team.people;
  const inStreak = team.group && !me.share ? [mine.person] : counted(team);
  const start = team.group && me.share ? team.group.start : mine.person.challenge.start;
  const g = groupYear(inStreak, start, today, team.level);
  const plan = planOn(mine.person.challenge, today);
  const own = record(mine.person, today);
  const starter = team.group && team.people.find(p => p.user.id === team.group!.owner);
  const sent = new Set((await env.db.all('SELECT to_id FROM nudges WHERE from_id = ? AND date = ?', id, today)).map(r => r.to_id));
  const t = tally(mine.person, today);
  const y = tally(mine.person, addDays(today, -1));
  const entries = [...mine.person.days.values()].flat().filter(e => e.here && e.push + e.squat > 0).sort((a, b) => (a.logged + a.ended < b.logged + b.ended ? 1 : -1));
  const at = (day: number) => { const x = tally(mine.person, addDays(mine.person.challenge.start, day - 1)); return { day, target: x.target, push: x.push, squat: x.squat, done: x.done }; };
  // On Easy, older days can be filled in too.
  const fill = team.level !== 'easy' ? [] : Array.from({ length: Math.max(0, Math.min(t.day - 2, YEAR)) }, (_, i) => at(i + 1)).filter(d => !d.done);
  return {
    ...base,
    challenge: { ...plan, start: mine.person.challenge.start, day: t.day, target: t.target, tomorrow: targetFor(plan, t.day + 1) },
    level: team.level, yesterday: y.target && !y.done ? { day: y.day, target: y.target, push: y.push, squat: y.squat } : null,
    fill: fill.slice(-30).reverse(),
    logged: entries.slice(0, 30).map(e => ({ id: e.id, day: dayNumber(mine.person.challenge.start, e.date), push: e.push, squat: e.squat, inHevy: !!e.hevy_id })),
    waiting: entries.some(e => e.send && e.tries),
    /** Whether today's reps are still on their way to Hevy, or there. Neither for reps logged before connecting, which are never sent. */
    copy: entries.some(e => e.date === today && e.send) ? 'going' : entries.some(e => e.date === today && e.hevy_id) ? 'there' : null,
    isStarter: team.group?.owner === id,
    isAdmin: !!mine.member?.admin,
    canChange: !team.group || ((team.group.owner === id || !!mine.member?.admin) && me.share),
    starter: starter && me.share ? starter.user.name : null,
    nudgedBy: t.done || !me.share ? [] : await nudgesTo(env, id, today),
    group: {
      solo: !team.group, name: team.group?.name ?? 'My 365', code: team.group?.code ?? null, start,
      day: dayNumber(start, today), score: team.level === 'easy' ? g.together : team.level === 'medium' ? own.streak : g.streak, waiting: g.waiting,
      days: g.days.map(d => (d.state === 'done' ? 'd' : d.state === 'missed' ? 'm' : d.state === 'open' ? 'o' : '-')).join(''),
      misses: g.days.flatMap((d, i) => (d.state === 'missed' ? [{ day: i + 1, names: d.missing }] : [])).slice(-5).reverse(),
      people: visible.map(p => {
        const x = tally(p.person, today);
        const { finished, missed, streak } = record(p.person, today);
        return {
          id: p.user.id, name: p.user.name, you: p.user.id === id, day: x.day, target: x.target, push: x.push, squat: x.squat,
          admin: !!p.member?.admin, done: x.done, at: x.done ? x.ended : null, canNudge: !!p.user.nudges_on, nudged: sent.has(p.user.id), finished, missed, streak,
        };
      }),
    },
  };
}

async function alertText(env: Env, id: string) {
  const s: any = await state(env, id, null);
  const me = s.group?.people.find((p: any) => p.you);
  if (!me || me.done || !me.target) return { title: 'Crew 365', body: "You're done for today." };
  const left = [me.push !== null && me.push < me.target && `${me.target - me.push} push-ups`, me.squat !== null && me.squat < me.target && `${me.target - me.squat} squats`]
    .filter(Boolean).join(' and ');
  return { title: s.nudgedBy.length ? `${s.nudgedBy.join(', ')} nudged you` : `Day ${me.day} of ${YEAR}`, body: `${left} to go before midnight.` };
}

// ---------- changing things ----------

function readName(v: unknown, why = 'Give your group a name of up to 24 letters.') {
  const name = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (!name || name.length > 24) throw new Refused(400, why);
  return name;
}
function readPlan(b: Row): Plan {
  if (typeof b.push !== 'boolean' || typeof b.squat !== 'boolean' || !(b.push || b.squat)) throw new Refused(400, 'Keep push-ups or squats active.');
  if (b.mode !== 'climb' && b.mode !== 'steady') throw new Refused(400, 'Pick The Climb or Steady.');
  // The number is kept on The Climb too, ready for a switch back to Steady.
  const perDay = b.perDay ?? 50;
  if (!Number.isInteger(perDay) || perDay < STEADY_MIN || perDay > STEADY_MAX) throw new Refused(400, `Pick a number from ${STEADY_MIN} to ${STEADY_MAX}.`);
  return { push: b.push, squat: b.squat, mode: b.mode, perDay };
}
const savePlan = (env: Env, id: string, from: string, p: Plan) => env.db.run(
  'INSERT OR REPLACE INTO plans (user_id, date, push, squat, mode, per_day) VALUES (?, ?, ?, ?, ?, ?)',
  id, from, Number(p.push), Number(p.squat), p.mode, p.perDay,
);

/** One entry of reps done here. A workout in Hevy needs a start and an end: the length is a guess of 3 seconds a rep, and never reaches back past midnight. */
function addReps(env: Env, user: Row, id: string, date: string, today: string, reps: { push: number; squat: number }, hide: boolean, hold = 0) {
  const on = (ms: number) => localTime(ms, user.tz).date === date;
  const end = [0, -1, 1].map(h => env.now() - (daysBetween(date, today) * 24 + h) * 3_600_000).find(on)!;
  const began = [(reps.push + reps.squat) * 3000, 60_000, 1000, 0].map(ms => Math.floor((end - ms) / 1000) * 1000).find(on)!;
  return env.db.run(
    `INSERT OR IGNORE INTO workouts (user_id, id, date, logged, began, ended, push, squat, here, send, private, lease) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    user.id, id, date, today, toSecond(began), new Date(end).toISOString(), reps.push, reps.squat, Number(user.connected), Number(hide), hold,
  );
}

/** Removes entries with no reps left. A copy that may already be in Hevy leaves an empty row behind, so it doesn't come back as new reps. */
async function clearEmpty(env: Env, user: string) {
  await env.db.run('DELETE FROM workouts WHERE user_id = ? AND here = 1 AND push + squat = 0 AND tries = 0 AND hevy_id IS NULL', user);
  await env.db.run('UPDATE workouts SET send = 0 WHERE user_id = ? AND here = 1 AND push + squat = 0', user);
}

/** Everyone in a group does the same, and changes reach all of them at once, so the starter's plan is the group's. */
async function groupPlan(env: Env, group: Row): Promise<Plan> {
  const [p] = await env.db.all('SELECT * FROM plans WHERE user_id = ? ORDER BY date DESC LIMIT 1', group.owner);
  return { push: !!p.push, squat: !!p.squat, mode: p.mode, perDay: p.per_day };
}

/** Someone's place in their group, if they may run it: the starter and the administrators. Null for someone on their own. */
async function runs(env: Env, id: string): Promise<Row | null> {
  const [m] = await env.db.all('SELECT m.*, g.owner FROM members m JOIN groups g ON g.id = m.group_id WHERE m.user_id = ?', id);
  if (m && m.owner !== id && !m.admin) throw new Refused(403, 'Only the person who started the group and its administrators can change this.');
  return m ?? null;
}

/** Lets only them change what the whole group does. Someone on their own decides for themselves. */
async function mayChange(env: Env, id: string): Promise<Row | null> {
  const m = await runs(env, id);
  if (m && !m.share) throw new Refused(409, 'Turn sharing back on before changing the challenge for the group.');
  return m;
}

type Action = (env: Env, id: string, body: Row, req: Request) => Promise<unknown>;

const ACTIONS: Record<string, Action> = {
  /** Starts someone's 365 days, and starts or joins a group. */
  async challenge(env, id, b) {
    const [user] = await env.db.all('SELECT * FROM users WHERE id = ?', id);
    if (b.share !== true) throw new Refused(400, 'Joining a group means sharing your challenge with it.');
    if (isZone(b.tz)) { await env.db.run('UPDATE users SET tz = ? WHERE id = ?', b.tz, id); user.tz = b.tz; }
    const today = localTime(env.now(), user.tz).date;
    if ((await env.db.all('SELECT 1 FROM members WHERE user_id = ?', id)).length) throw new Refused(409, "You're already in a group. Leave it first.");
    const [old] = await env.db.all('SELECT * FROM challenges WHERE user_id = ?', id);

    let group: Row | undefined;
    if (b.invite) {
      [group] = await env.db.all('SELECT * FROM groups WHERE code = ?', String(b.invite));
      if (!group) throw new Refused(404, "That invite doesn't work any more. Ask your friend for a new link.");
    }
    const name = group ? '' : readName(b.name);
    const called = readName(b.me ?? user.name, 'Enter a name of up to 24 letters.');

    const level = b.level ?? 'easy';
    if (!isLevel(level)) throw new Refused(400, 'Pick Easy, Medium or Hard.');
    let start: string = old?.start;
    const theirs = group && await groupPlan(env, group);
    if (!old) {
      const plan = theirs ?? readPlan(b);
      start = group ? group.start : b.start;
      if (!isDate(start) || start > '2099-12-31') throw new Refused(400, 'Pick a start date.');
      // Joining a group that has begun starts your own day 1 today.
      if (start < today) start = today;
      await env.db.run('INSERT INTO challenges (user_id, start, level) VALUES (?, ?, ?)', id, start, level);
      await savePlan(env, id, start, plan);
    }
    if (!group) {
      group = { id: randomId(), code: randomId(9), name, start };
      await env.db.run('INSERT INTO groups (id, code, name, start, owner, level) VALUES (?, ?, ?, ?, ?, ?)', group.id, group.code, name, start, id, level);
    }
    // Counted and added in one step, so two people can't both take the last place.
    const joined = await env.db.run(
      `INSERT INTO members (user_id, group_id, joined, share) SELECT ?, ?, ?, 1
       WHERE (SELECT COUNT(*) FROM members WHERE group_id = ?) < ${MAX_MEMBERS}`, id, group.id, today, group.id,
    );
    if (!joined) {
      if (!old) for (const table of ['challenges', 'plans']) await env.db.run(`DELETE FROM ${table} WHERE user_id = ?`, id);
      throw new Refused(409, `That group is full. Groups hold ${MAX_MEMBERS} people.`);
    }
    // Someone who was already going switches to what the group does, from today on.
    if (old && theirs) await savePlan(env, id, start > today ? start : today, theirs);
    await env.db.run('UPDATE users SET name = ? WHERE id = ?', called, id);
    env.wait(syncUser(env, id));
  },

  /** Changes the exercises or the number a day, from today on, for everyone in the group. */
  async plan(env, id, b) {
    const m = await mayChange(env, id);
    const team = await loadTeam(env, id);
    const me = team?.people.find(p => p.user.id === id);
    if (!me) throw new Refused(409, 'Start your 365 days first.');
    const today = localTime(env.now(), me.user.tz).date;
    const now = planOn(me.person.challenge, today);
    const next = readPlan({ push: b.push ?? now.push, squat: b.squat ?? now.squat, mode: b.mode ?? now.mode, perDay: b.perDay ?? now.perDay });
    const all = m ? await env.db.all('SELECT u.id, u.tz, c.start FROM members m JOIN users u ON u.id = m.user_id JOIN challenges c ON c.user_id = u.id WHERE m.group_id = ?', m.group_id)
      : [{ id, tz: me.user.tz, start: me.person.challenge.start }];
    // In one step, so the group can't end up half changed. "Today" is each person's own.
    await env.db.run(
      `INSERT OR REPLACE INTO plans (user_id, date, push, squat, mode, per_day) VALUES ${all.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}`,
      ...all.flatMap(u => {
        const day = localTime(env.now(), u.tz).date;
        return [u.id, day < u.start ? u.start : day, Number(next.push), Number(next.squat), next.mode, next.perDay];
      }),
    );
  },

  /** Saves reps entered here. They count at once. If Hevy is connected, a copy follows. */
  async log(env, id, b) {
    const team = await loadTeam(env, id);
    const me = team?.people.find(p => p.user.id === id);
    if (!me) throw new Refused(409, 'Start your 365 days first.');
    if (typeof b.key !== 'string' || !/^[\w-]{8,64}$/.test(b.key)) throw new Refused(400, 'Reload the page and try again.');
    const today = localTime(env.now(), me.user.tz).date;
    const day = b.day ?? dayNumber(me.person.challenge.start, today) - (b.yesterday === true ? 1 : 0);
    if (!Number.isInteger(day)) throw new Refused(400, 'Reload the page and try again.');
    const date = addDays(me.person.challenge.start, day - 1);
    const ago = daysBetween(date, today);
    const t = tally(me.person, date);
    if (!t.target || ago < 0) throw new Refused(409, "That day can't be logged now.");
    if (ago > 1 && team!.level !== 'easy') throw new Refused(409, 'Only today and yesterday can be logged on this level.');
    const reps = { push: t.push === null ? 0 : b.push ?? 0, squat: t.squat === null ? 0 : b.squat ?? 0 };
    if (![reps.push, reps.squat].every(n => Number.isInteger(n) && n >= 0 && n <= 2000)) throw new Refused(400, 'Enter a number up to 2,000.');
    if (!reps.push && !reps.squat) throw new Refused(400, 'Enter at least one rep.');

    // The key makes pressing twice save once.
    if (!await addReps(env, me.user, `crew-${b.key}`, date, today, reps, b.private === true)) return;
    if (me.user.connected) {
      // Marked first: if the work below is cut short, the timer picks it up.
      await env.db.run('UPDATE users SET dirty = 1 WHERE id = ?', id);
      env.wait(sendToHevy(env, id));
    }
  },

  /** Takes back reps logged here, for example after a typing mistake. */
  async unlog(env, id, b) {
    if (!await env.db.run('UPDATE workouts SET push = 0, squat = 0 WHERE user_id = ? AND id = ? AND here = 1', id, String(b.id ?? ''))) return;
    await clearEmpty(env, id);
  },

  /** The tick next to an exercise. On fills in what's left of today, off takes the latest reps back until the day is open again. */
  async check(env, id, b) {
    const read = async () => (await loadTeam(env, id))?.people.find(p => p.user.id === id);
    let me = await read();
    if (!me) throw new Refused(409, 'Start your 365 days first.');
    const move = b.move === 'push' || b.move === 'squat' ? b.move as 'push' | 'squat' : null;
    if (!move || typeof b.on !== 'boolean') throw new Refused(400, 'Reload the page and try again.');
    const today = localTime(env.now(), me.user.tz).date;
    let t = tally(me.person, today);
    if (t.day !== b.day) throw new Refused(409, 'A new day has started. Reload the page.');
    if (!t.target || t[move] === null) throw new Refused(409, "That exercise isn't active today.");

    let inHevy = false;
    if (b.on) {
      // Reps already in Hevy that were unticked earlier count again first.
      if (await env.db.run(`UPDATE workouts SET no_${move} = 0 WHERE user_id = ? AND here = 1 AND date = ? AND no_${move} = 1`, id, today)) {
        me = (await read())!;
        t = tally(me.person, today);
      }
      let left = t.target - t[move]!;
      if (!left) return;
      const now = env.now();
      // Reps they already did in Hevy today are ticked off here without sending Hevy a second copy.
      const did = await env.db.all(`SELECT id, ${move} AS reps FROM workouts WHERE user_id = ? AND here = 0 AND date = ? AND ${move} > 0 ORDER BY ended DESC`, id, today);
      const used = (me.person.days.get(today) ?? []).filter(e => did.some(d => d.id === e.hevy_id)).reduce((n, e) => n + e[move], 0);
      const covered = Math.min(left, Math.max(0, did.reduce((n, d) => n + d.reps, 0) - used));
      if (covered) {
        await env.db.run(
          `INSERT INTO workouts (user_id, id, date, logged, ended, push, squat, here, hevy_id) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
          id, `tick-${randomId()}`, today, today, new Date(now).toISOString(), move === 'push' ? covered : 0, move === 'squat' ? covered : 0, did[0].id,
        );
        env.wait(sharePicture(env, id, did[0].id));
        left -= covered;
      }
      // With exercises still to do, ticks wait two minutes before a copy goes to Hevy, so a slip can be undone and both exercises share one workout.
      const joined = left && me.user.connected && await env.db.run(
        `UPDATE workouts SET ${move} = ${move} + ?, ended = ? WHERE user_id = ? AND id LIKE 'tick-%' AND date = ? AND send = 1 AND tries = 0 AND lease > ? AND private = ?`,
        left, new Date(now).toISOString(), id, today, now, Number(b.private === true),
      );
      if (left && !joined) await addReps(env, me.user, `tick-${randomId()}`, today, today, { push: 0, squat: 0, [move]: left }, b.private === true, now + 120_000);
      // Nothing left to wait for once the whole day is done, so it goes to Hevy at once.
      if (me.user.connected && tally((await read())!.person, today).done) {
        await env.db.run("UPDATE workouts SET lease = 0 WHERE user_id = ? AND id LIKE 'tick-%' AND date = ? AND send = 1 AND tries = 0", id, today);
        // Marked first: if the work below is cut short, the timer picks it up.
        await env.db.run('UPDATE users SET dirty = 1 WHERE id = ?', id);
        env.wait(sendToHevy(env, id));
      }
    } else {
      const all = me.person.days.get(today) ?? [];
      let total = all.reduce((n, e) => n + e[move], 0);
      for (const e of all.filter(x => x[move]).sort((x, y) => (x.ended < y.ended ? 1 : -1))) {
        if (total < t.target) break;
        total -= e[move];
        inHevy ||= !!e.hevy_id;
        // Once Hevy has the workout, the reps are only set aside, so ticking again doesn't send them twice.
        await env.db.run(`UPDATE workouts SET ${!e.hevy_id ? `${move} = 0` : `no_${move} = 1`} WHERE user_id = ? AND id = ?`, id, e.id);
      }
      await clearEmpty(env, id);
    }
    return { inHevy };
  },

  async name(env, id, b) {
    await env.db.run('UPDATE users SET name = ? WHERE id = ?', readName(b.name, 'Enter a name of up to 24 letters.'), id);
  },

  /** Makes the private link that signs this person in on another phone. A new one replaces the old one. */
  async link(env, id) {
    const token = randomId(32);
    await env.db.run('UPDATE users SET link_hash = ? WHERE id = ?', await sha256(token), id);
    // After a # so that it never reaches a server log.
    return { url: `${env.origin}/in#${token}` };
  },

  async disconnect(env, id) {
    await cutOff(env, id);
  },

  async rename(env, id, b) {
    const m = await runs(env, id);
    if (!m) throw new Refused(409, "You're not in a group.");
    await env.db.run('UPDATE groups SET name = ? WHERE id = ?', readName(b.name), m.group_id);
  },

  /** Adds or removes an administrator. Only the starter can, so administrators can't add others or remove each other. */
  async admin(env, id, b) {
    if (typeof b.on !== 'boolean') throw new Refused(400, 'Reload the page and try again.');
    const team = await loadTeam(env, id);
    if (!team?.group || team.group.owner !== id) throw new Refused(403, 'Only the person who started the group can choose administrators.');
    const me = team.people.find(p => p.user.id === id)!;
    if (!me.member?.share) throw new Refused(409, 'Turn sharing back on before choosing administrators.');
    if (b.who === id || !team.people.some(p => p.user.id === b.who)) throw new Refused(404, 'They are no longer in your group.');
    await env.db.run('UPDATE members SET admin = ? WHERE user_id = ? AND group_id = ?', Number(b.on), b.who, team.group.id);
  },

  /** What a missed day does. In a group it is the same for everyone. */
  async level(env, id, b) {
    if (!isLevel(b.level)) throw new Refused(400, 'Pick Easy, Medium or Hard.');
    const m = await mayChange(env, id);
    if (m) await env.db.run('UPDATE groups SET level = ? WHERE id = ?', b.level, m.group_id);
    await env.db.run('UPDATE challenges SET level = ? WHERE user_id = ?', b.level, id);
  },

  async nudge(env, id, b) {
    const team = await loadTeam(env, id);
    const me = team?.people.find(p => p.user.id === id);
    const them = team?.people.find(p => p.user.id === b.to && p.user.id !== id);
    if (!team?.group || !me?.member?.share || !them) throw new Refused(404, 'They are no longer in your group.');
    if (!them.user.nudges_on) throw new Refused(409, `${them.user.name} has nudges turned off.`);
    const date = localTime(env.now(), them.user.tz).date;
    const t = tally(them.person, date);
    if (t.done || !t.target) throw new Refused(409, `${them.user.name} has nothing left to do today.`);
    const mine = localTime(env.now(), me.user.tz).date;
    // Saved under both people's dates, which differ across time zones.
    let fresh = 0;
    for (const d of new Set([date, mine])) fresh += await env.db.run('INSERT OR IGNORE INTO nudges (from_id, to_id, date) VALUES (?, ?, ?)', id, b.to, d);
    if (fresh) env.wait(alertUser(env, b.to));
  },

  async settings(env, id, b) {
    for (const [key, column] of [['nudges', 'nudges_on'], ['remind', 'remind_on'], ['picture', 'picture_on']] as const) {
      if (typeof b[key] === 'boolean') await env.db.run(`UPDATE users SET ${column} = ? WHERE id = ?`, Number(b[key]), id);
    }
    // They have read that Hevy was disconnected.
    if (b.seen === true) await env.db.run("UPDATE users SET problem = NULL WHERE id = ? AND problem = 'gone'", id);
    if (typeof b.share === 'boolean') {
      await env.db.run('UPDATE members SET share = ? WHERE user_id = ?', Number(b.share), id);
    }
  },

  async sync(env, id) {
    const [u] = await env.db.all('SELECT tried FROM users WHERE id = ?', id);
    if (env.now() - u.tried < 30_000) return;
    await env.db.run('UPDATE users SET tried = ? WHERE id = ?', env.now(), id);
    await syncUser(env, id);
  },

  async alerts(env, id, b) {
    if (!isPushAddress(b.endpoint)) throw new Refused(400, "This browser's notifications aren't supported.");
    await env.db.run('INSERT OR REPLACE INTO subs (endpoint, user_id) VALUES (?, ?)', b.endpoint, id);
  },

  async leave(env, id) {
    const [m] = await env.db.all('SELECT * FROM members WHERE user_id = ?', id);
    if (!m) return;
    await leaveGroup(env, id, m.group_id);
  },

  async signout(env, _id, _b, req) {
    await env.db.run('DELETE FROM sessions WHERE hash = ?', await sha256(readCookie(req, 'session')));
  },

  /** Ends the challenge and deletes everything this app knows about the person. */
  async erase(env, id) {
    await cutOff(env, id);
    const [m] = await env.db.all('SELECT * FROM members WHERE user_id = ?', id);
    if (m) await leaveGroup(env, id, m.group_id);
    for (const table of ['challenges', 'plans', 'sessions', 'workouts', 'subs']) await env.db.run(`DELETE FROM ${table} WHERE user_id = ?`, id);
    await env.db.run('DELETE FROM nudges WHERE from_id = ? OR to_id = ?', id, id);
    await env.db.run('DELETE FROM users WHERE id = ?', id);
  },
};

async function leaveGroup(env: Env, id: string, group: string) {
  await env.db.run('DELETE FROM members WHERE user_id = ?', id);
  const rest = await env.db.all('SELECT user_id FROM members WHERE group_id = ? ORDER BY admin DESC, joined, user_id', group);
  if (!rest.length) { await env.db.run('DELETE FROM groups WHERE id = ?', group); return; }
  // When the starter leaves, an administrator takes over, or else whoever has been in the group longest.
  if (await env.db.run('UPDATE groups SET owner = ? WHERE id = ? AND owner = ?', rest[0].user_id, group, id)) {
    await env.db.run('UPDATE members SET admin = 0 WHERE user_id = ?', rest[0].user_id);
  }
}
