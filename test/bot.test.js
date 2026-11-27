'use strict';

/**
 * اختبارات بتشغّل المعالج الحقيقي + FFmpeg الحقيقي، مع socket وهمي.
 * اللي مش بيتختبر هنا: الاتصال الفعلي بواتساب (Baileys) والإرسال الحقيقي للسيرفر.
 */

const os = require('os');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const test = require('node:test');
const assert = require('node:assert/strict');

// --- بيئة معزولة ---
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'ysb-'));
Object.assign(process.env, {
  DATA_DIR: DATA,
  OWNER_NUMBERS: '201000000000, +20 111 111 1111',
  COMMAND_COOLDOWN_SEC: '0.001', HEAVY_COOLDOWN_SEC: '0.001',
  USER_MAX_PER_WINDOW: '1000', HEAVY_MAX_PER_MINUTE: '1000', STICKERS_PER_HOUR: '1000',
  LOG_LEVEL: 'error',
});

// --- Baileys وهمية (لازم قبل تحميل أي أمر) ---
const baileysUtil = require('../src/utils/baileys');
baileysUtil.downloadContentFromMessage = async (content) => {
  if (content._fail) throw new Error('network down');
  const buf = fs.readFileSync(content._file);
  return (async function* () { for (let i = 0; i < buf.length; i += 4096) yield buf.subarray(i, i + 4096); })();
};
const soundMod = require('../src/services/soundSticker');
const soundCalls = [];
soundMod.sendSoundSticker = async (sock, jid, payload) => { soundCalls.push({ jid, payload }); };

const config = require('../src/config');
const { messages, helpMessage } = require('../src/config/messages');
const registry = require('../src/core/registry');
const rate = require('../src/core/rateLimit');
const { handleMessage } = require('../src/core/handler');
const { readStickerMeta } = require('../src/services/webpExif');
const logger = require('../src/utils/logger');

const HAS_FFMPEG = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const FX = path.join(DATA, 'fx');
fs.mkdirSync(FX);
const ff = (...a) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...a]);
if (HAS_FFMPEG) {
  ff('-f', 'lavfi', '-i', 'testsrc=size=300x200', '-frames:v', '1', path.join(FX, 'img.jpg'));
  ff('-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path.join(FX, 'sound.mp4'));
  ff('-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(FX, 'silent.mp4'));
  fs.writeFileSync(path.join(FX, 'corrupt.mp4'), Buffer.from('this is not a video at all'.repeat(50)));
}

// --- أدوات الاختبار ---
function makeSock({ failSend = false } = {}) {
  const calls = [];
  let n = 0;
  return {
    calls,
    async sendMessage(jid, content, opts) {
      if (failSend) throw new Error('connection closed');
      calls.push({ jid, content, opts });
      return { key: { id: `OUT${++n}`, remoteJid: jid } };
    },
    async groupFetchAllParticipating() {
      return { 'g1@g.us': { id: 'g1@g.us', subject: 'شلة الأصحاب' }, 'g2@g.us': { id: 'g2@g.us', subject: 'الشغل' } };
    },
  };
}
let idc = 0;
const base = (over = {}) => ({
  key: { id: `MSG${++idc}`, remoteJid: '201222222222@s.whatsapp.net', fromMe: false, ...over.key },
  pushName: 'مستخدم',
  message: over.message,
});
const text = (t, o) => base({ ...o, message: { conversation: t } });
const imageMsg = (caption, file = 'img.jpg', o) => base({ ...o, message: { imageMessage: { mimetype: 'image/jpeg', caption, fileLength: fs.statSync(path.join(FX, file)).size, _file: path.join(FX, file) } } });
const videoMsg = (caption, file, o) => base({ ...o, message: { videoMessage: { mimetype: 'video/mp4', caption, seconds: 3, fileLength: fs.statSync(path.join(FX, file)).size, _file: path.join(FX, file) } } });
const texts = (sock) => sock.calls.filter((c) => c.content.text).map((c) => c.content.text);
const stickers = (sock) => sock.calls.filter((c) => c.content.sticker);
const tempFiles = () => fs.readdirSync(config.paths.temp);
const fresh = () => { rate._reset(); };

// ================= الإعدادات والهوية =================
test('الإعدادات: الناشر الافتراضي = Powered By Youssef وأرقام المالك متنضّفة', () => {
  assert.equal(config.sticker.publisher, 'Powered By Youssef');
  assert.deepEqual(config.owners, ['201000000000', '201111111111']);
  assert.ok(config.paths.auth.startsWith(DATA));
  if (process.platform !== 'win32') assert.equal(fs.statSync(config.paths.auth).mode & 0o777, 0o700);
});

test('مفيش أي إشارة للاسم القديم في كود المشروع', () => {
  const root = path.join(__dirname, '..');
  const bad = [];
  const walk = (d) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', 'data', '.git'].includes(f.name)) continue;
      const p = path.join(d, f.name);
      if (f.isDirectory()) walk(p);
      else if (/\.(js|json|md|sh|example)$/.test(f.name) && !p.endsWith('bot.test.js') && /botstickers|OPglobal|ᴏɴᴇ ᴘɪᴇᴄᴇ/i.test(fs.readFileSync(p, 'utf8'))) bad.push(p);
    }
  };
  walk(root);
  assert.deepEqual(bad, []);
});

