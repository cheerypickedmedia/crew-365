// Runs the app on a computer: Node's own web server and SQLite instead of Cloudflare's.

import { readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { handle } from '../src/app.ts';
import type { Db, Env } from '../src/env.ts';

const root = join(import.meta.dirname, '..');

export function openDb(file = ':memory:'): Db {
  const db = new DatabaseSync(file);
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'users'").get()) {
    for (const f of readdirSync(join(root, 'migrations')).sort()) db.exec(readFileSync(join(root, 'migrations', f), 'utf8'));
  }
  return {
    all: async (sql, ...args) => db.prepare(sql).all(...args) as any[],
    run: async (sql, ...args) => Number(db.prepare(sql).run(...args).changes),
  };
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};

/** Turns a web-standard handler into a Node server. */
export function listen(port: number, answer: (req: Request) => Promise<Response>): Promise<Server> {
  const server = createServer(async (q, r) => {
    try {
      const chunks: Buffer[] = [];
      for await (const c of q) chunks.push(c as Buffer);
      const headers = new Headers();
      for (const [k, v] of Object.entries(q.headers)) if (v) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
      const res = await answer(new Request(`http://localhost:${port}${q.url}`, {
        method: q.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined,
      }));
      r.statusCode = res.status;
      res.headers.forEach((v, k) => { if (k !== 'set-cookie') r.setHeader(k, v); });
      const cookies = res.headers.getSetCookie();
      if (cookies.length) r.setHeader('set-cookie', cookies);
      r.end(Buffer.from(await res.arrayBuffer()));
    } catch (e) { console.error(e); r.statusCode = 500; r.end(); }
  });
  return new Promise((ok, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', () => ok(server)); });
}

/** The _headers file is what Cloudflare reads, so the same rules apply here. */
const pageHeaders = () => Object.fromEntries(readFileSync(join(root, 'public/_headers'), 'utf8').split('\n')
  .filter(l => /^\s+\S+:/.test(l)).map(l => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]));

export const serveApp = (port: number, env: Env) => listen(port, async req => {
  const path = new URL(req.url).pathname;
  if (/^\/(api|auth)\/|^\/hevy-webhook$/.test(path)) return handle(req, env);
  const file = normalize(path).replace(/^(\.\.[/\\])+/, '');
  const read = async (f: string) => new Response(await readFile(join(root, 'public', f)), { headers: { ...pageHeaders(), 'Content-Type': TYPES[extname(f)] ?? 'application/octet-stream' } });
  if (extname(file)) return read(file).catch(() => new Response('Not found', { status: 404 }));
  return read('index.html');
});
