# ADR-0019: Broker MQTT local con Eclipse Mosquitto

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
Al incorporar domótica local (sensores, relés, enchufes con medición de consumo y un futuro
coordinador Zigbee con `Zigbee2MQTT`), Home Assistant y los dispositivos locales necesitan
un bus de mensajería liviano, desacoplado y 100 % local.

## Decisión
- Agregar **Eclipse Mosquitto** (imagen oficial con versión fijada) dentro del stack `home`
  a partir de la **Fase 6**.
- Escucha en `127.0.0.1:1883` para servicios locales/Docker (y, si dispositivos LAN necesitan
  publicar directo, excepción acotada a subred LAN en UFW con autenticación obligatoria).
- Autenticación obligatoria con usuario/contraseña (archivo `passwd` fuera del repo, gestionado
  por Ansible Vault / `.env`); `allow_anonymous false`.
- Persistencia de configuración y estado en `/srv/appdata/mosquitto/`.
- Contenedor endurecido: `no-new-privileges:true`, usuario no-root y `mem_limit: 64m`.

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| EMQX | Potente para clusters grandes, pero exceso de consumo de RAM y complejidad para un homelab |
| Integraciones solo por HTTP/Wi-Fi cloud | Dependencia de nubes externas, mayor latencia y riesgo de privacidad |
| Sin MQTT (solo ZHA en Home Assistant) | Viable para Zigbee básico, pero MQTT habilita `Zigbee2MQTT`, Frigate y dispositivos DIY (ESPHome/Tasmota) |

## Ventajas
- Consumo mínimo (~15–30 MB de RAM estimados, a medir en despliegue).
- Estándar de facto para `Zigbee2MQTT`, Frigate, sensores locales y eventos de Home Assistant.

## Desventajas / riesgos
- Un servicio más para mantener y rotar credenciales.
- Si se habilita acceso desde LAN para dispositivos IoT, debe documentarse la regla UFW y
  mantener credenciales separadas por cliente.

## Consecuencias
- `infra/compose/home/compose.yaml` incorporará `mosquitto` cuando se apruebe este ADR.
- Se incluirán los archivos de configuración de `/srv/appdata/mosquitto` en el backup de restic.
