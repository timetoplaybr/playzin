#!/usr/bin/env bash
# Roda dentro do cage: abre o Chromium em modo kiosk.
#
# O Chromium abre na hora, com uma página local (boot.html, o primeiro quadro da abertura) que entra
# no menu assim que o daemon responde: no boot, o Chromium e o daemon sobem ao mesmo tempo, em vez
# de um esperar o outro (eram uns 10 s a mais até a TV mostrar o Playzin).
set -euo pipefail

URL="http://127.0.0.1:${PLAYZIN_PORT:-7777}/"
BOOT_PAGE="$(dirname "$(readlink -f "$0")")/boot.html"

if [[ -f "$BOOT_PAGE" ]]; then
  START_URL="file://$BOOT_PAGE?to=$URL"
else
  # Sem a página de espera: espera o daemon, como antes.
  for _ in $(seq 1 60); do
    if curl -fsS "${URL}api/health" >/dev/null 2>&1; then break; fi
    sleep 0.5
  done
  START_URL="$URL"
fi

CHROMIUM="$(command -v chromium || command -v chromium-browser)"

# O cage roda com uma seta invisível (XCURSOR_PATH, no playzin-kiosk.service): sem mouse, a seta
# dele ficava parada no meio da tela. O Chromium volta às pastas normais do sistema: com um mouse
# de verdade a seta aparece (e a página esconde quando ele fica parado).
unset XCURSOR_PATH

# Idioma pt-BR (o Raspberry Pi OS vem em inglês): com a página e o Chromium no mesmo idioma, ele
# não oferece tradução. A política instalada pelo setup.sh (TranslateEnabled) desliga de vez.
exec "$CHROMIUM" \
  --kiosk \
  --lang=pt-BR \
  --accept-lang=pt-BR,pt \
  --ozone-platform=wayland \
  --noerrdialogs \
  --disable-infobars \
  --no-first-run \
  --disable-session-crashed-bubble \
  --disable-features=Translate,TranslateUI,MediaRouter \
  --check-for-update-interval=31536000 \
  --autoplay-policy=no-user-gesture-required \
  --ignore-gpu-blocklist \
  --enable-gpu-rasterization \
  --user-data-dir="$HOME/.config/playzin-chromium" \
  "$START_URL"
