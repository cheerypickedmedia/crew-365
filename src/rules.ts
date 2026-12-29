// The rules of the challenge. Nothing in here touches the network or the database.

export const YEAR = 365;
export const CLIMB_START = 50;
export const STEADY_MIN = 5;
export const STEADY_MAX = 500;
export const MAX_MEMBERS = 12;

export type Mode = 'climb' | 'steady';
export type Plan = { push: boolean; squat: boolean; mode: Mode; perDay: number };
/** The plan in force now. `history` holds every plan so far, oldest first, when it has ever changed. */
export type Challenge = Plan & { start: string; history?: (Plan & { from: string })[] };
/**
 * What a missed day does. Easy: it is marked, and nothing resets. Medium: your own streak starts again.
 * Hard: the whole group's streak starts again.
 */
export type Level = 'easy' | 'medium' | 'hard';
export const isLevel = (v: unknown): v is Level => v === 'easy' || v === 'medium' || v === 'hard';
/** One saved workout. `date` is the day it counts for, `logged` is the day it was saved. */
export type Entry = { date: string; logged: string; ended: string; push: number; squat: number; id?: string; here?: number; send?: number; tries?: number; hevy_id?: string | null; no_push?: number; no_squat?: number };
export type Person = { id: string; name: string; joined: string; challenge: Challenge; days: Map<string, Entry[]> };

// ---------- dates (calendar dates as YYYY-MM-DD) ----------

/** Loading a group asks about the same dates thousands of times, so the answers are kept. */
function kept<K, V>(work: (k: K) => V) {
  const known = new Map<K, V>();
  return (k: K): V => {
    let v = known.get(k);
    if (v === undefined) {
      if (known.size >= 5000) known.clear();
      known.set(k, v = work(k));
    }
    return v;
  };
}
const utc = kept((key: string) => { const [y, m, d] = key.split('-').map(Number); return Date.UTC(y, m - 1, d); });
const keyOf = kept((ms: number) => new Date(ms).toISOString().slice(0, 10));
export const daysBetween = (from: string, to: string) => (from === to ? 0 : Math.round((utc(to) - utc(from)) / 86_400_000));
export const addDays = (key: string, n: number) => keyOf(utc(key) + n * 86_400_000);
export const isDate = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(utc(v)) && addDays(v, 0) === v;

