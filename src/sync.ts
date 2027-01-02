// Keeps the challenge and Hevy in step: reps logged here go out as workouts.

import { alertUser } from './alerts.ts';
import { type Env, type Row } from './env.ts';
import { addPicture, addWorkout, changesSince, Disconnected, exerciseIds, getWorkout, type Workout } from './hevy.ts';
import { drawYear } from './picture.ts';
import {
  addDays, countReps, dayNumber, localTime, splitSets, tally, YEAR,
  type Challenge, type Entry, type Level, type Person,
} from './rules.ts';

export const REMIND_HOUR = 19;

// ---------- reading ----------

export type Loaded = { user: Row; person: Person; member: Row | null };
export type Team = { group: Row | null; people: Loaded[]; level: Level };

const JOINED = `SELECT u.*, c.start, c.level FROM users u JOIN challenges c ON c.user_id = u.id`;

/** Someone's whole group, or just them. Not for showing to anyone: see viewOf. */
async function loadAll(env: Env, user: string, alone = false): Promise<Team | null> {
  const [member] = alone ? [] : await env.db.all('SELECT * FROM members WHERE user_id = ?', user);
  const [group] = member ? await env.db.all('SELECT * FROM groups WHERE id = ?', member.group_id) : [];
  const rows = group
    ? await env.db.all(`${JOINED} JOIN members m ON m.user_id = u.id
        WHERE m.group_id = ? ORDER BY m.joined, u.id`, group.id)
    : await env.db.all(`${JOINED} WHERE u.id = ?`, user);
  if (!rows.length) return null;
  const members = group ? await env.db.all('SELECT * FROM members WHERE group_id = ?', group.id) : [];
  // Every entry of their own. For the others, a day's entries are added up first, keeping late ones apart, so far less has to be read in.
  const reps = 'CASE WHEN no_push THEN 0 ELSE push END AS push, CASE WHEN no_squat THEN 0 ELSE squat END AS squat';
  const saved = await env.db.all(
    `SELECT user_id, id, date, logged, ended, here, send, tries, hevy_id, no_push, no_squat, ${reps} FROM workouts WHERE here = 1 AND push + squat > 0 AND user_id = ?`, user,
  );
  if (group) saved.push(...await env.db.all(
    `SELECT user_id, date, MIN(logged) AS logged, MAX(ended) AS ended, SUM(push) AS push, SUM(squat) AS squat
     FROM (SELECT user_id, date, logged, ended, ${reps} FROM workouts
       WHERE here = 1 AND push + squat > 0 AND user_id IN (SELECT user_id FROM members WHERE group_id = ? AND user_id <> ?))
     GROUP BY user_id, date, logged > date(date, '+1 day')`, group.id, user,
  ));
  const daysOf = new Map(rows.map(r => [r.id as string, new Map<string, Entry[]>()]));
  for (const w of saved) {
    const days = daysOf.get(w.user_id);
    const same = days?.get(w.date);
    if (same) same.push(w as Entry); else days?.set(w.date, [w as Entry]);
  }
  const plans = group
    ? await env.db.all('SELECT * FROM plans WHERE user_id IN (SELECT user_id FROM members WHERE group_id = ?) ORDER BY date', group.id)
    : await env.db.all('SELECT * FROM plans WHERE user_id = ? ORDER BY date', user);
  const people = rows.map((r): Loaded => {
    const days = daysOf.get(r.id)!;
    const m = members.find(x => x.user_id === r.id) ?? null;
    const history = plans.filter(p => p.user_id === r.id).map(p => ({ from: p.date, push: !!p.push, squat: !!p.squat, mode: p.mode, perDay: p.per_day }));
    const { from: _, ...latest } = history.at(-1)!;
    const challenge: Challenge = { ...latest, start: r.start, history };
    return { user: r, member: m, person: { id: r.id, name: r.name, joined: m?.joined ?? r.start, challenge, days } };
  });
  return { group: group ?? null, people, level: group?.level ?? rows[0].level };
}

/** What one person may see: themselves, and everyone who shares. */
function viewOf(team: Team | null, user: string): Team | null {
  if (!team?.people.some(p => p.user.id === user)) return null;
  return { ...team, people: team.people.filter(p => p.user.id === user || p.member?.share) };
}
export const loadTeam = async (env: Env, user: string) => viewOf(await loadAll(env, user), user);
/** Just the person, for when nobody else's reps matter. */
const loadPerson = async (env: Env, user: string) => (await loadAll(env, user, true))?.people[0];

/** Whoever counts toward the group streak. Someone who stopped sharing doesn't, except in their own view when alone. */
export const counted = (team: Team) =>
  team.people.filter(p => !team.group || p.member?.share).map(p => p.person);

export const nudgesTo = async (env: Env, user: string, date: string) =>
  (await env.db.all(
    `SELECT u.name FROM nudges n JOIN users u ON u.id = n.from_id
     JOIN members a ON a.user_id = n.from_id JOIN members b ON b.user_id = n.to_id AND a.group_id = b.group_id
     WHERE n.to_id = ? AND n.date = ? ORDER BY u.name`, user, date,
  )).map(r => r.name as string);

