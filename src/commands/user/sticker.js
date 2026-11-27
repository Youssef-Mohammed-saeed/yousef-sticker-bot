'use strict';

/**
 * #استيكر  (الأصلي: #s #sticker #stiker)  — استيكر من صورة/فيديو/GIF/لينك
 * #استيكر_بصوت (الأصلي: #s+a)              — استيكر متحرك بصوت من فيديو
 */

const config = require('../../config');
const { messages } = require('../../config/messages');
const logger = require('../../utils/logger');
const { sendReaction, tempPath, safeUnlink } = require('../../utils/common');
const { userMessageFor } = require('../../utils/errors');
const { Status } = require('../../utils/status');
const { getMedia, downloadToFile, TooBigError } = require('../../services/mediaService');
const { createSticker, MAX_OVERLAY_CHARS } = require('../../services/stickerService');
const { sendSoundSticker } = require('../../services/soundSticker');
const { acquireUserSlot } = require('../../core/jobGuard');
const {
  findLink, parseLinkBody, downloadLink, buildLinkFilter, isYtDlpMissing,
} = require('../../services/linkMedia');

const toldMissing = new Set();

/** نص الكتابة فوق الاستيكر (اختياري)، من غير علامات التنصيص. */
function overlayFrom(args) {
  const t = String(args || '').replace(/^[\s"“”«»]+|[\s"“”«»]+$/g, '').trim();
  return t ? t.slice(0, MAX_OVERLAY_CHARS) : null;
}

async function deliver({ sock, message, reply, result, withSound, status }) {
  const jid = message.key.remoteJid;
  const { sticker, sound } = result;
  await status.set(messages.done);

  if (sound) {
    await sendSoundSticker(sock, jid, { sticker, ...sound }, { quoted: message });
  } else {
    if (withSound) await reply(messages.noAudioFallback);
    await sock.sendMessage(jid, { sticker, secureMetaServiceLabel: true }, { quoted: message });
  }
  await sendReaction(sock, message, '✅');
  await status.set(messages.sent);
}

async function fromLink(ctx, link, withSound) {
  const { message, sock, reply, fail, senderId, isOwner, args } = ctx;
  if (isYtDlpMissing()) {
    if (toldMissing.has(senderId)) return sendReaction(sock, message, '❌');
    toldMissing.add(senderId);
    return fail(messages.linkNeedsYtDlp);
  }
  const release = acquireUserSlot(senderId, { exempt: isOwner });
  if (!release) return reply(messages.tooManyOfYours);

  const status = new Status(sock, message);
  let input = null;
  try {
    await status.set(messages.received);
    await sendReaction(sock, message, '⏳');
    const { body: cleanBody, full } = parseLinkBody(`x ${args}`);
    const downloaded = await downloadLink(link);
    input = downloaded.file;
    if (withSound && !downloaded.isVideo) return await fail(messages.linkSoundNotVideo);

    await status.set(messages.preparing);
    const preFilter = await buildLinkFilter(input, full);
    const result = await createSticker({
      input, isVideo: downloaded.isVideo, overlayText: overlayFrom(cleanBody.replace(/^x\s*/, '')),
      withSound, preFilter,
    });
    await deliver({ sock, message, reply, result, withSound, status });
  } catch (error) {
    logger.error(`خطأ في استيكر من لينك: ${error?.stack || error}`);
    await sendReaction(sock, message, '❌');
    await reply(userMessageFor(error));
  } finally {
    release();
    if (input) await safeUnlink(input);
  }
}

async function run(ctx, withSound) {
  const { message, sock, reply, body, args, senderId, isOwner } = ctx;
  const fail = async (text) => { await sendReaction(sock, message, '❌'); return reply(text); };
  ctx = { ...ctx, fail };

  const media = getMedia(message);
  const link = !media || media.invalid ? findLink(body) : null;
  if (link) return fromLink(ctx, link, withSound);

  if (!media) return fail(withSound ? messages.needVideoForSound : messages.needMedia);
  if (media.invalid) return fail(messages.invalidFormat);
  if (media.unsupported) return fail(messages.unsupportedFormat);
  if (withSound && !media.isVideo) return fail(messages.needVideoForSound);

  const max = config.limits.maxFileBytes;
  const declared = Number(media.content.fileLength) || 0;
  if (declared > max) return fail(messages.fileTooBig(declared, max));

  const release = acquireUserSlot(senderId, { exempt: isOwner });
  if (!release) return reply(messages.tooManyOfYours);

  const status = new Status(sock, message);
  const input = tempPath('stk_in', `.${media.ext}`);
  try {
    await status.set(messages.received);
    await sendReaction(sock, message, '⏳');
    await downloadToFile(media.content, media.type, input, max);

    await status.set(messages.preparing);
    const seconds = Number(media.content.seconds) || 0;
    const result = await createSticker({
      input, isVideo: media.isVideo, overlayText: overlayFrom(args), withSound, seconds,
    });
    await deliver({ sock, message, reply, result, withSound, status });
    if (media.isVideo && seconds > config.limits.maxVideoSeconds) {
      await reply(messages.trimmed(config.limits.maxVideoSeconds));
    }
  } catch (error) {
    if (error instanceof TooBigError) {
      await fail(messages.fileTooBig(error.bytes, max));
    } else {
      logger.error(`خطأ في إنشاء الاستيكر: ${error?.stack || error}`);
      await fail(userMessageFor(error));
    }
  } finally {
    release();
    await safeUnlink(input);
  }
}

module.exports = [
  {
    name: 'استيكر',
    aliases: ['s', 'sticker', 'stiker'],
    sticker: true,
    heavyIfLink: true,
    handler: (ctx) => run(ctx, false),
  },
  {
    name: 'استيكر_بصوت',
    aliases: ['s+a'],
    sticker: true,
    heavy: true,
    handler: (ctx) => run(ctx, true),
  },
];
