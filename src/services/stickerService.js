'use strict';

/**
 * إنشاء الاستيكر من صورة/فيديو (عادي أو بصوت).
 * المنطق الأصلي محفوظ: ضغط تدريجي لحد ما الحجم يدخل في حد واتساب،
 * واستخراج الصوت Opus + waveform للاستيكر بصوت.
 */

const fs = require('fs').promises;
const { existsSync } = require('fs');
const config = require('../config');
const logger = require('../utils/logger');
const { tempPath, safeUnlink } = require('../utils/common');
const { runFfmpeg } = require('../core/ffmpegQueue');
const { buildExif, injectExif } = require('./webpExif');

const S = config.sticker;
const SIZE = S.size;
const WAVEFORM_BARS = 32;
const FONT_SIZE = 48;
const MAX_CHARS_PER_LINE = 13;
const MAX_OVERLAY_CHARS = 60;

const BASE_FILTER =
  `scale=w=${SIZE}:h=${SIZE}:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba,` +
  `pad=width=${SIZE}:height=${SIZE}:x=(${SIZE}-iw)/2:y=(${SIZE}-ih)/2:color=0x00000000`;

const IMAGE_QUALITY = [80, 60, 40, 25];
const VIDEO_LEVELS = [
  { fps: 15, q: 40 }, { fps: 15, q: 18 }, { fps: 12, q: 8 },
  { fps: 12, q: 2 }, { fps: 10, q: 1 }, { fps: 8, q: 1 },
];
const SHORTER_SECONDS = [8, 5];

const FONT_FILE = [
  '/data/data/com.termux/files/usr/share/fonts/TTF/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  '/usr/share/fonts/truetype/freefont/FreeSansBold.ttf',
].find((f) => existsSync(f)) || null;

const imageOpts = (level) => [
  '-vcodec', 'libwebp', '-q:v', String(IMAGE_QUALITY[level]), '-compression_level', '6',
  '-preset', 'default', '-pix_fmt', 'yuva420p', '-an',
];

const videoOpts = (level, seconds) => [
  '-vcodec', 'libwebp', '-lossless', '0', '-compression_level', '6', '-qscale', String(VIDEO_LEVELS[level].q),
  '-preset', 'default', '-loop', '0', '-an', '-fps_mode', 'passthrough',
  '-auto-alt-ref', '0', '-pix_fmt', 'yuva420p', '-t', String(seconds),
];

function wrapText(text) {
  const lines = [];
  let current = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= MAX_CHARS_PER_LINE) current = candidate;
    else {
      if (current) lines.push(current);
      current = word.slice(0, MAX_CHARS_PER_LINE);
    }
  }
  if (current) lines.push(current);
  return lines;
}

