'use strict';

/** تحديد المالك: أرقام OWNER_NUMBERS في الإعدادات فقط. المستخدم العادي مبيقدرش يغيّرها. */

const fs = require('fs');
const path = require('path');
const config = require('../config');
const { jidNumber } = require('../utils/common');

const OWNERS = new Set(config.owners);

function isOwner(jid) {
  const n = jidNumber(jid);
  return !!n && OWNERS.has(n);
}

/** واتساب أحيانًا بيبعت LID بدل الرقم؛ بنحاول نرجّعه لرقم حقيقي من خريطة الجلسة. */
function phoneFromLid(jid) {
  const s = String(jid || '');
  if (!s.endsWith('@lid')) return null;
  const lid = jidNumber(s);
  if (!lid) return null;
  try {
    const file = path.join(config.paths.auth, `lid-mapping-${lid}_reverse.json`);
    return jidNumber(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
}

function isOwnerMessage(key, senderId) {
  const candidates = [senderId, key?.participantAlt, key?.remoteJidAlt, key?.senderPn, phoneFromLid(senderId)];
  return candidates.some((c) => c && isOwner(c));
}

const hasOwners = () => OWNERS.size > 0;

module.exports = { isOwner, isOwnerMessage, hasOwners };
