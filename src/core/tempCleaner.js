const fs = require('fs');
const config = require('../config');
const logger = require('../utils/logger');

const TEMP_DIR = config.paths.temp;
const MAX_AGE = config.tempMaxAgeMs;
const INTERVAL = 30 * 60 * 1000;

function runCleanup() {
  const now = Date.now();
  let files = 0;
  let bytes = 0;
  let entries;
  try { entries = fs.readdirSync(TEMP_DIR); } catch { return; }
  for (const name of entries) {
    const full = require('path').join(TEMP_DIR, name);
    let st;
    try { st = fs.lstatSync(full); } catch { continue; }
    if (now - st.mtimeMs < MAX_AGE) continue;
    try {
      if (st.isDirectory()) fs.rmSync(full, { recursive: true, force: true });
      else fs.unlinkSync(full);
      files++;
      bytes += st.isDirectory() ? 0 : st.size;
    } catch (e) {
      if (e.code !== 'ENOENT') logger.warn(`[tempCleaner] معرفتش أمسح ${full}: ${e.message}`);
    }
  }
  if (files) logger.info(`[tempCleaner] اتمسح ${files} ملف مؤقت (${(bytes / 1048576).toFixed(1)} MB).`);
}

function startTempCleaner() {
  if (global.__tempCleanerTimer) return;
  try { runCleanup(); } catch (e) { logger.error('[tempCleaner] ' + e.message); }
  global.__tempCleanerTimer = setInterval(() => {
    try { runCleanup(); } catch (e) { logger.error('[tempCleaner] ' + e.message); }
  }, INTERVAL);
  global.__tempCleanerTimer.unref?.();
}

module.exports = { startTempCleaner, runCleanup };
