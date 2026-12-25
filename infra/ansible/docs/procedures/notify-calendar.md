# Procedimiento: notificaciones (`ntfy`) y Google Calendar

**Stacks:** `notify` (`binwiederhier/ntfy:v2.38.4`), `core` (`jarvis-api`), `home` (Home Assistant). **Riesgo:** bajo.
Base: [ADR-0012](../../../../docs/decisions/0012-notifications-ntfy.md), [ADR-0018](../../../../docs/decisions/0018-media-automation-and-calendar.md), [network-architecture.md](../../../../docs/architecture/network-architecture.md).

Esta guía cubre dos integraciones complementarias:

1. Activar **`ntfy`** con autenticación y tópicos privados (`deny-all`) para avisos push en el teléfono (recordatorios, alertas del homelab, webhooks *arr y resumen matutino).
2. Conectar **Google Calendar** en Home Assistant para que la tool `home.calendar_events` y el resumen matutino de JARVIS lean tu agenda sin duplicar lógica OAuth en `apps/api`.

---

## Parte 1 — Activar `ntfy` (stack `notify`)

### Requisitos

- [caddy](./caddy.md) y [deploy](./deploy.md) aplicados en `jarvis`.
- El puerto `8444/tcp` ya está permitido en `tailscale0` por `firewall_tailscale_tcp_ports` en `group_vars/all/main.yml`.
- Red Docker externa `jarvis-notify` creada (la crea `deploy.yml` automáticamente).
- Directorio persistente `/srv/appdata/ntfy` creado (rol `directories`; si no existe aún, crearlo con `sudo install -d -o root -g root -m 0755 /srv/appdata/ntfy`).

### 1. Habilitar `notify` en Ansible y Vault

1. En `infra/ansible/inventories/homelab/group_vars/all/main.yml`:
   - Agregar `notify` a `deploy_stacks`.
   - Agregar `caddy_enable_ntfy: true`.
2. Editar el Vault cifrado desde WSL2:

```bash
cd infra/ansible
ansible-vault edit inventories/homelab/group_vars/all/vault.yml
```

Agregar dentro de `vault_deploy_stack_env`:

```yaml
vault_deploy_stack_env:
  notify:
    COMPOSE_PROFILES: "notify"
    NTFY_BASE_URL: "https://jarvis.tail698388.ts.net:8444"
    # Opcional (solo iOS): relay upstream para push en iPhone (ver ADR-0012).
    # Dejar vacío para que ningún aviso salga del tailnet.
    NTFY_UPSTREAM_BASE_URL: ""
```

> **Nota sobre iOS:** En Android la app mantiene conexión persistente directa por Tailscale (no requiere FCM). En iOS, según [ADR-0012](../../../../docs/decisions/0012-notifications-ntfy.md), el push en segundo plano requiere un relay upstream (`https://ntfy.sh`) que recibe solo un aviso de "hay mensaje"; evaluarlo antes de habilitarlo.

### 2. Aplicar `caddy.yml` y `deploy.yml`

```bash
INV=inventories/homelab/hosts.yml
ansible-playbook -i $INV playbooks/caddy.yml --diff --ask-vault-pass
ansible-playbook -i $INV playbooks/deploy.yml --diff --ask-vault-pass
```

Esto actualiza `/etc/caddy/Caddyfile` (`:8444` → `127.0.0.1:8090`), copia `/opt/jarvis/compose/notify/` y renderiza `/opt/jarvis/compose/notify/.env` (`0600`).

### 3. Levantar el stack `notify`

En el servidor `jarvis`:

```bash
sudo docker compose --project-directory /opt/jarvis/compose/notify --profile notify up -d
sudo docker compose --project-directory /opt/jarvis/compose/notify ps
```

Esperar hasta que `ntfy` figure como `(healthy)`.

### 4. Crear usuario, permisos y token (`deny-all`)

