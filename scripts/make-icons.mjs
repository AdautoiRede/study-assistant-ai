/**
 * Gera os ícones PNG da extensão (16, 32, 48 e 128 px) sem dependências externas.
 * Desenho: quadrado arredondado em degradê com um capelo (chapéu de formatura).
 *
 * Uso: npm run icons
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'extension', 'icons');
const SIZES = [16, 32, 48, 128];
const SS = 4; // supersampling para suavizar as bordas

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function encodePNG(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filtro "None"
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // profundidade
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Retorna [r,g,b,a] para um ponto normalizado (0..1). */
function shade(x, y) {
  const r = 0.22;
  const cx = Math.min(Math.max(x, r), 1 - r);
  const cy = Math.min(Math.max(y, r), 1 - r);
  if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) return [0, 0, 0, 0];

  // capelo: losango superior, base e borla
  const top = Math.abs(x - 0.5) / 0.36 + Math.abs(y - 0.40) / 0.17 <= 1;
  const base = x >= 0.31 && x <= 0.69 && y >= 0.46 && y <= 0.66 &&
    !((y > 0.60) && ((x - 0.5) ** 2) / 0.19 ** 2 + ((y - 0.60) ** 2) / 0.07 ** 2 > 1);
  const cord = x >= 0.785 && x <= 0.82 && y >= 0.40 && y <= 0.63;
  const tassel = (x - 0.80) ** 2 + (y - 0.66) ** 2 <= 0.038 ** 2;
  if (top || base || cord || tassel) return [255, 255, 255, 255];

  // degradê diagonal índigo -> violeta
  const t = (x + y) / 2;
  return [
    Math.round(79 + (124 - 79) * t),
    Math.round(70 + (58 - 70) * t),
    Math.round(229 + (237 - 229) * t),
    255,
  ];
}

function render(size) {
  const buf = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const acc = [0, 0, 0, 0];
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = shade((px + (sx + 0.5) / SS) / size, (py + (sy + 0.5) / SS) / size);
          acc[0] += c[0] * c[3];
          acc[1] += c[1] * c[3];
          acc[2] += c[2] * c[3];
          acc[3] += c[3];
        }
      }
      const i = (py * size + px) * 4;
      const a = acc[3] / (SS * SS);
      buf[i] = acc[3] ? Math.round(acc[0] / acc[3]) : 0;
      buf[i + 1] = acc[3] ? Math.round(acc[1] / acc[3]) : 0;
      buf[i + 2] = acc[3] ? Math.round(acc[2] / acc[3]) : 0;
      buf[i + 3] = Math.round(a);
    }
  }
  return buf;
}

mkdirSync(OUT, { recursive: true });
for (const size of SIZES) {
  const file = join(OUT, `icon${size}.png`);
  writeFileSync(file, encodePNG(size, render(size)));
  console.log(`✓ ${file}`);
}
