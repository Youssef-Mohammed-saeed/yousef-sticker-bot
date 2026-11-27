'use strict';

/** فحص سريع للبيئة:  npm run check  */

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const config = require('../src/config');

let bad = 0;
const ok = (m) => console.log(`✅ ${m}`);
const warn = (m) => console.log(`⚠️  ${m}`);
const fail = (m) => { bad++; console.log(`❌ ${m}`); };

const major = Number(process.versions.node.split('.')[0]);
major >= 20 ? ok(`Node.js ${process.version}`) : fail(`محتاج Node.js 20+ (عندك ${process.version})`);

try {
  const enc = execFileSync(config.paths.ffmpeg, ['-hide_banner', '-encoders'], { encoding: 'utf8', timeout: 15000 });
  ok('FFmpeg موجود');
  /libwebp/.test(enc) ? ok('libwebp (الاستيكرات)') : fail('FFmpeg من غير libwebp');
  /libopus/.test(enc) ? ok('libopus (استيكر بصوت)') : warn('FFmpeg من غير libopus: الاستيكر بصوت مش هيشتغل');
  /libx264/.test(enc) ? ok('libx264 (#فيديو و #قص)') : warn('FFmpeg من غير libx264: #فيديو و #قص مش هيشتغلوا');
} catch {
  fail('FFmpeg مش موجود (Termux: pkg install ffmpeg)');
}

try {
  execFileSync(config.paths.ytdlp, ['--version'], { stdio: 'ignore', timeout: 15000 });
  ok('yt-dlp موجود (استيكر من لينك)');
} catch {
  warn('yt-dlp مش موجود (اختياري: pkg install yt-dlp)');
}

for (const dep of ['@whiskeysockets/baileys', 'pino', 'qrcode-terminal']) {
  fs.existsSync(path.join(config.root, 'node_modules', dep)) ? ok(`مكتبة ${dep}`) : fail(`مكتبة ${dep} مش متسطّبة (npm install)`);
}

config.owners.length ? ok(`المالك: ${config.owners.length} رقم`) : warn('OWNER_NUMBERS فاضي في .env (أوامر الإدارة مش هتشتغل)');
fs.existsSync(path.join(config.paths.auth, 'creds.json')) ? ok('فيه جلسة واتساب محفوظة') : warn('مفيش جلسة: شغّل bash start.sh واربط');
config.sticker.publisher ? ok(`الناشر: ${config.sticker.publisher}`) : fail('STICKER_PUBLISHER فاضي');

process.exit(bad ? 1 : 0);
