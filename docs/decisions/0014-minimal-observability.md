# ADR-0014: Observabilidad mínima sin Prometheus/Grafana

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
Se necesita saber si servicios, discos, GPU y backups están sanos, con 16 GB de RAM.

## Decisión
- Healthchecks en cada servicio de Compose.
- Logs de Docker con rotación (`json-file`, `max-size`/`max-file`) y journald del host con límite.
- El módulo `homelab`/`storage` de JARVIS recopila bajo demanda y en jobs: estado de
  contenedores (proxy RO), `nvidia-smi`, uso de disco, SMART (vía script de host con salida
  JSON), estado del último backup, "reboot required".
- Alertas por ntfy (ADR-0012). Scripts systemd críticos alertan por su cuenta.
- Histórico mínimo en PostgreSQL (muestras cada pocos minutos, retención corta).

## Alternativas consideradas
| Alternativa | Por qué no (por ahora) |
|---|---|
| Prometheus + Grafana + exporters | ~0,5–1 GB RAM y mantenimiento; reevaluar si se necesitan series largas |
| Netdata | Muy completo pero con consumo y telemetría a configurar |
| Uptime Kuma | Útil para uptime; solapa con healthchecks + JARVIS |

## Ventajas
- Casi sin consumo extra; integrado en la UI de JARVIS.

## Desventajas / riesgos
- Si JARVIS está caído, el panel también (las alertas críticas viven en systemd + ntfy).
- Sin gráficos históricos detallados.

## Consecuencias
Reevaluar con un ADR nuevo si surgen problemas de rendimiento difíciles de diagnosticar.
