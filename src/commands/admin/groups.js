'use strict';

/** أوامر المالك فقط: التحكم في أماكن شغل البوت (جروبات / خاص). */

const logger = require('../../utils/logger');
const config = require('../../config');
const { messages } = require('../../config/messages');
const { getSetting, setSetting, allowGroup, removeGroup } = require('../../core/settingsStore');

const P = config.bot.prefix;

async function fetchGroups(sock) {
  const all = Object.values(await sock.groupFetchAllParticipating());
  return all
    .map((g) => ({ id: g.id, name: g.subject || 'من غير اسم' }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ar', { sensitivity: 'base' }) || a.id.localeCompare(b.id));
}

async function pickGroup({ sock, reply, message, isGroup }, arg, cmd) {
  if (!arg) {
    if (!isGroup) { await reply(messages.needGroupNumber(cmd)); return null; }
    const id = message.key.remoteJid;
    const found = (await fetchGroups(sock)).find((g) => g.id === id);
    return found || { id, name: 'الجروب ده' };
  }
  const n = Number(arg);
  const groups = await fetchGroups(sock);
  if (!Number.isInteger(n) || n < 1 || n > groups.length) { await reply(messages.noSuchGroup); return null; }
  return groups[n - 1];
}

function toggle(key, on, off, status) {
  return async ({ reply, args }) => {
    const arg = args.trim().toLowerCase().split(/\s+/)[0];
    if (arg === 'on' || arg === 'off' || arg === 'تشغيل' || arg === 'ايقاف' || arg === 'إيقاف') {
      const enable = arg === 'on' || arg === 'تشغيل';
      setSetting(key, enable);
      return reply(enable ? on : off);
    }
    return reply(status(getSetting(key) !== false));
  };
}

const guarded = (name, fn) => async (ctx) => {
  try { return await fn(ctx); } catch (e) {
    logger.error(`خطأ في أمر ${name}: ${e?.stack || e}`);
    return ctx.reply(messages.groupsFetchError);
  }
};

module.exports = [
  {
    name: 'الجروبات',
    aliases: ['grupos', 'groups'],
    handler: toggle('groups', messages.groupsOn, messages.groupsOff, (on) => messages.groupsStatus(on, `${P}الجروبات`)),
  },
  {
    name: 'الخاص',
    aliases: ['privado', 'private'],
    handler: toggle('private', messages.privateOn, messages.privateOff, (on) => messages.privateStatus(on, `${P}الخاص`)),
  },
  {
    name: 'قائمة_الجروبات',
    aliases: ['listagrupos'],
    handler: guarded('قائمة_الجروبات', async ({ sock, reply }) => {
      const groups = await fetchGroups(sock);
      if (!groups.length) return reply(messages.noGroups);
      const allowed = getSetting('allowedGroups');
      const lines = groups.map((g, i) => `${i + 1}. ${g.name}${allowed.includes(g.id) ? ' ✅' : ''}`);
      let footer = allowed.length
        ? messages.groupsListFooterAllowed(`${P}سماح`, `${P}منع`)
        : messages.groupsListFooterAll(`${P}سماح`);
      if (getSetting('groups') === false) footer = messages.groupsListFooterOff(`${P}الجروبات`);
      return reply(`${messages.groupsListHeader}\n${lines.join('\n')}\n\n${footer}`);
    }),
  },
  {
    name: 'سماح',
    aliases: ['permitir', 'allow'],
    handler: guarded('سماح', async (ctx) => {
      const group = await pickGroup(ctx, ctx.args.split(/\s+/)[0], `${P}سماح`);
      if (!group) return null;
      const first = !getSetting('allowedGroups').length;
      if (!allowGroup(group.id)) return ctx.reply(messages.alreadyAllowed(group.name));
      return ctx.reply(first ? messages.allowedFirst(group.name) : messages.allowedMore(group.name));
    }),
  },
  {
    name: 'منع',
    aliases: ['quitar', 'deny'],
    handler: guarded('منع', async (ctx) => {
      const group = await pickGroup(ctx, ctx.args.split(/\s+/)[0], `${P}منع`);
      if (!group) return null;
      if (!removeGroup(group.id)) return ctx.reply(messages.notAllowedBefore(group.name));
      return ctx.reply(getSetting('allowedGroups').length ? messages.removedLeft(group.name) : messages.removedLast(group.name));
    }),
  },
];