const today = (env: Env, user: Row) => localTime(env.now(), user.tz).date;

// ---------- workouts from Hevy ----------

/** To the second, because that is all a Hevy workout is sure to keep. */
export const toSecond = (ms: number) => new Date(Math.floor(ms / 1000) * 1000).toISOString();

/**
 * Remembers a workout done in Hevy. It never counts or ticks anything: only the person does that, here.
 * It is kept so that ticking off the same reps doesn't send Hevy a second copy.
 */
async function store(env: Env, user: Row, start: string, id: string, w: Workout | null): Promise<void> {
  const [old] = await env.db.all('SELECT id FROM workouts WHERE user_id = ? AND id = ? AND here = 0', user.id, id);
  const began = w ? Date.parse(w.start_time) : NaN;
  if (!old) {
    // The copy of reps logged here. They already count, whatever happens to the copy, so only note which workout it is.
    const [copy] = await env.db.all(
      'SELECT id FROM workouts WHERE user_id = ? AND here = 1 AND (hevy_id = ? OR (hevy_id IS NULL AND began = ?))',
      user.id, id, Number.isNaN(began) ? '' : toSecond(began),
    );
    if (copy) { await env.db.run('UPDATE workouts SET hevy_id = ?, send = 0 WHERE user_id = ? AND id = ?', id, user.id, copy.id); return; }
  }
  const reps = w ? countReps(w.exercises) : { push: 0, squat: 0 };
  const date = Number.isNaN(began) ? '' : localTime(began, user.tz).date;
  if (!date || date < start || !(reps.push || reps.squat)) {
    if (old) await env.db.run('DELETE FROM workouts WHERE user_id = ? AND id = ? AND here = 0', user.id, id);
    return;
  }
  const ended = Date.parse(w!.end_time);
  await env.db.run(
    `INSERT INTO workouts (user_id, id, date, logged, ended, push, squat) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, id) DO UPDATE SET date = excluded.date, logged = excluded.logged, ended = excluded.ended, push = excluded.push, squat = excluded.squat`,
    user.id, id, date, date, new Date(Number.isNaN(ended) ? began : ended).toISOString(), reps.push, reps.squat,
  );
}

/** Brings in one new workout, or everything that changed since the last look. */
export async function syncUser(env: Env, user: string, workout?: string): Promise<void> {
  const [row] = await env.db.all(`${JOINED} WHERE u.id = ?`, user);
  if (!row || !row.connected) return;
  try {
    if (workout) {
      await store(env, row, row.start, workout, await getWorkout(env, user, workout));
    } else {
      // A little overlap, so nothing saved during the last look is skipped.
      const cursor = new Date(env.now() - 120_000).toISOString();
      const since = row.cursor ?? new Date(Date.parse(row.start) - 2 * 86_400_000).toISOString();
      for (const [id, w] of await changesSince(env, user, since)) await store(env, row, row.start, id, w);
      await env.db.run('UPDATE users SET cursor = ? WHERE id = ?', cursor, user);
    }
    await env.db.run('UPDATE users SET dirty = 0 WHERE id = ?', user);
    if (!workout) await sendToHevy(env, user, true);
  } catch (e) {
    if (e instanceof Disconnected) return cutOff(env, user, 'gone');
    // The timer tries again.
    await env.db.run('UPDATE users SET dirty = 1 WHERE id = ?', user);
    throw e;
  }
}

/**
 * Copies reps logged here into the person's own Hevy account. They count here either way.
 * After a failed try the copy may have arrived all the same, so another try waits until Hevy's list has been read (checked).
 */
export async function sendToHevy(env: Env, user: string, checked = false) {
  const [u] = await env.db.all(`${JOINED} WHERE u.id = ? AND u.connected = 1`, user);
  if (!u) return;
  const waiting = await env.db.all(
    'SELECT * FROM workouts WHERE user_id = ? AND send = 1 AND tries < ? AND lease < ? ORDER BY began', user, checked ? 20 : 1, env.now(),
  );
  for (const { id } of waiting) {
    // Claimed first, so two at once can't both send it.
    if (!await env.db.run('UPDATE workouts SET tries = tries + 1, lease = ? WHERE user_id = ? AND id = ? AND send = 1 AND lease < ?', env.now() + 60_000, user, id, env.now())) continue;
    // Read after claiming, in case a tick was taken back meanwhile.
    const [w] = await env.db.all('SELECT * FROM workouts WHERE user_id = ? AND id = ?', user, id);
    if (!w || !(w.push + w.squat)) continue;
    try {
      const ids = await exerciseIds(env, user);
      const exercise = (id: string, reps: number) => ({ exercise_template_id: id, sets: splitSets(reps).map(n => ({ type: 'normal' as const, reps: n })) });
      const made = await addWorkout(env, user, {
        title: `Day ${dayNumber(u.start, w.date)} of ${YEAR}`, description: 'Logged with Crew 365.', is_private: !!w.private, start_time: w.began, end_time: w.ended,
        exercises: [...(w.push ? [exercise(ids.push, w.push)] : []), ...(w.squat ? [exercise(ids.squat, w.squat)] : [])],
      });
      await env.db.run('UPDATE workouts SET hevy_id = ?, send = 0 WHERE user_id = ? AND id = ?', made, user, w.id);
      await sharePicture(env, user, made);
    } catch (e) {
      if (e instanceof Disconnected) return cutOff(env, user, 'gone');
      console.error('Not in Hevy yet:', (e as Error).message);
      await env.db.run('UPDATE users SET dirty = 1 WHERE id = ?', user);
      return;
    }
  }
}