// ================= الأوامر =================
test('الأوامر العربية والإنجليزية الأصلية كلها متسجلة', () => {
  registry.loadAll();
  const expect = {
    استيكر: ['#استيكر', '#s', '#sticker', '#stiker'], استيكر_بصوت: ['#استيكر_بصوت', '#s+a'],
    صورة: ['#صورة', '#toimg', '#stickertoimg', '#s2img'], فيديو: ['#فيديو', '#tomp4', '#stickertovideo', '#s2mp4'],
    قص: ['#قص', '#recortar', '#1:1', '#1x1', '#square'], اسم_الاستيكر: ['#اسم_الاستيكر', '#s-name'], مساعدة: ['#مساعدة', '#help'],
    الجروبات: ['#الجروبات', '#grupos'], الخاص: ['#الخاص', '#privado'], قائمة_الجروبات: ['#قائمة_الجروبات', '#listagrupos'],
    سماح: ['#سماح', '#permitir'], منع: ['#منع', '#quitar'],
  };
  for (const [name, inputs] of Object.entries(expect)) for (const i of inputs) assert.equal(registry.parse(i)?.def.name, name, i);
  assert.equal(registry.parse('#مجهول'), null);
  assert.equal(registry.parse('استيكر'), null);
  assert.equal(registry.parse('#اسْتِيكر')?.def.name, 'استيكر', 'تشكيل');
});

test('المساعدة: تشمل كل الأوامر، وأوامر المالك للمالك بس', () => {
  const user = helpMessage({ isOwner: false });
  const owner = helpMessage({ isOwner: true });
  for (const c of ['#استيكر', '#استيكر_بصوت', '#صورة', '#فيديو', '#قص', '#اسم_الاستيكر', '#مساعدة']) assert.ok(user.includes(c), c);
  assert.ok(!user.includes('#سماح') && owner.includes('#سماح') && owner.includes('#قائمة_الجروبات'));
  assert.ok(!/ستكر/.test(user + owner), 'لازم "استيكر" مش "ستكر"');
});

test('رسائل البوت: مفيش إسباني ولا إنجليزي مكشوف للمستخدم', () => {
  const all = JSON.stringify(messages) + helpMessage({ isOwner: true });
  assert.ok(!/[áéíóúñ¿¡]/.test(all));
});

// ================= الحماية =================
test('Rate limit: حد المستخدم، تنبيه مرة واحدة، المالك معفي، وحد التحويلات الثقيلة', () => {
  const { spawnSync } = require('child_process');
  const code = `
    process.env.DATA_DIR=${JSON.stringify(path.join(DATA, 'rl2'))};
    process.env.COMMAND_COOLDOWN_SEC='0.0001'; process.env.HEAVY_COOLDOWN_SEC='0.0001';
    process.env.USER_MAX_PER_WINDOW='3'; process.env.HEAVY_MAX_PER_MINUTE='2'; process.env.STICKERS_PER_HOUR='100';
    const r=require(${JSON.stringify(path.join(__dirname, '../src/core/rateLimit'))});
    const sleep=()=>{const t=Date.now();while(Date.now()-t<3);};
    const out={};
    const seq=[];for(let i=0;i<5;i++){seq.push(r.checkRateLimit('u1',{chatId:'c'}));sleep();}
    out.userSeq=seq.map(x=>x.limited?x.reason+':'+x.notify:'ok');
    out.owner=Array.from({length:50},()=>r.checkRateLimit('own',{exempt:true}).limited).some(Boolean);
    const h=[];for(let i=0;i<4;i++){h.push(r.checkRateLimit('u2',{chatId:'c',heavy:true}));sleep();}
    out.heavy=h.map(x=>x.limited?x.reason:'ok');
    console.log(JSON.stringify(out));process.exit(0)`;
  const res = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
  const out = JSON.parse(res.stdout.trim() || '{}');
  assert.deepEqual(out.userSeq, ['ok', 'ok', 'ok', 'user:true', 'user:false'], res.stderr);
  assert.equal(out.owner, false, 'المالك معفي');
  assert.deepEqual(out.heavy, ['ok', 'ok', 'heavy', 'heavy']);
  assert.match(rate.rateLimitMessage({ reason: 'user', remaining: 5 }), /نجم/);
});

