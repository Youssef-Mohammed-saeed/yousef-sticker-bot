'use strict';

/**
 * حماية من التكرار والتحميل الزايد:
 *  - منع تنفيذ نفس الرسالة مرتين (واتساب أحيانًا بيعيد التسليم).
 *  - حد أقصى لعدد المهام الجارية لكل مستخدم.
 */

const config = require('../config');

const seen = new Map(); // messageKey -> timestamp
const SEEN_TTL = 10 * 60 * 1000;
const SEEN_MAX = 2000;
const perUser = new Map(); // userId -> عدد المهام الجارية

/** true لو الرسالة دي اتعالجت قبل كده. */
function isDuplicate(chatId, messageId) {
  if (!messageId) return false;
  const key = `${chatId}:${messageId}`;
  const now = Date.now();
  if (seen.has(key) && now - seen.get(key) < SEEN_TTL) return true;
  seen.set(key, now);
  if (seen.size > SEEN_MAX) {
    for (const [k, t] of seen) {
      if (now - t >= SEEN_TTL || seen.size > SEEN_MAX) seen.delete(k);
      if (seen.size <= SEEN_MAX * 0.8) break;
    }
  }
  return false;
}

/** يحجز مكان لمهمة المستخدم. بيرجع دالة release أو null لو وصل الحد. */
function acquireUserSlot(userId, { exempt = false } = {}) {
  const cur = perUser.get(userId) || 0;
  if (!exempt && cur >= config.queue.maxJobsPerUser) return null;
  perUser.set(userId, cur + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const n = (perUser.get(userId) || 1) - 1;
    if (n <= 0) perUser.delete(userId); else perUser.set(userId, n);
  };
}

module.exports = { isDuplicate, acquireUserSlot };