El stack corre con `NTFY_AUTH_DEFAULT_ACCESS=deny-all` y `NTFY_ENABLE_LOGIN=true`: ningún cliente puede publicar ni leer sin credenciales explícitas.

Crear el usuario publicador/administrador (`jarvis`) y asignarle acceso al tópico privado (por defecto `jarvis`):

```bash
# Usuario administrador (pedirá contraseña de forma interactiva)
sudo docker compose --project-directory /opt/jarvis/compose/notify exec ntfy ntfy user add --role=admin miguel

# Usuario de servicio para apps/api (rol user, solo acceso al tópico jarvis)
sudo docker compose --project-directory /opt/jarvis/compose/notify exec ntfy ntfy user add --role=user jarvis
sudo docker compose --project-directory /opt/jarvis/compose/notify exec ntfy ntfy access jarvis jarvis rw

# Nota: el usuario admin (`miguel`) ya tiene acceso total a todos los tópicos sin ACL
# (ejecutar `ntfy access miguel ...` devuelve un error porque las ACL no aplican a admins).

# Generar token de acceso para jarvis-api (guardar la salida `tk_...` en el Vault)
sudo docker compose --project-directory /opt/jarvis/compose/notify exec ntfy ntfy token add jarvis
```

> Si vas a usar la app móvil con token en lugar de contraseña, también podés generar uno para `miguel` con `ntfy token add miguel`.

### 5. Guardar `NTFY_TOKEN` en Vault y re-desplegar `api`

En WSL2, editar `inventories/homelab/group_vars/all/vault.yml` y agregar en `vault_deploy_stack_env.core`:

```yaml
vault_deploy_stack_env:
  core:
    # ... resto de variables existentes ...
    NTFY_TOKEN: "tk_REEMPLAZAR_CON_TOKEN_GENERADO"
    NTFY_TOPIC: "jarvis"
```

> En `infra/compose/core/compose.yaml`, `NTFY_BASE_URL` ya apunta internamente a `http://ntfy:8080` a través de la red compartida `jarvis-notify`; no hace falta definirlo en `core`.

Aplicar `deploy.yml` para regenerar `/opt/jarvis/compose/core/.env` y recrear el contenedor `api`:

```bash
ansible-playbook -i inventories/homelab/hosts.yml playbooks/deploy.yml --diff --ask-vault-pass
```

Y en el servidor `jarvis`:

```bash
sudo docker compose --project-directory /opt/jarvis/compose/core --profile app up -d api
```

### 6. Configurar la app en el teléfono (Android / iOS)

1. Asegurarse de que **Tailscale** esté activo en el teléfono.
2. Instalar la app oficial **ntfy** (F-Droid o Google Play en Android; App Store en iOS).
3. En la app: *Settings → Default server* (o al agregar suscripción → *Use another server*):
   - **URL del servidor:** `https://jarvis.tail698388.ts.net:8444`
   - **Usuario / Contraseña:** los creados en el paso 4 (ej. `miguel`).
4. Suscribirse al tópico **`jarvis`**.
5. En Android sin FCM, permitir ejecución sin optimización de batería para que la conexión persistente no se corte.

### 7. Verificación

```bash
# 1. Salud del servicio vía Caddy (TLS real por Tailscale)
curl -fsS https://jarvis.tail698388.ts.net:8444/v1/health

# 2. Confirmar que el acceso anónimo es rechazado (esperar HTTP 403)
curl -s -o /dev/null -w "%{http_code}\n" -d "prueba" https://jarvis.tail698388.ts.net:8444/jarvis

# 3. Publicación autenticada con el token de jarvis-api (debe llegar al teléfono)
curl -fsS -H "Authorization: Bearer tk_TU_TOKEN" \
  -H "Title: JARVIS prueba" \
  -d "Notificación de verificación OK" \
  https://jarvis.tail698388.ts.net:8444/jarvis
```

