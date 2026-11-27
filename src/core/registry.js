'use strict';

/**
 * سجل الأوامر. كل أمر بيتعرّف بملف مستقل في commands/user أو commands/admin
 * وبيتسجّل هنا بأسمائه العربية والإنجليزية الأصلية.
 */

const fs = require('fs');
const path = require('path');
const config = require('../config');

const PREFIX = config.bot.prefix;

/** توحيد الاسم: حروف صغيرة، من غير تشكيل ولا تطويل، وتوحيد أشكال الألف. */
function normalize(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .trim();
}

const commands = new Map(); // الاسم الطبيعي -> تعريف الأمر
const all = [];

function register(def) {
  if (!def || !def.name || typeof def.handler !== 'function') throw new Error('تعريف أمر غير صالح');
  all.push(def);
  for (const n of [def.name, ...(def.aliases || [])]) {
    const key = normalize(n);
    if (commands.has(key)) throw new Error(`اسم أمر متكرر: ${n}`);
    commands.set(key, def);
  }
}

function loadAll() {
  if (all.length) return;
  for (const dir of ['user', 'admin']) {
    const full = path.join(__dirname, '..', 'commands', dir);
    for (const f of fs.readdirSync(full).filter((x) => x.endsWith('.js')).sort()) {
      const mod = require(path.join(full, f));
      for (const def of [].concat(mod)) register({ ...def, ownerOnly: dir === 'admin' });
    }
  }
}

/**
 * @returns {null | {def, name:string, args:string}}
 * بيرجّع null لو الرسالة مش أمر. الأوامر لازم تبدأ بالبادئة (#).
 */
function parse(body) {
  const text = String(body || '').trim();
  if (!text.startsWith(PREFIX)) return null;
  const first = text.split(/\s+/, 1)[0];
  const name = normalize(first.slice(PREFIX.length));
  const def = commands.get(name);
  if (!def) return null;
  return { def, name, args: text.slice(first.length).trim() };
}

const list = () => all.slice();

module.exports = { loadAll, parse, list, normalize, register };
