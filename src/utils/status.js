'use strict';

/**
 * رسالة حالة واحدة بتتعدّل مع كل مرحلة (استلمت -> بجهز -> خلصت -> اتبعت)
 * بدل ما نغرق الشات برسائل. لو تعديل الرسالة مش مدعوم بنبعت رسالة جديدة.
 */

class Status {
  constructor(sock, message) {
    this.sock = sock;
    this.chatId = message.key.remoteJid;
    this.quoted = message;
    this.key = null;
    this.last = null;
  }

  async set(text) {
    if (text === this.last) return;
    this.last = text;
    try {
      if (!this.key) {
        const sent = await this.sock.sendMessage(this.chatId, { text }, { quoted: this.quoted });
        this.key = sent?.key || null;
      } else {
        await this.sock.sendMessage(this.chatId, { text, edit: this.key });
      }
    } catch {
      this.key = null; // رسالة الحالة مش حرجة
    }
  }
}

module.exports = { Status };
