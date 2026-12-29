# ADR-0028: PWA de escritorio, visión local de pantalla, navegación transversal y mapa mental

- Estado: Propuesta
- Fecha: 2026-12-27

## Contexto

El usuario necesita:
1. Instalar JARVIS como aplicación de escritorio en Windows y compartir capturas de pantalla o imágenes al chat de forma puntual, sin sobrecargar `jarvis` (RTX 2060 12 GB, 16 GB RAM).
2. Que JARVIS pueda navegar, actualizar y eliminar **cualquier entidad personal** (notas, recuerdos, base de conocimiento, proyectos, tareas, recordatorios y automatizaciones) sin pedirle nunca IDs internos (UUIDs) al usuario.
3. Visualizar las relaciones entre sus entidades principales mediante un **mapa mental interactivo** estilo grafo de conocimiento en la web (`/graph`).

## Decisión

1. **PWA de escritorio (`apps/web/public/manifest.webmanifest`):**
   - Manifiesto estándar `display: "standalone"` enlazado desde `apps/web/index.html` con icono `/favicon.svg` y color `#0b1120`. Cero procesos adicionales en el servidor.
2. **Visión puntual de pantalla/imágenes (`POST /api/v1/vision/analyze-image`):**
   - El frontend captura **un solo frame** bajo demanda mediante `getDisplayMedia()` (cerrando todos los tracks inmediatamente), pegado con `Ctrl+V` o selección de archivo (redimensionado a máx. 1280 px JPEG).
   - El endpoint acepta hasta `6mb` JSON (solo esa ruta; el resto mantiene `100kb`), rechaza durante Gaming Mode y envía la imagen **exclusivamente a Ollama local** (`qwen2.5vl:7b`, `keep_alive: 0`, `num_predict: 450`).
   - Las conversaciones iniciadas con una captura se marcan como `sensitive` para impedir cualquier salida a proveedores cloud.
3. **Navegación transversal y CRUD completo (`knowledge.navigate` + herramientas L1):**
   - `ProfileService.navigateAllEntities()` busca en las 8 colecciones personales del usuario (recuerdos, conocimiento RAG, notas, proyectos, tareas, recordatorios, automatizaciones y conversaciones) devolviendo IDs reales en una sola llamada.
   - Se agregan las herramientas faltantes de actualización/borrado (`productivity.update_project`, `productivity.delete_project`, `productivity.delete_task`, `productivity.update_note`, `productivity.delete_note`, `knowledge.delete_note`, `reminder.delete`, `automation.delete`), todas `personal: true`.
   - `TOOL_DISCIPLINE` y el agente `productivity` exigen resolver UUIDs internamente antes de pedirlos jamás al usuario.
4. **Mapa mental interactivo (`GET /api/v1/profile/graph` + `/graph`):**
   - La API construye un grafo por usuario (`nodes`, `edges`, `stats`) enlazando proyectos, tareas, notas, recuerdos, conocimiento, recordatorios, automatizaciones, categorías y etiquetas compartidas (deduplicando notas ya indexadas en `knowledge_chunks`).
   - La UI renderiza el grafo en **3D interactivo** con proyección en perspectiva propia en TypeScript puro sobre `<canvas>` (renderizado 100 % en el navegador del cliente, cero librerías 3D pesadas extra, cero carga adicional en `jarvis` y compatible con la CSP estricta). Incluye esfera de Fibonacci inicial, física force-directed 3D con resolución de colisiones anti-solapamiento, órbita/pan/zoom, arrastre de nodos en 3D, auto-órbita, enfoque animado al seleccionar, búsqueda, filtros por tipo, etiquetas sin superposición y panel lateral de inspección.

## Alternativas consideradas

- **Streaming continuo de pantalla hacia el VLM:** descartado; mantendría la RTX 2060 al 100 % y bloquearía `qwen3:8b` y `whisper`.
- **Electron/Tauri empaquetado:** descartado por ahora; la PWA ofrece ventana dedicada sin mantener un binario separado.
- **Librería 3D pesada (Three.js/WebGL):** descartada en favor de proyección 3D propia liviana sobre `<canvas>` en TypeScript puro, compatible con la CSP estricta, rápida en la PC principal del usuario y con cero impacto en el homelab.

## Ventajas

- Impacto en reposo en `jarvis`: nulo (0 % CPU/VRAM extra).
- Privacidad estricta: capturas, notas y grafo son 100 % locales y por usuario.
- Eliminación del error UX donde JARVIS pedía UUIDs para borrar o editar entidades recién creadas.

## Desventajas / riesgos

- La primera captura de pantalla sufre el swap de VRAM `qwen3:8b` ↔ `qwen2.5vl:7b` (~15–25 s), mitigado con `keep_alive: 0` y redimensionado a 1280 px.
- Grafos muy grandes (> 500 nodos) se acotan por límite de consulta en backend.

## Consecuencias

- Se suma `VisionModule` y `POST /api/v1/vision/analyze-image` con límite `6mb`.
- Se suman 9 herramientas `personal: true` registradas en `ToolsModule`.
- Se agrega la ruta `/graph` en `apps/web` y `manifest.webmanifest`.
