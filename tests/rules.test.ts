import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addDays, countReps, dayNumber, groupYear, isDate, localTime, record, splitSets, tally, targetFor, yearGoal,
  type Challenge, type Entry, type Person,
} from '../src/rules.ts';

const START = '2027-01-01';
const day = (n: number) => addDays(START, n - 1);
const climb: Challenge = { push: true, squat: true, mode: 'climb', perDay: 50, start: START };
const did = (n: number, push: number, squat: number, late = 0): Entry => ({ date: day(n), logged: day(n + late), ended: `${day(n)}T08:00:00Z`, push, squat });
const person = (name: string, entries: Entry[], c: Partial<Challenge> = {}, joined = START): Person => {
  const days = new Map<string, Entry[]>();
  for (const e of entries) days.set(e.date, [...(days.get(e.date) ?? []), e]);
  return { id: name, name, joined, challenge: { ...climb, ...c }, days };
};
const upTo = (n: number, skip: number[] = []) => Array.from({ length: n }, (_, i) => i + 1).filter(d => !skip.includes(d)).map(d => did(d, 49 + d, 49 + d));

test('the climb runs from 50 to 414 and adds up to 84,680', () => {
  assert.equal(targetFor(climb, 1), 50);
  assert.equal(targetFor(climb, 365), 414);
  assert.equal(targetFor(climb, 0), 0);
  assert.equal(targetFor(climb, 366), 0);
  assert.equal(yearGoal(climb), 84_680);
  assert.equal(yearGoal({ mode: 'steady', perDay: 50 }), 18_250);
});

test('dates follow the clock on the wall, whatever the time zone', () => {
  const t = Date.parse('2027-01-01T22:30:00Z');
  assert.deepEqual(localTime(t, 'Africa/Nairobi'), { date: '2027-01-02', hour: 1 });
  assert.deepEqual(localTime(t, 'America/New_York'), { date: '2027-01-01', hour: 17 });
  assert.equal(localTime(Date.parse('2027-01-02T00:00:00Z'), 'UTC').hour, 0);
  assert.equal(dayNumber('2027-03-01', '2027-04-01'), 32);
  assert.ok(isDate('2028-02-29') && !isDate('2027-02-29') && !isDate('2027-13-01') && !isDate(5));
});

test('both exercises are needed when both were chosen, and only the chosen one otherwise', () => {
  assert.equal(tally(person('a', [did(1, 50, 49)]), day(1)).done, false);
  assert.equal(tally(person('a', [did(1, 50, 20), did(1, 0, 30)]), day(1)).done, true);
  const t = tally(person('a', [did(1, 80, 0)], { squat: false }), day(1));
  assert.deepEqual([t.done, t.push, t.squat], [true, 50, null]);
});

test('yesterday can still be logged on time, but older days are late', () => {
  assert.equal(tally(person('a', [did(1, 50, 50, 1)]), day(1)).onTime, true);
  const late = tally(person('a', [did(1, 50, 50, 2)]), day(1));
  assert.deepEqual([late.done, late.onTime], [true, false]);
});

test('a personal streak survives today and yesterday being open, and breaks before that', () => {
  assert.equal(record(person('a', upTo(4)), day(5)).streak, 4);
  assert.equal(record(person('a', upTo(4)), day(6)).streak, 4);
  assert.deepEqual([record(person('a', upTo(4)), day(7)).streak, record(person('a', upTo(4)), day(7)).missed], [0, 1]);
  const late = record(person('a', [...upTo(5, [2]), did(2, 51, 51, 3)]), day(5));
  assert.deepEqual([late.streak, late.finished, late.missed], [3, 5, 0]);
});

test('the group streak grows only when everyone finishes, and one miss resets it', () => {
  const maya = person('Maya', upTo(28)), leo = person('Leo', upTo(27, [9]));
  assert.equal(groupYear([maya, leo], START, day(28)).streak, 18);
  const g = groupYear([maya, person('Leo', upTo(28, [9]))], START, day(28));
  assert.equal(g.streak, 19);
  assert.deepEqual(g.days[8], { date: day(9), state: 'missed', missing: ['Leo'] });
  assert.equal(g.days.length, 28);
});

test('an open yesterday names who the group is waiting for, and resets a day later', () => {
  const people = [person('Maya', upTo(5)), person('Leo', upTo(4))];
  assert.deepEqual([groupYear(people, START, day(6)).streak, groupYear(people, START, day(6)).waiting], [4, ['Leo']]);
  assert.equal(groupYear(people, START, day(7)).days[4].state, 'missed');
});

test("someone who joins later isn't blamed for days before, or for their first evening", () => {
  const late = person('New', [], { start: day(10) }, day(10));
  assert.equal(groupYear([person('Maya', upTo(10)), late], START, day(10)).streak, 9);
  assert.equal(groupYear([person('Maya', upTo(11)), person('New', [{ ...did(11, 51, 51) }], { start: day(10) }, day(10))], START, day(11)).streak, 11);
});

test('any push-up or squat variation counts, and lookalikes do not', () => {
  const set = (title: string, ...reps: (number | null)[]) => ({ title, sets: reps.map(r => ({ reps: r })) });
  assert.deepEqual(countReps([set('Push Up', 20, 20), set('Diamond Push-Up', 5), set('Triceps Pushdown', 12), set('Jump Squat', 10), set('Squat (Bodyweight)', 30, null)]), { push: 45, squat: 40 });
  assert.deepEqual(countReps('nonsense'), { push: 0, squat: 0 });
});

test('sets always add up, with ten at most', () => {
  assert.deepEqual(splitSets(77), [20, 20, 20, 17]);
  for (let n = 1; n <= 500; n++) {
    const s = splitSets(n);
    assert.equal(s.reduce((a, b) => a + b, 0), n);
    assert.ok(s.length <= 10 && s.every(x => x > 0));
  }
});
