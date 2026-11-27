'use strict';

/**
 * استيكر من لينك (TikTok / Facebook / X) عن طريق yt-dlp (اختياري).
 * المنطق الأصلي محفوظ: تحميل بحد حجم ومدة، كشف الحدود السودا، وقص مربع.
 */

const { execFile } = require('child_process');
const { existsSync } = require('fs');
const config = require('../config');
const { messages } = require('../config/messages');
const { tempPath } = require('../utils/common');
const { runFfmpeg } = require('../core/ffmpegQueue');

const URL_RE = /https?:\/\/[^\s<>"“”]+/i;
const MAX_DOWNLOAD = '50M';
const MAX_LINK_SECONDS = 120;
const DOWNLOAD_TIMEOUT_MS = 90 * 1000;
const BORDER_MIN_PX = 8;
const TOP_BIAS = 0.2;
const ALLOWED_HOSTS = ['tiktok.com', 'facebook.com', 'fb.com', 'fb.watch', 'x.com', 'twitter.com'];
const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp']);
const path = require('path');

let ytDlpMissing = false;
execFile(config.paths.ytdlp, ['--version'], { timeout: 30 * 1000 }, (err) => {
  if (err?.code === 'ENOENT') ytDlpMissing = true;
}).on('error', () => { ytDlpMissing = true; });

const isYtDlpMissing = () => ytDlpMissing;

function isAllowedLink(url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return false; }
  return ALLOWED_HOSTS.some((d) => host === d || host.endsWith(`.${d}`));
}

function findLink(text) {
  const m = String(text || '').match(URL_RE);
  return m ? m[0] : null;
}

/** يشيل اللينك وكلمة completo/كامل ويرجّع النص الباقي. */
function parseLinkBody(text) {
  const noLink = String(text || '').replace(URL_RE, ' ');
  const word = '(?:completo|كامل)';
  const full = new RegExp(`(^|\\s)${word}(\\s|$)`, 'i').test(noLink);
  const body = noLink.replace(new RegExp(`(^|\\s)${word}(?=\\s|$)`, 'gi'), ' ').replace(/\s+/g, ' ').trim();
  return { body, full };
}

function userError(userMsg, detail) {
  return Object.assign(new Error(detail || userMsg), { userMsg });
}

function mapDownloadError(err) {
  const msg = `${err.stderr || ''} ${err.message || ''}`.toLowerCase();
  if (err.code === 'ENOENT') { ytDlpMissing = true; return userError(messages.linkNeedsYtDlp, 'yt-dlp missing'); }
  if (err.code === 101) return userError(messages.linkTooLong);
  if (err.killed) return userError(messages.linkTimeout);
  if (msg.includes('max-filesize') || msg.includes('larger than max')) return userError(messages.linkTooBig);
  if (msg.includes('private') || msg.includes('login') || msg.includes('cookies')) return userError(messages.linkPrivate);
  if (msg.includes('unsupported url')) return userError(messages.linkUnsupported);
  return userError(messages.linkFailed, `yt-dlp: ${(err.stderr || err.message || '').trim().slice(-300)}`);
}

function execYtDlp(args) {
  return new Promise((resolve, reject) => {
    execFile(config.paths.ytdlp, args, { timeout: DOWNLOAD_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) { err.stderr = String(stderr || ''); return reject(err); }
      resolve(String(stdout || ''));
    });
  });
}

/** @returns {Promise<{file:string,isVideo:boolean}>} */
async function downloadLink(url) {
  if (!/^https?:\/\//i.test(url)) throw userError(messages.linkInvalid);
  if (!isAllowedLink(url)) throw userError(messages.linkNotAllowed, `sitio no permitido: ${url}`);
  const base = tempPath('stk_link', '');
  const args = [
    '--no-playlist', '--no-warnings', '--no-progress', '-f', 'b', '-S', 'res:540', '-N', '4',
    '--max-filesize', MAX_DOWNLOAD,
    '--break-match-filters', `duration <=? ${MAX_LINK_SECONDS}`,
    '--ffmpeg-location', config.paths.ffmpeg,
    '-o', `${base}.%(ext)s`, '--print', 'after_move:filepath', '--no-simulate', '--', url,
  ];
  let out;
  try { out = await execYtDlp(args); } catch (err) { throw mapDownloadError(err); }
  const file = out.trim().split('\n').pop()?.trim();
  if (!file) throw userError(messages.linkTooBig, 'yt-dlp: no file');
  if (!existsSync(file)) throw userError(messages.linkFailed, 'yt-dlp: file missing');
  const ext = path.extname(file).slice(1).toLowerCase();
  return { file, isVideo: !IMAGE_EXTS.has(ext) };
}

async function detectBorders(file) {
  try {
    const { stderr } = await runFfmpeg(
      ['-t', '4', '-i', file, '-vf', 'cropdetect=limit=24:round=2:reset=0', '-an', '-f', 'null', '-'],
      { timeoutMs: 30 * 1000, allowFail: true, loglevel: 'info' },
    );
    const all = [...stderr.matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)];
    if (!all.length) return null;
    const [, w, h, x, y] = all[all.length - 1].map(Number);
    if (w < 32 || h < 32) return null;
    const src = stderr.match(/Video:.*?(\d{2,5})x(\d{2,5})/);
    if (src && Number(src[1]) - w <= BORDER_MIN_PX && Number(src[2]) - h <= BORDER_MIN_PX) return null;
    return `crop=${w}:${h}:${x}:${y}`;
  } catch {
    return null;
  }
}

async function buildLinkFilter(file, full) {
  const parts = [];
  const borders = await detectBorders(file);
  if (borders) parts.push(borders);
  if (!full) parts.push(`crop='min(iw,ih)':'min(iw,ih)':'(iw-ow)/2':'(ih-oh)*${TOP_BIAS}'`);
  return parts.join(',') || null;
}

module.exports = { findLink, isAllowedLink, parseLinkBody, downloadLink, buildLinkFilter, isYtDlpMissing };