test('Rate limit الحقيقي بالقيم الافتراضية: أمرين ورا بعض يتحجب التاني', async () => {
  const { spawnSync } = require('child_process');
  const code = `
    process.env.DATA_DIR=${JSON.stringify(path.join(DATA, 'rl'))};
    const r=require(${JSON.stringify(path.join(__dirname, '../src/core/rateLimit'))});
    const a=r.checkRateLimit('u',{chatId:'c'}), b=r.checkRateLimit('u',{chatId:'c'});
    console.log(JSON.stringify([a.limited,b.limited,b.reason]));
    process.exit(0)`;
  const out = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
  assert.equal(out.stdout.trim(), '[false,true,"cooldown"]', out.stderr);
});

test('اللوجر بيخفي بيانات الجلسة والتوكنات', () => {
  const r = logger.redact('creds={"noiseKey":"x"} token=abc123 password: hunter2 ' + 'Z'.repeat(80));
  assert.ok(!/abc123|hunter2|ZZZZZZZZ/.test(r), r);
});

// ================= المعالج + الوسائط (FFmpeg حقيقي) =================
const ff_test = (name, fn) => test(name, { skip: !HAS_FFMPEG && 'FFmpeg مش موجود' }, fn);

ff_test('#استيكر على صورة: استيكر WebP 512 بـ Powered By Youssef + رسائل الحالة', async () => {
  fresh();
  const sock = makeSock();
  await handleMessage(imageMsg('#استيكر'), sock);
  const st = stickers(sock);
  assert.equal(st.length, 1);
  const meta = readStickerMeta(st[0].content.sticker);
  assert.equal(meta['sticker-pack-publisher'], 'Powered By Youssef');
  assert.equal(meta['sticker-pack-name'], 'Youssef Stickers');
  const t = texts(sock);
  assert.ok(t.includes(messages.received) && t.includes(messages.preparing) && t.includes(messages.done) && t.includes(messages.sent), t.join('|'));
  assert.deepEqual(tempFiles(), [], 'الملفات المؤقتة اتمسحت');
  assert.ok(!sock.calls.some((c) => /Error|at .*\.js/.test(JSON.stringify(c.content))), 'مفيش Stack Trace');
});

ff_test('الأمر الإنجليزي الأصلي #s بيشتغل زي العربي + نص فوق الاستيكر', async () => {
  fresh();
  const sock = makeSock();
  await handleMessage(imageMsg('#s "يا نجم"'), sock);
  assert.equal(stickers(sock).length, 1);
  assert.deepEqual(tempFiles(), []);
});

ff_test('#استيكر على فيديو: استيكر متحرك، والناشر مش اسم المستخدم', async () => {
  fresh();
  const sock = makeSock();
  await handleMessage(videoMsg('#استيكر', 'silent.mp4'), sock);
  const st = stickers(sock);
  assert.equal(st.length, 1);
  assert.equal(readStickerMeta(st[0].content.sticker)['sticker-pack-publisher'], 'Powered By Youssef');
  assert.ok(st[0].content.sticker.includes(Buffer.from('ANIM')), 'متحرك');
  assert.deepEqual(tempFiles(), []);
});

