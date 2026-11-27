'use strict';

/** استخراج الوسائط من الرسائل (الرسالة نفسها أو اللي اتعمل عليها Reply) وتحميلها بحد أقصى للحجم. */

const fs = require('fs').promises;
const { downloadContentFromMessage } = require('../utils/baileys');
const { unwrapMessage, getQuotedMessage } = require('../utils/common');

const IMAGE_EXT = {
  'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png',
  'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp',
};
const VIDEO_EXT = {
  'video/mp4': 'mp4', 'video/mpeg': 'mpeg', 'video/quicktime': 'mov',
  'video/x-msvideo': 'avi', 'video/webm': 'webm', 'video/3gpp': '3gp',
};

class TooBigError extends Error {
  constructor(bytes) { super('الملف كبير'); this.code = 'TOO_BIG'; this.bytes = bytes; }
}

/**
 * @returns {null | {invalid:true} | {unsupported:true} | {content, type, isVideo, ext}}
 * null = مفيش وسائط خالص.
 */
function getMedia(message) {
  const own = unwrapMessage(message.message);
  const m = own?.imageMessage || own?.videoMessage || own?.documentMessage ? own : getQuotedMessage(own);
  if (!m) return null;
  if (m.imageMessage) return { content: m.imageMessage, type: 'image', isVideo: false, ext: 'jpg' };
  if (m.videoMessage) return { content: m.videoMessage, type: 'video', isVideo: true, ext: 'mp4' };
  if (m.documentMessage) {
    const mime = (m.documentMessage.mimetype || '').split(';')[0].trim().toLowerCase();
    const ext = IMAGE_EXT[mime] || VIDEO_EXT[mime];
    if (!ext) return { unsupported: true };
    return { content: m.documentMessage, type: 'document', isVideo: !!VIDEO_EXT[mime], ext };
  }
  return { invalid: true };
}

/** أول استيكر في الرسالة أو في اللي اتعمل عليها Reply. */
function getStickerMessage(message) {
  const own = unwrapMessage(message.message);
  if (own?.stickerMessage) return own.stickerMessage;
  const q = getQuotedMessage(own);
  return q?.stickerMessage || null;
}

/** أول فيديو (أو Document فيديو) في الرسالة أو في الـ Reply. */
function getVideoSource(message) {
  const pick = (m) => {
    m = unwrapMessage(m);
    if (!m) return null;
    if (m.videoMessage) return { media: m.videoMessage, type: 'video' };
    if (m.documentMessage?.mimetype?.startsWith('video/')) return { media: m.documentMessage, type: 'document' };
    return null;
  };
  const own = unwrapMessage(message.message);
  return pick(own) || pick(getQuotedMessage(own));
}

/** ينزّل ويكتب في ملف، ويقطع التحميل لو عدّى الحد (من غير ما يملا الذاكرة). */
async function downloadToFile(content, type, filePath, maxBytes) {
  const stream = await downloadContentFromMessage(content, type);
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > maxBytes) throw new TooBigError(size);
    chunks.push(chunk);
  }
  await fs.writeFile(filePath, Buffer.concat(chunks));
  return size;
}

async function downloadToBuffer(content, type, maxBytes) {
  const stream = await downloadContentFromMessage(content, type);
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > maxBytes) throw new TooBigError(size);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

module.exports = { getMedia, getStickerMessage, getVideoSource, downloadToFile, downloadToBuffer, TooBigError, IMAGE_EXT, VIDEO_EXT };
