'use strict';

/**
 * حقن بيانات الاستيكر (اسم الحزمة / الناشر) في ملف WebP كـ EXIF،
 * بنفس الصيغة اللي واتساب بيقراها. من غير مكتبات خارجية.
 */

const crypto = require('crypto');

const EXIF_HEADER = Buffer.from([
  0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57,
  0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00,
]);

function buildExif({ packName, publisher, emojis = ['🎭'], packId }) {
  const json = Buffer.from(JSON.stringify({
    'sticker-pack-id': packId || crypto.randomBytes(16).toString('hex'),
    'sticker-pack-name': packName,
    'sticker-pack-publisher': publisher,
    emojis,
  }), 'utf8');
  const exif = Buffer.concat([EXIF_HEADER, json]);
  exif.writeUInt32LE(json.length, 14);
  return exif;
}

function chunk(fourcc, payload) {
  const head = Buffer.alloc(8);
  head.write(fourcc, 0, 'ascii');
  head.writeUInt32LE(payload.length, 4);
  const pad = payload.length % 2 ? Buffer.from([0]) : Buffer.alloc(0);
  return Buffer.concat([head, payload, pad]);
}

function parseChunks(buf) {
  const out = [];
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const type = buf.toString('ascii', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const end = pos + 8 + size;
    if (end > buf.length) throw new Error('chunk مقطوع');
    out.push({ type, payload: buf.subarray(pos + 8, end) });
    pos = end + (size % 2);
  }
  return out;
}

function dimsFromBitstream(c) {
  if (c.type === 'VP8 ') {
    const p = c.payload;
    if (p.length < 10 || p[3] !== 0x9d || p[4] !== 0x01 || p[5] !== 0x2a) throw new Error('VP8 غير صالح');
    return { w: p.readUInt16LE(6) & 0x3fff, h: p.readUInt16LE(8) & 0x3fff, alpha: false };
  }
  if (c.type === 'VP8L') {
    const p = c.payload;
    if (p.length < 5 || p[0] !== 0x2f) throw new Error('VP8L غير صالح');
    const bits = p.readUInt32LE(1);
    return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1, alpha: !!((bits >> 28) & 1) };
  }
  throw new Error('نوع WebP غير مدعوم');
}

/** @returns {Buffer} ملف WebP جديد فيه EXIF */
function injectExif(webp, exif) {
  if (!Buffer.isBuffer(webp) || webp.length < 20 ||
      webp.toString('ascii', 0, 4) !== 'RIFF' || webp.toString('ascii', 8, 12) !== 'WEBP') {
    throw new Error('مش ملف WebP');
  }
  let chunks = parseChunks(webp).filter((c) => c.type !== 'EXIF');

  if (chunks[0]?.type === 'VP8X') {
    const vp8x = Buffer.from(chunks[0].payload);
    vp8x[0] |= 0x08;
    chunks[0] = { type: 'VP8X', payload: vp8x };
  } else {
    const img = chunks.find((c) => c.type === 'VP8 ' || c.type === 'VP8L');
    if (!img) throw new Error('مفيش بيانات صورة');
    const { w, h, alpha } = dimsFromBitstream(img);
    const vp8x = Buffer.alloc(10);
    vp8x[0] = 0x08 | (alpha ? 0x10 : 0);
    vp8x.writeUIntLE(w - 1, 4, 3);
    vp8x.writeUIntLE(h - 1, 7, 3);
    chunks = [{ type: 'VP8X', payload: vp8x }, ...chunks];
  }

  const body = Buffer.concat([
    Buffer.from('WEBP', 'ascii'),
    ...chunks.map((c) => chunk(c.type, c.payload)),
    chunk('EXIF', exif),
  ]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'ascii');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

/** يقرا بيانات الاستيكر من ملف WebP (للاختبار وللأمر اسم_الاستيكر). */
function readStickerMeta(webp) {
  try {
    const c = parseChunks(webp).find((x) => x.type === 'EXIF');
    if (!c) return null;
    const text = c.payload.toString('utf8');
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    return start >= 0 ? JSON.parse(text.slice(start, end + 1)) : null;
  } catch {
    return null;
  }
}

module.exports = { buildExif, injectExif, readStickerMeta };
