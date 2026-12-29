// A stand-in for Hevy, for the demo and the tests. It follows the public docs at developers.hevy.com:
// single-use codes and refresh tokens, one-hour access tokens, signed webhooks and strict request bodies.

import { createHmac, randomUUID } from 'node:crypto';

type Set = { index: number; type: string; reps: number | null };
type Exercise = { index: number; title: string; exercise_template_id: string; sets: Set[] };
export type FakeWorkout = { id: string; title: string; start_time: string; end_time: string; created_at: string; updated_at: string; exercises: Exercise[]; media: object[]; description?: string; is_private?: boolean };
type FakeRoutine = { id: string; title: string; notes: string | null; exercises: Exercise[] };
export type Account = { id: string; username: string; workouts: FakeWorkout[]; deleted: { id: string; at: string }[]; routines: FakeRoutine[] };

const TEMPLATES = [
  { id: 'AAAA0001', title: 'Bench Press (Barbell)' }, { id: 'AAAA0002', title: 'Push Up' }, { id: 'AAAA0003', title: 'Squat (Barbell)' },
  { id: 'AAAA0004', title: 'Squat (Bodyweight)' }, { id: 'AAAA0005', title: 'Triceps Pushdown' },
].map(t => ({ ...t, type: 'reps_only', is_custom: false }));

export class FakeHevy {
  accounts = new Map<string, Account>();
  codes = new Map<string, { user: string; at: number }>();
  access = new Map<string, { user: string; until: number }>();
  refresh = new Map<string, string>();
  webhookUrl = '';
  /** Every accepted or refused call, for tests. */
  log: string[] = [];
  down = false;
  now: () => number;
  id: string;
  secret: string;
  redirect: string;
  origin: string;

  constructor(o: { now?: () => number; id: string; secret: string; redirect: string; origin?: string }) {
    this.now = o.now ?? (() => Date.now()); this.id = o.id; this.secret = o.secret; this.redirect = o.redirect; this.origin = o.origin ?? 'https://hevy.com';
  }

