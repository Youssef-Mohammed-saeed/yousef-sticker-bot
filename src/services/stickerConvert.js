'use strict';

/**
 * تحويل الاستيكر لصورة (PNG) أو فيديو (MP4).
 * FFmpeg في كتير من النسخ مبيعرفش يفك WebP المتحرك، فبنفصل الفريمات بنفسنا
 * (RIFF/ANMF) ونديها لـ FFmpeg كصور WebP عادية.
 */

const fs = require('fs').promises;
const path = require('path');
const { tempPath, safeUnlink } = require('../utils/common');
const { runFfmpeg } = require('../core/ffmpegQueue');

function chunk(fourcc, payload) {
  const head = Buffer.alloc(8);
  head.write(fourcc, 0, 'ascii');
  head.writeUInt32LE(payload.length, 4);
  return Buffer.concat([head, payload, payload.length % 2 ? Buffer.from([0]) : Buffer.alloc(0)]);
}

function riffChunks(buf, start) {
  const out = [];
  let pos = start;
  while (pos + 8 <= buf.length) {
    const type = buf.toString('ascii', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const end = pos + 8 + size;
    if (end > buf.length) throw new Error('WebP مقطوع');
    out.push({ type, payload: buf.subarray(pos + 8, end) });
    pos = end + (size % 2);
  }
  return out;
}

/** @returns {{animated:boolean, width:number, height:number, frames:Array}} */
function parseWebp(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 20 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
    throw new Error('مش WebP');
  }
  const chunks = riffChunks(buf, 12);
  const vp8x = chunks.find((c) => c.type === 'VP8X');
  const animated = !!(vp8x && (vp8x.payload[0] & 0x02));
  const width = vp8x ? vp8x.payload.readUIntLE(4, 3) + 1 : 0;
  const height = vp8x ? vp8x.payload.readUIntLE(7, 3) + 1 : 0;
  const frames = [];
  for (const c of chunks.filter((x) => x.type === 'ANMF')) {
    const p = c.payload;
    frames.push({
      x: p.readUIntLE(0, 3) * 2,
      y: p.readUIntLE(3, 3) * 2,
      w: p.readUIntLE(6, 3) + 1,
      h: p.readUIntLE(9, 3) + 1,
      duration: Math.max(10, p.readUIntLE(12, 3)),
      chunks: riffChunks(p, 16),
    });
  }
  return { animated, width, height, frames };
}

/** يبني WebP مستقل من فريم واحد. */
function frameToWebp(frame) {
  const hasAlpha = frame.chunks.some((c) => c.type === 'ALPH' || c.type === 'VP8L');
  const vp8x = Buffer.alloc(10);
  vp8x[0] = hasAlpha ? 0x10 : 0;
  vp8x.writeUIntLE(frame.w - 1, 4, 3);
  vp8x.writeUIntLE(frame.h - 1, 7, 3);
  const body = Buffer.concat([Buffer.from('WEBP', 'ascii'), chunk('VP8X', vp8x), ...frame.chunks.map((c) => chunk(c.type, c.payload))]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'ascii');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

/** استيكر (عادي أو متحرك) -> PNG buffer. للمتحرك بناخد أول فريم. */
async function stickerToPng(buf) {
  const info = parseWebp(buf);
  const src = tempPath('s2img_in', '.webp');
  const out = tempPath('s2img_out', '.png');
  try {
    await fs.writeFile(src, info.animated && info.frames.length ? frameToWebp(info.frames[0]) : buf);
    await runFfmpeg(['-i', src, '-frames:v', '1', '-f', 'image2', '-c:v', 'png', out]);
    return await fs.readFile(out);
  } finally {
    await safeUnlink(src, out);
  }
}

class NotAnimatedError extends Error {
  constructor() { super('الاستيكر مش متحرك'); this.code = 'NOT_ANIMATED'; }
}

/** استيكر متحرك -> MP4 buffer (متوافق مع واتساب: H.264 + yuv420p + أبعاد زوجية). */
async function stickerToMp4(buf) {
  const info = parseWebp(buf);
  if (!info.animated || info.frames.length < 2) throw new NotAnimatedError();
  if (info.frames.some((f) => f.x || f.y || f.w !== info.width || f.h !== info.height)) {
    throw new Error('فريمات جزئية مش مدعومة');
  }

  const base = tempPath('s2mp4', '');
  const out = `${base}.mp4`;
  const files = [];
  try {
    const lines = [];
    for (let i = 0; i < info.frames.length; i++) {
      const f = `${base}_${String(i).padStart(4, '0')}.webp`;
      await fs.writeFile(f, frameToWebp(info.frames[i]));
      files.push(f);
      lines.push(`file '${path.basename(f)}'`, `duration ${(info.frames[i].duration / 1000).toFixed(3)}`);
    }
    // آخر فريم لازم يتكرر عشان الـ concat يحترم مدته
    lines.push(`file '${path.basename(files[files.length - 1])}'`);
    const list = `${base}_list.txt`;
    files.push(list);
    await fs.writeFile(list, lines.join('\n'));

    await runFfmpeg([
      '-f', 'concat', '-safe', '0', '-i', list,
      '-vf', 'fps=25,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-movflags', '+faststart', '-an', out,
    ]);
    return await fs.readFile(out);
  } finally {
    await safeUnlink(out, ...files);
  }
}

module.exports = { parseWebp, frameToWebp, stickerToPng, stickerToMp4, NotAnimatedError };
