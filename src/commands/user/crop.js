'use strict';

/** #قص (الأصلي: #recortar #1:1 #1x1 #square) — تحويل الفيديو لمربع 1:1 (قص / بارات / بلور) */

const fs = require('fs').promises;
const config = require('../../config');
const { messages } = require('../../config/messages');
const logger = require('../../utils/logger');
const { sendReaction, tempPath, safeUnlink } = require('../../utils/common');
const { userMessageFor } = require('../../utils/errors');
const { normalize } = require('../../core/registry');
const { acquireUserSlot } = require('../../core/jobGuard');
const { runFfmpeg, probe } = require('../../core/ffmpegQueue');
const { getVideoSource, downloadToFile, TooBigError } = require('../../services/mediaService');

const SIDE_NORMAL = 720;
const SIDE_HQ = 1920;
const MAX_PENDING = 3;
const CROP_TIMEOUT_MS = 300 * 1000;
let pending = 0;

const MODES = {
  recorte: { aliases: ['recorte', 'recortar', 'crop', 'corte', 'قص', 'قصه'], label: 'اتقص من الجوانب' },
  barras: { aliases: ['barras', 'bordes', 'negro', 'pad', 'بارات', 'بار', 'اسود'], label: 'بارات سودا' },
  blur: { aliases: ['blur', 'fondo', 'difuminado', 'desenfoque', 'بلور', 'غبش', 'ضبابي'], label: 'خلفية مغبّشة' },
};

function parseMode(arg) {
  if (!arg) return 'recorte';
  const a = normalize(arg);
  return Object.keys(MODES).find((k) => MODES[k].aliases.map(normalize).includes(a)) || null;
}

const even = (n) => Math.max(2, Math.floor(n / 2) * 2);

function squareSide(info, mode, hq) {
  const base = mode === 'recorte' ? Math.min(info.width, info.height) : Math.max(info.width, info.height);
  return even(Math.min(base || SIDE_NORMAL, hq ? SIDE_HQ : SIDE_NORMAL));
}

function buildFilter(mode, s) {
  if (mode === 'recorte') return `[0:v:0]scale=${s}:${s}:force_original_aspect_ratio=increase,crop=${s}:${s},setsar=1[v]`;
  if (mode === 'barras') {
    return `[0:v:0]scale=${s}:${s}:force_original_aspect_ratio=decrease,pad=${s}:${s}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1[v]`;
  }
  const small = even(s / 4);
  return `[0:v:0]split[a][b];[a]scale=${small}:${small}:force_original_aspect_ratio=increase,crop=${small}:${small},` +
    `boxblur=10:2,scale=${s}:${s}[bg];[b]scale=${s}:${s}:force_original_aspect_ratio=decrease[fg];` +
    '[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1[v]';
}

function buildArgs(inputPath, outputPath, mode, side, withAudio, hq) {
  const args = [
    '-i', inputPath, '-filter_complex', buildFilter(mode, side), '-map', '[v]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', hq ? '17' : '23', '-pix_fmt', 'yuv420p',
  ];
  if (withAudio) args.push('-map', '0:a:0', '-c:a', 'aac', '-b:a', hq ? '256k' : '128k', '-ac', '2');
  else args.push('-an');
  args.push('-movflags', '+faststart', outputPath);
  return args;
}

async function toSquare(inputPath, outputPath, mode, hq) {
  const info = await probe(inputPath);
  if (!info.hasVideo) throw Object.assign(new Error('no video stream'), { userMsg: messages.noVideoStream });
  if (info.seconds > config.limits.maxCropSeconds) {
    throw Object.assign(new Error('too long'), { userMsg: messages.cropTooLong(config.limits.maxCropSeconds) });
  }
  const side = squareSide(info, mode, hq);
  await runFfmpeg(buildArgs(inputPath, outputPath, mode, side, info.hasAudio, hq), { timeoutMs: CROP_TIMEOUT_MS });
  return side;
}

module.exports = {
  name: 'قص',
  aliases: ['recortar', '1:1', '1x1', 'square'],
  heavy: true,
  _internals: { parseMode, buildFilter, buildArgs, squareSide },
  async handler({ message, sock, reply, args, senderId, isOwner }) {
    const mode = parseMode(args.split(/\s+/)[0]);
    if (!mode) return reply(messages.needVideoCrop);

    const source = getVideoSource(message);
    if (!source) return reply(messages.needVideoCrop);

    const asDoc = source.type === 'document';
    const maxBytes = asDoc ? config.limits.maxCropDocBytes : config.limits.maxCropBytes;
    const seconds = Number(source.media.seconds) || 0;
    if (seconds > config.limits.maxCropSeconds) return reply(messages.cropTooLong(config.limits.maxCropSeconds));
    const size = Number(source.media.fileLength) || 0;
    if (size > maxBytes) return reply(messages.cropTooBig(maxBytes));
    if (pending >= MAX_PENDING && !isOwner) return reply(messages.cropQueueFull);

    const release = acquireUserSlot(senderId, { exempt: isOwner });
    if (!release) return reply(messages.tooManyOfYours);
    pending++;

    await sendReaction(sock, message, '⌛');
    const inputPath = tempPath('crop_in', '.mp4');
    const outputPath = tempPath('crop_out', '.mp4');
    try {
      await downloadToFile(source.media, source.type, inputPath, maxBytes);
      const side = await toSquare(inputPath, outputPath, mode, asDoc);
      const caption = `1:1 ${MODES[mode].label} (${side}x${side})`;
      const baseName = (source.media.fileName || 'video').replace(/\.[^.]+$/, '');
      const data = await fs.readFile(outputPath);
      const content = asDoc
        ? { document: data, mimetype: 'video/mp4', fileName: `${baseName}_1x1.mp4`, caption }
        : { video: data, mimetype: 'video/mp4', caption };
      await sock.sendMessage(message.key.remoteJid, content, { quoted: message });
      await sendReaction(sock, message, '✅');
    } catch (err) {
      await sendReaction(sock, message, '❌');
      if (err instanceof TooBigError) await reply(messages.cropTooBig(maxBytes));
      else {
        logger.error(`خطأ في #قص: ${err?.stack || err}`);
        await reply(userMessageFor(err, messages.cropError));
      }
    } finally {
      pending--;
      release();
      await safeUnlink(inputPath, outputPath);
    }
  },
};
