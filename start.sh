#!/usr/bin/env bash
# تشغيل البوت (في المقدمة) مع إعادة تشغيل تلقائي لو وقع.  الاستخدام:  bash start.sh
# أول مرة: شغّله كده عشان تشوف QR / كود الربط. بعد الربط ممكن تستخدم:  bash bot.sh start
cd "$(dirname "$0")" || exit 1

command -v node   >/dev/null || { echo "❌ Node.js مش موجود. شغّل: bash install.sh"; exit 1; }
command -v ffmpeg >/dev/null || { echo "❌ FFmpeg مش موجود. شغّل: bash install.sh"; exit 1; }
[ -d node_modules/@whiskeysockets/baileys ] || { echo "❌ المكتبات مش متسطّبة. شغّل: bash install.sh"; exit 1; }
[ -f .env ] || { cp .env.example .env && chmod 600 .env && echo "ℹ️ عملت ملف .env جديد. عدّل OWNER_NUMBERS فيه."; }

# يمنع الموبايل من إيقاف Termux وهو شغّال (لو Termux:API متسطّب)
command -v termux-wake-lock >/dev/null && termux-wake-lock

EXIT_LOGGED_OUT=3
trap 'echo; echo "⏹️  اتقفل."; exit 0' INT TERM

while true; do
  node src/index.js
  code=$?
  if [ "$code" -eq "$EXIT_LOGGED_OUT" ]; then
    echo "🔒 واتساب قفل الجلسة. امسحها بـ:  bash bot.sh reset-session  وبعدين اربط من جديد."
    exit 3
  fi
  [ "$code" -eq 0 ] && exit 0
  echo "⚠️ البوت وقف (كود $code). بعيد التشغيل بعد 5 ثواني... (Ctrl+C للخروج)"
  sleep 5
done