  add(username: string): Account {
    const a: Account = { id: randomUUID(), username, workouts: [], deleted: [], routines: [] };
    this.accounts.set(a.id, a);
    return a;
  }
  iso = (ms = this.now()) => new Date(ms).toISOString();
  code(user: string) { const c = randomUUID(); this.codes.set(c, { user, at: this.now() }); return c; }
  /** What "Apps and AI plugins → disconnect" does. */
  revoke(user: string) {
    for (const [k, v] of this.access) if (v.user === user) this.access.delete(k);
    for (const [k, v] of this.refresh) if (v === user) this.refresh.delete(k);
  }
  make(reps: Record<string, number[]>, start: number, created = this.now()): FakeWorkout {
    return {
      id: randomUUID(), title: 'Workout', start_time: this.iso(start), end_time: this.iso(start + 15 * 60_000),
      created_at: this.iso(created), updated_at: this.iso(created), media: [],
      exercises: Object.entries(reps).map(([title, sets], index) => ({
        index, title, exercise_template_id: TEMPLATES.find(t => t.title === title)?.id ?? 'custom', sets: sets.map((r, i) => ({ index: i, type: 'normal', reps: r })),
      })),
    };
  }
  /** Saves a workout and calls the webhook, as the app does. */
  async save(a: Account, w: FakeWorkout) {
    a.workouts.push(w);
    if (!this.webhookUrl) return null;
    const body = JSON.stringify({ type: 'workout.created', workoutId: w.id, userId: a.id });
    return fetch(this.webhookUrl, { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'Hevy-Signature': this.sign(body) } });
  }
  sign = (body: string) => `sha256=${createHmac('sha256', this.secret).update(body).digest('hex')}`;

  private tokens(user: string) {
    const access_token = randomUUID(), refresh_token = randomUUID();
    this.access.set(access_token, { user, until: this.now() + 3_600_000 });
    this.refresh.set(refresh_token, user);
    return { access_token, refresh_token, token_type: 'Bearer', expires_in: 3600 };
  }

  handle = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const say = (status: number, data?: object) => { this.log.push(`${req.method} ${url.pathname} ${status}`); return data ? Response.json(data, { status }) : new Response(null, { status }); };
    if (this.down) return say(503);
    if (url.pathname === '/api/token') {
      const f = new URLSearchParams(await req.text());
      if (f.get('client_id') !== this.id || f.get('client_secret') !== this.secret) return say(401, { error: 'invalid_client' });
      if (f.get('grant_type') === 'authorization_code') {
        const c = this.codes.get(f.get('code') ?? '');
        this.codes.delete(f.get('code') ?? '');
        if (!c || this.now() - c.at > 600_000) return say(400, { error: 'invalid_grant' });
        return say(200, { ...this.tokens(c.user), user_id: c.user, username: this.accounts.get(c.user)!.username, profile_pic: null });
      }
      const user = this.refresh.get(f.get('refresh_token') ?? '');
      this.refresh.delete(f.get('refresh_token') ?? '');
      return user ? say(200, this.tokens(user)) : say(400, { error: 'invalid_grant' });
    }
    if (!url.pathname.startsWith('/v1/')) return this.pages(req, url);

    const t = this.access.get((req.headers.get('authorization') ?? '').replace('Bearer ', ''));
    if (!t || t.until < this.now()) return say(401, { error: 'Unauthorized' });
    const a = this.accounts.get(t.user)!;
    const path = url.pathname.slice(3);
    const page = Number(url.searchParams.get('page') ?? 1);
    if (path === '/exercise_templates') return say(200, { page, page_count: 1, exercise_templates: TEMPLATES });
    if (path === '/workouts/events') {
      const size = Number(url.searchParams.get('pageSize') ?? 10);
      if (size > 10) return say(400, { error: 'Invalid page size' });
      const since = url.searchParams.get('since') ?? '';
      const all = [
        ...a.workouts.map(w => ({ at: w.updated_at, e: { type: 'updated', workout: w } as object })),
        ...a.deleted.map(d => ({ at: d.at, e: { type: 'deleted', id: d.id, deleted_at: d.at } as object })),
      ].filter(x => x.at >= since).sort((x, y) => (x.at < y.at ? 1 : -1));
      return say(200, { page, page_count: Math.ceil(all.length / size), events: all.slice((page - 1) * size, page * size).map(x => x.e) });
    }
    if (path === '/workouts' && req.method === 'POST') {
      const w: any = (await req.json().catch(() => ({}))).workout;
      const time = (v: unknown) => typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v) && !Number.isNaN(Date.parse(v));
      const known = ['title', 'description', 'start_time', 'end_time', 'is_private', 'exercises'];
      const ok = w && typeof w.title === 'string' && w.title && time(w.start_time) && time(w.end_time) && w.start_time <= w.end_time && Object.keys(w).every(k => known.includes(k))
        && Array.isArray(w.exercises) && w.exercises.length && w.exercises.every((e: any) => TEMPLATES.some(x => x.id === e.exercise_template_id) && e.sets?.length && e.sets.every((s: any) => s.type === 'normal' && Number.isInteger(s.reps) && s.reps > 0));
      if (!ok) return say(400, { error: 'Invalid request body' });
      const made: FakeWorkout = {
        ...w, id: randomUUID(), created_at: this.iso(), updated_at: this.iso(), media: [],
        exercises: w.exercises.map((e: any, index: number) => ({ index, title: TEMPLATES.find(x => x.id === e.exercise_template_id)!.title, ...e, sets: e.sets.map((s: any, i: number) => ({ index: i, ...s })) })),
      };
      await this.save(a, made);
      return say(201, { workout: [made] });
    }
    const image = /^\/workouts\/([^/]+)\/images$/.exec(path);
    if (image && req.method === 'POST') {
      const w = a.workouts.find(x => x.id === image[1]);
      const data = new Uint8Array(await req.arrayBuffer());
      if (!w) return say(404);
      if (req.headers.get('content-type') !== 'image/png' || data[1] !== 0x50 || w.media.length >= 3) return say(400);
      w.media.push({ type: 'image', url: `data:image/png;base64,${Buffer.from(data).toString('base64')}` });
      return say(201, w);
    }
    const one = /^\/workouts\/([^/]+)$/.exec(path);
    if (one && req.method === 'GET') { const w = a.workouts.find(x => x.id === one[1]); return w ? say(200, w) : say(404); }
    return say(404);
  };

  // ---------- pages for trying it by hand ----------

  private async pages(req: Request, url: URL): Promise<Response> {
    const esc = (s: unknown) => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
    const html = (title: string, body: string) => new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<style>body{font:16px/1.5 system-ui;max-width:420px;margin:0 auto;padding:16px;color:#191a1b}h1{font-size:22px;line-height:1.25;margin:12px 0}.tag{background:#fdf0e4;color:#8a3d08;padding:8px 12px;border-radius:10px;font-size:14px}.n{background:#f3f4f7;border-radius:12px;padding:12px 14px;white-space:pre-line}h2{font-size:17px;color:#1a6fd4;margin:18px 0 6px}label.s{display:grid;grid-template-columns:50px 1fr 30px;align-items:center;min-height:46px;padding:0 8px;border-bottom:1px solid #e6e8ec}label.s:has(:checked){background:#e6f6e1}input[type=checkbox]{width:22px;height:22px}button,.b{display:block;box-sizing:border-box;width:100%;min-height:48px;margin:10px 0;border:0;border-radius:10px;background:#1a6fd4;color:#fff;font:600 16px/48px system-ui;text-align:center;text-decoration:none;cursor:pointer}.g{background:#f3f4f7;color:#191a1b}img{width:100%;border-radius:12px;border:1px solid #e6e8ec}</style>
<p class="tag">Stand-in for Hevy, for testing only</p>${body}</html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    if (url.pathname === '/oauth/authorize') {
      if (url.searchParams.get('client_id') !== this.id || url.searchParams.get('redirect_uri') !== this.redirect) return html('Error', '<h1>Unknown app or address</h1>');
      const back = (q: Record<string, string>) => `${this.redirect}?${new URLSearchParams({ ...q, state: url.searchParams.get('state') ?? '' })}`;
      const pick = url.searchParams.get('as');
      if (pick && this.accounts.has(pick)) return Response.redirect(back({ code: this.code(pick) }), 302);
      return html('Connect', `<h1>Connect Crew 365. Who are you?</h1>${[...this.accounts.values()].map(a => `<a class="b" href="${esc(`${url.pathname}${url.search}&as=${a.id}`)}">${esc(a.username)}</a>`).join('')}<a class="b g" href="${esc(back({ error: 'access_denied' }))}">Decline</a>`);
    }
    const a = this.accounts.get(url.searchParams.get('user') ?? '');
    if (url.pathname === '/app' && a) {
      if (req.method === 'POST') {
        const form = new URLSearchParams(await req.text());
        const reps = Object.fromEntries(TEMPLATES.map(t => [t.title, [Number(form.get(t.id)) || 0]]).filter(([, [n]]: any) => n > 0));
        if (Object.keys(reps).length) await this.save(a, this.make(reps, this.now() - 60_000));
        return new Response(null, { status: 303, headers: { Location: `/app?user=${a.id}&saved=1` } });
      }
      const last = a.workouts.at(-1);
      const pic: any = last?.media[0];
      return html('Workout', `${url.searchParams.has('saved') ? '<p><strong>Workout saved.</strong></p>' : ''}<h1>New workout</h1><form method="post">${TEMPLATES.filter(t => /push|squat/i.test(t.title)).map(t => `<label class="s" style="grid-template-columns:1fr 90px"><span>${esc(t.title)}</span><input name="${esc(t.id)}" inputmode="numeric" placeholder="Reps" style="font:inherit;width:80px"></label>`).join('')}<button>Save workout</button></form>${last ? `<h2>Latest workout</h2><p class="n"><strong>${esc(last.title)}</strong>${last.is_private ? ' (private)' : ''}\n${last.exercises.map(e => `${esc(e.title)}: ${e.sets.map(s => s.reps).join(', ')}`).join('\n')}${last.description ? `\n${esc(last.description)}` : ''}</p>` : ''}${pic ? `<h2>Picture on your last workout</h2><img alt="Picture added to the workout" src="${pic.url}">` : ''}<a class="b g" href="${esc(new URL(this.redirect).origin)}/group">Back to Crew 365</a>`);
    }
    return new Response('Not found', { status: 404 });
  }
}
