# ADR-0022: Interfaz auxiliar opcional para Ollama con Open WebUI

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
La interfaz principal del asistente será `apps/web` (React + Vite) conectada a `jarvis-api`
(NestJS), donde viven el control de acceso RBAC, las tools L0–L2, la auditoría y la política
de enrutamiento local/cloud. Sin embargo, durante la **Fase 3** (evaluación de modelos en
Ollama) o como consola secundaria de pruebas rápidas de prompts/RAG, puede resultar útil una
UI lista para usar.

## Decisión
- Permitir **Open WebUI** únicamente como **herramienta auxiliar opcional** (perfil Compose
  `--profile debug` o stack separado desactivado por defecto en producción), apuntando solo
  al servicio local `ollama` (`http://ollama:11434`).
- Imagen con versión fijada (nunca `latest`), puerto publicado solo en `127.0.0.1:3080`
  (acceso vía Caddy por Tailscale solo para el rol `owner`), `mem_limit: 512m`.
- **No reemplaza `apps/web` ni `jarvis-api`:** Open WebUI no recibe tokens de Home Assistant,
  no tiene acceso a `apps/agent` ni a claves API cloud sin revisión previa, y sus datos en
  `/srv/appdata/open-webui/` se consideran auxiliares.

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| Usar Open WebUI como frontend definitivo de JARVIS | Impide implementar el modelo de seguridad L0–L3, confirmaciones firmadas L2, RBAC propio y auditoría en PostgreSQL |
| Probar modelos solo por CLI (`ollama run` / `curl`) | Cero overhead de RAM; sigue siendo la opción más limpia si no se necesita UI antes de Fase 4 |
| AnythingLLM / LibreChat | Duplican la misma responsabilidad con igual o mayor consumo de recursos |

## Ventajas
- Permite probar modelos locales (texto y visión con la webcam/imágenes de prueba) y comparar
  latencia visualmente en Fase 3 antes de terminar `apps/web`.
- Al usar un perfil Compose opcional, se puede bajar con un comando para liberar 100 % de su RAM.

## Desventajas / riesgos
- **Consumo de RAM (~300–500 MB estimados)** y almacenamiento propio si se deja corriendo 24/7.
- Riesgo de fragmentar el historial de conversaciones entre Open WebUI y la base PostgreSQL
  de `jarvis-api`.

## Consecuencias
- Si se aprueba, se agrega bajo un perfil opcional en `infra/compose/ai/compose.yaml` y se
  mantiene apagado por defecto una vez completada la Fase 4 (JARVIS MVP).
