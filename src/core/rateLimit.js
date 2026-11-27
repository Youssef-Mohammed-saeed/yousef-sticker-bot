'use strict';

/** Rate limiting لكل مستخدم + حماية الجروبات. كل الحدود من الإعدادات. */

const config = require('../config');
const { messages } = require('../config/messages');

const R = config.rate;
const buckets = { user: new Map(), heavy: new Map(), group: new Map(), sticker: new Map() };
const lastCommand = new Map();
const lastHeavy = new Map();

setInterval(() => {
  const now = Date.now();
  for (const map of Object.values(buckets)) for (const [id, b] of map) if (now >= b.resetAt) map.delete(id);
  for (const [map, gap] of [[lastCommand, R.commandGapMs], [lastHeavy, R.heavyGapMs]]) {
    for (const [id, g] of map) if (now - g.at >= gap) map.delete(id);
  }
}, 60 * 1000).unref();

function getBucket(map, id, windowMs, now) {
  let b = map.get(id);
  if (!b || now >= b.resetAt) {
    b = { count: 0, resetAt: now + windowMs, notified: false };
    map.set(id, b);
  }
  return b;
}

function gapCheck(map, id, gap, now) {
  const g = map.get(id);
  if (!g || now - g.at >= gap) return null;
  return { remaining: Math.max(1, Math.ceil((g.at + gap - now) / 1000)) };
}

/**
 * @returns {{limited:false} | {limited:true, reason:string, remaining:number, notify:boolean}}
 * notify=true معناها: ابعت رسالة التنبيه مرة واحدة بس (عشان منعملش Spam بالرد).
 */
function checkRateLimit(userId, { chatId, isGroup = false, heavy = false, sticker = false, exempt = false } = {}) {
  const now = Date.now();

  if (!exempt) {
    const gaps = [['cooldown', lastCommand, R.commandGapMs]];
    if (heavy) gaps.push(['heavyCooldown', lastHeavy, R.heavyGapMs]);
    for (const [reason, map, gap] of gaps) {
      const hit = gapCheck(map, userId, gap, now);
      if (hit) {
        // التنبيه بيتبعت مرة واحدة لكل فترة انتظار
        const rec = map.get(userId);
        const notify = !rec.notified;
        rec.notified = true;
        return { limited: true, reason, ...hit, notify };
      }
    }
  }

  const checks = [];
  if (isGroup && chatId) checks.push(['group', getBucket(buckets.group, chatId, R.groupWindowMs, now), R.groupMax]);
  if (!exempt) {
    checks.push(['user', getBucket(buckets.user, userId, R.userWindowMs, now), R.userMax]);
    if (heavy) checks.push(['heavy', getBucket(buckets.heavy, userId, 60 * 1000, now), R.heavyMaxPerMin]);
    if (sticker) checks.push(['sticker', getBucket(buckets.sticker, userId, 60 * 60 * 1000, now), R.stickersPerHour]);
  }

  for (const [reason, b, max] of checks) {
    if (b.count >= max) {
      const notify = !b.notified;
      b.notified = true;
      return { limited: true, reason, remaining: Math.ceil((b.resetAt - now) / 1000), notify };
    }
  }

  for (const [, b] of checks) b.count++;
  if (!exempt) {
    lastCommand.set(userId, { at: now, notified: false });
    if (heavy) lastHeavy.set(userId, { at: now, notified: false });
  }
  return { limited: false };
}

function rateLimitMessage({ reason, remaining }) {
  const m = messages.rate;
  switch (reason) {
    case 'sticker': return m.sticker(remaining, R.stickersPerHour);
    case 'group': return m.group(remaining);
    case 'heavy': return m.heavy(remaining, R.heavyMaxPerMin);
    case 'heavyCooldown': return m.heavyCooldown(remaining);
    case 'cooldown': return m.cooldown(remaining);
    default: return m.user(remaining);
  }
}

/** للتجارب: يمسح كل العدادات. */
function _reset() {
  for (const map of [...Object.values(buckets), lastCommand, lastHeavy]) map.clear();
}

module.exports = { checkRateLimit, rateLimitMessage, _reset };
