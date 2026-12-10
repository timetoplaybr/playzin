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

# Resolução escolhida em Configurações → Resolução da tela (o daemon guarda "1920x1080@60.000000").
# Sem o arquivo, fica a do cage: a máxima da TV (o padrão). Só aplica um modo que a TV conectada
# informa aceitar: com outra TV, que não tenha essa resolução, fica na máxima. Nada aqui impede a
# tela de abrir: qualquer falha só deixa a resolução como estava.
apply_saved_resolution() {
  local file="${PLAYZIN_DISPLAY_FILE:-/var/lib/playzin/display-mode}"
  [[ -r "$file" ]] && command -v wlr-randr >/dev/null || return 0
  local want
  want="$(head -c 64 "$file" | tr -d '[:space:]')"
  [[ "$want" =~ ^([0-9]+x[0-9]+)@([0-9.]+)$ ]] || return 0
  local size="${BASH_REMATCH[1]}" hz="${BASH_REMATCH[2]}" found
  # Saída e taxa (como a TV escreve) do modo desse tamanho com a taxa mais perto da guardada.
  found="$(timeout 5 wlr-randr 2>/dev/null | awk -v size="$size" -v hz="$hz" '
    /^[^ \t]/ { name = $1 }
    $1 == size && $2 == "px," {
      d = $3 - hz; if (d < 0) d = -d
      if (best == "" || d < bestd) { best = name " " $3; bestd = d }
    }
    END { if (best != "") print best }')" || return 0
  [[ -n "$found" ]] || return 0
  timeout 5 wlr-randr --output "${found%% *}" --mode "${size}@${found##* }Hz" || true
}
apply_saved_resolution || true

CHROMIUM="$(command -v chromium || command -v chromium-browser)"

# O cage roda com uma seta invisível (XCURSOR_PATH, no playzin-kiosk.service): sem mouse, a seta
# dele ficava parada no meio da tela. O Chromium volta às pastas normais do sistema: com um mouse
# de verdade a seta aparece (e a página esconde quando ele fica parado).
unset XCURSOR_PATH

# Idioma pt-BR (o Raspberry Pi OS vem em inglês): com a página e o Chromium no mesmo idioma, ele
# não oferece tradução. A política instalada pelo setup.sh (TranslateEnabled) desliga de vez.
# O que um console não usa, desligado (menos CPU e memória no Pi). O console só abre páginas dele
# mesmo (o menu e os jogos, servidos pelo daemon no próprio Pi): nada de atualização de
# componentes, sincronização, verificação de sites, relatórios, extensões nem o processo de página
# "reserva" que o Chromium deixa pronto para a próxima navegação.
# Atenção: o Chromium só respeita o ÚLTIMO --disable-features; tudo vai nesta lista.
DISABLED_FEATURES=(
  Translate TranslateUI           # nunca oferecer tradução (o console é em português)
  MediaRouter                     # transmitir para Chromecast
  OptimizationHints               # dicas de otimização baixadas do Google
  AutofillServerCommunication     # preenchimento automático consultando servidores
  CertificateTransparencyComponentUpdater
  SpareRendererForSitePerProcess  # processo de página reserva (~70 MB à toa no console)
)
FEATURES="$(IFS=,; echo "${DISABLED_FEATURES[*]}")"

exec "$CHROMIUM" \
  --kiosk \
  --lang=pt-BR \
  --accept-lang=pt-BR,pt \
  --ozone-platform=wayland \
  --noerrdialogs \
  --disable-infobars \
  --no-first-run \
  --disable-session-crashed-bubble \
  --disable-features="$FEATURES" \
  --check-for-update-interval=31536000 \
  --disable-background-networking \
  --disable-component-update \
  --disable-sync \
  --disable-default-apps \
  --disable-extensions \
  --disable-breakpad \
  --disable-domain-reliability \
  --disable-client-side-phishing-detection \
  --no-pings \
  --password-store=basic \
  --autoplay-policy=no-user-gesture-required \
  --ignore-gpu-blocklist \
  --enable-gpu-rasterization \
  --user-data-dir="$HOME/.config/playzin-chromium" \
  "$START_URL"
