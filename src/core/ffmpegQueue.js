'use strict';

/**
 * طابور FFmpeg:
 *  - حد أقصى للعمليات المتزامنة (مهم على موبايل Termux).
 *  - حد أقصى للانتظار، وبعده بنرفض بلطف.
 *  - المالك ليه أولوية.
 *  - Timeout لكل عملية، وقتل العملية لو عدّت المهلة.
 */

const { execFile } = require('child_process');
const { AsyncLocalStorage } = require('async_hooks');
const config = require('../config');
const logger = require('../utils/logger');

const state = { active: 0, waiting: [] };
const priority = new AsyncLocalStorage();

const runWithPriority = (fn) => priority.run(true, fn);
const hasPriority = () => priority.getStore() === true;

class FfmpegBusyError extends Error {
  constructor() {
    super('ffmpeg queue full');
    this.code = 'BUSY';
  }
}

class FfmpegError extends Error {
  constructor(kind, detail) {
    super(`ffmpeg ${kind}: ${detail}`);
    this.kind = kind; // timeout | decode | no_video | other
  }
}

function acquire() {
  return new Promise((resolve, reject) => {
    const grant = () => {
      state.active++;
      let released = false;
      resolve(() => {
        if (released) return;
        released = true;
        state.active--;
        const next = state.waiting.shift();
        if (next) next.grant();
      });
    };
    if (state.active < config.queue.maxConcurrent) return grant();
    if (hasPriority()) {
      const i = state.waiting.findIndex((w) => !w.urgent);
      state.waiting.splice(i < 0 ? state.waiting.length : i, 0, { grant, urgent: true });
      return;
    }
    if (state.waiting.length >= config.queue.maxWaiting) return reject(new FfmpegBusyError());
    state.waiting.push({ grant, urgent: false });
  });
}

function classify(err, stderr) {
  const tail = String(stderr || '').trim().split('\n').slice(-3).join(' | ');
  if (err.killed || err.signal === 'SIGTERM' || err.signal === 'SIGKILL') return new FfmpegError('timeout', tail);
  if (/Invalid data found|moov atom not found|could not find codec|Error while decoding|Unsupported|Invalid argument/i.test(tail)) {
    return new FfmpegError('decode', tail);
  }
  if (/does not contain any stream|Stream map .* matches no streams/i.test(tail)) return new FfmpegError('no_video', tail);
  return new FfmpegError('other', `${err.message} ${tail}`.slice(0, 400));
}

/**
 * يشغّل ffmpeg بالـ args دي من خلال الطابور.
 * @returns {Promise<{stdout:string, stderr:string}>}
 */
async function runFfmpeg(args, { timeoutMs = config.queue.ffmpegTimeoutMs, allowFail = false, loglevel = 'error' } = {}) {
  const release = await acquire();
  try {
    return await new Promise((resolve, reject) => {
      execFile(
        config.paths.ffmpeg,
        ['-hide_banner', '-loglevel', loglevel, '-y', ...args],
        { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, killSignal: 'SIGKILL' },
        (err, stdout, stderr) => {
          if (err && !allowFail) {
            if (err.code === 'ENOENT') {
              logger.error('FFmpeg مش متسطّب أو المسار غلط. نفّذ: pkg install ffmpeg');
              return reject(new FfmpegError('other', 'ffmpeg غير موجود'));
            }
            return reject(classify(err, stderr));
          }
          resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
        },
      );
    });
  } finally {
    release();
  }
}

/** فحص سريع للملف (المدة، وجود صوت/فيديو، الأبعاد) من غير ffprobe. */
async function probe(file) {
  const release = await acquire();
  try {
    const stderr = await new Promise((resolve) => {
      execFile(config.paths.ffmpeg, ['-hide_banner', '-i', file], { timeout: 30000 }, (_e, _o, se) => resolve(String(se || '')));
    });
    const d = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    const videoLine = stderr.split('\n').find((l) => /Stream #\d+:\d+.*?: Video:/.test(l)) || '';
    const size = videoLine.match(/,\s*(\d{2,5})x(\d{2,5})/);
    return {
      hasAudio: /Stream #\d+:\d+.*?: Audio:/.test(stderr),
      hasVideo: !!videoLine,
      width: size ? Number(size[1]) : 0,
      height: size ? Number(size[2]) : 0,
      seconds: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0,
    };
  } finally {
    release();
  }
}

const stats = () => ({ active: state.active, waiting: state.waiting.length });

module.exports = { runFfmpeg, probe, runWithPriority, hasPriority, FfmpegBusyError, FfmpegError, stats };
