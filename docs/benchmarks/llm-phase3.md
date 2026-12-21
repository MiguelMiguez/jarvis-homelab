# Benchmark de IA local — Fase 3 (`jarvis`)

> Estado: **medido en el servidor real** (`jarvis`, 2026-12-21). Solo se registran métricas
> obtenidas directamente de la ejecución real (sin estimaciones).

## 1. Entorno medido

| Componente | Valor verificado |
|---|---|
| Host | `jarvis` — Ubuntu Server 26.04.1 LTS (`resolute`), kernel `7.0.0-48-generic` |
| CPU / RAM | AMD Ryzen 5 1500X (4C/8T) · 15,4 GiB RAM útiles + 4 GiB swap |
| GPU | NVIDIA GeForce RTX 2060 12 GB (Turing TU106, `12 288 MiB` VRAM, límite `184 W`) |
| Driver NVIDIA | `nvidia-driver-580-server-open` + `linux-modules-nvidia-580-server-open-generic` (`580.196.07`, CUDA `13.0`) |
| Contenedor | Docker Compose `v5.8.1` · imagen `ollama/ollama:0.40.24` · runtime `nvidia` |
| Almacenamiento de modelos | `/srv/fast/ollama` (SSD SATA GIGABYTE `GP-GSTFS31120GNTD` 120 GB, ext4) |
| Configuración Ollama | `OLLAMA_MAX_LOADED_MODELS=1`, `OLLAMA_NUM_PARALLEL=1`, `OLLAMA_KEEP_ALIVE=5m`, `mem_limit=4g`, puerto `127.0.0.1:11434` |

## 2. Resultados — `qwen2.5:7b`

- Tamaño del modelo en disco / Ollama: `4,4 GiB` (blob) / `4,7 GB` reportados por `ollama ps`
- Offload verificado (`ollama ps`): **`100% GPU`**, contexto `4096`, runner `llamacpp`

| Escenario | `load_duration` | `prompt_eval` | Velocidad prompt | `eval` (generación) | Velocidad generación | Duración total |
|---|---:|---:|---:|---:|---:|---:|
| **1.ª corrida (fría + JIT CUDA inicial)** | `69,17 s` | `50` tok (`48,86 s`) | `1,02 tok/s` | `272` tok (`26,06 s`) | `10,44 tok/s` | `144,09 s` |
| **2.ª corrida (en caliente, modelo en VRAM)** | **`0,001 s`** | `43` tok (`0,036 s`) | **`1 192,39 tok/s`** | `333` tok (`5,509 s`) | **`60,45 tok/s`** | **`5,617 s`** |

### Uso de GPU y memoria medido (`nvidia-smi` / `free -h`)

| Métrica | Medición real |
|---|---|
| VRAM con `qwen2.5:7b` cargado | **`4 643 MiB / 12 288 MiB`** (~38 % usado · ~7,5 GiB libres) |
| Temperatura GPU | `46 °C` (reposo) → `58 °C` (tras inferencia) |
| Consumo GPU reportado por `nvidia-smi` | `12,43 W` (`P8`, reposo con modelo cargado) / `26 W` (`P0`, sin carga) / `50,36 W` (pico al cerrar inferencia) |
| RAM del host (`free -h`) | `2,5 GiB` usados · `0 B` de swap usada |

## 3. Conclusiones y pendientes

- **Criterio de salida de la Fase 3 (rendimiento base):** `qwen2.5:7b` corre 100 % en GPU a **60,45 tokens/s** en caliente con **~4,5 GiB de VRAM**, dejando margen amplio en la RTX 2060 12 GB para futuros servicios de GPU (Whisper en Fase 6, NVENC en Fase 9).
- **Nota sobre carga fría:** la primera corrida tras el pull incluyó carga inicial y compilación JIT de kernels CUDA para Turing (`sm_75`). Queda **pendiente** medir una recarga fría posterior (una vez expirado `OLLAMA_KEEP_ALIVE=5m`) para separar tiempo de lectura desde SSD vs. JIT inicial.
- **Pendiente de medir en próximas iteraciones:**
  - Comparativa con un segundo modelo 7–8B (con énfasis en *tool calling*).
  - Uso conjunto de VRAM con `whisper` (`small-int8` GPU, Fase 6) y `jellyfin`/`frigate` (Fases 9–10).
  - Consumo total en pared con medidor eléctrico (no disponible aún).