export async function sharePicture(env: Env, user: string, workout: string) {
  if (!(await env.db.all('SELECT 1 FROM users WHERE id = ? AND picture_on = 1', user)).length) return;
  const me = await loadPerson(env, user);
  if (!me) return;
  const date = today(env, me.user);
  const t = tally(me.person, date);
  const [w] = await env.db.all('SELECT date FROM workouts WHERE user_id = ? AND (id = ? OR hevy_id = ?)', user, workout, workout);
  if (!t.done || w?.date !== date) return;
  // Claimed first, so a webhook that arrives twice adds one picture.
  if (!await env.db.run('UPDATE users SET pictured = ? WHERE id = ? AND pictured IS NOT ?', date, user, date)) return;
  // Only the person's own days. Friends' misses never go on a public workout.
  let days = '';
  for (let d = 1; d <= Math.min(t.day, YEAR); d++) {
    const x = tally(me.person, addDays(me.person.challenge.start, d - 1));
    days += x.done ? 'd' : d < t.day - 1 ? 'm' : '-';
  }
  try { await addPicture(env, user, workout, await drawYear(t.day, days)); } catch (e) { console.error('Picture not added:', (e as Error).message); }
}

/** Hevy is no longer connected. What came from Hevy goes. The challenge and the reps logged here carry on. */
export async function cutOff(env: Env, user: string, problem: 'gone' | null = null) {
  await env.db.run('DELETE FROM tokens WHERE user_id = ?', user);
  await env.db.run('DELETE FROM workouts WHERE user_id = ? AND here = 0', user);
  await env.db.run('UPDATE workouts SET hevy_id = NULL, send = 0 WHERE user_id = ?', user);
  // Until someone confirms their name when they start, it is still their Hevy username.
  await env.db.run(
    `UPDATE users SET connected = 0, cursor = NULL, dirty = 0, problem = ?,
       name = CASE WHEN id IN (SELECT user_id FROM challenges) THEN name ELSE '' END WHERE id = ?`, problem, user,
  );
}

// ---------- the timer ----------

/** Runs every 15 minutes: new days, reminders, and anything that failed earlier. */
export async function tick(env: Env, limit = 8) {
  const users = await env.db.all(`${JOINED} ORDER BY u.tried, u.id`);
  const unsent = new Set((await env.db.all('SELECT DISTINCT user_id FROM workouts WHERE send = 1 AND tries < 20 AND lease < ?', env.now())).map(r => r.user_id));
  let done = 0;
  for (const u of users) {
    if (done >= limit) break;
    const { date, hour } = localTime(env.now(), u.tz);
    const remind = !!u.remind_on && hour >= REMIND_HOUR && u.reminded !== date;
    const hevy = !!u.connected && (u.tick_day !== date || !!u.dirty || unsent.has(u.id));
    if (!hevy && !remind) continue;
    done++;
    await env.db.run('UPDATE users SET tried = ? WHERE id = ?', env.now(), u.id);
    try {
      // An outage at Hevy must not cost anyone their reminder.
      if (hevy) try {
        await syncUser(env, u.id);
        await env.db.run('UPDATE users SET tick_day = ? WHERE id = ?', date, u.id);
      } catch (e) { console.error('Timer:', (e as Error).message); }
      if (remind) {
        const me = await loadPerson(env, u.id);
        const t = me && tally(me.person, date);
        await env.db.run('UPDATE users SET reminded = ? WHERE id = ?', date, u.id);
        // Marked first, so a crash can't send it over and over. Undone if it didn't go out, to try again next time.
        if (t && t.target > 0 && !t.done && !await alertUser(env, u.id)) await env.db.run('UPDATE users SET reminded = ? WHERE id = ?', u.reminded, u.id);
      }
    } catch (e) { console.error('Timer:', (e as Error).message); }
  }
  await env.db.run('DELETE FROM sessions WHERE expires < ?', env.now());
  // Accounts that never started, once nobody is signed in to them.
  for (const [table, column] of [['tokens', 'user_id'], ['users', 'id']]) {
    await env.db.run(`DELETE FROM ${table} WHERE ${column} NOT IN (SELECT user_id FROM challenges) AND ${column} NOT IN (SELECT user_id FROM sessions)`);
  }
}
