'use strict';

const fs = require('fs');
const path = require('path');
const config = require('../config');

async function sendReaction(sock, message, emoji) {
  try {
    await sock.sendMessage(message.key.remoteJid, { react: { text: emoji, key: message.key } });
  } catch { /* التفاعل مش حرج */ }
}

/** يفك الأغلفة (ephemeral / view once / document with caption). */
function unwrapMessage(m) {
  for (let i = 0; i < 5 && m; i++) {
    const inner =
      m.ephemeralMessage?.message ||
      m.viewOnceMessage?.message ||
      m.viewOnceMessageV2?.message ||
      m.viewOnceMessageV2Extension?.message ||
      m.documentWithCaptionMessage?.message;
    if (!inner) break;
    m = inner;
  }
  return m;
}

/** نص الرسالة أو التعليق (Caption). */
function getMessageContent(message) {
  const m = unwrapMessage(message?.message);
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    ''
  ).trim();
}

/** الرسالة المقتبسة (اللي اتعمل عليها Reply) لو موجودة. */
function getQuotedMessage(m) {
  for (const v of Object.values(m || {})) {
    const quoted = v?.contextInfo?.quotedMessage;
    if (quoted) return unwrapMessage(quoted);
  }
  return null;
}

/** مسار ملف مؤقت جوه data/temp. */
function tempPath(prefix, ext = '.tmp') {
  fs.mkdirSync(config.paths.temp, { recursive: true });
  const name = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}${ext}`;
  return path.join(config.paths.temp, name);
}

async function safeUnlink(...files) {
  await Promise.all(files.filter(Boolean).map((f) => fs.promises.unlink(f).catch(() => {})));
}

/** رقم الهاتف من الـ JID (من غير @ و :device). */
function jidNumber(jid) {
  return String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
}

module.exports = { sendReaction, unwrapMessage, getMessageContent, getQuotedMessage, tempPath, safeUnlink, jidNumber };
