// The whole website: a handful of screens drawn from what the server says.

const $app = document.getElementById('app');
const $say = document.getElementById('say');

// ---------- small tools ----------

const raw = s => ({ raw: s });
const show = v => (v === null || v === undefined || v === false ? '' : Array.isArray(v) ? v.map(show).join('')
  : typeof v === 'object' ? v.raw : String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`));
/** Everything put into a page through this is escaped, unless it is already a piece of page. */
const h = (parts, ...values) => raw(parts.map((p, i) => p + (i < values.length ? show(values[i]) : '')).join(''));

const icon = (d, size = 22, width = 2) => raw(`<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`);
const I = {
  check: '<path d="M5 12.500l4.500 4.500L19 7.500"/>', back: '<path d="M15 5l-7 7 7 7"/>', next: '<path d="M9 5l7 7-7 7"/>',
  group: '<circle cx="9" cy="8" r="3.500"/><path d="M2.500 20c0-3.600 2.900-6 6.500-6s6.500 2.400 6.500 6M16 4.800a3.500 3.500 0 010 6.400M18 14.500c2.200.8 3.500 2.800 3.500 5.500"/>',
  year: '<rect x="3.500" y="5" width="17" height="15.500" rx="2.500"/><path d="M3.500 10h17M8 3v4M16 3v4"/>',
  act: '<path d="M3 9.500v5M6.500 6.500v11M17.500 6.500v11M21 9.500v5M6.500 12h11"/>',
  set: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.500"/><circle cx="8" cy="17" r="2.500"/>',
  flame: '<path d="M12 3c.5 3.500 5.500 5.500 5.500 11a5.500 5.500 0 01-11 0c0-2.500 1.300-4 2.500-5 .2 1.600.9 2.500 1.800 2.800C10.500 9 10.500 5.500 12 3z"/>',
};

/** The round picture of an exercise, with the working muscles in orange. Made with Canva from a written description. */
const figure = (key, big) => h`<img class="fig${big ? ' large' : ''}" src="/${key === 'push' ? 'push-up' : 'squat'}.png" alt="" width="50" height="50">`;

const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const number = n => n.toLocaleString('en-US');
const plural = (n, one) => `${number(n)} ${one}${n === 1 ? '' : 's'}`;
const pretty = date => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const clock = iso => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
/** Hevy's phone app on a phone, and Hevy's website on a computer, where there is no app to open. */
const hevyLink = () => (/iPhone|iPad|Android/.test(navigator.userAgent) || navigator.maxTouchPoints > 1 || !state.hevyUrl.startsWith('https://hevy.go.link/') ? state.hevyUrl : 'https://hevy.com/profile');
const list = names => new Intl.ListFormat('en', { type: 'conjunction' }).format(names);
const localToday = () => new Date().toLocaleDateString('en-CA');
const both = (c, a, b = a) => [c.push && `${a} push-ups`, c.squat && `${b} squats`].filter(Boolean).join(' and ');

let sayTimer;
function say(text) {
  $say.textContent = text;
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => { $say.textContent = ''; }, 5000);
}

async function api(path, body) {
  let res;
  try {
    res = await fetch(`/api/${path}`, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw new Error("Can't reach Crew 365. Check your connection."); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'Something went wrong. Try again in a moment.'), { status: res.status, data });
  return data;
}

// ---------- shared pieces ----------

const bar = (title, left = '', right = '') => h`<header class="bar"><div>${left}</div><span>${title}</span><div>${right}</div></header>`;
const nav = on => h`<nav aria-label="Main">${[['/group', I.group, 'Group'], ['/challenge', I.act, 'Challenge'], ['/year', I.year, 'Our 365'], ['/settings', I.set, 'Settings']]
  .map(([to, i, l]) => h`<a href="${to}" data-go ${raw(to === on ? 'aria-current="page"' : '')}>${icon(i)}${l}</a>`)}</nav>`;
const squares = (kind, days, label) => h`<div class="${kind}" role="img" aria-label="${label}">${raw(Array.from({ length: 365 }, (_, i) => (days[i] && days[i] !== '-' ? `<i class="${days[i]}"></i>` : '<i></i>')).join(''))}</div>`;
const face = p => h`<div class="av${p.you ? ' you' : ''}" aria-hidden="true">${[...p.name][0]?.toUpperCase() ?? '?'}</div>`;
const box = h`<span class="box">${icon(I.check, 18, 3)}</span>`;

// ---------- the exercises, the number a day and the level ----------

const MOVES = [['push', 'Push-ups'], ['squat', 'Squats']];
const LEVELS = {
  easy: ['Easy', 'A missed day is marked, but nothing resets. You can fill it in later.'],
  medium: ['Medium', 'Miss a day and your own streak starts again.'],
  hard: ['Hard', "If anyone misses a day, the whole group's streak starts again."],
};

/** Push-ups and squats, to switch on and off. With `off`, only to look at. */
const activate = (c, off) => h`<div class="moves">${MOVES.map(([key, name]) => h`<button type="button" class="move${c[key] ? ' on' : ''}" data-pick="${key}" aria-pressed="${String(!!c[key])}" ${raw(off ? 'disabled' : '')}>
  ${figure(key, true)}<b>${name}</b><span class="state">${c[key] ? h`${icon(I.check, 16, 3)}Active` : off ? 'Not active' : 'Activate'}</span></button>`)}</div>`;
/** Small grey labels with a value under each, as at the top of a workout. */
const stats = items => h`<dl class="stats">${items.filter(Boolean).map(([label, value, id]) => h`<div><dt>${label}</dt><dd${raw(id ? ` id="${id}"` : '')}>${value}</dd></div>`)}</dl>`;

/** The same six buttons for every counter, each saying exactly what it does. */
const steps = (attr, what) => h`<div class="steps">${[-10, -5, -1, 1, 5, 10].map(n => h`<button type="button" ${raw(attr)} data-by="${n}" aria-label="${Math.abs(n)} ${n < 0 ? 'fewer' : 'more'} ${what}">${n < 0 ? '−' : '+'}${Math.abs(n)}</button>`)}</div>`;

const amounts = (c, off) => h`<div class="picks" role="radiogroup" aria-label="How many a day">${[['climb', 'The Climb', '50 on day 1, then one more every day'], ['steady', 'Steady', 'The same number every day']]
  .map(([key, name, note]) => h`<button type="button" class="opt" role="radio" aria-checked="${String(c.mode === key)}" data-mode="${key}" ${raw(off ? 'disabled' : '')}><b>${name}</b>${note}</button>`)}</div>
  ${c.mode === 'steady' && h`<div class="card stack"><strong class="mid big">${c.perDay} a day</strong>${!off && steps('data-step', 'a day')}</div>`}`;

const levels = (now, solo, off) => h`<div class="stack" role="radiogroup" aria-label="Difficulty">${Object.entries(LEVELS)
  .map(([key, [name, note]]) => h`<button type="button" class="opt" role="radio" aria-checked="${String(now === key)}" data-level="${key}" ${raw(off ? 'disabled' : '')}><b>${name}</b>${key === 'hard' && solo ? 'The same as Medium until you have a group.' : note}</button>`)}</div>`;

/** Everyone who may change the challenge, by name, as "Maya, Sam or you". */
const anyOf = names => new Intl.ListFormat('en', { type: 'disjunction' }).format(names);
const admins = () => state.group.people.filter(p => p.admin);
const runners = () => [state.isStarter ? 'you' : state.starter ?? 'the person who started the group', ...admins().filter(p => !p.you).map(p => p.name), ...(state.isAdmin ? ['you'] : [])];

function challenge() {
  const { challenge: c, group: g } = state;
  const today = c.mode === 'steady' ? c.perDay : 49 + Math.min(365, Math.max(1, c.day));
  const off = !state.canChange;
  return h`${bar('Challenge')}<main class="pad">
    ${!g.solo && h`<p class="card">${!off ? `${state.isStarter ? 'You started' : "You're an administrator of"} ${g.name}, so what you choose here is for everyone in it. Only ${anyOf(runners())} can change it.`
      : state.isStarter || state.isAdmin ? 'Turn on sharing in Settings to change the challenge for your group.' : `Everyone in ${g.name} does the same challenge. Only ${anyOf(runners())} can change it.`}</p>`}
    <section class="stack"><h2>${g.solo ? 'Your exercises' : 'Exercises'}</h2>${activate(c, off)}</section>
    <section class="stack"><h2>How many a day</h2>${amounts(c, off)}
      <div class="card tint"><strong>${c.day < 1 ? 'Day 1' : 'Today'}: ${both(c, today)}</strong><p class="mut small">${c.day < 1 ? `You start ${pretty(c.start)}.` : off ? 'What the group does today.' : 'Changes count from today. Earlier days stay as they were.'}</p></div></section>
    <section class="stack"><div><h2>Difficulty</h2><p class="mut small">What happens when a day is missed.</p></div>
      ${levels(state.level, g.solo, off)}
      <p class="mut small">On every level, you have until the end of the next day to log a day.</p></section>
  </main>${nav('/challenge')}`;
}

// Changes show at once and are saved a moment later, so tapping + five times is one save.
let pending = null;
function change(patch) {
  const setup = location.pathname === '/setup';
  const c = setup ? form : state.challenge;
  const next = { ...c, ...patch };
  if (!next.push && !next.squat) return say('Keep at least one exercise active.');
  Object.assign(c, patch);
  if (!setup) { clearTimeout(pending); pending = setTimeout(savePlan, 500); }
  return draw();
}
async function savePlan() {
  if (!pending) return;
  clearTimeout(pending);
  const { push, squat, mode, perDay } = state.challenge;
  const mine = pending;
  try { await api('plan', { push, squat, mode, perDay }); } catch (e) { say(e.message); }
  if (pending !== mine) return; // changed again meanwhile
  pending = null;
  await refresh();
}

// ---------- logging reps here ----------

let log = null;
const doneOn = day => (day === 'yesterday' ? state.yesterday : typeof day === 'number' ? state.fill.find(d => d.day === day) : { ...state.group.people.find(p => p.you), target: state.challenge.target });
const dayOf = day => (day === 'yesterday' ? state.yesterday.day : typeof day === 'number' ? day : state.challenge.day);
const repsText = (push, squat) => [push && `${number(push)} push-ups`, squat && `${number(squat)} squats`].filter(Boolean).join(' and ');
function fill(day) {
  const t = doneOn(day);
  const left = key => (t[key] === null ? null : Math.max(0, t.target - t[key]));
  log = { ...log, day, push: left('push'), squat: left('squat') };
}
function logTotal() {
  const total = repsText(log.push, log.squat);
  return total ? `Adds ${total}${state.me.connected ? ', and a workout with the same reps on your Hevy profile' : ''}.` : 'Enter the reps you did.';
}
/** Changed in place, so quick taps always land on the same button and nobody's cursor moves. */
function showTotals() {
  document.getElementById('total').textContent = logTotal();
  document.getElementById('sum').textContent = number((log.push ?? 0) + (log.squat ?? 0));
}
function logging() {
  const older = Number(new URLSearchParams(location.search).get('day')) || 0;
  if (log && log.day !== 'today' && !doneOn(log.day)) log = null;
  if (!(state.challenge.target || state.yesterday || state.fill.some(d => d.day === older))) return move('/group');
  if (!log) {
    let hide = false;
    try { hide = localStorage.getItem('private') === 'yes'; } catch { /* storage is off */ }
    log = { key: crypto.randomUUID(), private: hide };
    fill(state.fill.some(d => d.day === older) ? older : state.yesterday && (new URLSearchParams(location.search).has('yesterday') || !state.challenge.target) ? 'yesterday' : 'today');
  }
  const t = doneOn(log.day);
  const now = dayOf(log.day);
  const before = state.logged.filter(l => l.day === now);
  return h`${bar('Log reps', h`<a class="icon" href="/group" data-go aria-label="Back">${icon(I.back)}</a>`, h`<button class="pill" form="log">Save</button>`)}
  <main class="plain"><form id="log" class="grow" novalidate>
    ${stats([['Day', h`<span class="bl">${now}</span>`], ['Target', log.push !== null && log.squat !== null ? `${t.target} each` : t.target], ['Reps to add', number((log.push ?? 0) + (log.squat ?? 0)), 'sum']])}
    ${typeof log.day !== 'number' && state.yesterday && state.challenge.target > 0 && h`<div class="picks inset" role="radiogroup" aria-label="Which day">${[['today', 'Today', state.challenge.day], ['yesterday', 'Yesterday', state.yesterday.day]]
      .map(([key, name, day]) => h`<button type="button" class="opt" role="radio" aria-checked="${String(log.day === key)}" data-day="${key}"><b>${name}</b>Day ${day}</button>`)}</div>`}
    ${MOVES.filter(([key]) => log[key] !== null).map(([key, name]) => h`<section class="lift"><div class="row inset">${figure(key)}<h2 class="bl">${name}</h2></div>
      <div class="set3 cap"><span>Target</span><span>Done</span><label for="n-${key}">Reps to add</label></div>
      <div class="set3 vals"><span>${t.target}</span><span>${t[key]}</span><input id="n-${key}" name="${key}" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" aria-label="${name} to add" value="${log[key]}"></div>
      <div class="inset">${steps(`data-rep="${key}"`, name)}</div></section>`)}
    <div class="stack pad">${state.me.connected && h`<label class="agree"><input type="checkbox" name="private" ${raw(log.private ? 'checked' : '')}>${box}<span><strong>Keep it private in Hevy</strong><br><span class="mut">The workout goes on your Hevy profile either way. If it isn't private, your followers may see it there.</span></span></label>`}
    <p class="mut small" id="total">${logTotal()}</p>
    ${before.length > 0 && h`<section class="stack"><h2>Logged for day ${now}</h2><div class="card flush">${before.map(l => h`<div class="row between entry"><span>${repsText(l.push, l.squat)}</span><button type="button" class="btn soft little" data-unlog="${l.id}" aria-label="Remove ${repsText(l.push, l.squat)}">Remove</button></div>`)}</div>
      ${before.some(l => l.inHevy) && h`<p class="mut small">Removing reps here doesn't delete the workout in Hevy.</p>`}</section>`}</div></form></main>`;
}

const PROBLEMS = {
  taken: 'That Hevy account already belongs to another Crew 365 challenge.', declined: "Hevy wasn't connected.", expired: 'That sign-in ran out of time. Try again.',
  hevy: "Hevy isn't answering right now. Try again in a few minutes.",
};
const signInNote = () => {
  const p = PROBLEMS[new URLSearchParams(location.search).get('problem')];
  return p && h`<p class="card warm" role="alert">${p}</p>`;
};

// ---------- before signing in ----------

const hook = (c = { push: true, squat: true }) => h`<h1><span class="huge">365</span><span class="hook">days of ${c.push && c.squat && c.mode ? 'push-ups and squats' : c.push && c.squat ? 'push-ups, squats or both' : c.push ? 'push-ups' : 'squats'}. Every single day.</span></h1>
  ${squares('strip', 'o', '365 dots, one for each day. Day 1 is lit.')}
  <div class="moves">${MOVES.filter(([key]) => c[key]).map(([key, name]) => h`<div class="move">${figure(key, true)}<b>${name}</b></div>`)}</div>`;

function welcome() {
  return h`${bar('Crew 365')}<main class="pad">${signInNote()}${hook()}
    <p>Activate one or both, and change them whenever you like. Bring friends who'll notice when you skip.</p>
    <div class="stack end"><a class="btn" href="/setup" data-go>Take on the 365</a>
    <p class="mut small mid">All you need is a name. <a href="/privacy.html">Privacy</a></p></div></main>`;
}

/** Where a Home Screen icon or a link for another phone lands. Nobody has to do anything here, unless someone else is signed in. */
let token = '';
async function signIn() {
  if (location.hash.length > 1) { token = location.hash.slice(1); history.replaceState(null, '', '/in'); }
  if (!token) return move('/');
  try { await api('enter', { token }); } catch (e) {
    if (!e.status || e.status >= 500) throw e; // "Try again" uses the same token
    if (e.status === 409) return h`${bar('Crew 365')}<main class="pad"><form id="enter" class="stack"><h1>Switch to the 365 in this link?</h1>
      <p>This browser is signed in as <strong>${state?.me.name || 'someone else'}</strong>.${state?.me.hasLink ? '' : " You won't be able to get back to that 365 unless you get a link in Settings first."}</p>
      <button class="btn">Switch</button><a class="btn soft" href="/group" data-go>Stay as ${state?.me.name || 'I am'}</a></form></main>`;
    token = '';
    await move('/');
    if (!state) say(e.message);
    return;
  }
  token = '';
  await load();
  await move('/group');
}

const howMany = g => (g.mode === 'climb' ? `50${g.push && g.squat ? ' of each' : ''} on day 1, then one more every day.` : `${g.perDay}${g.push && g.squat ? ' of each' : ''} a day.`);

async function invited(code) {
  if (state?.group?.code === code) return move('/group'); // their own group
  let g;
  try { g = await api(`invite/${code}`); } catch (e) {
    return h`${bar('Crew 365')}<main class="pad"><h1>This invite isn't working</h1><p>${e.message}</p><a class="btn" href="/">Start your own group</a></main>`;
  }
  const inside = state?.group && !state.group.solo;
  return h`${bar('Crew 365')}<main class="pad">${signInNote()}
    <div><p><strong>${g.host ? `${g.host} invited you to ${g.name}` : `You're invited to ${g.name}`}</strong></p><p class="mut small">${plural(g.size, 'person').replace('persons', 'people')} in so far</p></div>${hook(g)}
    <p>${howMany(g)} ${g.start > localToday() ? `Day 1 is ${pretty(g.start)}.` : 'The group has started. Your day 1 is today.'} <strong>${LEVELS[g.level][0]} level:</strong> ${LEVELS[g.level][1]}</p>
    <div class="stack end">${inside ? h`<p class="card">You're already in ${state.group.name}. Leave it in Settings before joining another group.</p><a class="btn" href="/group" data-go>Go to my group</a>`
      : g.full ? h`<p class="card">This group is full. Groups hold 12 people.</p>`
      : h`<a class="btn" href="/setup?invite=${code}" data-go>Take on the 365</a>`}
    <p class="mut small mid">All you need is a name. <a href="/privacy.html">Privacy</a></p></div></main>`;
}

// ---------- choosing a challenge ----------

const form = { me: null, push: true, squat: true, level: 'easy', mode: 'climb', perDay: 50, share: false, name: '', start: localToday() };

async function setup() {
  const code = new URLSearchParams(location.search).get('invite');
  if (state?.group && !state.group.solo) return move('/group');
  let g = null;
  if (code) try { g = await api(`invite/${code}`); } catch (e) { say(e.message); }
  const old = state?.challenge;
  const where = g ? g.name : form.name.trim() || 'my group';
  const c = g ?? old ?? form;
  const climb = c.mode === 'climb';
  const total = climb ? 84680 : c.perDay * 365;
  return h`${bar('Your 365 days', h`<a class="icon" href="${code ? `/join/${code}` : '/'}" aria-label="Back">${icon(I.back)}</a>`)}
  <main class="pad"><form id="setup" class="stack grow" novalidate>
    ${!old && h`<label class="field"><strong>Your name</strong><input name="me" maxlength="24" autocomplete="nickname" value="${form.me ?? state?.me.name ?? ''}" placeholder="What your crew calls you"></label>`}
    ${!g && h`<label class="field"><strong>Name your group</strong><input name="name" maxlength="24" autocomplete="off" value="${form.name}" placeholder="Morning Crew"></label>`}
    ${old ? h`<p class="card">You carry on from day ${Math.max(1, old.day)}${g ? `, and do what ${g.name} does from today` : ''}: ${both(c, climb ? 49 + Math.min(365, Math.max(1, old.day)) : c.perDay)} a day.</p>` : h`
    ${g ? h`<h2>What ${g.name} does</h2>` : h`<div><h2>Activate your exercises</h2><p class="mut small">Pick one or both.</p></div>
    ${activate(c)}
    <h2>How many a day</h2>${amounts(c)}`}
    ${!g && h`<label class="field"><strong>Day 1</strong><input type="date" name="start" min="${localToday()}" max="2099-12-31" value="${form.start}"></label>`}
    <div class="card"><strong>${both(c, number(total))}</strong><p class="mut small">in 365 days${climb ? '. Day 1 is 50, day 365 is 414.' : `, at ${c.perDay}${c.push && c.squat ? ' of each' : ''} a day.`}${g ? (g.start > localToday() ? ` You start ${pretty(g.start)}.` : ' You start today.') : ''}</p></div>`}
    ${g ? h`<p class="small"><strong>${LEVELS[g.level][0]} level:</strong> ${LEVELS[g.level][1]}</p>` : h`<div><h2>Difficulty</h2><p class="mut small">What happens when a day is missed.</p></div>${levels(form.level, false)}`}
    <label class="agree"><input type="checkbox" name="share" ${raw(form.share ? 'checked' : '')}>${box}<span><strong>Share my challenge with ${where}</strong><br>They see my name, daily reps and missed days. I can stop any time.${!g && ' My name also shows on the invite link.'}</span></label>
    <div class="stack end"><button class="btn" ${raw(form.share ? '' : 'disabled')}>${form.share ? 'Start my 365 days' : 'Tick sharing to continue'}</button>
    <p class="mut small mid">${g ? `Everyone in ${g.name} does the same. Only ${g.host ?? 'the person who started the group'} or an administrator can change it.` : "Everyone in your group does the same challenge. Only you, and any administrators you add, can change it. You'll find it under Challenge."}</p></div></form></main>`;
}

// ---------- the group ----------

// Hevy is optional, so the offer to connect it can be put away on this device. Settings always has it.
let noHevy = false;
try { noHevy = localStorage.getItem('no-hevy') === 'yes'; } catch { /* storage is off */ }

function group() {
  const { group: g, challenge: c, me } = state;
  const you = g.people.find(p => p.you);
  const due = g.people.filter(p => p.target);
  const done = due.filter(p => p.done);
  const allDone = due.length > 0 && done.length === due.length;
  const over = c.day > 365;
  const others = due.filter(p => !p.done && !p.you).map(p => p.name);
  const cols = { push: g.people.some(p => p.push !== null), squat: g.people.some(p => p.squat !== null) };
  const last = done.reduce((a, p) => (!a || p.at > a.at ? p : a), null);

  const headline = c.day < 1 ? h`<h1 class="day">${plural(1 - c.day, 'day')} to go</h1><p class="mut">Day 1 of 365 is ${pretty(c.start)}. You'll open with ${both(c, c.mode === 'climb' ? 50 : c.perDay)}.</p>`
    : over ? h`<h1 class="day">365 done.</h1><p class="mut">You finished ${plural(you.finished, 'day')} of your year.</p>`
    : allDone ? h`<h1 class="day">${c.day} down.<br>${365 - c.day} to go.</h1><p class="mut">${g.solo || due.length === 1 ? "You're done for today." : last.you ? "Everyone's done. You finished last." : `Everyone's done. ${last.name} finished at ${clock(last.at)}.`}</p>`
    : h`<div class="row between base"><h1 class="day">Day ${c.day}</h1><span class="of">of 365</span></div>`;

  // The two exercises, always in the same place: today's reps when active, a button when not.
  const canLog = you.target > 0;
  const offer = state.hevy && !me.connected && me.problem !== 'gone' && !noHevy;
  const mine = MOVES.map(([key, name]) => {
    if (!c[key]) return h`<div class="ex">${figure(key)}<div class="grow"><b class="exname">${name}</b><span class="mut small">Not active</span></div>${state.canChange && h`<button type="button" class="btn little" data-pick="${key}" aria-label="Activate ${name}">Activate</button>`}</div>`;
    const reps = you[key] ?? 0, target = you.target || c.target || (c.mode === 'climb' ? 50 : c.perDay), full = reps >= target;
    const inside = h`${figure(key)}<div class="grow"><b class="exname bl">${name}</b><span class="reps">${reps}<small> / ${target} reps</small></span></div>`;
    const mark = canLog ? h`<button type="button" class="tickbox" role="checkbox" aria-checked="${String(full)}" data-check="${key}" aria-label="${name} done for today"><span class="tick${full ? '' : ' off'}">${icon(I.check, 20, 3)}</span></button>`
      : h`<span class="tick off">${icon(I.check, 20, 3)}</span>`;
    const label = `${name}: ${reps} of ${target} today`;
    return h`<div class="ex${full ? ' full' : ''}">${canLog ? h`<a class="exin" href="/log" data-go aria-label="${label}. Log reps">${inside}</a>` : h`<div class="exin" role="img" aria-label="${label}">${inside}</div>`}${mark}</div>`;
  });

  const row = p => {
    const cell = v => h`<div class="n">${v === null || !p.target ? h`<span class="mut">–</span>` : p.done ? v : `${v}/${p.target}`}</div>`;
    const note = !p.target ? (p.day < 1 ? `Starts in ${plural(1 - p.day, 'day')}` : 'Year finished') : p.done ? clock(p.at) : (p.push || p.squat) ? 'Started' : 'Not started';
    return h`<li class="tr${p.done ? ' done' : ''}${cols.push && cols.squat ? '' : ' two'}">
      <div class="who">${face(p)}<div><div class="name">${p.you ? 'You' : p.name}</div><div class="tiny ${p.done || p.push || p.squat || !p.target ? 'mut' : 'or'}">${note}</div></div></div>
      ${cols.push && cell(p.push)}${cols.squat && cell(p.squat)}
      ${p.done ? h`<div class="tick" role="img" aria-label="Done">${icon(I.check, 18, 3)}</div>`
        : p.you || !p.target ? h`<div></div>`
        : p.nudged ? h`<strong class="gr small mid">Nudged</strong>`
        : p.canNudge ? h`<button class="btn soft little" data-nudge="${p.id}" aria-label="Nudge ${p.name}">Nudge</button>` : h`<span class="mut tiny mid">Nudges off</span>`}</li>`;
  };
  const order = [...g.people.filter(p => p.you && !p.done), ...g.people.filter(p => !p.done && !p.you && p.target), ...done, ...g.people.filter(p => !p.target && !(p.you && !p.done))];

  return h`${bar(g.name, '', g.code && h`<button class="pill" data-act="invite">Invite</button>`)}
  <main>
    <div class="stack pad">
      ${me.problem === 'gone' && h`<div class="card warm stack"><p><strong>Hevy is disconnected.</strong> Reps you logged here still count. Connect again to keep saving copies in Hevy.</p><div class="row"><a class="btn" href="/auth/start">Connect Hevy</a><button class="btn soft" data-act="seen">Not now</button></div></div>`}
      ${me.connected && state.waiting && h`<p class="card">Some reps haven't reached Hevy yet. They count here, and we'll keep trying.</p>`}
      ${!g.solo && !me.share && h`<p class="card">You're hidden from ${g.name}. Turn on sharing in Settings to take part again.</p>`}
      <section class="card stack">${headline}
        ${c.day >= 1 && h`<progress max="365" value="${Math.min(365, c.day)}" aria-label="Day ${Math.min(365, c.day)} of 365"></progress>
        ${stats([[state.level === 'easy' ? 'Days finished' : state.level === 'hard' && !g.solo && me.share ? 'Group streak' : 'Streak', plural(g.score, 'day')], ['Missed', plural([...g.days].filter(d => d === 'm').length, 'day')],
          ['Difficulty', h`<a href="/challenge" data-go aria-label="${LEVELS[state.level][0]}. See all levels">${LEVELS[state.level][0]}</a>`]])}`}</section>
      ${g.waiting.length > 0 && h`<p class="card warm"><strong>Yesterday is still open for ${list(g.waiting)}.</strong> Log it today, ${{ easy: 'or it counts as missed for now', medium: 'to keep that streak', hard: "or the group's streak starts again" }[state.level]}.</p>`}
      ${state.yesterday && h`<a class="btn soft" href="/log?yesterday" data-go>Log yesterday's reps</a>`}
      ${!you.done && you.target > 0 && state.nudgedBy.length > 0 && h`<p class="card warm"><strong>${list(state.nudgedBy)} nudged you.</strong></p>`}
      ${!you.done && you.target > 0 && state.level === 'hard' && due.length > 1 && h`<p>The group's streak is waiting on ${others.length ? list(['you', ...others]) : 'you'}.</p>`}
      ${!over && h`<section class="card flush"><h2 class="cardtitle">Your reps today</h2>${mine}
        ${canLog && h`<div class="row inset last"><a class="btn${you.done ? ' soft' : ''}" href="/log" data-go>${you.done ? 'Log more reps' : 'Log reps'}</a>${me.connected && h`<a class="btn soft" href="${hevyLink()}">Open Hevy</a>`}${offer && h`<a class="btn soft" href="/auth/start">Connect Hevy</a>`}</div>`}
        ${canLog && offer && h`<div class="inset ending small row between"><p class="mut grow">Do you use Hevy? Connect it to save your reps on your profile there too. It's optional.</p><button class="btn soft little" data-act="nohevy">Hide</button></div>`}
        ${canLog && me.connected && h`<div class="inset ending small stack"><p><strong>${you.done && state.copy === 'there' ? "Today's reps are on your Hevy profile" : you.done && state.copy ? "Today's reps are on their way to your Hevy profile" : 'Where to find your reps in Hevy'}</strong><br><span class="mut">Open Hevy and tap Profile. Reps you log here are in a workout called Day ${c.day} of 365. Hevy doesn't show them in its home feed.</span></p>
          ${!you.done && h`<p class="mut">Want them in the home feed too? Save them as a workout in Hevy first, then tick them off here. They won't be added twice.</p>`}</div>`}
        ${you.done && h`<p class="inset ending small mut">Done for today. The group counts up to ${you.target} a day.${c.day < 365 ? ` Tomorrow: ${both(c, c.tomorrow)}.` : ''}</p>`}</section>`}
      <section class="card flush">
    <div class="row between cardtitle"><h2>${g.solo ? 'Today' : 'Crew'}</h2>${due.length > 1 && h`<span class="mut small">${done.length} of ${due.length} done today</span>`}</div>
    ${cols.push || cols.squat ? h`<div class="tr head${cols.push && cols.squat ? '' : ' two'}" >
      <div>Name</div>${cols.push && h`<div class="mid">Push-ups</div>`}${cols.squat && h`<div class="mid">Squats</div>`}<div></div></div>` : ''}
    <ul class="table">${order.map(row)}</ul></section>
    ${g.solo ? h`<a class="btn" href="/setup">Start a group</a>`
      : g.people.length === 1 && me.share && h`<div class="card stack"><p>It's just you so far. This works best with people who'll notice when you skip.</p><button class="btn" data-act="invite">Invite your friends</button></div>`}
    </div></main>${nav('/group')}`;
}

function year() {
  const { group: g } = state;
  const easy = state.level === 'easy';
  const people = [...g.people].sort((a, b) => (easy ? 0 : b.streak - a.streak) || b.finished - a.finished);
  const full = [...g.days].filter(d => d === 'd').length;
  return h`${bar(g.solo ? 'My 365' : 'Our 365')}<main class="pad">
    <section class="card stack"><div class="row between base"><h1>${g.day < 1 ? `Starts ${pretty(g.start)}` : g.day > 365 ? '365 days done' : `Day ${g.day} of 365`}</h1></div>
    ${g.day >= 1 && h`<p class="mut">Started ${pretty(g.start)}${state.challenge.start !== g.start ? h`<br>Your day 1: ${pretty(state.challenge.start)}` : ''}</p>`}
    ${g.day >= 1 && stats([[g.solo ? 'Finished' : 'Everyone finished', plural(full, 'day')], ['Missed', plural([...g.days].filter(d => d === 'm').length, 'day')], ['To go', plural(Math.max(0, 365 - g.day), 'day')]])}
    ${squares('year', g.days, `Year map: ${plural(full, 'full day')}, ${plural([...g.days].filter(d => d === 'm').length, 'missed day')}`)}
    <div class="key"><span><i class="d"></i>${g.solo ? 'Finished' : 'Everyone finished'}</span><span><i class="m"></i>${g.solo ? 'Missed' : 'Someone missed'}</span><span><i class="o"></i>Still open</span></div></section>
    ${g.misses.length > 0 && h`<div class="card warm small">${g.misses.map(m => h`<div><strong>Day ${m.day}:</strong> ${g.solo ? 'missed' : `${list(m.names)} missed`}</div>`)}</div>`}
    ${state.fill.length > 0 && h`<section class="card flush"><h2 class="cardtitle">Days you can still fill in</h2>${state.fill.slice(0, 5).map(d => h`<div class="row between entry"><span>Day ${d.day}</span><a class="btn soft little" href="/log?day=${d.day}" data-go aria-label="Log day ${d.day}">Log it</a></div>`)}</section>`}
    <section class="card flush"><h2 class="cardtitle">${easy ? 'Days finished' : 'Days in a row'}</h2><ul class="people">${people.map(p => h`<li>${face(p)}<span class="name grow">${p.you ? 'You' : p.name}</span><span class="mut small">${[!easy && `${p.finished} finished`, p.missed && `${p.missed} missed`].filter(Boolean).join(', ')}</span><strong>${easy ? p.finished : p.streak}</strong></li>`)}</ul></section>
  </main>${nav('/year')}`;
}

let asking = '';
let naming = null;
let calling = null;
function settings() {
  const { me, group: g } = state;
  const row = (key, title, note, on = me[key]) => h`<button class="set" role="switch" aria-checked="${String(on)}" data-set="${key}"><span class="grow"><b>${title}</b><span class="mut">${note}</span></span><span class="sw"><i></i></span></button>`;
  const sure = (key, text, yes) => asking === key && h`<div class="card stack"><p class="small">${text}</p><div class="row"><button class="btn" data-ask="">Keep going</button><button class="btn white" data-act="${key}">${yes}</button></div></div>`;
  const link = h`<button class="btn soft" data-act="link">${me.hasLink ? 'Get a new link' : 'Get a link'}</button>`;
  return h`${bar('Settings')}<main class="pad">${signInNote()}
    ${g && !g.solo && h`<section><h2 class="label">${g.name}</h2><div class="card flush">
      ${state.isStarter || state.isAdmin ? h`<form id="rename" class="rename"><label class="field grow">Group name<input name="groupName" maxlength="24" autocomplete="off" value="${naming ?? g.name}"></label><button class="btn">Save</button></form>`
        : h`<p class="mut small inset first">Only ${anyOf(runners())} can change the group's name.</p>`}
      ${row('share', 'Share my daily reps', me.share ? 'The group sees your reps and missed days.' : "You're hidden, you can't see the group, and your days don't count for it.")}${row('nudges', 'Allow nudges', 'Your crew can remind you when you have reps left.')}</div></section>`}
    ${g && !g.solo && state.isStarter && me.share && h`<section><h2 class="label">Administrators</h2><div class="card flush"><p class="mut small inset first">They can change the challenge and the group's name, like you. Only you can add or remove them.</p>
      ${g.people.length > 1 ? g.people.filter(p => !p.you).map(p => h`<button class="set" role="switch" aria-checked="${String(p.admin)}" data-admin="${p.id}">${face(p)}<span class="grow"><b>${p.name}</b><span class="mut">${p.admin ? 'Administrator' : 'Member'}</span></span><span class="sw"><i></i></span></button>`)
        : h`<p class="inset ending small">Nobody else has joined yet.</p>`}</div></section>`}
    <section><h2 class="label">For me</h2><div class="card flush"><form id="myname" class="rename"><label class="field grow">My name<input name="myName" maxlength="24" autocomplete="off" value="${calling ?? me.name}"></label><button class="btn">Save</button></form>${row('remind', 'Remind me at 8:00 PM', "Only if I'm not finished. Needs notifications.")}</div></section>
    ${state.pushKey && h`<div class="stack">${notifyState() === 'on' ? h`<p class="mut small">Notifications are on for this phone.</p>` : notifyState() === 'install' ? h`<p class="card small">For notifications on iPhone, tap Share, then <strong>Add to Home Screen</strong>, and open Crew 365 from there.</p>` : notifyState() === 'blocked' ? h`<p class="card small">Notifications are blocked. Allow them for this site in your browser's settings.</p>` : notifyState() === 'ask' ? h`<button class="btn soft" data-act="notify">Turn on notifications</button>` : h`<p class="mut small">This browser can't show notifications.</p>`}</div>`}
    ${state.hevy && h`<section><h2 class="label">Hevy (optional)</h2>${me.connected ? h`<div class="card flush"><p class="inset first">Connected. Reps you log here are saved as a workout on your Hevy profile, called Day 1 of 365, Day 2 of 365 and so on. Hevy doesn't show them in its home feed. Nothing you do in Hevy ticks off your day here: only you do that.</p>${row('picture', 'Add a picture to my workout', 'Shows your 365 dots when you finish the day. Your Hevy followers may see it.')}</div>
      <div class="stack after">${sure('disconnect', 'Disconnect Hevy? Reps you logged here stay, and new ones are no longer copied to Hevy.', 'Disconnect') || h`<button class="btn soft" data-ask="disconnect">Disconnect Hevy</button>`}</div>`
      : h`<div class="card stack"><p>${me.hadHevy ? 'Hevy is disconnected. Connect again to keep saving copies of your reps on your Hevy profile.' : 'Do you use Hevy? Connect it to save a copy of your reps as a workout on your Hevy profile. Hevy leaves them out of its home feed. Crew 365 works the same without it.'}</p><a class="btn soft" href="/auth/start">Connect Hevy</a></div>`}</section>`}
    <section><h2 class="label">Use another phone (optional)</h2><div class="card stack"><p>You stay signed in on this one. To open your 365 on another phone too, send yourself a link and tap it there. Anyone who has it can sign in as you, so don't share it.${me.hasLink ? ' A new link replaces the old one.' : ''}</p>${link}</div></section>
    <div class="stack end"><p class="mut small"><a href="/privacy.html">Privacy</a></p>
    ${me.hasLink ? h`<button class="btn soft" data-act="signout">Sign out</button>`
      : sure('signout', "Sign out? You won't be able to get back to your 365 unless you get a link above first.", 'Sign out') || h`<button class="btn soft" data-ask="signout">Sign out</button>`}
    ${g && !g.solo && (sure('leave', `Leave ${g.name}? Your record is removed from the group. Your own challenge carries on.`, 'Leave') || h`<button class="btn red" data-ask="leave">Leave the group</button>`)}
    ${sure('erase', `End your 365 days? This deletes your challenge and everything Crew 365 knows about you. ${me.connected ? 'Your workouts stay in Hevy. ' : ''}It cannot be undone.`, 'End it') || h`<button class="btn red" data-ask="erase">End my challenge and delete my data</button>`}</div>
  </main>${g ? nav('/settings') : ''}`;
}

// ---------- notifications ----------

let subscribed = false;
function notifyState() {
  const iphone = /iPhone|iPad/.test(navigator.userAgent);
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return iphone ? 'install' : 'no';
  if (Notification.permission === 'denied') return 'blocked';
  return Notification.permission === 'granted' && subscribed ? 'on' : 'ask';
}
async function notify() {
  if (await Notification.requestPermission() !== 'granted') return;
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(state.pushKey.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api('alerts', { endpoint: sub.endpoint });
  subscribed = true;
}
if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistration().then(r => r?.pushManager?.getSubscription()).then(s => { subscribed = !!s; }).catch(() => {});

// ---------- moving around ----------

let state = null;
let drawn = '';

async function load() {
  try { state = await api(`state?tz=${encodeURIComponent(tz)}`); } catch (e) {
    if (e.status !== 401) throw e;
    state = null;
    return;
  }
  // Added to a Home Screen from here on, the app opens signed in there too.
  const link = document.querySelector('link[rel=manifest]');
  if (!link.crossOrigin) { link.crossOrigin = 'use-credentials'; link.href = '/api/app.webmanifest'; }
}

async function draw() {
  const path = location.pathname;
  const join = /^\/join\/([\w-]+)$/.exec(path);
  let page;
  if (join) page = await invited(join[1]);
  else if (path === '/in') page = await signIn();
  else if (path === '/setup') page = await setup();
  else if (!state) page = path === '/' ? welcome() : move('/');
  else if (path === '/settings') page = settings();
  else if (!state.group) page = path === '/' ? welcome() : move('/setup');
  else if (path === '/log') page = logging();
  else if (path === '/challenge') page = challenge();
  else if (path === '/year') page = year();
  else if (path === '/group') page = group();
  else page = move('/group');
  page = await page;
  if (!page) return; // move() has already drawn another page
  if (page.raw === drawn) return;
  const KEYS = ['check', 'day', 'rep', 'pick', 'mode', 'level', 'step', 'set', 'admin'];
  const keep = document.activeElement?.closest(`[name],${KEYS.map(k => `[data-${k}]`)}`);
  const key = keep && KEYS.find(k => k in keep.dataset);
  const by = keep?.dataset.by ? `[data-by="${keep.dataset.by}"]` : '';
  const mark = keep && (key ? `[data-${key}="${keep.dataset[key]}"]${by}` : `[name="${keep.name}"]`);
  drawn = page.raw;
  $app.innerHTML = drawn;
  document.title = `${$app.querySelector('.bar span')?.textContent ?? 'Crew 365'}${path === '/' || join ? '' : ' · Crew 365'}`;
  if (mark) $app.querySelector(mark)?.focus();
}

async function move(to) {
  history.pushState(null, '', to);
  asking = '';
  naming = calling = null;
  log = null;
  $say.textContent = '';
  await draw();
  scrollTo(0, 0);
}

async function refresh() {
  if (pending) return;
  try { await load(); await draw(); } catch (e) {
    if (drawn) say(e.message);
    else $app.innerHTML = h`<main class="pad"><h1>Can't load right now</h1><p>${e.message}</p><button class="btn" data-act="reload">Try again</button></main>`.raw;
  }
}

const ACTS = {
  async invite() {
    const url = `${location.origin}/join/${state.group.code}`;
    const text = `I'm doing 365 days of ${[state.challenge.push && 'push-ups', state.challenge.squat && 'squats'].filter(Boolean).join(' and ')}. Join ${state.group.name}:`;
    if (navigator.share) { try { await navigator.share({ text, url }); } catch { /* they closed the share sheet */ } return; }
    try { await navigator.clipboard.writeText(`${text} ${url}`); say('Invite copied. Send it to your friends.'); } catch { say(url); }
  },
  async link() {
    const { url } = await api('link', {});
    state.me.hasLink = true;
    // Only the phone's own share sheet or clipboard ever holds it.
    if (navigator.share && /iPhone|iPad|Android/.test(navigator.userAgent)) { try { await navigator.share({ title: 'Open my Crew 365', url }); return; } catch { /* they closed the share sheet */ } }
    try { await navigator.clipboard.writeText(url); say('Link copied. Open it on your other phone.'); } catch { say(url); }
  },
  async disconnect() { await api('disconnect', {}); asking = ''; await load(); },
  async nohevy() {
    noHevy = true;
    try { localStorage.setItem('no-hevy', 'yes'); } catch { /* storage is off */ }
    say('Hidden. You can connect Hevy in Settings any time.');
  },
  async seen() { await api('settings', { seen: true }); await refresh(); },
  async sync() { await api('sync', {}); await refresh(); },
  notify,
  reload: refresh,
  async signout() { await api('signout', {}); state = null; await move('/'); },
  async leave() { await api('leave', {}); asking = ''; await load(); await move('/group'); },
  async erase() { await api('erase', {}); state = null; await move('/'); say('Your challenge has ended and your data is deleted.'); },
};

let busy = false;
async function once(button, work) {
  if (busy) return;
  busy = true;
  if (button) button.disabled = true;
  try { await work(); } catch (e) { say(e.message); }
  busy = false;
  if (button?.isConnected) button.disabled = false;
}

/** Like once, but waits its turn, so ticking the second box while the first is still saving isn't lost. */
async function inTurn(button, work) {
  button.disabled = true;
  while (busy) await new Promise(r => setTimeout(r, 50));
  return once(button, work);
}

addEventListener('click', e => {
  const el = e.target.closest('[data-go],[data-act],[data-nudge],[data-set],[data-ask],[data-step],[data-pick],[data-mode],[data-level],[data-day],[data-rep],[data-unlog],[data-check],[data-admin]');
  if (!el) return;
  const d = el.dataset;
  if ('go' in d) {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    move(el.getAttribute('href'));
  } else if ('ask' in d) { asking = d.ask; draw(); }
  else if ('step' in d) change({ perDay: Math.max(5, Math.min(500, (location.pathname === '/setup' ? form : state.challenge).perDay + Number(d.by))) });
  else if (d.day) { fill(d.day); draw(); }
  else if (d.rep) {
    log[d.rep] = Math.max(0, Math.min(2000, log[d.rep] + Number(d.by)));
    $app.querySelector(`#n-${d.rep}`).value = log[d.rep];
    showTotals();
  }
  else if (d.pick) change({ [d.pick]: !(location.pathname === '/setup' ? form : state.challenge)[d.pick] });
  else if (d.mode) change({ mode: d.mode });
  else if (d.level && location.pathname === '/setup') change({ level: d.level });
  else if (d.level) once(el, async () => { await savePlan(); await api('level', { level: d.level }); await refresh(); });
  else if (d.act) once(el, async () => { await ACTS[d.act](); drawn = ''; await draw(); });
  else if (d.check) { const on = el.getAttribute('aria-checked') !== 'true'; inTurn(el, async () => {
    const name = MOVES.find(([key]) => key === d.check)[1];
    let hide = false;
    try { hide = localStorage.getItem('private') === 'yes'; } catch { /* storage is off */ }
    try {
      const { inHevy } = await api('check', { move: d.check, on, day: state.challenge.day, private: hide });
      await refresh();
      say(on ? `${name} done for today.${state.me.connected && state.group.people.find(p => p.you)?.done ? ' Look for them on your Hevy profile.' : ''}` : `${name} unticked.${inHevy ? ' Your workout in Hevy stays as it is.' : ''}`);
    } catch (err) { await refresh(); throw err; }
  }); }
  else if (d.unlog) once(el, async () => {
    await api('unlog', { id: d.unlog });
    await load();
    if (doneOn(log.day)) fill(log.day);
    await draw();
    say('Removed.');
  });
  else if (d.nudge) once(el, async () => {
    const name = state.group.people.find(p => p.id === d.nudge).name;
    await api('nudge', { to: d.nudge });
    await refresh();
    say(`${name} will see your nudge.`);
  });
  else if (d.admin) once(el, async () => {
    const { name, admin } = state.group.people.find(p => p.id === d.admin);
    try { await api('admin', { who: d.admin, on: !admin }); } finally { await refresh(); }
    say(admin ? `${name} is no longer an administrator.` : `${name} is now an administrator.`);
  });
  else if (d.set) once(el, async () => {
    const on = !state.me[d.set];
    await api('settings', { [d.set]: on });
    await refresh();
    if (d.set === 'remind' && on && notifyState() !== 'on') say('Turn on notifications too, so the reminder can reach you.');
  });
});

addEventListener('input', e => {
  const f = e.target;
  if (f.name === 'groupName') { naming = f.value; return; }
  if (f.name === 'myName') { calling = f.value; return; }
  if (f.closest?.('#log')) {
    if (f.name === 'private') { log.private = f.checked; try { localStorage.setItem('private', f.checked ? 'yes' : 'no'); } catch { /* storage is off */ } }
    else {
      log[f.name] = Math.min(2000, Number(f.value.replace(/\D/g, '')) || 0);
      showTotals();
    }
    return;
  }
  if (!f.closest?.('#setup')) return;
  form[f.name] = f.type === 'checkbox' ? f.checked : f.value;
  // Redrawing while someone types would move their cursor.
  if (f.type !== 'text' && f.type !== 'date') draw();
});
addEventListener('change', e => {
  const f = e.target;
  if (f.name === 'name' && f.closest('#setup')) draw();
  // Tidies what was typed, such as "20 reps", to the number that will be saved.
  if (f.closest('#log') && f.type !== 'checkbox') f.value = log[f.name];
});

addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.id === 'rename') {
    document.activeElement?.blur();
    return void once(e.target.querySelector('.btn'), async () => {
      await api('rename', { name: naming ?? state.group.name });
      naming = null;
      await refresh();
      say(`The group is now called ${state.group.name}.`);
    });
  }
  if (e.target.id === 'myname') {
    document.activeElement?.blur();
    return void once(e.target.querySelector('.btn'), async () => {
      await api('name', { name: calling ?? state.me.name });
      calling = null;
      await refresh();
      say(`Your crew now sees you as ${state.me.name}.`);
    });
  }
  if (e.target.id === 'enter') {
    return void once(e.target.querySelector('.btn'), async () => {
      await api('enter', { token, replace: true });
      token = '';
      await load();
      await move('/group');
      catchUp();
    });
  }
  if (e.target.id === 'log') {
    document.activeElement?.blur();
    const button = $app.querySelector('.pill');
    return void once(button, async () => {
      button.textContent = 'Saving';
      try {
        await api('log', { key: log.key, ...(typeof log.day === 'number' ? { day: log.day } : { yesterday: log.day === 'yesterday' }), push: log.push ?? 0, squat: log.squat ?? 0, private: log.private });
      } catch (err) { button.textContent = 'Save'; throw err; }
      await load();
      await move('/group');
      say(state.me.connected ? 'Saved. A copy is on its way to your Hevy profile.' : 'Saved.');
    });
  }
  once(e.target.querySelector('button.btn:not([type])'), async () => {
    const invite = new URLSearchParams(location.search).get('invite') ?? undefined;
    const me = form.me ?? state?.me.name ?? '';
    if (!state) { await api('start', { name: me, tz }); await load(); }
    await api('challenge', { ...form, me: state.challenge ? undefined : me, invite, tz });
    await load();
    await move('/group');
  });
});

addEventListener('popstate', () => { asking = ''; draw(); });
// Coming back from Hevy is a good moment to look again.
document.addEventListener('visibilitychange', () => { if (document.hidden) savePlan(); if (!document.hidden && state && !typing()) refresh().then(catchUp); });
setInterval(() => { if (!document.hidden && state?.group && !busy && location.pathname !== '/setup' && !typing()) refresh(); }, 20_000);
// Redrawing under someone's fingers would move their cursor.
function typing() { return !!document.activeElement?.matches('input:not([type=checkbox])'); }

/** Hevy only tells us about new workouts, so look for edited and deleted ones when someone opens the page. */
async function catchUp() {
  if (!state?.challenge || !state.me.connected) return;
  try { await api('sync', {}); } catch { return; }
  if (location.pathname !== '/setup' && !typing()) await refresh();
}

refresh().then(catchUp);
