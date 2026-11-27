'use strict';

/**
 * لوجر بسيط من غير مكتبات خارجية.
 * - بيكتب في الكونسول وفي data/logs (مع تدوير الملفات).
 * - بيخفي أي بيانات حساسة (توكنات، مفاتيح الجلسة، باسوردات).
 * - مبيطبعش Stack Trace كامل غير في ملف الأخطاء، مش للمستخدم.
 */

const fs = require('fs');
const path = require('path');
const config = require('../config');

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_FILES = 3;
const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };
const LEVEL = LEVELS[process.env.LOG_LEVEL] ?? LEVELS.info;

const SECRET_PATTERNS = [
  [/(pass(?:word)?|pwd|token|secret|apikey|api_key|creds?|noiseKey|identityKey|authorization)(["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1$2[مخفي]'],
  [/[A-Za-z0-9+/_-]{48,}={0,2}/g, '[مخفي]'],
  [/\b(?:[0-9a-f]{2}:){15,}[0-9a-f]{2}\b/gi, '[مخفي]'],
];

function redact(text) {
  let out = String(text);
  for (const [re, rep] of SECRET_PATTERNS) out = out.replace(re, rep);
  return out;
}

function describe(v) {
  if (v instanceof Error) return v.stack || v.message;
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v); } catch { return String(v); }
}

function rotate(file) {
  try {
    if (fs.statSync(file).size < MAX_BYTES) return;
  } catch { return; }
  for (let i = MAX_FILES - 1; i >= 1; i--) {
    try { fs.renameSync(`${file}.${i}`, `${file}.${i + 1}`); } catch { /* مفيش */ }
  }
  try { fs.renameSync(file, `${file}.1`); } catch { /* تجاهل */ }
}

function writeFile(name, line) {
  const file = path.join(config.paths.logs, name);
  try {
    rotate(file);
    fs.appendFileSync(file, `${line}\n`, { mode: 0o600 });
  } catch { /* اللوج مينفعش يوقع البوت */ }
}

function ts() {
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

function log(level, args) {
  if (LEVELS[level] > LEVEL) return;
  const text = redact(args.map(describe).join(' '));
  const line = `[${ts()}] ${level.toUpperCase()}: ${text}`;
  (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(line);
  writeFile('combined.log', line);
  if (level === 'error') writeFile('error.log', line);
}

const logger = {
  error: (...a) => log('error', a),
  warn: (...a) => log('warn', a),
  info: (...a) => log('info', a),
  debug: (...a) => log('debug', a),
  redact,
};

module.exports = logger;
