#!/bin/bash
# Restaurar padrão de fábrica: apaga os dados de quem usa o console e reinicia.
# Roda como root, pelo playzin-reset.service, que o daemon pede quando alguém confirma na TV
# (Configurações → Restaurar padrão de fábrica, segurando A).
#
# Apaga: perfis, saves, tempo de jogo, conquistas, capturas, artes de fundo, os ajustes da tela
# (lista de jogos, cores, protetor de tela, botões remapeados), volume e saída de som, as redes
# Wi-Fi salvas (com as senhas), os aparelhos Bluetooth pareados e os registros do sistema.
# Mantém: a versão do sistema, os jogos nos pendrives, os backups feitos em pendrive e o acesso de
# administrador (o usuário do Raspberry Pi Imager e o SSH).
#
# Instalado pelo scripts/pi/system-setup.sh em /usr/local/lib/playzin/factory-reset.sh (uma cópia
# que só o root altera). Cada passo segue mesmo se o anterior falhar: o importante é apagar o máximo.
set -u

APP_USER=playzin
APP_HOME="$(getent passwd "$APP_USER" | cut -d: -f6)"
log() { echo "playzin-reset: $*"; }

if [[ "$(id -u)" -ne 0 ]]; then
  log "precisa rodar como root"
  exit 1
fi

# A TV já mostra "Apagando…": um instante para ela desenhar antes de a tela fechar.
sleep 1
log "parando a tela e o daemon"
systemctl stop playzin-kiosk.service playzin-daemon.service

log "dados do console (/var/lib/playzin)"
find /var/lib/playzin -mindepth 1 -maxdepth 1 -exec rm -rf {} + 2>/dev/null

if [[ -n "$APP_HOME" && -d "$APP_HOME" ]]; then
  log "ajustes da tela (Chromium) e do som (WirePlumber)"
  rm -rf "$APP_HOME/.config/playzin-chromium" "$APP_HOME/.cache/chromium" "$APP_HOME/.local/state/wireplumber"
fi

log "redes Wi-Fi salvas"
if command -v nmcli >/dev/null; then
  nmcli -t -f UUID,TYPE connection show 2>/dev/null | awk -F: '$2 == "802-11-wireless" { print $1 }' |
    while read -r uuid; do nmcli connection delete uuid "$uuid" >/dev/null 2>&1; done
fi
# O Wi-Fi configurado pelo Raspberry Pi Imager também fica guardado em arquivos (cloud-init/netplan,
# com a senha): sem apagar, a rede voltaria no próximo boot.
for f in /etc/netplan/*.yaml; do
  [[ -f "$f" ]] && grep -q "wifis:" "$f" && rm -f "$f"
done
command -v netplan >/dev/null && netplan generate 2>/dev/null
rm -f /boot/firmware/network-config

log "aparelhos Bluetooth pareados"
if command -v bluetoothctl >/dev/null; then
  for mac in $(bluetoothctl devices Paired 2>/dev/null | awk '{ print $2 }'); do
    bluetoothctl remove "$mac" >/dev/null 2>&1
  done
fi

log "registros do sistema"
journalctl --rotate >/dev/null 2>&1
journalctl --vacuum-time=1s >/dev/null 2>&1

log "pronto: reiniciando"
systemctl reboot
