#!/usr/bin/env bash
# تنصيب سيرفر توقيع IPA Strong على Oracle Cloud (Ubuntu). يشتغل كمستخدم ubuntu.
# الاستخدام: bash install.sh ipastrong.duckdns.org
set -euo pipefail

DOMAIN="${1:-}"
if [ -z "$DOMAIN" ]; then read -rp "اكتب الدومين (مثل ipastrong.duckdns.org): " DOMAIN; fi
[ -n "$DOMAIN" ] || { echo "لازم تكتب الدومين"; exit 1; }

echo "== تحديث النظام وتنصيب الأدوات"
sudo apt-get update -y
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates curl git netfilter-persistent iptables-persistent

echo "== تنصيب Docker"
if ! command -v docker >/dev/null; then curl -fsSL https://get.docker.com | sudo sh; fi

echo "== فتح المنافذ 80 و 443 بجدار Oracle الداخلي"
for p in 80 443; do
  sudo iptables -C INPUT -p tcp --dport "$p" -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport "$p" -j ACCEPT
done
sudo netfilter-persistent save

echo "== جلب الكود"
if [ -d "$HOME/ipastrong/.git" ]; then git -C "$HOME/ipastrong" pull --ff-only; else git clone --depth 1 https://github.com/sgad73055-code/ipastrong.git "$HOME/ipastrong"; fi

echo "== التشغيل"
cd "$HOME/ipastrong/signing-service/deploy"
echo "DOMAIN=$DOMAIN" > .env
sudo docker compose up -d --build

echo
echo "خلص ✅ جرّب بعد دقيقة: https://$DOMAIN/capabilities"
echo "إذا طلع {\"ok\":true,\"version\":2,...} فالسيرفر شغال."
