# Inventario de hardware

> Los datos marcados **"a verificar"** no fueron confirmados físicamente. Completar durante
> la Fase 0 del [roadmap](../roadmap.md).

## 1. Componentes

| Componente        | Modelo                              | Datos relevantes                                                                                                           | Estado     |
| ----------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------- |
| CPU               | AMD Ryzen 5 1500X                   | Zen 1, 4C/8T, 65 W TDP, disipador stock original, **sin gráficos integrados**                                              | Declarado  |
| RAM               | 16 GB DDR4 (2×8 GB)                 | 2×8 GB Mancer 3200 MHz CL19 (velocidad estable conjunta a verificar con memtest)                                           | Declarado  |
| GPU               | NVIDIA RTX 2060 12 GB               | Turing (TU106), 2 fans, CUDA compute 7.5, NVENC/NVDEC, ~185 W                                                              | Declarado  |
| Motherboard       | ASRock B450M-HDV R4.0               | Micro-ATX, 2 slots DDR4, 1× PCIe x16, 1× PCIe x1, 4× SATA3, 1× Ultra M.2 (PCIe Gen3 x4 / SATA), LAN Realtek RTL8111H 1 GbE | Comprado   |
| M.2               | WD Green 240 GB **M.2 SATA** (`WDC WDS240G2G0B-00EPW0`) | Serie `19193A800725`, `ata-WDC_WDS240G2G0B-00EPW0_19193A800725` (223,6 GB útiles). SMART básico `PASSED` (verificado vía `jarvis-smart-status.timer`; `smartctl -a` detallado pendiente) | Verificado |
| SSD SATA          | GIGABYTE 120 GB (`GP-GSTFS31120GNTD`, 2.5")             | Serie `SN200908969752`, `ata-GIGABYTE_GP-GSTFS31120GNTD_SN200908969752`, UUID `2aa3de40-3e4e-4c22-826c-143eb92109ee`      | Verificado |
| HDD 1 TB          | Seagate 1 TB (`ST1000LM048-2E7172`, 2.5")               | Serie `ZDEDMHS5`, `ata-ST1000LM048-2E7172_ZDEDMHS5`, UUID `415bfd72-1b1a-4acd-b8c4-5b5aee7ca678`                          | Verificado |
| HDD 500 GB        | Seagate 500 GB (`ST500LT012-1DG142`, 2.5")              | Serie `W3PLBC34`, `ata-ST500LT012-1DG142_W3PLBC34`, UUID `710b2476-54fb-409f-8472-df01f6584061`                           | Verificado |
| Fuente (PSU)      | Antec 750W 80+ Bronze (CSK750DC AR) | ATX 3.1, 6× SATA, 36 meses de garantía                                                                                     | Comprado   |
| Gabinete          | Thermaltake Versa H16 Mesh (Outlet) | Micro-ATX, 3×120 mm ARGB, bahías: 2× 3.5" + 2× 2.5" (o 1× 3.5" + 3× 2.5")                                                  | Comprado   |
| Webcam            | Logitech 720p USB                   | Conectada al host para visión **100 % local**                                                                              | Disponible |
| Televisor         | Samsung Tizen (4K)                  | Conectado directo por HDMI junto al homelab; control por LAN vía Home Assistant                                            | Disponible |
| Joystick (Fase 9) | Sony DualSense (PS5)                | Conexión vía adaptador USB Bluetooth (`hid-playstation` nativo en Linux)                                                   | Disponible |
| UPS               | **No hay**                          | Recomendado como primera mejora de hardware                                                                                | Pendiente  |

## 2. Roles de almacenamiento

Los tres discos SATA son de formato **2.5"** (entran sin adaptadores en las bahías del
Thermaltake Versa H16) y se formatean limpios de forma **manual** en la Etapa 2 del
[plan de despliegue](../deployment-plan.md).

| Disco                  | Rol                                 | Montaje                                      | Filesystem | Etiqueta        | Backup                                            |
| ---------------------- | ----------------------------------- | -------------------------------------------- | ---------- | --------------- | ------------------------------------------------- |
| M.2 256 GB SATA        | Sistema + estado de apps            | `/`, `/var/lib/docker`, `/srv/appdata` (LVM) | ext4       | —               | `/srv/appdata` sí                                 |
| SSD SATA 120 GB (2.5") | Datos rápidos reproducibles         | `/srv/fast`                                  | ext4       | `JARVIS_FAST`   | No (re-descargable)                               |
| HDD 1 TB (2.5")        | Datos de usuario, multimedia y ROMs | `/srv/data`                                  | ext4       | `JARVIS_DATA`   | Parcial (fotos/documentos sí; multimedia/ROMs no) |
| HDD 500 GB (2.5")      | Repositorio de backups              | `/srv/backup`                                | ext4       | `JARVIS_BACKUP` | Es el backup                                      |

### Particionado real y plan del M.2 (LVM `ubuntu-vg`, 220,5 GB)

| Volumen              | Tamaño   | Estado / Uso                                                                                                |
| -------------------- | -------- | ----------------------------------------------------------------------------------------------------------- |
| EFI (`sdd1`)         | 1 GB     | Creado — `/boot/efi` (UUID `57EC-8160`)                                                                     |
| `/boot` (`sdd2`)     | 2 GB     | Creado — kernels (`ext4`, UUID `665c3a88-232d-43ca-a945-51c4714424fd`)                                      |
| `ubuntu-lv`          | 100 GB   | Creado — `/` (`ext4`, UUID `33a81cbb-7652-488d-b8ad-d229f93493b6`)                                          |
| `lv-docker`          | 60 GB    | Creado y montado — `/var/lib/docker` (`ext4`, `JARVIS_DOCKER`, UUID `60733967-163a-4f90-bd0e-11af501ce5b5`) |
| `lv-appdata`         | 45 GB    | Creado y montado — `/srv/appdata` (`ext4`, `JARVIS_APPDATA`, UUID `27273e5f-fae8-4a32-8666-9068f7017aaf`)   |
| Libre en `ubuntu-vg` | 15,52 GB | Reservado para snapshots LVM antes de actualizaciones y crecimiento                                         |

### Justificación

- PostgreSQL y config de HA en el disco del sistema (M.2 SATA).
- El SSD SATA de 120 GB guarda solo datos que se pueden volver a descargar (modelos Ollama/Whisper, caché): si falla, no se pierde nada.
- El HDD de 500 GB es más chico que el de 1 TB: **no** alcanza para copiar todo `/srv/data`. Se respalda lo crítico; la multimedia y ROMs se consideran re-obtenibles.

## 3. Restricciones del hardware

| Restricción            | Consecuencia                                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| CPU sin iGPU           | La RTX 2060 atiende tanto consola/HDMI (TV Samsung) como cómputo IA                                                                   |
| 4 núcleos Zen 1        | LLMs en CPU no viables; Whisper en GPU; decodificación de video por NVDEC                                                             |
| 16 GB RAM en 2 slots   | Ampliar a 32 GB requiere reemplazar ambos módulos                                                                                     |
| 12 GB VRAM compartidos | IA local y Gaming no conviven a la vez → se resuelve con **Gaming Mode** ([ADR-0017](../decisions/0017-gaming-mode-and-tv-output.md)) |
| 4 puertos SATA         | 3 discos SATA 2.5" + 1 M.2 SATA activos en simultáneo (en modo M.2 SATA, verificar si el slot M.2 comparte carril con `SATA3_3` antes de agregar un 4.º disco SATA) |
| NIC Realtek            | Funciona con el driver `r8169` del kernel; vigilar estabilidad                                                                        |
| Sin redundancia        | Ningún RAID; la protección es backup versionado con restic                                                                            |

## 4. Configuración de BIOS a aplicar (Fase 0)

| Ajuste                    | Valor                                             | Motivo                                                                                                    |
| ------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Actualización de BIOS     | Última estable que soporte Ryzen 1000             | Corrección de bugs. Verificar en la lista de CPUs soportadas que la versión mantenga soporte Summit Ridge |
| Global C-state Control    | _Disabled_ (**aplicado** en ASRock B450M-HDV R4.0) | Mitiga cuelgues en reposo de Zen 1 en Linux (`cpuidle` queda desactivado por completo). Nota: esta placa no expone _Power Supply Idle Control_; se combina con GRUB `processor.max_cstate=1 idle=nomwait rcu_nocbs=0-7` |
| Restore on AC Power Loss  | _Power On_                                        | Vuelve solo tras un corte de luz                                                                          |
| SVM (virtualización)      | Deshabilitado                                     | No se usa                                                                                                 |
| Modo SATA                 | AHCI                                              | —                                                                                                         |
| XMP/DOCP                  | Según estabilidad (memtest)                       | Zen 1 es sensible a memoria rápida y se mezclan dos módulos distintos de 8 GB                             |
| Arranque                  | UEFI, Secure Boot según soporte del driver NVIDIA | Con Secure Boot se debe firmar/enrolar el módulo (MOK)                                                    |

## 5. Verificaciones pendientes (Fase 0)

- [ ] `smartctl -a` detallado de los cuatro discos; registrar horas y sectores reasignados *(salud SMART básica `PASSED` y temperaturas ya verificadas en los 4 discos, incluido el M.2 SATA, vía `jarvis-smart-status.timer`)*.
- [ ] memtest86+ al menos un ciclo completo con los 2×8 GB instalados *(prioritario: se observó un `Segmentation fault` de `gcc-15` durante `make -j8` compilando `nvidia-dkms-580-server-open`)*.
- [ ] Prueba de estrés de CPU y GPU con temperaturas registradas dentro del Thermaltake Versa H16.
- [ ] Fecha de fabricación del 1500X: verificar estabilidad bajo compilación paralela prolongada (bug de segfaults en lotes muy tempranos de Zen 1; ver nota de `memtest86+` arriba).
- [ ] Consumo en reposo y en carga con un medidor de pared / enchufe inteligente (hoy **desconocido**).
- [x] Mapear número de serie ↔ `/dev/disk/by-id/` ↔ UUID de los 4 discos (etiquetado físico pendiente si aún no se pegaron etiquetas).
- [x] Verificar compatibilidad de driver NVIDIA + `nvidia-container-toolkit` en `ubuntu-26.04.1-live-server-amd64`: verificado el 2026-12-21 con `nvidia-driver-580-server-open` + módulo binario precompilado `linux-modules-nvidia-580-server-open-generic` (`580.196.07`, CUDA `13.0`, `SecureBoot disabled`), `nvidia-smi` dentro de Docker (`nvidia/cuda:12.6.3-base-ubuntu24.04`) y Ollama en GPU (ver [benchmark Fase 3](../benchmarks/llm-phase3.md)).

## 6. Consumo eléctrico (no medido)

Estimación orientativa, a reemplazar por mediciones: reposo ~40–65 W
(plataforma + GPU en idle + 2 HDD 2.5"); inferencia LLM o gaming ~180–260 W.
Medidas de ahorro previstas: `nvidia-smi -pm 1` y límite de potencia de GPU (`-pl`) a
evaluar con mediciones, `OLLAMA_KEEP_ALIVE` corto, gobernador de CPU por defecto.

## 7. Mejoras de hardware recomendadas (por prioridad)

1. **UPS** (~600–900 VA) con soporte USB para NUT: protege contra cortes y corrupción.
2. **Disco de backup ≥ 1 TB** o backup offsite: el de 500 GB limita qué se respalda.
3. **32 GB RAM**: habilita Frigate + Jellyfin + LLM simultáneos con holgura.
4. Router/AP propio con VLANs para aislar IoT y cámaras.
