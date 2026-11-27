#!/usr/bin/env bash
# إدارة البوت في الخلفية.  الاستخدام:  bash bot.sh <أمر>
cd "$(dirname "$0")" || exit 1
mkdir -p data/logs
PID_FILE=data/bot.pid
OUT_LOG=data/logs/out.log

is_running() { [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; }

case "${1:-help}" in
  start)
    is_running && { echo "البوت شغّال أصلًا (PID $(cat "$PID_FILE"))."; exit 0; }
    [ -f data/session/creds.json ] || echo "⚠️ مفيش جلسة محفوظة. اربط الأول بـ:  bash start.sh  (QR أو كود)"
    nohup bash start.sh >> "$OUT_LOG" 2>&1 &
    echo $! > "$PID_FILE"
    sleep 1
    is_running && echo "✅ البوت اشتغل في الخلفية (PID $(cat "$PID_FILE")). السجلات:  bash bot.sh logs" || echo "❌ مشتغلش. شوف:  bash bot.sh logs"
    ;;
  stop)
    if is_running; then
      PID=$(cat "$PID_FILE")
      pkill -P "$PID" 2>/dev/null; kill "$PID" 2>/dev/null
      sleep 1; rm -f "$PID_FILE"
      echo "⏹️  البوت اتقفل."
    else
      echo "البوت مش شغّال."; rm -f "$PID_FILE"
    fi
    ;;
  restart) bash "$0" stop; bash "$0" start ;;
  status)
    if is_running; then echo "✅ شغّال (PID $(cat "$PID_FILE"))"; else echo "⏹️  واقف"; fi
    [ -f data/session/creds.json ] && echo "🔐 فيه جلسة محفوظة" || echo "⚠️ مفيش جلسة (محتاج ربط)"
    ;;
  logs) tail -n "${2:-60}" -f "$OUT_LOG" ;;
  backup)
    [ -d data/session ] || { echo "❌ مفيش جلسة."; exit 1; }
    OUT="${HOME}/ysb-session-$(date +%Y%m%d-%H%M%S).tar.gz"
    (umask 077; tar -czf "$OUT" -C data session) && chmod 600 "$OUT" && echo "✅ النسخة الاحتياطية: $OUT  (احتفظ بيها لنفسك بس، مين ياخدها يدخل واتساب بتاعك!)"
    ;;
  restore)
    [ -f "${2:-}" ] || { echo "الاستخدام: bash bot.sh restore <ملف.tar.gz>"; exit 1; }
    is_running && { echo "❌ وقّف البوت الأول: bash bot.sh stop"; exit 1; }
    rm -rf data/session && mkdir -p data && tar -xzf "$2" -C data && chmod 700 data/session && echo "✅ الجلسة اترجعت. شغّل:  bash bot.sh start"
    ;;
  reset-session)
    is_running && { echo "❌ وقّف البوت الأول: bash bot.sh stop"; exit 1; }
    printf 'ده هيمسح جلسة واتساب ولازم تربط من جديد. متأكد؟ (اكتب نعم): '
    read -r a; [ "$a" = "نعم" ] || { echo "اتلغى."; exit 0; }
    rm -rf data/session && echo "✅ اتمسحت. اربط من جديد بـ:  bash start.sh"
    ;;
  update)
    is_running && { echo "وقّف البوت الأول: bash bot.sh stop"; exit 1; }
    [ -d .git ] || { echo "❌ المشروع مش git repo."; exit 1; }
    git pull --ff-only && npm install --omit=dev --no-audit --no-fund && echo "✅ اتحدّث. شغّله بـ: bash bot.sh start"
    ;;
  *)
    cat <<'TXT'
الأوامر:
  bash bot.sh start          تشغيل في الخلفية
  bash bot.sh stop           إيقاف
  bash bot.sh restart        إعادة تشغيل
  bash bot.sh status         الحالة
  bash bot.sh logs [عدد]     عرض السجلات (Ctrl+C للخروج)
  bash bot.sh backup         نسخة احتياطية من الجلسة
  bash bot.sh restore <ملف>  استرجاع الجلسة
  bash bot.sh reset-session  مسح الجلسة (لو حصلت مشكلة ومحتاج تربط من جديد)
  bash bot.sh update         تحديث من GitHub
TXT
    ;;
esac
