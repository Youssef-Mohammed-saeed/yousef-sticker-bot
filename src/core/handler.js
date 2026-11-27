'use strict';

/**
 * معالج الرسائل: بيفلتر، بيحدد الصلاحيات، بيطبّق الحماية، وبعدين بيشغّل الأمر.
 * معالجة الوسائط نفسها في services/ وكل أمر في commands/.
 */

const config = require('../config');
const { messages } = require('../config/messages');
const logger = require('../utils/logger');
const { getMessageContent } = require('../utils/common');
const registry = require('./registry');
const { isOwnerMessage } = require('./owner');
const { isChatAllowed } = require('./settingsStore');
const { checkRateLimit, rateLimitMessage } = require('./rateLimit');
const { isDuplicate } = require('./jobGuard');
const { runWithPriority } = require('./ffmpegQueue');
const { findLink } = require('../services/linkMedia');

registry.loadAll();

/**
 * @param {object} message رسالة Baileys
 * @param {object} sock
 * @param {{sentIds?:Set<string>}} [opts]
 */
async function handleMessage(message, sock, { sentIds } = {}) {
  if (!message?.message) return;
  const fromMe = !!message.key.fromMe;
  if (fromMe && sentIds?.has(message.key.id)) return; // متنفذش رسائل البوت نفسه
  const chatId = message.key.remoteJid;
  if (!chatId || chatId === 'status@broadcast' || chatId.endsWith('@newsletter')) return;

  const body = getMessageContent(message);
  if (!body) return;

  const isGroup = chatId.endsWith('@g.us');
  const senderId = (message.key.participant || chatId).replace(/:\d+@/, '@');
  const owner = fromMe || isOwnerMessage(message.key, senderId);
  if (!owner && !isChatAllowed(isGroup, chatId)) return;

  const reply = async (text) => {
    try {
      return await sock.sendMessage(chatId, { text }, { quoted: message });
    } catch (err) {
      logger.error(`فشل إرسال الرد: ${err.message}`);
      return undefined;
    }
  };

  const parsed = registry.parse(body);
  if (!parsed) {
    // في الخاص بس: لو كتب أمر مش معروف نرشده للمساعدة (في الجروبات نسكت عشان الهاشتاجات)
    if (!isGroup && !fromMe && body.startsWith(config.bot.prefix)) {
      const lim = checkRateLimit(senderId, { chatId, exempt: owner });
      if (!lim.limited) await reply(messages.unknownCommand);
    }
    return;
  }

  const { def, name, args } = parsed;
  if (isDuplicate(chatId, message.key.id)) return;

  const heavy = !!def.heavy || (!!def.heavyIfLink && !!findLink(body));
  const limit = checkRateLimit(senderId, { chatId, isGroup, heavy, sticker: !!def.sticker, exempt: owner });
  if (limit.limited) {
    if (limit.notify) await reply(rateLimitMessage(limit));
    return;
  }

  if (def.ownerOnly && !owner) {
    await reply(messages.ownerOnly);
    return;
  }

  const ctx = { message, sock, reply, isGroup, body, args, cmd: name, senderId, isOwner: owner };
  try {
    const run = () => def.handler(ctx);
    await (owner ? runWithPriority(run) : run());
  } catch (e) {
    // آخر خط دفاع: المستخدم مبيشوفش غير رسالة مفهومة
    logger.error(`خطأ غير متوقع في الأمر ${name}: ${e?.stack || e}`);
    await reply(messages.genericError);
  }
}

module.exports = { handleMessage };
