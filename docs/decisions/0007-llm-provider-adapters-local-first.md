# ADR-0007: Adaptadores de LLM con política local primero

- Estado: Propuesta
- Fecha: 2026-12-18

## Contexto
Se quiere IA local (Ollama, RTX 2060 12 GB) y la opción de proveedores cloud más capaces,
sin acoplar el código a un SDK ni filtrar datos del hogar.

## Decisión
- Puerto `LlmProvider` en el módulo `llm` con adaptadores: `ollama` (MVP),
  **`gemini`** (Gemini API vía SDK `@google/genai` o endpoint OpenAI-compatible; API key independiente de la suscripción Gemini Pro), `openai-compatible` y `anthropic` (Fase 5).
- `LlmRouter` decide por: preferencia del usuario → sensibilidad del contexto → disponibilidad → presupuesto.
- Contexto sensible (domótica, webcam/cámaras, documentos personales, auditoría) ⇒ **solo local** (visión 100 % local).
- Cloud **deshabilitado por defecto**; claves en `.env` del backend; límite de gasto mensual.
- Ollama: un modelo cargado (`OLLAMA_MAX_LOADED_MODELS=1`), `KEEP_ALIVE` corto, modelos en `/srv/fast`.
- Modelos objetivo: 7–8B cuantizados Q4/Q5 que entren completos en VRAM. Elección final
  en Fase 3 **con benchmark medido**.

## Alternativas consideradas
| Alternativa | Por qué no |
|---|---|
| LiteLLM proxy | Otro servicio y otra configuración; el adaptador en NestJS es poco código |
| LangChain | Abstracción pesada para pocas necesidades |
| vLLM / llama.cpp server directo | Ollama simplifica gestión de modelos; vLLM pide más VRAM |
| Solo cloud | Contradice el objetivo de IA local y privacidad |
| Open WebUI como interfaz | Útil, pero duplica la UI de JARVIS; puede evaluarse como herramienta auxiliar |

## Ventajas
- Cambiar de proveedor no toca el dominio del asistente.
- Privacidad por defecto, garantizada en código y testeable.

## Desventajas / riesgos
- Diferencias entre APIs (tool calling, streaming) obligan a normalizar.
- Los modelos 7–8B tienen tool calling menos fiable: las tools deben ser pocas, con
  esquemas simples y validación estricta del lado servidor.
- VRAM compartida: carga de modelo concurrente con Frigate/Whisper puede fallar o degradar.

## Consecuencias
Registrar proveedor, modelo y tokens por mensaje para auditoría y costos.
