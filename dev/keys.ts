// `npm run keys`: makes the app's own secrets and saves them to .env, without printing them.

import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { b64url, randomId } from '../src/env.ts';

if (existsSync('.env') && /^SECRET=/m.test(readFileSync('.env', 'utf8'))) {
  console.log('.env already has keys, so nothing was changed.');
} else {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  appendFileSync('.env', `SECRET=${randomId(32)}\nVAPID_PUBLIC=${b64url(await crypto.subtle.exportKey('raw', pair.publicKey))}\nVAPID_PRIVATE='${JSON.stringify(jwk)}'\n`, { mode: 0o600 });
  console.log('Saved SECRET, VAPID_PUBLIC and VAPID_PRIVATE to .env. Keep that file private.');
}
