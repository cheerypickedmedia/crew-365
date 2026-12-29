// Draws the "Day 28 / 365" picture that can be added to a Hevy workout. A tiny PNG writer, so no packages are needed.

import { GLYPHS } from './glyphs.ts';

// 0 to 15 fade from white to ink, 16 to 31 from white to grey, then the dots, each fading in from white.
const fade = (to: number[]) => Array.from({ length: 16 }, (_, i) => to.map(c => Math.round(255 + ((c - 255) * i) / 15)));
const PALETTE = [...fade([25, 26, 27]), ...fade([107, 113, 120]), ...fade([228, 230, 233]), ...fade([0, 140, 255]), ...fade([245, 135, 31])];
const REST = 32, DONE = 48, MISS = 64;
const SIZE = 800;

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function chunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set([...type].map(c => c.charCodeAt(0)), 4);
  out.set(data, 8);
  let crc = 0xffffffff;
  for (const b of out.subarray(4, data.length + 8)) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8);
  view.setUint32(data.length + 8, (crc ^ 0xffffffff) >>> 0);
  return out;
}

const through = async (data: Uint8Array, change: any) =>
  new Uint8Array(await new Response(new Blob([data as BlobPart]).stream().pipeThrough(change)).arrayBuffer());

/** `days` holds one letter per day so far: d for done, m for missed, anything else for neither. */
export async function drawYear(day: number, days: string): Promise<Uint8Array> {
  // One extra byte at the start of each row says "no filter".
  const px = new Uint8Array((SIZE + 1) * SIZE);
  // Every dot has the same shape, so it is worked out once.
  const R = 11.5;
  const shape: [number, number][] = [];
  for (let r = 0; r < 23; r++) for (let c = 0; c < 23; c++) {
    const ink = Math.min(1, Math.max(0, R + 0.5 - Math.hypot(r + 0.5 - R, c + 0.5 - R)));
    if (ink) shape.push([r * (SIZE + 1) + c, Math.round(ink * 15)]);
  }
  const dot = (x: number, y: number, color: number) => {
    const at = y * (SIZE + 1) + 1 + x;
    for (const [i, ink] of shape) px[at + i] = color + ink;
  };
  const write = async (name: string, x: number, y: number, shade: number) => {
    const { w, h, data } = GLYPHS[name];
    const dots = await through(Uint8Array.from(atob(data), c => c.charCodeAt(0)), new DecompressionStream('deflate'));
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) if (dots[r * w + c]) px[(y + r) * (SIZE + 1) + 1 + x + c] = shade + dots[r * w + c];
    return x + w;
  };
  let at = await write('Day', 46, 26, 0) + 44;
  for (const digit of String(day)) at = await write(digit, at, 26, 0);
  await write('of 365', 50, 232, 16);
  for (let i = 0; i < 365; i++) dot(50 + (i % 25) * 28, 342 + Math.floor(i / 25) * 28, days[i] === 'd' ? DONE : days[i] === 'm' ? MISS : REST);

  const head = new Uint8Array(13);
  const view = new DataView(head.buffer);
  view.setUint32(0, SIZE); view.setUint32(4, SIZE);
  head.set([8, 3, 0, 0, 0], 8);
  const packed = await through(px, new CompressionStream('deflate'));
  const parts = [
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head),
    chunk('PLTE', Uint8Array.from(PALETTE.flat())), chunk('IDAT', packed), chunk('IEND', new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let end = 0;
  for (const p of parts) { out.set(p, end); end += p.length; }
  return out;
}
