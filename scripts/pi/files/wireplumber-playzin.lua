-- Playzin (WirePlumber 0.4): som pelo Bluetooth mesmo sem uma sessão de login "ativa".
-- O console roda como serviço (sem ninguém logado no teclado); sem isto, o WirePlumber pode
-- deixar de tocar nos fones Bluetooth.
-- Instalado pelo scripts/pi/setup.sh em /etc/wireplumber/bluetooth.lua.d/.
if bluez_monitor and bluez_monitor.properties then
  bluez_monitor.properties["with-logind"] = false
end
