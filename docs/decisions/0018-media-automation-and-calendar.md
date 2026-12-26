# ADR-0018: Automatización multimedia (*arr + Jellyfin + TV) y Google Calendar

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
Se buscan dos capacidades automatizadas clave:
1. **Contexto proactivo diario:** que JARVIS conozca eventos y rutinas desde **Google Calendar**
   para enviar resúmenes matutinos por push (`ntfy`) y contextualizar respuestas.
2. **Media a demanda:** pedirle a JARVIS *"descargame esta película y ponela en el TV"*,
   automatizando la descarga, indexación en Jellyfin y reproducción en el TV Samsung Tizen.

## Decisión
### 1. Google Calendar (Fase 6)
- Integrar **Google Calendar** directamente en **Home Assistant** (integración oficial OAuth).
- El módulo `home` de `jarvis-api` lee las entidades `calendar.*` (nivel L0) y el módulo
  `automation` ejecuta un job matutino que genera el resumen del día con Ollama local y lo
  envía vía `ntfy`.
- Se evita duplicar lógica OAuth de Google en el backend NestJS.

### 2. Stack multimedia automatizado (Fase 9)
- En el stack Compose `media`: **Jellyfin** (transcodificación NVENC) + **Radarr** (películas)
  + **Sonarr** (series) + **Prowlarr** (indexadores) + **qBittorrent** (descargas).
- Rutas: descargas en curso en `/srv/fast/downloads` (SSD 120 GB); biblioteca final en
  `/srv/data/media/{movies,series}` (HDD 1 TB).
- Flujo conversacional en `jarvis-api`:
  1. Tool `media.request` (nivel L1; elevado a **L2 admin** por seguridad, ver *Estado de
     implementación*) consulta/agrega el título en Radarr/Sonarr vía API.
  2. Webhook de Radarr/Sonarr al completar descarga → notifica por `ntfy` y, si el usuario
     lo pidió, dispara el servicio de Home Assistant para encender el TV **Samsung Tizen**
     y abrir Jellyfin (o iniciar reproducción).

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| Integrar Google Calendar directo en NestJS | Duplica manejo de tokens OAuth y refresh cuando HA ya lo resuelve de forma nativa |
| Descarga manual y copia por Samba | No cumple el objetivo de pedir contenido por voz/chat a JARVIS |
| Plex en lugar de Jellyfin | Requiere cuenta cloud y Plex Pass para transcodificación por hardware NVENC |

## Ventajas
- Reutiliza Home Assistant como hub único de integraciones externas (Calendar + Samsung TV).
- Todo el stack multimedia queda aislado en el stack `media` con límites de RAM y puertos
  solo en `127.0.0.1` (excepto excepción LAN documentada de Jellyfin).

## Desventajas / riesgos
- El stack *arr* + qBittorrent suma ~500–800 MB de RAM; mantener `mem_limit` estricto y
  pausar descargas pesadas durante Gaming Mode si compiten por I/O de disco.
- **qBittorrent** queda en un profile Compose opcional (`downloads`), sin VPN paga/Gluetun
  obligatoria por decisión del dueño; se activa solo cuando se requiera.

## Consecuencias
- Se agrega el módulo/adaptador `media` en `jarvis-api` en Fase 9.
- `docs/architecture/network-architecture.md` incluye reglas LAN en UFW para el TV Samsung Tizen.

## Estado de implementación
- **Wave 3 (parte multimedia, 2026-12-23):** implementada en el repo y probada solo en desarrollo
  (tests unitarios con servicios simulados): tools `media.search`, `media.request`, `media.status`,
  `media.play_on_tv` (personales), webhook `POST /api/v1/webhooks/media` → aviso por `ntfy`,
  servicios `radarr`, `sonarr`, `prowlarr` y `qbittorrent` (profile opcional `downloads`) en el stack
  `media` y red compartida `jarvis-media` (`--internal`) entre la `api` y jellyfin/radarr/sonarr.
- **Pendiente de verificación en el host:** tags de imagen, permisos `PUID/PGID` y directorios,
  conectividad `api` ↔ *arr por `jarvis-media`, webhook real desde Radarr/Sonarr y encendido del TV.
- El **Estado** de este ADR sigue en *Propuesta*: aceptarlo es decisión del dueño tras la verificación.
- La parte de Google Calendar (sección 1) no forma parte de Wave 3.
- **Google Calendar (lectura y escritura, 2026-12-25):** implementada sobre las entidades
  `calendar.*` de Home Assistant (integración oficial OAuth) mediante las tools personales
  `home.calendar_events` (L0, agrega todos los calendarios cuando se omite `entityId`) y
  `home.calendar_create_event` (L1, solo `admin`, llama a `calendar.create_event` eligiendo el
  primer calendario editable si se omite `entityId`), sin agregar `calendar` al allowlist genérico
  `HA_SERVICE_ALLOWLIST`. El resumen matutino agrega todos los calendarios `calendar.*`.
- **Endurecimiento de seguridad (2026-12-23):** `media.request` se elevó de L1 a **L2, solo `admin`**
  (aprobación humana + re-autenticación, como `home.run_script`), porque dispara descargas en el host.
  El webhook se autentica con un guard antes de validar el cuerpo (secreto de ≥ 32 caracteres
  comparado por digest SHA-256, límite de 30 pedidos/min por IP, auditoría `media.webhook`) y Caddy
  no lo expone (`404` en `/api/v1/webhooks/*`). El stack `media` separa la salida a Internet en dos
  bridges: `jellyfin` (solo Jellyfin) y `arr` (radarr, sonarr, prowlarr, qbittorrent).