ff_test('#استيكر_بصوت: بيبعت الصوت مع الاستيكر (مش استيكر عادي)', async () => {
  fresh();
  soundCalls.length = 0;
  const sock = makeSock();
  await handleMessage(videoMsg('#استيكر_بصوت', 'sound.mp4'), sock);
  assert.equal(soundCalls.length, 1);
  const p = soundCalls[0].payload;
  assert.ok(p.audio.length > 1024 && p.seconds >= 1 && p.waveform?.length === 32);
  assert.ok(p.audio.toString('latin1', 0, 4) === 'OggS');
  assert.equal(readStickerMeta(p.sticker)['sticker-pack-publisher'], 'Powered By Youssef');
  assert.equal(stickers(sock).length, 0, 'مفيش استيكر عادي اتبعت');
  assert.deepEqual(tempFiles(), []);
});

ff_test('#s+a على فيديو من غير صوت: بيرجع لاستيكر عادي ويقول للمستخدم', async () => {
  fresh();
  soundCalls.length = 0;
  const sock = makeSock();
  await handleMessage(videoMsg('#s+a', 'silent.mp4'), sock);
  assert.equal(soundCalls.length, 0);
  assert.equal(stickers(sock).length, 1);
  assert.ok(texts(sock).includes(messages.noAudioFallback));
});

ff_test('#استيكر_بصوت على صورة: رفض بمصري', async () => {
  fresh();
  const sock = makeSock();
  await handleMessage(imageMsg('#استيكر_بصوت'), sock);
  assert.ok(texts(sock).includes(messages.needVideoForSound));
  assert.equal(stickers(sock).length, 0);
});

ff_test('ملف فيديو بايظ: رسالة مفهومة، من غير تفاصيل تقنية، والمؤقتات اتنضفت', async () => {
  fresh();
  const sock = makeSock();
  await handleMessage(videoMsg('#استيكر', 'corrupt.mp4'), sock);
  const t = texts(sock).join('\n');
  assert.ok(t.includes(messages.decodeError), t);
  assert.ok(!/ffmpeg|Invalid data|\.mp4|Error:/i.test(t));
  assert.deepEqual(tempFiles(), []);
});

ff_test('حد حجم الملف: بيترفض قبل التحميل', async () => {
  fresh();
  const sock = makeSock();
  const m = imageMsg('#استيكر');
  m.message.imageMessage.fileLength = config.limits.maxFileBytes + 1;
  await handleMessage(m, sock);
  assert.match(texts(sock).join(''), /تقيل/);
  assert.equal(stickers(sock).length, 0);
});

ff_test('Reply على صورة بـ #استيكر (ميديا مقتبسة)', async () => {
  fresh();
  const sock = makeSock();
  const quoted = { imageMessage: imageMsg('', 'img.jpg').message.imageMessage };
  const m = base({ message: { extendedTextMessage: { text: '#استيكر', contextInfo: { quotedMessage: quoted } } } });
  await handleMessage(m, sock);
  assert.equal(stickers(sock).length, 1);
});

ff_test('انقطاع الشبكة أثناء تحميل الملف: رسالة مصرية ومفيش crash', async () => {
  fresh();
  const sock = makeSock();
  const m = imageMsg('#استيكر');
  m.message.imageMessage._fail = true;
  await handleMessage(m, sock);
  assert.ok(texts(sock).length >= 1 && !texts(sock).join('').includes('network down'));
  assert.deepEqual(tempFiles(), []);
});

ff_test('فشل الإرسال نفسه (الاتصال مقفول): البوت مبيقعش', async () => {
  fresh();
  const sock = makeSock({ failSend: true });
  await assert.doesNotReject(handleMessage(imageMsg('#استيكر'), sock));
  assert.deepEqual(tempFiles(), []);
});

ff_test('منع تكرار نفس الرسالة (إعادة تسليم واتساب)', async () => {
  fresh();
  const sock = makeSock();
  const m = imageMsg('#استيكر');
  await handleMessage(m, sock);
  await handleMessage(m, sock);
  assert.equal(stickers(sock).length, 1);
});

test('حد المهام المتزامنة لكل مستخدم (jobGuard): الثالثة بتترفض والإفراج بيفتح مكان', () => {
  const { acquireUserSlot } = require('../src/core/jobGuard');
  const max = config.queue.maxJobsPerUser;
  const slots = Array.from({ length: max }, () => acquireUserSlot('slot-user'));
  assert.ok(slots.every(Boolean));
  assert.equal(acquireUserSlot('slot-user'), null, 'فوق الحد');
  assert.ok(acquireUserSlot('someone-else'), 'مستخدم تاني مش متأثر');
  slots[0]();
  slots[0](); // release مرتين مفيش ضرر
  const again = acquireUserSlot('slot-user');
  assert.ok(again, 'اتفتح مكان');
  assert.equal(acquireUserSlot('slot-user'), null);
  assert.ok(acquireUserSlot('slot-user', { exempt: true }), 'المالك معفي');
});

