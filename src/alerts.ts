// Phone notifications. They are sent empty: the phone then asks this app what to say, so no message passes through Apple or Google.

import { b64url, type Env } from './env.ts';

const HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];
export function isPushAddress(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 1000) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.port && HOSTS.some(h => h.test(u.hostname));
  } catch { return false; }
}

export async function pushToken(env: Env, endpoint: string) {
  const part = (o: object) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const text = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({
    aud: new URL(endpoint).origin, exp: Math.floor(env.now() / 1000) + 12 * 3600,
    sub: env.contact.includes('@') ? `mailto:${env.contact}` : env.origin,
  })}`;
  const key = await crypto.subtle.importKey('jwk', env.vapid!.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return `${text}.${b64url(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(text)))}`;
}

/** False when nothing got through but trying again later might work. */
export async function alertUser(env: Env, user: string): Promise<boolean> {
  if (!env.vapid) return true;
  let sent = false, failed = false;
  for (const { endpoint } of await env.db.all('SELECT endpoint FROM subs WHERE user_id = ?', user)) {
    try {
      const res = await env.fetch(endpoint, {
        method: 'POST',
        headers: { TTL: '14400', Urgency: 'high', Authorization: `vapid t=${await pushToken(env, endpoint)}, k=${env.vapid.publicKey}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) sent = true;
      else if (res.status === 404 || res.status === 410) await env.db.run('DELETE FROM subs WHERE endpoint = ?', endpoint);
      else { failed = true; console.error('Notification not sent:', res.status); }
    } catch (e) { failed = true; console.error('Notification not sent:', (e as Error).message); }
  }
  return sent || !failed;
}
