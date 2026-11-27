'use strict';

// Baileys بتتحمّل بـ import() لأنها ESM. كده باقي الملفات تتحمّل بدونها وتتختبر لوحدها.
let baileysPromise;

function loadBaileys() {
  if (!baileysPromise) {
    baileysPromise = import('@whiskeysockets/baileys').catch((error) => {
      baileysPromise = null;
      throw error;
    });
  }
  return baileysPromise;
}

const asyncExport = (name) => async (...args) => (await loadBaileys())[name](...args);

module.exports = {
  loadBaileys,
  downloadContentFromMessage: asyncExport('downloadContentFromMessage'),
  downloadMediaMessage: asyncExport('downloadMediaMessage'),
};
