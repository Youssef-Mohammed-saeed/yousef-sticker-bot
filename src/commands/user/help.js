'use strict';

/** #مساعدة — شرح كامل بالمصري (وللمالك أوامر الإدارة كمان) */

const { helpMessage } = require('../../config/messages');

module.exports = {
  name: 'مساعدة',
  aliases: ['help', 'menu', 'start', 'اوامر', 'القائمة', 'مساعده'],
  async handler({ reply, isOwner }) {
    return reply(helpMessage({ isOwner }));
  },
};