const escapeFilter = (s) => s.replace(/[\\':[\],;%]/g, (c) => `\\${c}`);

function buildDrawtextFilter(text) {
  const escaped = wrapText(text.slice(0, MAX_OVERLAY_CHARS)).map(escapeFilter).join('\\n');
  const fontPart = FONT_FILE ? `fontfile='${escapeFilter(FONT_FILE)}':` : '';
  return `drawtext=${fontPart}text='${escaped}':fontcolor=white:fontsize=${FONT_SIZE}:` +
    'bordercolor=black:borderw=3:x=(w-text_w)/2:y=h-th-25';
}

/** يحوّل الملف لـ WebP بحجم مناسب للاستيكر (من غير بيانات EXIF). */
async function convertToWebP(input, isVideo, { overlayText = null, canShorten = true, preFilter = null, maxSeconds = config.limits.maxVideoSeconds } = {}) {
  const output = tempPath('stk_out', '.webp');
  const target = isVideo ? S.targetAnimatedBytes : S.targetStaticBytes;
  const levels = isVideo ? VIDEO_LEVELS.length : IMAGE_QUALITY.length;
  const textPart = overlayText ? `,${buildDrawtextFilter(overlayText)}` : '';
  const base = preFilter ? `${preFilter},${BASE_FILTER}` : BASE_FILTER;
  let best = null;

  const run = (filter, opts) => runFfmpeg(['-i', input, '-vf', filter, ...opts, '-f', 'webp', output]);

  try {
    for (let level = 0; level < levels; level++) {
      const filter = isVideo ? `${base},fps=${VIDEO_LEVELS[level].fps}${textPart}` : `${base}${textPart}`;
      await run(filter, isVideo ? videoOpts(level, maxSeconds) : imageOpts(level));
      const result = await fs.readFile(output);
      if (result.length <= target) return result;
      if (!best || result.length < best.length) best = result;
      if (isVideo && result.length > target * 1.8 && level + 2 < levels) level++;
    }
    if (isVideo && canShorten) {
      const last = VIDEO_LEVELS.length - 1;
      const filter = `${base},fps=${VIDEO_LEVELS[last].fps}${textPart}`;
      for (const seconds of SHORTER_SECONDS) {
        if (seconds >= maxSeconds) continue;
        await run(filter, videoOpts(last, seconds));
        const result = await fs.readFile(output);
        if (result.length <= target) return result;
        if (result.length < best.length) best = result;
      }
    }
    logger.warn(`الاستيكر فضل ${(best.length / 1024).toFixed(0)}KB بعد أقصى ضغط`);
    return best;
  } finally {
    await safeUnlink(output);
  }
}

function oggOpusDuration(buf) {
  try {
    const last = buf.lastIndexOf('OggS');
    const head = buf.indexOf('OpusHead');
    if (last < 0 || head < 0) return null;
    const granule = Number(buf.readBigUInt64LE(last + 6));
    return Math.max(0, granule - buf.readUInt16LE(head + 10)) / 48000;
  } catch {
    return null;
  }
}

async function audioWaveform(oggPath) {
  const pcmPath = tempPath('stk_pcm', '.pcm');
  try {
    await runFfmpeg(['-i', oggPath, '-f', 's16le', '-ac', '1', '-ar', '8000', pcmPath]);
    const pcm = await fs.readFile(pcmPath);
    const samples = pcm.length >> 1;
    if (!samples) return null;
    const per = Math.max(1, Math.floor(samples / WAVEFORM_BARS));
    const peaks = new Array(WAVEFORM_BARS).fill(0);
    for (let b = 0; b < WAVEFORM_BARS; b++) {
      const end = Math.min(samples, (b + 1) * per);
      for (let i = b * per; i < end; i++) {
        const v = Math.abs(pcm.readInt16LE(i * 2));
        if (v > peaks[b]) peaks[b] = v;
      }
    }
    const max = Math.max(...peaks) || 1;
    return Buffer.from(peaks.map((p) => Math.round((p / max) * 99)));
  } catch {
    return null;
  } finally {
    await safeUnlink(pcmPath);
  }
}

/** يستخرج الصوت كـ Ogg/Opus. بيرجع null لو الفيديو مفيهوش صوت. */
async function extractAudio(input, seconds, maxSeconds = config.limits.maxVideoSeconds) {
  const output = tempPath('stk_aud', '.ogg');
  const duration = Math.min(seconds || maxSeconds, maxSeconds);
  try {
    await runFfmpeg([
      '-i', input, '-vn', '-map', '0:a:0', '-af', 'aresample=48000:async=1:first_pts=0',
      '-t', String(duration), '-c:a', 'libopus', '-b:a', '48k',
      '-ac', '1', '-ar', '48000', '-application', 'audio', '-map_metadata', '-1', '-f', 'ogg', output,
    ]);
    const audio = await fs.readFile(output);
    const real = oggOpusDuration(audio);
    if (audio.length <= 1024 || (real !== null && real < 0.3)) return null;
    const waveform = await audioWaveform(output);
    return { audio, seconds: Math.max(1, Math.round(real ?? duration)), waveform };
  } catch (e) {
    if (e.kind !== 'no_video' && !/stream|matches no|0:a:0/i.test(e.message)) logger.warn(`[استيكر بصوت] فشل استخراج الصوت: ${e.message}`);
    return null;
  } finally {
    await safeUnlink(output);
  }
}

/** يضيف اسم الحزمة والناشر (Powered By Youssef) للـ WebP. */
function addMetadata(webpBuffer) {
  try {
    return injectExif(webpBuffer, buildExif({ packName: S.packName, publisher: S.publisher }));
  } catch (e) {
    logger.error(`فشل إضافة بيانات الاستيكر: ${e.message}`);
    return webpBuffer;
  }
}

/**
 * الدالة الرئيسية.
 * @returns {Promise<{sticker:Buffer, sound:null|{audio:Buffer,seconds:number,waveform:Buffer|null}}>}
 */
async function createSticker({ input, isVideo, overlayText, withSound, preFilter, seconds }) {
  const audioJob = withSound ? extractAudio(input, seconds) : null;
  let webp;
  try {
    webp = await convertToWebP(input, isVideo, { overlayText, canShorten: !withSound, preFilter });
  } finally {
    // نستنى مهمة الصوت حتى لو التحويل فشل، عشان مفيش ملفات تفضل معلّقة
    if (audioJob) await audioJob.catch(() => {});
  }
  const sound = audioJob ? await audioJob : null;
  return { sticker: addMetadata(webp), sound };
}

module.exports = {
  createSticker, convertToWebP, extractAudio, addMetadata,
  buildDrawtextFilter, oggOpusDuration, MAX_OVERLAY_CHARS, FONT_FILE,
};