export function isZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
}
const formats = new Map<string, Intl.DateTimeFormat>();
/** The calendar date and hour on a clock in that time zone. */
export function localTime(ms: number, tz: string) {
  let f = formats.get(tz);
  if (!f) formats.set(tz, f = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }));
  const p = Object.fromEntries(f.formatToParts(ms).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

// ---------- targets ----------

export const dayNumber = (start: string, date: string) => daysBetween(start, date) + 1;
/** What someone had chosen on that date. Changing it never rewrites the days before. */
export const planOn = (c: Challenge, date: string): Plan => c.history?.findLast(p => p.from <= date) ?? c.history?.[0] ?? c;
export const targetFor = (c: Pick<Plan, 'mode' | 'perDay'>, day: number) =>
  day < 1 || day > YEAR ? 0 : c.mode === 'climb' ? CLIMB_START + day - 1 : c.perDay;
export const yearGoal = (c: Pick<Challenge, 'mode' | 'perDay'>) =>
  c.mode === 'climb' ? YEAR * CLIMB_START + (YEAR * (YEAR - 1)) / 2 : c.perDay * YEAR;

export type Tally = {
  day: number; target: number;
  /** Null when that exercise isn't part of the challenge. Capped at the target. */
  push: number | null; squat: number | null;
  done: boolean;
  /** Finished that day or the day after. Older make-ups count toward the total, not a streak. */
  onTime: boolean;
  ended: string;
};

export function tally(p: Pick<Person, 'challenge' | 'days'>, date: string): Tally {
  const c = planOn(p.challenge, date);
  const day = dayNumber(p.challenge.start, date);
  const target = targetFor(c, day);
  let push = 0, squat = 0, pushInTime = 0, squatInTime = 0, ended = '';
  for (const e of p.days.get(date) ?? []) {
    push += e.push; squat += e.squat;
    if (daysBetween(date, e.logged) <= 1) { pushInTime += e.push; squatInTime += e.squat; }
    if (e.ended > ended) ended = e.ended;
  }
  const enough = (a: number, b: number) => target > 0 && (!c.push || a >= target) && (!c.squat || b >= target);
  return {
    day, target, ended,
    push: c.push ? Math.min(push, target) : null, squat: c.squat ? Math.min(squat, target) : null,
    done: enough(push, squat), onTime: enough(pushInTime, squatInTime),
  };
}

export function record(p: Person, today: string) {
  let finished = 0, missed = 0, push = 0, squat = 0, streak = 0;
  const last = Math.min(dayNumber(p.challenge.start, today), YEAR);
  for (let d = 1; d <= last; d++) {
    const t = tally(p, addDays(p.challenge.start, d - 1));
    push += t.push ?? 0; squat += t.squat ?? 0;
    if (t.done) finished++;
    if (t.onTime) streak++;
    else if (d < last - 1 || dayNumber(p.challenge.start, today) > YEAR) { streak = 0; if (!t.done) missed++; }
    // Yesterday can still be logged on time, so an open yesterday breaks nothing yet.
  }
  return { finished, missed, push, squat, streak };
}

// ---------- the group ----------

/** Joining late in the evening shouldn't cost the group its streak, so a first day only counts if it's finished. */
const dueOn = (people: Person[], date: string, ok: (t: Tally) => boolean) => people
  .map(p => ({ p, t: tally(p, date) }))
  .filter(({ p, t }) => t.target > 0 && p.joined <= date && (p.joined < date || ok(t)));

export type GroupDay = { date: string; state: 'done' | 'missed' | 'open' | 'rest'; missing: string[] };

export function groupDay(people: Person[], date: string, today: string, level: Level = 'hard'): GroupDay {
  // On Easy, a day filled in late is as good as any other.
  const ok = (t: Tally) => (level === 'easy' ? t.done : t.onTime);
  const due = dueOn(people, date, ok);
  const missing = due.filter(d => !ok(d.t)).map(d => d.p.name);
  if (date === today) {
    const open = people.some(p => { const t = tally(p, date); return t.target > 0 && !ok(t); });
    return { date, missing, state: open ? 'open' : due.length ? 'done' : 'rest' };
  }
  if (!due.length) return { date, missing, state: 'rest' };
  if (!missing.length) return { date, missing, state: 'done' };
  return { date, missing, state: date === addDays(today, -1) ? 'open' : 'missed' };
}

/** Everything the group screens show about the year so far. Days nobody was due neither grow nor break the streak. */
export function groupYear(people: Person[], start: string, today: string, level: Level = 'hard') {
  const first = people.reduce((a, p) => (p.challenge.start < a ? p.challenge.start : a), start);
  let streak = 0;
  const days: GroupDay[] = [];
  for (let date = first; date <= today; date = addDays(date, 1)) {
    const g = groupDay(people, date, today, level);
    if (g.state === 'done') streak++;
    else if (g.state === 'missed') streak = 0;
    if (date >= start) days.push(g);
  }
  const waiting = days.find(d => d.date === addDays(today, -1) && d.state === 'open')?.missing ?? [];
  return { streak, waiting, together: days.filter(d => d.state === 'done').length, days: days.slice(0, YEAR) };
}

// ---------- what goes into Hevy ----------

/** Sets of 20, or bigger ones late in The Climb so there are never more than ten. */
export function splitSets(n: number) {
  const size = Math.max(20, Math.ceil(n / 10));
  const sets: number[] = [];
  for (let left = n; left > 0; left -= size) sets.push(Math.min(size, left));
  return sets;
}

const counts = (title: string, word: RegExp) => word.test(title);
/** Adds up a Hevy workout. Any kind of push-up counts as a push-up, and any kind of squat as a squat. */
export function countReps(exercises: unknown) {
  let push = 0, squat = 0;
  for (const e of Array.isArray(exercises) ? exercises : []) {
    const title = String(e?.title ?? '');
    let reps = 0;
    for (const s of Array.isArray(e?.sets) ? e.sets : []) if (Number.isFinite(s?.reps) && s.reps > 0) reps += Math.floor(s.reps);
    if (counts(title, /\bpush[\s-]?ups?\b/i)) push += reps;
    else if (counts(title, /\bsquats?\b/i)) squat += reps;
  }
  return { push: Math.min(push, 100_000), squat: Math.min(squat, 100_000) };
}
