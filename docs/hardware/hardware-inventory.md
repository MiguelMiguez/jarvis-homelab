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
| M.2               | 256 GB **NVMe**                     | Confirmado NVMe. Marca, TBW y salud SMART: a verificar                                                                     | Declarado  |
| SSD SATA          | 120 GB (2.5")                       | Marca, horas de uso y desgaste: a verificar (se formatea limpio)                                                           | Declarado  |
| HDD 1 TB          | 1 TB (**2.5"**)                     | Marca, RPM, horas y SMART: a verificar (se formatea limpio)                                                                | Declarado  |
| HDD 500 GB        | 500 GB (**2.5"**)                   | Marca, RPM, horas y SMART: a verificar (se formatea limpio)                                                                | Declarado  |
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
| M.2 256 GB NVMe        | Sistema + estado de apps            | `/`, `/var/lib/docker`, `/srv/appdata` (LVM) | ext4       | —               | `/srv/appdata` sí                                 |
| SSD SATA 120 GB (2.5") | Datos rápidos reproducibles         | `/srv/fast`                                  | ext4       | `JARVIS_FAST`   | No (re-descargable)                               |
| HDD 1 TB (2.5")        | Datos de usuario, multimedia y ROMs | `/srv/data`                                  | ext4       | `JARVIS_DATA`   | Parcial (fotos/documentos sí; multimedia/ROMs no) |
| HDD 500 GB (2.5")      | Repositorio de backups              | `/srv/backup`                                | ext4       | `JARVIS_BACKUP` | Es el backup                                      |

### Particionado propuesto del M.2 (LVM)

| Volumen        | Tamaño | Uso                                                  |
| -------------- | ------ | ---------------------------------------------------- |
| EFI            | 1 GB   | `/boot/efi`                                          |
| `/boot`        | 2 GB   | Kernels                                              |
| `lv-root`      | 50 GB  | `/`                                                  |
| `lv-docker`    | 80 GB  | `/var/lib/docker`                                    |
| `lv-appdata`   | 60 GB  | `/srv/appdata`                                       |
| Libre en el VG | ~60 GB | Snapshots LVM antes de actualizaciones y crecimiento |

### Justificación

- PostgreSQL y config de HA en el disco más rápido (M.2 NVMe).
- El SSD SATA de 120 GB guarda solo datos que se pueden volver a descargar (modelos Ollama/Whisper, caché): si falla, no se pierde nada.
- El HDD de 500 GB es más chico que el de 1 TB: **no** alcanza para copiar todo `/srv/data`. Se respalda lo crítico; la multimedia y ROMs se consideran re-obtenibles.

## 3. Restricciones del hardware

| Restricción            | Consecuencia                                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| CPU sin iGPU           | La RTX 2060 atiende tanto consola/HDMI (TV Samsung) como cómputo IA                                                                   |
| 4 núcleos Zen 1        | LLMs en CPU no viables; Whisper en GPU; decodificación de video por NVDEC                                                             |
| 16 GB RAM en 2 slots   | Ampliar a 32 GB requiere reemplazar ambos módulos                                                                                     |
| 12 GB VRAM compartidos | IA local y Gaming no conviven a la vez → se resuelve con **Gaming Mode** ([ADR-0017](../decisions/0017-gaming-mode-and-tv-output.md)) |
| 4 puertos SATA         | 3 usados (SSD 120 GB + 2 HDD 2.5"); queda **1 puerto SATA libre** (M.2 es NVMe, no comparte puerto SATA)                              |
| NIC Realtek            | Funciona con el driver `r8169` del kernel; vigilar estabilidad                                                                        |
| Sin redundancia        | Ningún RAID; la protección es backup versionado con restic                                                                            |

## 4. Configuración de BIOS a aplicar (Fase 0)

| Ajuste                    | Valor                                             | Motivo                                                                                                    |
| ------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Actualización de BIOS     | Última estable que soporte Ryzen 1000             | Corrección de bugs. Verificar en la lista de CPUs soportadas que la versión mantenga soporte Summit Ridge |
| Power Supply Idle Control | _Typical Current Idle_                            | Mitiga cuelgues en reposo conocidos de Zen 1 en Linux                                                     |
| Restore on AC Power Loss  | _Power On_                                        | Vuelve solo tras un corte de luz                                                                          |
| SVM (virtualización)      | Deshabilitado                                     | No se usa                                                                                                 |
| Modo SATA                 | AHCI                                              | —                                                                                                         |
| XMP/DOCP                  | Según estabilidad (memtest)                       | Zen 1 es sensible a memoria rápida y se mezclan dos módulos distintos de 8 GB                             |
| Arranque                  | UEFI, Secure Boot según soporte del driver NVIDIA | Con Secure Boot se debe firmar/enrolar el módulo (MOK)                                                    |

## 5. Verificaciones pendientes (Fase 0)

- [ ] `smartctl -a` de los cuatro discos; registrar número de serie, horas y sectores reasignados.
- [ ] memtest86+ al menos un ciclo completo con los 2×8 GB instalados.
- [ ] Prueba de estrés de CPU y GPU con temperaturas registradas dentro del Thermaltake Versa H16.
- [ ] Fecha de fabricación del 1500X: verificar estabilidad bajo compilación paralela prolongada (bug de segfaults en lotes muy tempranos de Zen 1).
- [ ] Consumo en reposo y en carga con un medidor de pared / enchufe inteligente (hoy **desconocido**).
- [ ] Mapear número de serie ↔ `/dev/disk/by-id/` ↔ posición física del disco (etiquetar).
- [ ] Verificar compatibilidad de driver NVIDIA + `nvidia-container-toolkit` en `ubuntu-26.04.1-live-server-amd64` (plan B: Ubuntu 24.04 LTS).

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