ff_test('الحماية في المعالج: رسايل متزامنة من نفس المستخدم مبتعملش أكتر من استيكر', async () => {
  fresh();
  const sock = makeSock();
  const mk = () => imageMsg('#استيكر', 'img.jpg', { key: { remoteJid: '201333333333@s.whatsapp.net' } });
  await Promise.all([1, 2, 3, 4].map(() => handleMessage(mk(), sock)));
  const n = stickers(sock).length;
  assert.ok(n >= 1 && n <= config.queue.maxJobsPerUser, `stickers=${n}`);
  assert.deepEqual(tempFiles(), []);
});

ff_test('#صورة و #فيديو: تحويل الاستيكر راجع صورة PNG وفيديو MP4', async () => {
  fresh();
  const s1 = makeSock();
  await handleMessage(videoMsg('#استيكر', 'silent.mp4'), s1);
  const stickerFile = path.join(FX, 'out.webp');
  fs.writeFileSync(stickerFile, stickers(s1)[0].content.sticker);
  const stk = { stickerMessage: { _file: stickerFile, isAnimated: true } };
  const reply = (cmd) => base({ message: { extendedTextMessage: { text: cmd, contextInfo: { quotedMessage: stk } } } });

  fresh();
  const s2 = makeSock();
  await handleMessage(reply('#صورة'), s2);
  const img = s2.calls.find((c) => c.content.image);
  assert.equal(img.content.image.toString('latin1', 1, 4), 'PNG');

  fresh();
  const s3 = makeSock();
  await handleMessage(reply('#فيديو'), s3);
  const vid = s3.calls.find((c) => c.content.video);
  assert.ok(vid && vid.content.gifPlayback && vid.content.video.length > 1000);
  assert.deepEqual(tempFiles(), []);

  fresh();
  const s4 = makeSock();
  await handleMessage(base({ message: { conversation: '#صورة' } }), s4);
  assert.ok(texts(s4).includes(messages.needStickerImage));
});

ff_test('#قص (1:1): الأبعاد مربعة في الأوضاع التلاتة (عربي وإسباني)', async () => {
  for (const arg of ['', 'بارات', 'بلور', 'blur']) {
    fresh();
    const sock = makeSock();
    await handleMessage(videoMsg(`#قص ${arg}`.trim(), 'sound.mp4'), sock);
    const v = sock.calls.find((c) => c.content.video);
    assert.ok(v, `mode ${arg}`);
    const f = path.join(FX, `crop_${arg || 'x'}.mp4`);
    fs.writeFileSync(f, v.content.video);
    const out = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f]).toString().trim();
    const [w, h] = out.split(',').map(Number);
    assert.equal(w, h, `${arg}: ${out}`);
  }
  assert.deepEqual(tempFiles(), []);
});

// ================= الصلاحيات =================
test('أوامر الإدارة: المستخدم العادي ممنوع، المالك مسموح، وإعداداته مش بتتغير', async () => {
  fresh();
  const s1 = makeSock();
  await handleMessage(text('#الجروبات off'), s1);
  assert.deepEqual(texts(s1), [messages.ownerOnly]);
  assert.equal(require('../src/core/settingsStore').getSetting('groups'), true);

  fresh();
  const s2 = makeSock();
  await handleMessage(text('#الجروبات off', { key: { remoteJid: '201000000000@s.whatsapp.net' } }), s2);
  assert.deepEqual(texts(s2), [messages.groupsOff]);
  assert.equal(require('../src/core/settingsStore').getSetting('groups'), false);

  // بعد الإيقاف: جروب عادي مبيتجاوبش، والمالك لسه شغّال
  fresh();
  const s3 = makeSock();
  await handleMessage(text('#مساعدة', { key: { remoteJid: 'g1@g.us', participant: '201555555555@s.whatsapp.net' } }), s3);
  assert.equal(s3.calls.length, 0);
  fresh();
  const s4 = makeSock();
  await handleMessage(text('#مساعدة', { key: { remoteJid: 'g1@g.us', participant: '201000000000@s.whatsapp.net' } }), s4);
  assert.equal(s4.calls.length, 1);
  fresh();
  await handleMessage(text('#الجروبات on', { key: { remoteJid: '201000000000@s.whatsapp.net' } }), makeSock());
});

