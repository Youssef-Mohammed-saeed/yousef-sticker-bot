'use strict';

/** الاتصال بواتساب (Baileys): ربط بـ QR أو كود، حفظ الجلسة، وإعادة الاتصال التلقائي. */

const fs = require('fs');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const config = require('../config');
const logger = require('../utils/logger');
const { handleMessage } = require('./handler');
const { installSoundStickerSupport } = require('../services/soundSticker');
const { installSendLimiter } = require('./sendLimiter');
const { installGroupCache, cachedGroupMetadata } = require('./groupCache');
const { startTempCleaner } = require('./tempCleaner');

const EXIT_LOGGED_OUT = 3; // start.sh بيقف عند الكود ده ومبيعيدش التشغيل

let pairingNumber = config.pairingNumber;
let pairingAsked = !!pairingNumber;
let sessionReset = false;
let sock = null;
let connecting = false;
let reconnectTimer = null;
let reconnectAttempts = 0;
let pairingRequested = false;
let shuttingDown = false;

const sentIds = new Set();
function rememberSent(id) {
  if (!id) return;
  sentIds.add(id);
  if (sentIds.size > 500) sentIds.delete(sentIds.values().next().value);
}

function trackSentMessages(s) {
  const send = s.sendMessage.bind(s);
  s.sendMessage = async (jid, content, options) => {
    const sent = await send(jid, content, options);
    rememberSent(sent?.key?.id);
    return sent;
  };
  const relay = s.relayMessage.bind(s);
  s.relayMessage = async (jid, msg, options) => {
    rememberSent(options?.messageId);
    const id = await relay(jid, msg, options);
    rememberSent(id);
    return id;
  };
}

function ask(question) {
  const readline = require('readline');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (a) => { rl.close(); resolve(String(a || '').trim()); }));
}

/** سؤال تفاعلي (بس لو الشاشة تفاعلية): كود ولا QR؟ */
async function askPairingNumber() {
  if (!process.stdin.isTTY) return '';
  for (;;) {
    console.log('\nتحب تربط البوت إزاي؟\n1. بكود (الأسهل على الموبايل)\n2. بـ QR');
    const mode = await ask('اكتب 1 أو 2: ');
    if (mode === '2') return '';
    if (mode === '1') {
      for (;;) {
        console.log('\nاكتب رقم واتساب البوت بكود الدولة من غير + ولا مسافات (مثال: 201000000000)');
        const num = (await ask('الرقم: ')).replace(/\D/g, '');
        if (num.length >= 8 && num.length <= 15) return num;
        console.log('الرقم مش مظبوط يا نجم، جرب تاني.');
      }
    }
  }
}

function scheduleReconnect() {
  if (reconnectTimer || shuttingDown) return;
  const base = Math.min(5000 * (2 ** reconnectAttempts), 5 * 60 * 1000);
  const delay = Math.round(base * (0.8 + Math.random() * 0.4)); // jitter
  reconnectAttempts++;
  logger.info(`هحاول أتصل تاني بعد ${Math.round(delay / 1000)} ثانية...`);
  reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, delay);
}

async function connect() {
  if (connecting || shuttingDown) return;
  connecting = true;
  try {
    const {
      default: makeWASocket, useMultiFileAuthState, DisconnectReason,
      fetchLatestBaileysVersion, makeCacheableSignalKeyStore, Browsers, proto,
    } = await import('@whiskeysockets/baileys');
    installSoundStickerSupport(proto, logger);

    const silent = pino({ level: 'silent' });
    let { state, saveCreds } = await useMultiFileAuthState(config.paths.auth);

    // جلسة ناقصة (ربط اتقطع في النص) -> نبدأ نضيف
    if (!state.creds.registered && !sessionReset) {
      sessionReset = true;
      fs.rmSync(config.paths.auth, { recursive: true, force: true });
      fs.mkdirSync(config.paths.auth, { recursive: true, mode: 0o700 });
      ({ state, saveCreds } = await useMultiFileAuthState(config.paths.auth));
    }
    if (!state.creds.registered && !pairingAsked) {
      pairingAsked = true;
      pairingNumber = await askPairingNumber();
    }

    let version;
    try { ({ version } = await fetchLatestBaileysVersion()); } catch { /* هنستخدم الافتراضي */ }

    const current = makeWASocket({
      ...(version ? { version } : {}),
      browser: Browsers.ubuntu('Chrome'),
      logger: silent,
      auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, silent) },
      connectTimeoutMs: 60000,
      defaultQueryTimeoutMs: 0,
      keepAliveIntervalMs: 10000,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      getMessage: async () => undefined,
      cachedGroupMetadata,
    });
    installSendLimiter(current);
    trackSentMessages(current);
    installGroupCache(current);
    sock = current;

    current.ev.on('creds.update', saveCreds);

    if (!state.creds.registered && pairingNumber && !pairingRequested) {
      pairingRequested = true;
      setTimeout(async () => {
        try {
          const code = (await current.requestPairingCode(pairingNumber)).match(/.{1,4}/g).join('-');
          // الكود بيتطبع على الشاشة بس، ومبيتسجلش في ملفات اللوج
          console.log(`\n🔑 كود الربط: ${code}`);
          console.log('في واتساب: الإعدادات > الأجهزة المرتبطة > ربط جهاز > الربط برقم الهاتف بدلًا من ذلك');
        } catch (e) {
          pairingRequested = false;
          logger.error(`معرفتش أطلب كود الربط: ${e.message}`);
        }
      }, 3000);
    }

    current.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
      if (qr && !pairingNumber) {
        qrcode.generate(qr, { small: true });
        console.log('📷 امسح الـ QR من واتساب: الأجهزة المرتبطة > ربط جهاز');
      }
      if (connection === 'close') {
        if (current !== sock) return;
        const error = lastDisconnect?.error;
        const code = error?.output?.statusCode ?? error?.data?.reason ?? error?.statusCode;
        logger.warn(`الاتصال اتقفل. الكود: ${code}.`);
        if (code === 403) logger.error('الكود 403: واتساب موقّف الرقم ده.');
        if (code === DisconnectReason.loggedOut) {
          logger.error('واتساب قفل الجلسة (تسجيل خروج). امسح مجلد data/session وابدأ ربط جديد.');
          process.exit(EXIT_LOGGED_OUT);
        }
        if (code === DisconnectReason.restartRequired) reconnectAttempts = 0;
        if (!state.creds.registered) pairingRequested = false;
        scheduleReconnect();
      }
      if (connection === 'open') {
        reconnectAttempts = 0;
        if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
        logger.info(`✅ ${config.bot.name} اتصل وشغّال`);
        startTempCleaner();
      }
    });

    current.ev.on('messages.upsert', async ({ messages: msgs, type }) => {
      if (type === 'append' || type === 'prepend') return;
      for (const message of msgs || []) {
        try {
          await handleMessage(message, current, { sentIds });
        } catch (e) {
          logger.error(`خطأ في معالجة رسالة: ${e.message}`);
        }
      }
    });
  } catch (error) {
    logger.error(`معرفتش أبدأ الاتصال: ${error?.stack || error}`);
    scheduleReconnect();
  } finally {
    connecting = false;
  }
}

function shutdown() {
  shuttingDown = true;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  try { sock?.end?.(undefined); } catch { /* تجاهل */ }
}

module.exports = { connect, shutdown, EXIT_LOGGED_OUT };
