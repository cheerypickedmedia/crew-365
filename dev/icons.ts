// Draws the PNG app icons with the same dots as icon.svg. Run it again only if the icon changes.
import { writeFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';
const W = [255, 255, 255], D = [127, 197, 255], BG = [0, 140, 255];
const cells = [W, W, W, W, W, D, D, D, D];
for (const n of [180, 512]) {
  const rows = Buffer.alloc((n * 3 + 1) * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = ((x + 0.5) / n) * 10, v = ((y + 0.5) / n) * 10;
    const cx = Math.min(2, Math.max(0, Math.round((u - 2.8) / 2.2))), cy = Math.min(2, Math.max(0, Math.round((v - 2.8) / 2.2)));
    const ink = Math.min(1, Math.max(0, (0.85 - Math.hypot(u - 2.8 - cx * 2.2, v - 2.8 - cy * 2.2)) * (n / 10) + 0.5));
    rows.set(BG.map((b, i) => Math.round(b + (cells[cy * 3 + cx][i] - b) * ink)), y * (n * 3 + 1) + 1 + x * 3);
  }
  const chunk = (t: string, d: Buffer) => { const b = Buffer.concat([Buffer.from(t), d]); const o = Buffer.alloc(b.length + 8); o.writeUInt32BE(d.length); b.copy(o, 4); o.writeUInt32BE(crc32(b), b.length + 4); return o; };
  const head = Buffer.alloc(13); head.writeUInt32BE(n); head.writeUInt32BE(n, 4); head.set([8, 2, 0, 0, 0], 8);
  writeFileSync(`public/icon-${n}.png`, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
}
