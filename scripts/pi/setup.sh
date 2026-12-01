#!/usr/bin/env bash
# Transforma um Raspberry Pi OS Lite (64-bit) recém-instalado num Playzin.
# A parte de sistema fica em system-setup.sh (as atualizações pelo Wi-Fi também rodam ela);
# aqui ficam o Node.js, o código (compilado no Pi) e o driver xpadneo.
#
# Uso (no Pi, a partir da pasta do projeto):
#   sudo ./scripts/pi/setup.sh
#   sudo ./scripts/pi/setup.sh --sem-xpadneo   # pula o driver de controles de Xbox
#
# Pode rodar de novo quando atualizar o código: ele recopia, recompila e reinicia.
set -euo pipefail

INSTALL_XPADNEO=1
for arg in "$@"; do
  case "$arg" in
    --sem-xpadneo | --no-xpadneo) INSTALL_XPADNEO=0 ;;
    -h | --help)
      sed -n '2,8p' "$0"
      exit 0
      ;;
    *)
      echo "Opção desconhecida: $arg" >&2
      exit 1
      ;;
  esac
done

if [[ $EUID -ne 0 ]]; then
  echo "Rode com sudo: sudo $0" >&2
  exit 1
fi

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
APP_DIR=/opt/playzin
APP_USER=playzin
NODE_MAJOR=22

step() { echo -e "\n\033[1;33m==> $*\033[0m"; }

# Parte de sistema (pacotes, usuário, permissões, som, Bluetooth, serviços e o serviço de
# manutenção): é o mesmo script que as atualizações pelo Wi-Fi rodam, então um console instalado
# agora e um atualizado ficam iguais.
step "Parte de sistema"
bash "$SRC_DIR/scripts/pi/system-setup.sh" "$SRC_DIR"

step "Node.js $NODE_MAJOR"
if ! command -v node >/dev/null || [[ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]]; then
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get install -y nodejs
fi
node -v

# Cada versão fica numa pasta própria (releases/<versão>) e /opt/playzin/current aponta para a
# que está em uso: é assim que a atualização pelo Wi-Fi troca de versão (e volta, se der errado).
# Instalando pelo setup, a versão é "<versão do package.json>-local".
VERSION="$(node -p "require('$SRC_DIR/package.json').version")"
RELEASE="${VERSION}-local"
REL_DIR="$APP_DIR/releases/$RELEASE"

step "Código em $REL_DIR"
mkdir -p "$APP_DIR/releases"
rsync -a --delete \
  --exclude node_modules --exclude dist --exclude 'dev-slot/*' --exclude .git --exclude release \
  "$SRC_DIR/" "$REL_DIR/"
chown -R "$APP_USER:$APP_USER" "$APP_DIR"
chmod +x "$REL_DIR/scripts/pi/kiosk.sh"

step "Dependências e build (pode levar alguns minutos no Pi)"
sudo -u "$APP_USER" -H bash -c "cd '$REL_DIR' && npm install --no-audit --no-fund && npm run build"

step "Versão em uso: $RELEASE"
ln -sfn "releases/$RELEASE" "$APP_DIR/current"
chown -h "$APP_USER:$APP_USER" "$APP_DIR/current"
# Instalação feita à mão: nenhuma atualização "em teste" pendente.
rm -f /var/lib/playzin/update/pending /var/lib/playzin/update/attempts /var/lib/playzin/update/last-update
# Instalações de antes da atualização pelo Wi-Fi deixaram o código solto em /opt/playzin.
OLD_LAYOUT=""
for old in packages node_modules scripts cartridges docs package.json; do
  [ -e "$APP_DIR/$old" ] && OLD_LAYOUT="$OLD_LAYOUT $APP_DIR/$old"
done

# ---------------------------------------------------------------------------
# xpadneo: driver para controles de Xbox por Bluetooth (mapeamento certo dos botões
# e vibração). Não interfere em outros controles. É compilado no próprio Pi via DKMS,
# que recompila sozinho quando o kernel é atualizado. Se falhar, o console segue
# funcionando: o controle de Xbox só fica com o driver genérico.
# ---------------------------------------------------------------------------
install_kernel_headers() {
  local release flavor
  release="$(uname -r)"
  # 1) pacote exato do kernel em uso; 2) metapacote do modelo (rpi-v8, rpi-2712...);
  # 3) nome antigo do Raspberry Pi OS (até o bullseye).
  if apt-get install -y --no-install-recommends "linux-headers-$release"; then return 0; fi
  flavor="$(echo "$release" | sed -n 's/.*\(rpi-[a-z0-9]*\)$/\1/p')"
  if [[ -n "$flavor" ]] && apt-get install -y --no-install-recommends "linux-headers-$flavor"; then return 0; fi
  apt-get install -y --no-install-recommends raspberrypi-kernel-headers
}

install_xpadneo() {
  local dir=/opt/xpadneo
  apt-get install -y --no-install-recommends dkms git || return 1
  install_kernel_headers || return 1
  if [[ ! -d "/lib/modules/$(uname -r)/build" ]]; then
    echo "Os cabeçalhos instalados não batem com o kernel em uso ($(uname -r))."
    echo "Isso costuma acontecer logo depois de uma atualização do kernel: reinicie e rode o setup de novo."
    return 1
  fi
  if [[ -d "$dir/.git" ]]; then
    git -C "$dir" pull --ff-only || return 1
  else
    rm -rf "$dir"
    git clone --depth 1 https://github.com/atar-axis/xpadneo.git "$dir" || return 1
  fi
  if dkms status 2>/dev/null | grep -q hid-xpadneo; then
    (cd "$dir" && ./update.sh) || return 1
  else
    (cd "$dir" && ./install.sh) || return 1
  fi
}

if [[ "$INSTALL_XPADNEO" == 1 ]]; then
  step "Driver xpadneo para controles de Xbox (compila no Pi, pode levar alguns minutos)"
  if install_xpadneo; then
    echo "xpadneo instalado."
  else
    echo -e "\033[1;31m!! Não consegui instalar o xpadneo.\033[0m O console funciona normalmente;"
    echo "   controles de Xbox ficam com o driver genérico (botões podem vir trocados, sem vibração)."
    echo "   Para tentar de novo depois: sudo ./scripts/pi/setup.sh"
  fi
fi

step "Iniciando o Playzin"
systemctl restart playzin-daemon.service

step "Pronto!"
cat <<EOF
O Playzin vai abrir sozinho na TV no próximo boot:
  sudo reboot

Comandos úteis:
  journalctl -u playzin-daemon -f     # logs do daemon (cartuchos)
  journalctl -u playzin-kiosk -f      # logs do Chromium/cage
  sudo systemctl restart playzin-kiosk

Opcional, depois de parear os controles: deixar o sistema somente leitura
(aguenta ser desligado da tomada):
  sudo raspi-config  →  Performance Options  →  Overlay File System
(com ele ligado, saves e atualizações pelo Wi-Fi se perdem a cada reboot)

Atualizações: Configurações → Atualização do sistema, na TV.
EOF
if [ -n "$OLD_LAYOUT" ]; then
  echo
  echo "Sobrou a instalação antiga (de antes da atualização pelo Wi-Fi), que não é mais usada:"
  echo " $OLD_LAYOUT"
  echo "Pode apagar quando quiser (o console agora roda de $APP_DIR/current)."
fi
