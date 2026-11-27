'use strict';

/**
 * الإعدادات المركزية للبوت.
 * كل القيم تتقرأ من متغيرات البيئة (.env) مع قيم افتراضية آمنة.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');

// تحميل .env يدويًا (من غير مكتبة إضافية) لو الملف موجود
function loadDotEnv(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return; }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}
loadDotEnv(path.join(ROOT, '.env'));

const str = (k, d) => (process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : d);
const num = (k, d) => {
  const n = Number(process.env[k]);
  return Number.isFinite(n) && n > 0 ? n : d;
};
const digits = (s) => String(s || '').replace(/\D/g, '');

const DATA_DIR = path.resolve(ROOT, str('DATA_DIR', 'data'));

const config = {
  root: ROOT,
  bot: {
    name: str('BOT_NAME', 'Youssef Sticker Bot'),
    prefix: str('COMMAND_PREFIX', '#'),
  },
  sticker: {
    packName: str('STICKER_PACK_NAME', 'Youssef Stickers'),
    publisher: str('STICKER_PUBLISHER', 'Powered By Youssef'),
    size: 512,
    targetAnimatedBytes: 480 * 1024,
    targetStaticBytes: 280 * 1024,
  },
  owners: str('OWNER_NUMBERS', '').split(',').map(digits).filter(Boolean),
  pairingNumber: digits(str('PAIRING_NUMBER', '')),
  limits: {
    maxFileBytes: num('MAX_FILE_MB', 10) * 1024 * 1024,
    maxVideoSeconds: num('MAX_VIDEO_SECONDS', 12),
    maxCropBytes: num('MAX_CROP_VIDEO_MB', 50) * 1024 * 1024,
    maxCropDocBytes: num('MAX_CROP_VIDEO_MB', 50) * 2 * 1024 * 1024,
    maxCropSeconds: num('MAX_CROP_SECONDS', 300),
  },
  rate: {
    commandGapMs: num('COMMAND_COOLDOWN_SEC', 3) * 1000,
    heavyGapMs: num('HEAVY_COOLDOWN_SEC', 15) * 1000,
    userMax: num('USER_MAX_PER_WINDOW', 10),
    userWindowMs: num('USER_WINDOW_SEC', 10) * 1000,
    heavyMaxPerMin: num('HEAVY_MAX_PER_MINUTE', 3),
    stickersPerHour: num('STICKERS_PER_HOUR', 20),
    groupMax: num('GROUP_MAX_PER_WINDOW', 25),
    groupWindowMs: num('GROUP_WINDOW_SEC', 10) * 1000,
  },
  queue: {
    maxConcurrent: num('FFMPEG_MAX_CONCURRENT', 2),
    maxWaiting: num('FFMPEG_MAX_WAITING', 30),
    maxJobsPerUser: num('MAX_JOBS_PER_USER', 2),
    ffmpegTimeoutMs: num('FFMPEG_TIMEOUT_SEC', 120) * 1000,
  },
  tempMaxAgeMs: num('TEMP_MAX_AGE_MIN', 60) * 60 * 1000,
  paths: {
    data: DATA_DIR,
    auth: path.join(DATA_DIR, 'session'),
    temp: path.join(DATA_DIR, 'temp'),
    logs: path.join(DATA_DIR, 'logs'),
    settings: path.join(DATA_DIR, 'settings.json'),
    qr: path.join(DATA_DIR, 'qr.txt'),
    ffmpeg: str('FFMPEG_PATH', 'ffmpeg'),
    ytdlp: str('YTDLP_PATH', 'yt-dlp'),
  },
};

for (const dir of [config.paths.data, config.paths.temp, config.paths.logs]) {
  fs.mkdirSync(dir, { recursive: true });
}
// الجلسة: صلاحيات خاصة بصاحب الحساب بس
fs.mkdirSync(config.paths.auth, { recursive: true, mode: 0o700 });
try { fs.chmodSync(config.paths.auth, 0o700); } catch { /* مش كل نظام بيدعمها */ }

module.exports = config;
