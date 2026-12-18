# GEMINI.md — Guía para Antigravity y agentes Gemini

Este archivo aplica cuando trabajás sobre **jarvis-homelab** con **Google Antigravity**
(App por SSH, CLI `agy`) o **Gemini CLI**. La fuente de verdad completa está en
[`CLAUDE.md`](./CLAUDE.md) y en [`docs/`](./docs/).

## Reglas críticas (resumen obligatorio)

1. **Fuente de verdad y fases:** Respetá `docs/roadmap.md` y `docs/decisions/` (ADR).
   No agregues tecnologías fuera del stack aprobado sin crear antes un ADR.
2. **Almacenamiento nunca destructivo:** Prohibido generar `mkfs`, `wipefs`, `parted`/`fdisk`/`sgdisk`
   en modo escritura, `dd` a dispositivos, `rm -rf` sobre `/srv/*`, `docker volume prune` o
   `docker system prune --volumes`. Discos siempre por `UUID=` o `/dev/disk/by-id/`.
   Ansible solo **verifica** discos (UUID, etiqueta, centinela `.jarvis-disk-id`).
3. **Seguridad L0–L3:** Sin `docker.sock` con escritura (usar `docker-socket-proxy` RO).
   Acciones L2 solo mediante catálogo estático en `apps/agent` con confirmación server-side
   y re-autenticación. Acciones L3 prohibidas.
4. **Red y SSH (compatibilidad Antigravity):**
   - Contenedores solo en `127.0.0.1:<puerto>`. Caddy en el host es el único borde TLS.
   - Sin port-forwarding en el router ni Tailscale Funnel.
   - En el rol Ansible `ssh`, mantener **`AllowTcpForwarding local`** (con `GatewayPorts no`)
     para que Antigravity Connect over SSH funcione sin error `FORWARDING_PROHIBITED`.
5. **Privacidad y visión:** Imágenes de cámara (webcam Logitech 720p USB o futuras cámaras IP)
   y contexto sensible de domótica **nunca** salen a proveedores cloud. Visión 100 % local.
6. **Secretos:** Nunca commitear `.env` reales ni claves API (Gemini API, HA, etc.).
   Usar `.env.example` en el repo y Ansible Vault para secretos de infraestructura.
7. **Honestidad técnica:** No afirmar que algo funciona o pasó pruebas si no se ejecutó.
   Marcar explícitamente qué fue verificado y qué queda pendiente.

Leé [`CLAUDE.md`](./CLAUDE.md) completo antes de proponer cambios de arquitectura o infraestructura.
