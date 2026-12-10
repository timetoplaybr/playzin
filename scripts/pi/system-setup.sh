#!/usr/bin/env bash
# Parte de SISTEMA do Playzin (roda como root): pacotes, usuário, permissões, serviços e o
# serviço de manutenção. Pode rodar quantas vezes quiser: só muda o que falta.
#
# Quem chama:
#   - scripts/pi/setup.sh, na instalação (já como root);
#   - o serviço de manutenção (playzin-system.service), nas atualizações pelo Wi-Fi: ele confere a
#     assinatura do pacote antes e roda ESTE arquivo de dentro do pacote conferido.
#
# Uso: system-setup.sh [--if-changed] <pasta da versão>
#   --if-changed: não faz nada se esta parte de sistema é igual à última aplicada.
set -euo pipefail

IF_CHANGED=0
if [[ "${1:-}" == "--if-changed" ]]; then
  IF_CHANGED=1
  shift
fi
REL_DIR="${1:?uso: system-setup.sh [--if-changed] <pasta da versão>}"
REL_DIR="$(cd "$REL_DIR" && pwd)"
FILES="$REL_DIR/scripts/pi/files"
APP_DIR=/opt/playzin
APP_USER=playzin
STATE=/var/lib/playzin-system
export DEBIAN_FRONTEND=noninteractive

if [[ $EUID -ne 0 ]]; then
  echo "system-setup.sh precisa rodar como root" >&2
  exit 1
fi

step() { echo -e "\n\033[1;33m==> $*\033[0m"; }

# Impressão digital desta parte de sistema (todos os arquivos de scripts/pi): igual à última
# aplicada = nada mudou, a atualização não precisa mexer no sistema.
fingerprint() {
  (cd "$REL_DIR" && find scripts/pi -type f -print0 | sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1)
}
FINGERPRINT="$(fingerprint)"
mkdir -p "$STATE"
if [[ "$IF_CHANGED" == 1 && "$(cat "$STATE/applied" 2>/dev/null)" == "$FINGERPRINT" ]]; then
  echo "Parte de sistema já aplicada: nada a fazer."
  exit 0
fi
rm -f "$STATE/restart-kiosk"

# ---------------------------------------------------------------------------
step "Pacotes do sistema (cage, Chromium, UDisks2, Bluetooth, PipeWire)"
# Som: PipeWire toca na TV (HDMI), na saída P2 e nos fones Bluetooth (libspa-0.2-bluetooth);
# pipewire-pulse é por onde o Chromium toca; wpctl (do wireplumber) muda volume e saída;
# rtkit dá prioridade de tempo real ao som (sem ela, o som trava quando a tela pesa).
# wlr-randr troca a resolução da TV (Configurações → Resolução da tela) falando com o cage.
# Pacote novo nesta lista: os consoles instalam sozinhos na próxima atualização pelo Wi-Fi.
PACKAGES=(
  cage curl ca-certificates rsync udisks2 bluez network-manager fonts-dejavu-core
  pipewire pipewire-pulse wireplumber libspa-0.2-bluetooth rtkit wlr-randr
)
installed() { dpkg-query -W -f='${Status}' "$1" 2>/dev/null | grep -q 'install ok installed'; }
MISSING=()
for p in "${PACKAGES[@]}"; do installed "$p" || MISSING+=("$p"); done
# Nomes que mudaram entre versões do Raspberry Pi OS: basta um de cada par.
NEED_POLKIT=1; { installed polkitd || installed policykit-1; } && NEED_POLKIT=0
NEED_CHROMIUM=1; { installed chromium || installed chromium-browser; } && NEED_CHROMIUM=0

