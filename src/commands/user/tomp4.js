'use strict';

/** #فيديو (الأصلي: #tomp4 #stickertovideo #s2mp4) — استيكر متحرك -> فيديو MP4 */

const config = require('../../config');
const { messages } = require('../../config/messages');
const logger = require('../../utils/logger');
const { sendReaction } = require('../../utils/common');
const { userMessageFor } = require('../../utils/errors');
const { getStickerMessage, downloadToBuffer, TooBigError } = require('../../services/mediaService');
const { stickerToMp4, NotAnimatedError } = require('../../services/stickerConvert');

module.exports = {
  name: 'فيديو',
  aliases: ['tomp4', 'stickertovideo', 's2mp4'],
  heavy: true,
  async handler({ message, sock, reply }) {
    const sticker = getStickerMessage(message);
    if (!sticker) return reply(messages.needStickerVideo);

    await sendReaction(sock, message, '⏳');
    try {
      const buf = await downloadToBuffer(sticker, 'sticker', config.limits.maxFileBytes);
      const mp4 = await stickerToMp4(buf);
      await sock.sendMessage(message.key.remoteJid, { video: mp4, gifPlayback: true, caption: messages.videoConverted }, { quoted: message });
      await sendReaction(sock, message, '✅');
    } catch (err) {
      await sendReaction(sock, message, '❌');
      if (err instanceof NotAnimatedError) return reply(messages.needStickerVideo);
      logger.error(`خطأ في #فيديو: ${err?.stack || err}`);
      await reply(err instanceof TooBigError ? messages.stickerDownloadFail : userMessageFor(err, messages.stickerToVideoError));
    }
  },
};
