# ADR-0024: Búsqueda web privada local con SearXNG

- Estado: Propuesta
- Fecha: 2026-12-22

## Contexto
Para dotar a JARVIS de mayor autonomía sin depender de un proveedor cloud ni exponer búsquedas
del hogar a APIs de terceros con telemetría o cuotas pagas, se necesita una herramienta de
búsqueda web (`web.search`, nivel L0) que el ciclo agente pueda invocar cuando el usuario
pida información actualizada o externa.

## Decisión
- Incorporar **SearXNG** como servicio opcional en el stack `ai` (profile `search`) con imagen
  fijada, `cap_drop: [ALL]`, `no-new-privileges:true`, límite de memoria (`mem_limit: 256m`) y
  acceso exclusivo por red interna (`jarvis-ai`) o `127.0.0.1:8888`.
- Habilitar el formato JSON solo para consultas internas desde `jarvis-api` (sin exponer
  SearXNG a Internet ni a la LAN).
- Agregar la herramienta `web.search` (nivel L0, lectura, roles `admin` y `member`) en
  `ToolsModule`:
  - Valida la consulta con DTO estricto (longitud máxima, límite de resultados ≤ 5).
  - Trunca y limpia los resultados devueltos al LLM (título, URL, snippet breve) para
    minimizar superficie de *prompt injection* y consumo de ventana de contexto.
  - Nunca incluye contexto personal del usuario en la query automáticamente.
- El contenido devuelto por páginas web se trata como **entrada no confiable** (modelo de
  seguridad): el LLM no puede disparar acciones L2 ni omitir validaciones a partir de lo que
  lea en la web.

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| API paga (Tavily, Brave Search, Serper) | Requiere clave API externa, tiene cuota/costo y registra consultas en terceros |
| Scraping directo con navegador headless (Playwright) | Alto consumo de RAM en 16 GB y mayor superficie de ataque |
| Sin búsqueda web | Limita al asistente al conocimiento congelado del modelo local |

## Ventajas
- 100 % gratuito, self-hosted, sin claves API externas ni perfilado comercial.
- Bajo consumo de recursos (~100–250 MB de RAM).
- Permite que modelos locales 7–9B respondan preguntas actuales con fuentes verificables.

## Desventajas / riesgos
- **Prompt injection indirecta:** páginas web maliciosas pueden intentar inyectar instrucciones
  al modelo. Mitigación: devolver solo snippets acotados y mantener el enforcement estricto
  de L0–L3 en `ToolsService`.
- Los motores upstream pueden aplicar rate-limits ocasionales a SearXNG.

## Consecuencias
- Implementado en desarrollo (Ola 2), **pendiente de despliegue y verificación en el host**:
  - Herramienta `web.search` (L0, `admin`/`member`, no `personal`) en
    `apps/api/src/tools/builtin/web-tools.ts` y cliente `SearxngClient`
    (`apps/api/src/integrations/search/searxng.client.ts`): máximo 5 resultados, snippets
    recortados. Cubierto por tests unitarios con respuestas simuladas.
  - Variable opcional `SEARXNG_BASE_URL` en `apps/api` (sin valor: `web.search` no configurada).
    En Compose queda opt-in: `http://searxng:8080` cuando el stack `ai` corre con el perfil `search`.
  - Servicio `searxng` en `infra/compose/ai/compose.yaml` (perfil `search`, red `jarvis-ai`,
    `127.0.0.1:8888`) con tag fijado `2026.12.22-3d7dbb6a3`, verificado en Docker Hub el
    2026-12-22. En Docker Desktop (no en el host) se comprobó con ese tag y las mismas opciones de
    seguridad: el healthcheck `wget .../healthz` responde y `format=json` devuelve resultados,
    **siempre que `settings.yml` exista antes del primer arranque** (sin `DAC_OVERRIDE` el
    entrypoint no puede crearlo). Plantilla: `infra/compose/ai/searxng-settings.yml.example`.
- Pendiente de verificar en el host: arranque con `/srv/appdata/searxng`, consultas reales desde
  `jarvis-api` por la red `jarvis-ai` y rate-limits de los motores upstream. Algunos motores
  (wikipedia, wikidata, openstreetmap) piden `general.contact_url` y no se cargan sin él.