if [[ ${#MISSING[@]} -gt 0 || $NEED_POLKIT == 1 || $NEED_CHROMIUM == 1 ]]; then
  echo "Instalando: ${MISSING[*]:-} $([[ $NEED_POLKIT == 1 ]] && echo polkit) $([[ $NEED_CHROMIUM == 1 ]] && echo chromium)"
  # Espera outra instalação em andamento (atualizações automáticas do sistema) em vez de falhar.
  APT=(apt-get -y --no-install-recommends -o DPkg::Lock::Timeout=600)
  apt-get -o DPkg::Lock::Timeout=600 update
  [[ ${#MISSING[@]} -gt 0 ]] && "${APT[@]}" install "${MISSING[@]}"
  [[ $NEED_POLKIT == 1 ]] && { "${APT[@]}" install polkitd || "${APT[@]}" install policykit-1; }
  [[ $NEED_CHROMIUM == 1 ]] && { "${APT[@]}" install chromium || "${APT[@]}" install chromium-browser; }
  installed pipewire-alsa || "${APT[@]}" install pipewire-alsa || true
  # Programas novos: o Chromium que já está aberto só passa a usá-los depois de reiniciar.
  touch "$STATE/restart-kiosk"
else
  echo "Todos os pacotes já estão instalados."
fi

# ---------------------------------------------------------------------------
step "Usuário $APP_USER"
if ! id "$APP_USER" >/dev/null 2>&1; then
  useradd --create-home --shell /bin/bash "$APP_USER"
fi
for group in video render input audio plugdev bluetooth; do
  getent group "$group" >/dev/null && usermod -aG "$group" "$APP_USER"
done

step "Permissões: pendrives, Wi-Fi, desligar e manutenção do sistema (polkit)"
install -d -m 755 /etc/polkit-1/rules.d
for rule in 50-playzin-udisks 50-playzin-network 50-playzin-power 50-playzin-system 50-playzin-audio; do
  install -m 644 "$FILES/$rule.rules" "/etc/polkit-1/rules.d/$rule.rules"
done

step "Tela: seta do mouse invisível fora do Chromium"
# O cage (que põe o Chromium em tela cheia) desenha a seta no meio da tela mesmo sem mouse
# conectado, e não tem opção para escondê-la. Ele sempre carrega o tema de cursor "default" (não lê
# XCURSOR_THEME), mas procura temas nas pastas de XCURSOR_PATH: o playzin-kiosk.service aponta
# essa variável para cá, onde o "default" é uma seta transparente de 1 pixel. O kiosk.sh apaga a
# variável antes de abrir o Chromium, que continua com a seta normal: com um mouse de verdade a seta
# aparece (e a página esconde quando ele fica parado).
HIDDEN=/usr/share/playzin/hidden-cursor/default
rm -rf /usr/share/icons/playzin-hidden
install -d -m 755 "$HIDDEN/cursors"
printf '[Icon Theme]\nName=default\nComment=Seta invisível (Playzin)\n' > "$HIDDEN/index.theme"
# Arquivo Xcursor: cabeçalho, 1 entrada no índice e uma imagem 1x1 transparente (tamanho nominal 24).
printf 'Xcur\x10\x00\x00\x00\x00\x00\x01\x00\x01\x00\x00\x00' > "$HIDDEN/cursors/default"
printf '\x02\x00\xfd\xff\x18\x00\x00\x00\x1c\x00\x00\x00' >> "$HIDDEN/cursors/default"
printf '\x24\x00\x00\x00\x02\x00\xfd\xff\x18\x00\x00\x00\x01\x00\x00\x00' >> "$HIDDEN/cursors/default"
printf '\x01\x00\x00\x00\x01\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00' >> "$HIDDEN/cursors/default"
chmod 644 "$HIDDEN/cursors/default"
for name in left_ptr arrow top_left_arrow pointer text xterm; do
  ln -sfn default "$HIDDEN/cursors/$name"
done

step "Chromium: nunca oferecer tradução"
# O pacote do Chromium lê uma das duas pastas, conforme a versão do Raspberry Pi OS.
for dir in /etc/chromium/policies/managed /etc/chromium-browser/policies/managed; do
  install -d -m 755 "$dir"
  install -m 644 "$FILES/chromium-policy.json" "$dir/playzin.json"
done

step "Som: PipeWire como serviço do usuário $APP_USER (volume, saída e fones Bluetooth)"
# O WirePlumber de cada versão do Raspberry Pi OS lê um dos dois arquivos; o outro é ignorado.
install -d -m 755 /etc/wireplumber/wireplumber.conf.d /etc/wireplumber/bluetooth.lua.d
install -m 644 "$FILES/wireplumber-playzin.conf" /etc/wireplumber/wireplumber.conf.d/80-playzin.conf
install -m 644 "$FILES/wireplumber-playzin.lua" /etc/wireplumber/bluetooth.lua.d/80-playzin.lua
systemctl --global enable pipewire.socket pipewire-pulse.socket wireplumber.service 2>/dev/null || true
# "linger": os serviços do usuário (o PipeWire) sobem no boot, sem ninguém fazer login. O daemon e
# o Chromium rodam como esse usuário e falam com o mesmo PipeWire.
loginctl enable-linger "$APP_USER"
# Só o usuário do console sobe o PipeWire: o de outro usuário (o admin do SSH, que no Raspberry
# Pi OS também fica com os serviços ligados desde o boot) disputa o Bluetooth com ele.
SOUND_UNITS=(pipewire.socket pipewire.service pipewire-pulse.socket pipewire-pulse.service wireplumber.service filter-chain.service)
for unit in "${SOUND_UNITS[@]}"; do
  install -d -m 755 "/etc/systemd/user/$unit.d"
  install -m 644 "$FILES/pipewire-only-playzin.conf" "/etc/systemd/user/$unit.d/playzin.conf"
done
for other in $(loginctl list-users --no-legend 2>/dev/null | awk '{print $2}'); do
  [[ "$other" == "$APP_USER" ]] && continue
  systemctl --user --machine="$other@" daemon-reload 2>/dev/null || true
  systemctl --user --machine="$other@" stop "${SOUND_UNITS[@]}" 2>/dev/null || true
done
APP_UID="$(id -u "$APP_USER")"
for _ in $(seq 1 20); do [ -d "/run/user/$APP_UID" ] && break; sleep 0.5; done
sudo -u "$APP_USER" XDG_RUNTIME_DIR="/run/user/$APP_UID" systemctl --user daemon-reload 2>/dev/null || true
sudo -u "$APP_USER" XDG_RUNTIME_DIR="/run/user/$APP_UID" systemctl --user restart pipewire pipewire-pulse wireplumber 2>/dev/null \
  || echo "O som sobe no próximo boot."

step "Bluetooth (permissão para o console parear controles e fones)"
install -m 644 "$FILES/playzin-bluetooth.conf" /etc/dbus-1/system.d/playzin-bluetooth.conf
rfkill unblock bluetooth 2>/dev/null || true

step "Serviço de manutenção (aplica a parte de sistema das atualizações pelo Wi-Fi)"
# A chave pública das versões fica numa pasta que só o root altera: é com ela que o serviço confere
# cada pacote antes de rodar qualquer coisa dele como root. Vem do próprio código do daemon (a
# mesma chave que ele usa), para as duas nunca ficarem diferentes.
KEY_SRC=""
for f in "$REL_DIR/packages/daemon/dist/update/public-key.js" "$REL_DIR/packages/daemon/src/update/public-key.ts"; do
  [[ -f "$f" ]] && KEY_SRC="$f" && break
done
KEY="$(sed -n '/-----BEGIN PUBLIC KEY-----/,/-----END PUBLIC KEY-----/p' "${KEY_SRC:-/dev/null}" | sed 's/^.*\(-----BEGIN\)/\1/; s/\(-----END PUBLIC KEY-----\).*$/\1/')"
if [[ "$KEY" != *"BEGIN PUBLIC KEY"* || "$KEY" != *"END PUBLIC KEY"* ]]; then
  echo "Não achei a chave pública das versões em $REL_DIR/packages/daemon" >&2
  exit 1
fi
install -d -m 755 /etc/playzin /usr/local/lib/playzin
printf '%s\n' "$KEY" > /etc/playzin/release-public.pem.new
chmod 644 /etc/playzin/release-public.pem.new
mv -f /etc/playzin/release-public.pem.new /etc/playzin/release-public.pem
install -m 755 "$FILES/system-agent.mjs" /usr/local/lib/playzin/system-agent.mjs
# Restaurar padrão de fábrica (Configurações, na TV): também uma cópia que só o root altera.
install -m 755 "$FILES/factory-reset.sh" /usr/local/lib/playzin/factory-reset.sh

step "Boot mais rápido: tirar do caminho o que um console não usa"
# Medido no Pi: estes serviços atrasavam a TV ou disputavam a CPU logo no boot.
# - cloud-init: só serve no primeiro boot depois do Raspberry Pi Imager (usuário, Wi-Fi, SSH); depois
#   fica no caminho crítico do boot (~2,5 s). O arquivo abaixo o desliga sem desinstalar.
if [[ -d /etc/cloud ]]; then
  touch /etc/cloud/cloud-init.disabled
fi
# - esperar a rede ficar "online": ninguém no console precisa disso no boot (a atualização procura
#   depois de 90 s); eram 6 s de trabalho disputando a CPU com a TV.
systemctl disable NetworkManager-wait-online.service 2>/dev/null || true
# - apt (lista de pacotes), man-db e e2scrub rodavam no boot para compensar o horário perdido com o
#   console desligado (o apt levou 8 s no boot medido, e ainda pode prender o instalador de pacotes
#   na hora em que o serviço de manutenção precisa dele). Continuam rodando, só que no horário deles.
for timer in apt-daily apt-daily-upgrade man-db e2scrub_all; do
  if systemctl cat "$timer.timer" >/dev/null 2>&1; then
    install -d -m 755 "/etc/systemd/system/$timer.timer.d"
    printf '# Playzin: não roda no boot para compensar o horário perdido (atrasava a TV).\n[Timer]\nPersistent=false\n' \
      > "/etc/systemd/system/$timer.timer.d/playzin.conf"
  fi
done
systemctl disable e2scrub_reap.service 2>/dev/null || true

step "Serviços systemd"
install -d -m 755 "$APP_DIR"
install -m 755 "$FILES/update-guard.sh" "$APP_DIR/update-guard.sh"
install -m 644 "$FILES/playzin-kiosk.pam" /etc/pam.d/playzin-kiosk
# O serviço da tela mudou (o ambiente do cage, por exemplo): ela reinicia no fim da atualização.
cmp -s "$FILES/playzin-kiosk.service" /etc/systemd/system/playzin-kiosk.service || touch "$STATE/restart-kiosk"
for unit in playzin-daemon.service playzin-kiosk.service playzin-system.service playzin-reset.service; do
  install -m 644 "$FILES/$unit" "/etc/systemd/system/$unit"
done
systemctl daemon-reload
systemctl enable udisks2.service bluetooth.service playzin-daemon.service playzin-kiosk.service
systemctl set-default graphical.target

echo "$FINGERPRINT" > "$STATE/applied"
step "Parte de sistema aplicada"
