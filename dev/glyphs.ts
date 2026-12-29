// Packs the masks from glyphs.swift into src/glyphs.ts.
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
const rows = readFileSync(0, 'utf8').trim().split('\n').map(l => l.split('\t'));
const out = rows.map(([name, w, h, data]) => {
  const px = Buffer.from(data, 'base64');
  if (px.length !== Number(w) * Number(h) || !px.some(v => v)) throw new Error(`Bad mask for ${name}`);
  return `  ${JSON.stringify(name)}: { w: ${w}, h: ${h}, data: '${deflateSync(Buffer.from(px.map(v => Math.round(v / 17))), { level: 9 }).toString('base64')}' },`;
});
writeFileSync('src/glyphs.ts', `// Made by dev/glyphs.swift from Figtree Bold: how dark each dot of a letter is, from 0 to 15.\nexport const GLYPHS: Record<string, { w: number; h: number; data: string }> = {\n${out.join('\n')}\n};\n`);
