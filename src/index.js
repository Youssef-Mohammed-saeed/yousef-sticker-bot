'use strict';

// أي ملف بيتعمل (جلسة / لوج / مؤقت) يكون خاص بصاحب الحساب بس
process.umask(0o077);

const { execFile } = require('child_process');
const config = require('./config');
const logger = require('./utils/logger');

function checkFfmpeg() {
  execFile(config.paths.ffmpeg, ['-hide_banner', '-encoders'], { timeout: 15000 }, (err, stdout) => {
    if (err) {
      logger.error('FFmpeg مش موجود! نفّذ في Termux: pkg install ffmpeg');
      return;
    }
    if (!/libwebp/.test(stdout)) logger.error('FFmpeg عندك من غير libwebp، فالاستيكرات مش هتشتغل.');
    if (!/libopus/.test(stdout)) logger.warn('FFmpeg من غير libopus، فالاستيكر بصوت مش هيشتغل.');
  });
}

process.on('unhandledRejection', (r) => logger.error(`Unhandled Rejection: ${r?.stack || r}`));
process.on('uncaughtException', (e) => logger.error(`Uncaught Exception: ${e?.stack || e}`));

const { connect, shutdown } = require('./core/connection');
const { hasOwners } = require('./core/owner');

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { logger.info('بقفل البوت...'); shutdown(); setTimeout(() => process.exit(0), 500).unref(); });
}

logger.info(`بدأ ${config.bot.name} | الناشر: ${config.sticker.publisher}`);
if (!hasOwners()) logger.warn('مفيش رقم مالك في OWNER_NUMBERS (ملف .env). أوامر الإدارة مش هتشتغل لحد ما تضيفه.');
checkFfmpeg();
connect();
