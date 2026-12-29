export type Value = string | number | null;
export type Row = Record<string, any>;
/** The little of SQLite this app needs, so it runs on Node and on Cloudflare D1. */
export type Db = {
  all(sql: string, ...args: Value[]): Promise<Row[]>;
  /** Gives the number of rows changed. */
  run(sql: string, ...args: Value[]): Promise<number>;
};
export type Env = {
  db: Db;
  now(): number;
  fetch: typeof fetch;
  /** Keeps work going after the reply has been sent. */
  wait(work: Promise<unknown>): void;
  origin: string;
  hevyWeb: string;
  hevyApi: string;
  /** Where "Do them in Hevy" goes. {user} becomes the person's Hevy id. */
  hevyOpen: string;
  /** Empty when Hevy isn't set up. Everything else still works. */
  clientId: string;
  clientSecret: string;
  /** Encrypts Hevy tokens in the database. */
  secret: string;
  contact: string;
  vapid?: { publicKey: string; privateJwk: JsonWebKey };
};

const enc = new TextEncoder();
export const b64url = (data: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(data as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
export const randomId = (bytes = 24) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));
export const sha256 = async (s: string) => b64url(await crypto.subtle.digest('SHA-256', enc.encode(s)));

const keyFor = async (secret: string) =>
  crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode(`tokens:${secret}`)), 'AES-GCM', false, ['encrypt', 'decrypt']);
export async function seal(secret: string, text: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFor(secret), enc.encode(text));
  return `${b64url(iv)}.${b64url(data)}`;
}
export async function unseal(secret: string, sealed: string) {
  const [iv, data] = sealed.split('.').map(unb64url);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await keyFor(secret), data));
}

/** Checks a Hevy-Signature header: sha256= and the HMAC of the exact body, in hex. */
export async function signedByHevy(secret: string, body: string, header: string | null) {
  const hex = /^sha256=([0-9a-f]{64})$/i.exec(header ?? '')?.[1];
  if (!hex || !secret) return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, Uint8Array.from(hex.match(/../g)!, h => parseInt(h, 16)), enc.encode(body));
}

/**
 * The link Hevy's own website uses to open the phone app. It opens Hevy where it is installed and the app store
 * where it is not. Without the adj_t code it only works on phones that already have Hevy, and is an error page elsewhere.
 */
export const HEVY_APP = 'https://hevy.go.link/home?adj_t=20rjywac&adj_deep_link=com.hevy%3A%2F%2Fhome&adj_redirect_macos=https%3A%2F%2Fapps.apple.com%2Fapp%2Fid1458862350&adj_fallback=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.hevy';
