'use strict';

/** تحويل أي خطأ لرسالة مصرية مفهومة. المستخدم مبيشوفش Stack Trace ولا تفاصيل تقنية. */

const { messages } = require('../config/messages');

function userMessageFor(error, fallback = messages.genericError) {
  if (!error) return fallback;
  if (error.userMsg) return error.userMsg;
  if (error.code === 'TOO_BIG') return null; // بيتعامل معاه الأمر نفسه لأنه محتاج الحدود
  if (error.code === 'BUSY') return messages.busy;
  switch (error.kind) {
    case 'timeout': return messages.timeoutError;
    case 'decode': return messages.decodeError;
    case 'no_video': return messages.noVideoStream;
    case 'other': return fallback === messages.genericError ? messages.convertError : fallback;
    default: break;
  }
  return fallback;
}

module.exports = { userMessageFor };