Desde la web de JARVIS (`https://jarvis.tail698388.ts.net`, sesión **admin**), pedirle en el chat: *"Mandame una notificación de prueba diciendo que ntfy funciona"*. Debe invocar la tool `notify.send` y entregar el aviso en el teléfono.

> **Privacidad:** no incluir datos sensibles (contraseñas, tokens, contenido privado extenso) en el cuerpo de las notificaciones; usar un título claro y enlace a JARVIS para el detalle ([ADR-0012](../../../../docs/decisions/0012-notifications-ntfy.md)).

---

## Parte 2 — Conectar Google Calendar en Home Assistant

El backend de JARVIS consulta los eventos a través de las entidades `calendar.*` de Home Assistant ([ADR-0018](../../../../docs/decisions/0018-media-automation-and-calendar.md)):

- La tool L0 **`home.calendar_events`** acepta `entityId` opcional: si se omite, consulta automáticamente todos los calendarios `calendar.*` disponibles y devuelve los eventos ordenados cronológicamente con el calendario de origen.
- La tool L1 **`home.calendar_create_event`** (solo `admin`, `personal: true`) crea eventos directamente mediante el servicio nativo `calendar.create_event` de Home Assistant; si se omite `entityId`, elige automáticamente el primer calendario editable (`supported_features`).
- El job matutino (`AUTOMATION_ENABLED=true`, `MORNING_BRIEFING_HOUR=8`) consulta todos los calendarios `calendar.*` conectados para incluir la agenda consolidada del día en el resumen por `ntfy`.

### 1. Crear credenciales OAuth en Google Cloud Console

1. Entrar a Google Cloud Console y crear (o elegir) un proyecto personal (ej. `jarvis-home-assistant`).
2. En **APIs & Services → Library**, habilitar **Google Calendar API**.
3. En **APIs & Services → OAuth consent screen**:
   - Tipo: **External**.
   - Completar nombre de app y tu correo.
   - En **Test users**, agregar tu cuenta de Google.
   - *(Opcional)* Si no publicás la app en *Testing*, los tokens de refresh de Google vencen a los 7 días y habrá que re-autenticar; revisar la política actual de OAuth en Google Cloud al configurarlo.
4. En **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - Application type: **Web application**.
   - Authorized redirect URI: `https://my.home-assistant.io/redirect/oauth` *(estándar de Home Assistant para el flujo OAuth)*.
5. Copiar el **Client ID** y el **Client Secret** (no commitearlos en el repo).

### 2. Agregar la integración en Home Assistant

1. Abrir `https://jarvis.tail698388.ts.net:8443` (vía Tailscale).
2. Ir a **Ajustes (Settings) → Dispositivos y servicios (Devices & Services) → Añadir integración (Add Integration)**.
3. Buscar **Google Calendar**.
4. Pegar el **Client ID** y el **Client Secret** en *Application Credentials* de Home Assistant.
5. Completar el flujo OAuth en el navegador iniciando sesión con tu cuenta de Google y otorgando permiso de **Google Calendar**.
6. Al finalizar, Home Assistant creará entidades del dominio `calendar.*` (por ejemplo `calendar.personal` o `calendar.<tu_correo>`).

### 3. Verificación

1. En Home Assistant: **Herramientas para desarrolladores → Estados**, filtrar por `calendar.` y confirmar que aparecen tus calendarios y próximos eventos.
2. En JARVIS (chat): preguntar *"¿Qué tengo en el calendario hoy?"*. Debe invocar `home.calendar_events` con tu entidad `calendar.*` y responder con tus eventos reales.
3. Verificar que el resumen matutino (a la hora configurada en `MORNING_BRIEFING_HOUR`, zona horaria del perfil del primer admin) incluya los eventos del día y llegue por `ntfy`.

> **Privacidad:** los eventos leídos desde Home Assistant se consideran contexto personal sensible y **no** salen a proveedores LLM cloud ([CLAUDE.md](../../../../CLAUDE.md)).
