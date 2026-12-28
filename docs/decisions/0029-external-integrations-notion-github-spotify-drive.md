# ADR-0029: Integraciones personales externas (Notion, GitHub, Spotify, Google Drive)

- Estado: Propuesta
- Fecha: 2026-12-27

## Contexto

Para que JARVIS resulte útil en el flujo diario del usuario sin recargar el servidor `jarvis` (Ryzen 5 1500X, 16 GB RAM, RTX 2060 12 GB con `OLLAMA_MAX_LOADED_MODELS=1`), se necesita integrar gradualmente servicios externos personales:

- **Fase B:** Notion (`notion.*`) y GitHub (`github.*`).
- **Fase C:** Spotify (`spotify.*`) y Google Drive (`drive.*`).

Estas integraciones deben respetar la política de seguridad L0–L3, el principio de privacidad local-first (`ADR-0007`), la gestión de secretos mediante `.env` / Ansible Vault (`ADR-0016`) y mantener conjuntos acotados de herramientas por turno para que `qwen3:8b` siga eligiendo herramientas con precisión.

## Decisión

1. **Clientes HTTP bajo demanda en `apps/api/src/integrations/`:**
   - Implementar un adaptador dedicado por servicio (`NotionClient`, `GithubClient`, y luego `SpotifyClient` y `GoogleDriveClient`) usando `fetch` nativo de Node.js.
   - Sin contenedores Docker adicionales, sin daemons ni tareas de sincronización en segundo plano, y sin impacto adicional en RAM/VRAM.
   - Todas las llamadas salientes autenticadas usan `redirect: 'error'`, límites estrictos de tamaño de respuesta (1 MiB) y cancelación/timeout por `AbortSignal`.
2. **Secretos y activación opcional (opt-in):**
   - Cada integración se habilita únicamente si sus credenciales están definidas en variables de entorno (`NOTION_TOKEN`, `GITHUB_TOKEN`, etc.), gestionadas en `.env` (0600) / Ansible Vault.
   - Los tokens nunca se registran en logs ni se incluyen en mensajes de error devueltos al modelo o al usuario.
   - Si no hay credenciales configuradas, las herramientas responden explícitamente que la integración no está configurada.
3. **Clasificación de riesgo y privacidad:**
   - Todas las herramientas de estas integraciones son `personal: true` (el contenido nunca sale a proveedores LLM cloud) y `requiredRoles: ['admin']`.
   - Lecturas: **L0**.
   - Escrituras reversibles o de bajo impacto (crear página, agregar bloques, crear issue, comentar issue): **L1**.
   - Acciones irreversibles o de alto impacto (por ejemplo `github.merge_pull_request`): **L2** (aprobación humana y re-autenticación).
4. **Frontera contra prompt injection:**
   - Todo contenido devuelto por APIs externas (páginas/bases de Notion, issues/PRs de GitHub, metadatos de Drive/Spotify) se etiqueta explícitamente como dato externo no confiable en la salida de la herramienta.
5. **Enrutamiento en especialistas existentes:**
   - `productivity` incorpora `notion.` (y luego `drive.`).
   - `developer` incorpora `github.`.
   - `media` incorpora `spotify.` (además de `media.cancel_download`).
   - Así cada turno con `qwen3:8b` mantiene un subconjunto pequeño y enfocado de herramientas.

## Alternativas consideradas

- **Servidores MCP externos en contenedores separados:** descartado por agregar consumo de RAM, superficie de ataque y complejidad operativa innecesaria en un homelab con 16 GB RAM.
- **Sincronización periódica en segundo plano a PostgreSQL:** descartado para la primera iteración; aumenta consumo de API/almacenamiento y complejidad de consistencia frente a consultas bajo demanda.
- **Exponer todas las herramientas juntas en un único prompt global:** descartado porque degrada la precisión de tool-calling en modelos de 8B parámetros.

## Ventajas

- Cero costo de RAM, VRAM o contenedores adicionales en `jarvis`.
- Activación gradual y reversible por integración (sin variables -> deshabilitada).
- Reutiliza el registro estático de herramientas, el flujo L2 de aprobaciones y los especialistas ya existentes.

## Desventajas / riesgos

- Mayor latencia puntual en cada consulta respecto de una caché local, al consultar la API externa bajo demanda.
- Dependencia de la disponibilidad, límites de cuota y vigencia de tokens de cada proveedor externo.
- Riesgo de texto malicioso en contenido externo (mitigado con etiquetado explícito, límites de tamaño y separación L0/L1/L2).

## Consecuencias

- Se agregan variables de entorno opcionales en `env.validation.ts`, `app-config.service.ts`, `apps/api/.env.example`, `infra/compose/core/.env.example` e `infra/compose/core/compose.yaml`.
- Fase B implementa `NotionClient` (`notion.*`) y `GithubClient` (`github.*`) con pruebas unitarias y registro en `IntegrationModule`, `ToolsModule` y `AgentRegistry`.
- Fase C reutilizará exactamente el mismo patrón para Spotify y Google Drive.