test('قائمة الجروبات + سماح + منع بالأسماء العربية', async () => {
  const owner = { key: { remoteJid: '201000000000@s.whatsapp.net' } };
  fresh(); let s = makeSock();
  await handleMessage(text('#قائمة_الجروبات', owner), s);
  assert.match(texts(s)[0], /1\. الشغل[\s\S]*2\. شلة الأصحاب/);
  fresh(); s = makeSock();
  await handleMessage(text('#سماح 2', owner), s);
  assert.equal(texts(s)[0], messages.allowedFirst('شلة الأصحاب'));
  fresh(); s = makeSock();
  await handleMessage(text('#سماح 9', owner), s);
  assert.equal(texts(s)[0], messages.noSuchGroup);
  fresh(); s = makeSock();
  await handleMessage(text('#منع 2', owner), s);
  assert.equal(texts(s)[0], messages.removedLast('شلة الأصحاب'));
});

test('أمر غير معروف: في الخاص يرشد للمساعدة، في الجروب يسكت', async () => {
  fresh(); let s = makeSock();
  await handleMessage(text('#حاجة_غريبة'), s);
  assert.deepEqual(texts(s), [messages.unknownCommand]);
  fresh(); s = makeSock();
  await handleMessage(text('#حاجة_غريبة', { key: { remoteJid: 'g1@g.us', participant: '201555555555@s.whatsapp.net' } }), s);
  assert.equal(s.calls.length, 0);
  fresh(); s = makeSock();
  await handleMessage(text('كلام عادي'), s);
  assert.equal(s.calls.length, 0);
});

test('رسائل البوت نفسه (sentIds) مبتتنفذش', async () => {
  fresh();
  const s = makeSock();
  const m = text('#مساعدة', { key: { fromMe: true } });
  await handleMessage(m, s, { sentIds: new Set([m.key.id]) });
  assert.equal(s.calls.length, 0);
});

// ================= اسم الاستيكر =================
test('#اسم_الاستيكر: بيغيّر الاسم والصانع في WebP', async () => {
  fresh();
  const f = path.join(FX, 'src.webp');
  const { injectExif, buildExif } = require('../src/services/webpExif');
  if (HAS_FFMPEG) {
    ff('-i', path.join(FX, 'img.jpg'), '-vcodec', 'libwebp', path.join(FX, 'plain.webp'));
    fs.writeFileSync(f, injectExif(fs.readFileSync(path.join(FX, 'plain.webp')), buildExif({ packName: 'A', publisher: 'B' })));
    const stk = { stickerMessage: { _file: f, width: 512, height: 512 } };
    const m = base({ message: { extendedTextMessage: { text: '#اسم_الاستيكر "استيكرات الشلة" "يوسف"', contextInfo: { quotedMessage: stk } } } });
    const s = makeSock();
    await handleMessage(m, s);
    const sent = stickers(s)[0].content.sticker;
    const meta = readStickerMeta(sent);
    assert.equal(meta['sticker-pack-name'], 'استيكرات الشلة');
    assert.equal(meta['sticker-pack-publisher'], 'يوسف');
    assert.ok(texts(s).includes(messages.nameChanged));
  }
  fresh();
  const s2 = makeSock();
  await handleMessage(text('#اسم_الاستيكر'), s2);
  assert.ok(texts(s2).includes(messages.nameUsage));
});

// ================= تنظيف =================
test('تنظيف الملفات المؤقتة القديمة (tempCleaner)', () => {
  const { runCleanup } = require('../src/core/tempCleaner');
  const old = path.join(config.paths.temp, 'old_file.tmp');
  const recent = path.join(config.paths.temp, 'recent_file.tmp');
  fs.writeFileSync(old, 'x'); fs.writeFileSync(recent, 'x');
  const past = new Date(Date.now() - config.tempMaxAgeMs - 60000);
  fs.utimesSync(old, past, past);
  runCleanup();
  assert.ok(!fs.existsSync(old) && fs.existsSync(recent));
  fs.unlinkSync(recent);
});

test.after(() => { fs.rmSync(DATA, { recursive: true, force: true }); });
