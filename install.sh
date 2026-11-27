#!/usr/bin/env bash
# تثبيت Youssef Sticker Bot على Termux (أو Linux).  الاستخدام:  bash install.sh
set -u
cd "$(dirname "$0")" || exit 1

say() { printf '%s\n' "$*"; }
die() { say "❌ $*"; exit 1; }

IS_TERMUX=0
case "${PREFIX:-}" in *com.termux*) IS_TERMUX=1 ;; esac

# Termux مبيشتغلش صح من مجلد التخزين المشترك (/sdcard) لأنه مبيدعمش صلاحيات الملفات
case "$(pwd -P)" in
  /storage/*|/sdcard/*|/mnt/*) die "المشروع جوه التخزين المشترك. انسخه الأول لمجلد Termux الداخلي:  cp -r \"$(pwd -P)\" ~/ && cd ~/$(basename "$(pwd -P)") && bash install.sh" ;;
esac

say "📦 [1/4] تثبيت الحزم المطلوبة..."
if [ "$IS_TERMUX" = 1 ]; then
  pkg update -y && pkg upgrade -y || die "فشل تحديث الحزم. اتأكد من النت."
  pkg install -y nodejs-lts ffmpeg git ttf-dejavu || die "فشل تثبيت Node.js / FFmpeg."
  pkg install -y yt-dlp >/dev/null 2>&1 || say "ℹ️ yt-dlp اختياري (للاستيكر من لينك) ومتسطّبش. مش مشكلة."
else
  command -v node   >/dev/null || die "Node.js 20+ مش متسطّب."
  command -v ffmpeg >/dev/null || die "FFmpeg مش متسطّب."
fi

NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
[ "$NODE_MAJOR" -ge 20 ] || die "محتاج Node.js 20 أو أحدث (عندك: $(node -v 2>/dev/null || echo مش موجود))."

say "🎞️  [2/4] فحص FFmpeg..."
ENC=$(ffmpeg -hide_banner -encoders 2>/dev/null)
echo "$ENC" | grep -q libwebp || die "FFmpeg من غير libwebp: الاستيكرات مش هتشتغل."
echo "$ENC" | grep -q libopus || say "⚠️ FFmpeg من غير libopus: الاستيكر بصوت مش هيشتغل."

say "📚 [3/4] تثبيت مكتبات Node (ممكن ياخد كام دقيقة)..."
npm install --omit=dev --no-audit --no-fund || die "فشل npm install. اتأكد من النت وجرب تاني."

say "⚙️  [4/4] ملف الإعدادات..."
if [ ! -f .env ]; then
  cp .env.example .env
  chmod 600 .env 2>/dev/null
  if [ -t 0 ]; then
    printf 'اكتب رقم واتساب بتاعك (المالك) بكود الدولة من غير + (مثال 201000000000) أو Enter للتخطي: '
    read -r OWNER
    OWNER=$(printf '%s' "$OWNER" | tr -cd '0-9')
    if [ -n "$OWNER" ]; then
      sed -i "s/^OWNER_NUMBERS=.*/OWNER_NUMBERS=$OWNER/" .env
      say "✅ اتحفظ رقم المالك: $OWNER"
    fi
  fi
else
  say "ℹ️ ملف .env موجود، مش هغيّره."
fi
chmod +x start.sh bot.sh 2>/dev/null

say ""
say "✅ التثبيت خلص!"
say "الخطوة الجاية:  bash start.sh   (هيظهرلك QR أو كود الربط)"
