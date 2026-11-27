'use strict';

/** #صورة (الأصلي: #toimg #stickertoimg #s2img) — استيكر -> صورة PNG */

const config = require('../../config');
const { messages } = require('../../config/messages');
const logger = require('../../utils/logger');
const { sendReaction } = require('../../utils/common');
const { userMessageFor } = require('../../utils/errors');
const { getStickerMessage, downloadToBuffer, TooBigError } = require('../../services/mediaService');
const { stickerToPng } = require('../../services/stickerConvert');

module.exports = {
  name: 'صورة',
  aliases: ['toimg', 'stickertoimg', 's2img'],
  heavy: false,
  async handler({ message, sock, reply }) {
    const sticker = getStickerMessage(message);
    if (!sticker) return reply(messages.needStickerImage);

    await sendReaction(sock, message, '⏳');
    try {
      const buf = await downloadToBuffer(sticker, 'sticker', config.limits.maxFileBytes);
      const png = await stickerToPng(buf);
      await sock.sendMessage(message.key.remoteJid, { image: png, caption: messages.imageConverted }, { quoted: message });
      await sendReaction(sock, message, '✅');
    } catch (err) {
      logger.error(`خطأ في #صورة: ${err?.stack || err}`);
      await sendReaction(sock, message, '❌');
      await reply(err instanceof TooBigError ? messages.stickerDownloadFail : userMessageFor(err, messages.stickerToImgError));
    }
  },
};
