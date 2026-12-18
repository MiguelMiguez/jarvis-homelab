# Inventario de hardware

> Los datos marcados **"a verificar"** no fueron confirmados físicamente. Completar durante
> la Fase 0 del [roadmap](../roadmap.md).

## 1. Componentes

| Componente | Modelo | Datos relevantes | Estado |
|---|---|---|---|
| CPU | AMD Ryzen 5 1500X | Zen 1, 4C/8T, 65 W TDP, **sin gráficos integrados** | Declarado |
| RAM | 16 GB DDR4 | Configuración de módulos (1×16 / 2×8) y velocidad: a verificar | Declarado |
| GPU | NVIDIA RTX 2060 12 GB | Turing (TU106), CUDA compute 7.5, NVENC/NVDEC, ~185 W | Declarado |
| Motherboard | ASRock B450M-HDV R4.0 | 2 slots DDR4, 1× PCIe x16, 1× PCIe x1, 4× SATA3, 1× M.2 (PCIe Gen3 x4 / SATA), LAN Realtek RTL8111H 1 GbE | Datos según especificación del fabricante, a verificar |
| M.2 | 256 GB | Tipo (NVMe o SATA), marca, TBW, salud SMART: a verificar | Declarado |
| SSD SATA | 120 GB | Marca, horas de uso, desgaste: a verificar | Declarado |
| HDD | 1 TB | Marca, RPM, horas, sectores reasignados: a verificar | Declarado |
| HDD | 500 GB | Marca, RPM, horas, sectores reasignados: a verificar | Declarado |
| Fuente (PSU) | **Desconocida** | Potencia y certificación: a verificar (GPU exige ~500 W de calidad) | Pendiente |
| Gabinete / refrigeración | **Desconocido** | Flujo de aire para 2 HDD + GPU 24/7 | Pendiente |
| UPS | **No hay** | Recomendado | Pendiente |

## 2. Roles de almacenamiento

| Disco | Rol | Montaje | Filesystem | Etiqueta | Backup |
|---|---|---|---|---|---|
| M.2 256 GB | Sistema + estado de apps | `/`, `/var/lib/docker`, `/srv/appdata` (LVM) | ext4 | — | `/srv/appdata` sí |
| SSD SATA 120 GB | Datos rápidos reproducibles | `/srv/fast` | ext4 | `JARVIS_FAST` | No (re-descargable) |
| HDD 1 TB | Datos de usuario y multimedia | `/srv/data` | ext4 | `JARVIS_DATA` | Parcial (fotos/documentos sí; multimedia no) |
| HDD 500 GB | Repositorio de backups | `/srv/backup` | ext4 | `JARVIS_BACKUP` | Es el backup |

### Particionado propuesto del M.2 (LVM)

| Volumen | Tamaño | Uso |
|---|---|---|
| EFI | 1 GB | `/boot/efi` |
| `/boot` | 2 GB | Kernels |
| `lv-root` | 50 GB | `/` |
| `lv-docker` | 80 GB | `/var/lib/docker` |
| `lv-appdata` | 60 GB | `/srv/appdata` |
| Libre en el VG | ~60 GB | Snapshots LVM antes de actualizaciones y crecimiento |

### Justificación
- PostgreSQL y config de HA en el disco más rápido y probablemente más nuevo (M.2).
- El SSD SATA de 120 GB, posiblemente el más gastado, guarda solo datos que se pueden
  volver a descargar: si falla, no se pierde nada.
- El HDD de 500 GB es más chico que el de 1 TB: **no** alcanza para copiar todo `/srv/data`.
  Se respalda lo crítico; la multimedia se considera re-obtenible.

## 3. Restricciones del hardware

| Restricción | Consecuencia |
|---|---|
| CPU sin iGPU | La GPU es necesaria para el arranque/consola; no se puede "pasar" a una VM |
| 4 núcleos Zen 1 | LLMs en CPU no viables; Whisper en GPU; decodificación de cámaras por NVDEC |
| 16 GB RAM en 2 slots | Ampliar a 32 GB puede requerir reemplazar módulos |
| 1 slot M.2 | Sin segundo NVMe; el SSD SATA cubre el rol "rápido secundario" |
| 4 puertos SATA | 3 usados; queda 1 libre. Si el M.2 es SATA, verificar si comparte puerto |
| NIC Realtek | Funciona con el driver `r8169` del kernel; vigilar estabilidad |
| Sin redundancia | Ningún RAID; la protección es backup versionado |

## 4. Configuración de BIOS a aplicar (Fase 0)

| Ajuste | Valor | Motivo |
|---|---|---|
| Actualización de BIOS | Última estable que soporte Ryzen 1000 | Corrección de bugs. Verificar en la lista de CPUs soportadas que la versión mantenga soporte Summit Ridge |
| Power Supply Idle Control | *Typical Current Idle* | Mitiga cuelgues en reposo conocidos de Zen 1 en Linux |
| Restore on AC Power Loss | *Power On* | Vuelve solo tras un corte de luz |
| SVM (virtualización) | Deshabilitado | No se usa |
| Modo SATA | AHCI | — |
| XMP/DOCP | Según estabilidad (memtest) | Zen 1 es sensible a memoria rápida |
| Arranque | UEFI, Secure Boot según soporte del driver NVIDIA | Con Secure Boot se debe firmar/enrolar el módulo (MOK) |

## 5. Verificaciones pendientes (Fase 0)

- [ ] Modelo y potencia de la PSU.
- [ ] `smartctl -a` de los cuatro discos; registrar número de serie, horas, reasignados.
- [ ] Tipo del M.2 (NVMe/SATA).
- [ ] memtest86+ al menos un ciclo completo.
- [ ] Prueba de estrés de CPU y GPU con temperaturas registradas.
- [ ] Fecha de fabricación del 1500X: los primeros lotes de Zen 1 tuvieron un bug de
      segfaults bajo compilación intensa (afectó a unidades tempranas). Verificar con una
      prueba de compilación paralela prolongada.
- [ ] Consumo en reposo y en carga con un medidor de pared (hoy **desconocido**).
- [ ] Mapear número de serie ↔ `/dev/disk/by-id/` ↔ posición física del disco (etiquetar).

## 6. Consumo eléctrico (no medido)

Estimación orientativa, a reemplazar por mediciones: reposo ~45–70 W
(plataforma + GPU en idle + 2 HDD girando); inferencia LLM ~180–260 W.
Medidas de ahorro previstas: `nvidia-smi -pm 1` y límite de potencia de GPU (`-pl`) a
evaluar con mediciones, `OLLAMA_KEEP_ALIVE` corto, gobernador de CPU por defecto.
El spin-down de HDD se evalúa luego de medir (ahorro vs desgaste por ciclos).

## 7. Mejoras de hardware recomendadas (por prioridad)

1. **UPS** (~600–900 VA) con soporte USB para NUT: protege contra cortes y corrupción.
2. **Disco de backup ≥ 1 TB** o backup offsite: el de 500 GB limita qué se respalda.
3. **32 GB RAM**: habilita Frigate + Jellyfin + LLM simultáneos con holgura.
4. Router/AP propio con VLANs para aislar IoT y cámaras.
