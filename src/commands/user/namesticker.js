'use strict';

/**
 * #اسم_الاستيكر (الأصلي: #s-name) — تغيير اسم الحزمة واسم الصانع لاستيكر.
 * بيدعم WebP العادي/المتحرك وكمان ملفات .was (استيكرات Lottie).
 */

const zlib = require('zlib');
const config = require('../../config');
const { messages } = require('../../config/messages');
const logger = require('../../utils/logger');
const { getMessageContent } = require('../../utils/common');
const { getStickerMessage, downloadToBuffer, TooBigError } = require('../../services/mediaService');
const { buildExif, injectExif } = require('../../services/webpExif');

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c;
  }
  return t;
})();

function crc32(buf) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function modifyWasMetadata(originalBuf, newName, newPublisher) {
  const buf = Buffer.from(originalBuf);

  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocdOffset = i; break; }
  }
  if (eocdOffset < 0) throw new Error('EOCD not found - not a valid ZIP');

  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const cdSize   = buf.readUInt32LE(eocdOffset + 12);
  const cdCount  = buf.readUInt16LE(eocdOffset + 8);

  const cdEntries = [];
  let cdPos = cdOffset;
  for (let i = 0; i < cdCount; i++) {
    if (buf.readUInt32LE(cdPos) !== 0x02014b50) throw new Error('invalid CD entry at ' + cdPos);
    const fnLen      = buf.readUInt16LE(cdPos + 28);
    const extraLen   = buf.readUInt16LE(cdPos + 30);
    const commentLen = buf.readUInt16LE(cdPos + 32);
    const filename   = buf.slice(cdPos + 46, cdPos + 46 + fnLen).toString('utf8');
    cdEntries.push({
      filename,
      compMethod:  buf.readUInt16LE(cdPos + 10),
      crc:         buf.readUInt32LE(cdPos + 16),
      compSize:    buf.readUInt32LE(cdPos + 20),
      uncompSize:  buf.readUInt32LE(cdPos + 24),
      localOffset: buf.readUInt32LE(cdPos + 42),
      cdPos,
      cdEntrySize: 46 + fnLen + extraLen + commentLen,
    });
    cdPos += 46 + fnLen + extraLen + commentLen;
  }

  const target = cdEntries.find(e => e.filename.includes('overridden_metadata'));
  if (!target) throw new Error('overridden_metadata not found in ZIP');

  const lhOffset   = target.localOffset;
  const lhFlags    = buf.readUInt16LE(lhOffset + 6);
  const hasDD      = !!(lhFlags & 0x0008);
  const lhFnLen    = buf.readUInt16LE(lhOffset + 26);
  const lhExtraLen = buf.readUInt16LE(lhOffset + 28);
  const dataStart  = lhOffset + 30 + lhFnLen + lhExtraLen;

  const origCompData = buf.slice(dataStart, dataStart + target.compSize);
  const origRaw      = target.compMethod === 0
    ? origCompData
    : zlib.inflateRawSync(origCompData);
  const origMeta     = JSON.parse(origRaw.toString());

  const newMeta    = { ...origMeta, 'sticker-pack-name': newName, 'sticker-pack-publisher': newPublisher };
  const newMetaBuf = Buffer.from(JSON.stringify(newMeta), 'utf8');
  const newComp    = target.compMethod === 0
    ? newMetaBuf
    : zlib.deflateRawSync(newMetaBuf, { level: 6 });
  const newCrc    = crc32(newMetaBuf);
  const sizeDelta = newComp.length - target.compSize;

  const prefix = Buffer.from(buf.slice(0, dataStart));
  if (!hasDD) {
    prefix.writeUInt32LE(newCrc,              lhOffset + 14);
    prefix.writeUInt32LE(newComp.length,      lhOffset + 18);
    prefix.writeUInt32LE(newMetaBuf.length,   lhOffset + 22);
  }

  let middle;
  if (hasDD) {
    const nextEntry = dataStart + target.compSize + 16;
    const newDD = Buffer.alloc(16);
    newDD.writeUInt32LE(0x08074b50, 0);
    newDD.writeUInt32LE(newCrc,           4);
    newDD.writeUInt32LE(newComp.length,   8);
    newDD.writeUInt32LE(newMetaBuf.length, 12);
    middle = Buffer.concat([newDD, buf.slice(nextEntry, cdOffset)]);
  } else {
    middle = buf.slice(dataStart + target.compSize, cdOffset);
  }

  const newCdBuf = Buffer.from(buf.slice(cdOffset, cdOffset + cdSize));
  for (const e of cdEntries) {
    const pos = e.cdPos - cdOffset;
    if (e.filename === target.filename) {
      newCdBuf.writeUInt32LE(newCrc,             pos + 16);
      newCdBuf.writeUInt32LE(newComp.length,     pos + 20);
      newCdBuf.writeUInt32LE(newMetaBuf.length,  pos + 24);
    } else if (e.localOffset > target.localOffset) {
      newCdBuf.writeUInt32LE(e.localOffset + sizeDelta, pos + 42);
    }
  }

  const newEocd = Buffer.from(buf.slice(eocdOffset));
  newEocd.writeUInt32LE(cdOffset + sizeDelta, 16);

  return Buffer.concat([prefix, newComp, middle, newCdBuf, newEocd]);
}


const QUOTE = '[“"«]';
const QUOTE_END = '[”"»]';
const ARGS_RE = new RegExp(`^${QUOTE}([^“”"«»]{1,60})${QUOTE_END}\\s+${QUOTE}([^“”"«»]{1,60})${QUOTE_END}`);

function renameBuffer(buf, packName, publisher) {
  const isZip = buf[0] === 0x50 && buf[1] === 0x4B && buf[2] === 0x03 && buf[3] === 0x04;
  if (isZip) return { data: modifyWasMetadata(buf, packName, publisher), mimetype: 'application/was', isAnimated: true };
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return { data: injectExif(buf, buildExif({ packName, publisher })), mimetype: 'image/webp', isAnimated: null };
  }
  return null;
}

module.exports = {
  name: 'اسم_الاستيكر',
  aliases: ['s-name'],
  _internals: { renameBuffer, ARGS_RE },
  async handler({ message, sock, reply, args }) {
    const stickerMsg = getStickerMessage(message);
    const match = args.match(ARGS_RE);
    if (!stickerMsg || !match) return reply(messages.nameUsage);

    try {
      const buf = await downloadToBuffer(stickerMsg, 'sticker', config.limits.maxFileBytes);
      if (!buf.length) return reply(messages.stickerDownloadFail);
      const out = renameBuffer(buf, match[1].trim(), match[2].trim());
      if (!out) return reply(messages.unknownSticker);

      await sock.sendMessage(message.key.remoteJid, {
        sticker: out.data,
        mimetype: out.mimetype,
        isAnimated: out.isAnimated ?? !!stickerMsg.isAnimated,
        height: stickerMsg.height || 512,
        width: stickerMsg.width || 512,
      }, { quoted: message });
      await reply(messages.nameChanged);
    } catch (e) {
      logger.error(`خطأ في #اسم_الاستيكر: ${e?.stack || e}`);
      await reply(e instanceof TooBigError ? messages.stickerDownloadFail : messages.nameError);
    }
  },
  modifyWasMetadata,
};
