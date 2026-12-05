#!/usr/bin/env bash
# تحديث السيرفر لآخر نسخة من GitHub
set -euo pipefail
git -C "$HOME/ipastrong" pull --ff-only
cd "$HOME/ipastrong/signing-service/deploy"
sudo docker compose up -d --build
echo "تم التحديث ✅"
