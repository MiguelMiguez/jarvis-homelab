# @jarvis/web

Frontend de JARVIS: React 19 + TypeScript (strict) + Vite. Se compila a estáticos que sirve
Caddy en el mismo origen que `/api` (sin CORS). Pantallas implementadas: login, dashboard, chat
con streaming, IA y modelos, herramientas, aprobaciones (admin) y auditoría (admin).

## Requisitos

- Node `>= 24` y pnpm (versión fijada en `packageManager` del `package.json` raíz).
  Sin pnpm global: `npx pnpm@12.30.1 <comando>` o `corepack enable`.
- `apps/api` corriendo para usar la app (login, sesión, datos).

## Comandos

Desde la raíz del monorepo:

```powershell
pnpm install
pnpm --filter @jarvis/web dev        # http://localhost:5173
```

Desde `apps/web`:

| Comando | Qué hace |
|---|---|
| `pnpm dev` | Servidor de desarrollo con proxy `/api` → `http://127.0.0.1:3000` |
| `pnpm typecheck` | `tsc -b --noEmit` (strict) |
| `pnpm lint` | `oxlint src` (reglas React hooks, a11y, `no-explicit-any`, `no-danger`) |
| `pnpm test` | Vitest (parser SSE, errores/CSRF, zero-fill de series, formateadores, fechas, JSON) |
| `pnpm build` | Typecheck + build de producción en `dist/` |
| `pnpm preview` | Sirve `dist/` en `http://localhost:4173` (sin proxy: solo para revisar el bundle) |

## Desarrollo con la API

1. Levantar la API (`apps/api`, puerto `PORT=3000` por defecto) y crear un admin
   (`pnpm --filter @jarvis/api cli:create-admin`, ver `apps/api/README.md`).
2. `pnpm dev` en `apps/web` y abrir `http://localhost:5173/login`.

El proxy de Vite mantiene todo en el mismo origen, igual que Caddy en producción: la cookie de
sesión (`jarvis_session`, `httpOnly`, `SameSite=Strict`, `Path=/api`) viaja sola. Si la API
corre con cookie `Secure`, los navegadores la aceptan igual en `http://localhost`.

### Variables de entorno (opcionales, `.env.local`)

| Variable | Default | Uso |
|---|---|---|
| `VITE_API_BASE_URL` | `/api/v1` | Base de la API versionada |
| `VITE_DEV_API_PROXY_TARGET` | `http://127.0.0.1:3000` | Destino del proxy en `pnpm dev`. Lo lee solo `vite.config.ts` (también desde el entorno del proceso: `infra/compose/core/compose.dev.yaml` lo fija en `http://api:3000`). No usarlo en código de `src/`. |

Nunca poner secretos en variables `VITE_*`: terminan en el bundle público.

## Arquitectura

```
src/
  auth/         AuthProvider, useAuth, ProtectedRoute (roles), ReauthDialog
  components/   UI genérica y agnóstica: Componente.tsx + .css + types.ts + index.ts
  config/       env, rutas, navegación
  context/      NotificationProvider (estado de toasts)
  hooks/        Genéricos (usePolling, useAsyncResource, useCursorTable, usePageVisibility, useNow,
                useTheme, useNotification, useReauthFlow, useVoiceIO…) + uno por feature:
                dashboard/, chat/, ai/, tools/, approvals/, audit/
  interfaces/   Contratos tipados (espejo de los DTOs de apps/api)
  layouts/      AppShell: conecta auth/tema/navegación con Layout (+ badge de aprobaciones)
  pages/        Una carpeta por pantalla (Page.tsx + Page.css + parts/ o sections/)
  services/     api.ts, sse.ts y uno por módulo: auth, system, chat, ai, tools, approvals, audit
  theme/        ThemeProvider, persistencia, puente al tema de MUI
  types/        Uniones compartidas (Theme, Size, StatusVariant…)
  utils/        Funciones puras (tokens CSS, paleta de gráficos, errores…)
  index.css     Design tokens (única fuente de colores, tipografía, espaciado, etc.)
```

Reglas:

- `components/` es solo presentación: todo por props, sin fetch ni lógica de negocio.
  La lógica vive en `hooks/` y `services/`; las páginas componen.
- Todos los valores visuales son variables CSS en `src/index.css`. Los CSS de componentes
  solo usan `var(--…)`. Sin Tailwind, sin CSS-in-JS propio, sin estilos inline, sin
  `dangerouslySetInnerHTML`.
- MUI se usa **solo** para tablas (`@mui/x-data-grid`, envuelto en `components/Table`).
  Gráficos con Recharts (envueltos en `components/ChartCard`).

### Tema

- Oscuro por defecto (`:root, :root[data-theme="dark"]`); claro en `:root[data-theme="light"]`.
- `main.tsx` aplica el tema guardado (`localStorage['jarvis.theme']`) sobre `<html data-theme>`
  antes del primer render. `ThemeProvider`/`useTheme` lo cambian y persisten (sincroniza pestañas).
- `MuiThemeBridge` construye el tema de MUI leyendo las variables CSS activas
  (`getComputedStyle`), y se reconstruye al cambiar de tema. `useChartPalette()` hace lo mismo
  para Recharts.
- Breakpoints: los media queries viven solo en `index.css` y cambian tokens
  (`--sidebar-position`, `--header-menu-display`…); los componentes reaccionan a los tokens.

### Cliente API (`services/api.ts`)

- `fetch` con `credentials: 'include'`, JSON tipado: `api.get<T>()`, `post`, `put`, `patch`, `delete`.
- **CSRF**: la API exige el header propio `x-jarvis-csrf: 1` en todo método no seguro
  (`CsrfGuard`). No hay token ni cookie CSRF: el cliente lo agrega a POST/PUT/PATCH/DELETE.
- Errores → `ApiError { status, code, message, details, retryable, requestId }`. `code` es el del
  servidor (`reauthentication_required`, `budget_exceeded`…) o uno del cliente
  (`network_error`, `validation_error`, `unauthorized`…).
- **401** en cualquier llamada → handler global registrado por `AuthProvider` que limpia la
  sesión; `ProtectedRoute` redirige a `/login` (volviendo luego a la ruta original). Login,
  `/auth/me` inicial y reauthenticate lo omiten (401 = credenciales incorrectas).
- **403 step-up** (`RecentAuthGuard`, código `reauthentication_required`) →
  `ReauthRequiredError`. `useReauthFlow().runWithReauth(action)` lo captura, abre
  `<ReauthDialog {...dialog} />`, llama `POST /auth/reauthenticate` y reintenta la acción una vez.

### SSE (`services/sse.ts`)

`postSse<Eventos>(path, { body, signal, onEvent })` hace POST con `fetch` + `ReadableStream`
(EventSource no admite POST). Parser incremental WHATWG: ignora los heartbeats `: ping`,
soporta chunks partidos y CRLF. Cada `data:` se decodifica como JSON y se entrega tipado por
nombre de evento. Rechazos previos al stream (404/409/429/403…) llegan como `ApiError`. Cancelar
con `AbortController` (la API aborta la generación al cerrarse la conexión).
`services/chat.service.ts › streamMessage()` lo usa con `ChatStreamEvents`
(`user_message`, `start`, `delta`, `done` | `error`).

## Despliegue

Caddy sirve `dist/` desde `/var/www/jarvis` en el servidor (rol `caddy`, ver
[procedimiento](../../infra/ansible/docs/procedures/caddy.md)). Se publica desde la raíz del
monorepo con un solo comando (Windows → `scripts/deploy-web.ps1`; Linux/macOS/Git Bash/WSL →
`scripts/deploy-web.sh`; mismo comportamiento y flags):

```powershell
npx pnpm@12.30.1 deploy:web --dry-run        # todo lo local + validación remota, sin cambiar nada
npx pnpm@12.30.1 deploy:web                  # pide confirmación antes de publicar
npx pnpm@12.30.1 deploy:web --skip-checks -y # solo build (sin typecheck/lint/test), sin preguntar
npx pnpm@12.30.1 deploy:web:rollback         # restaura el backup más reciente
npx pnpm@12.30.1 deploy:web --help
```

Qué hace:

1. Avisa si `apps/web` tiene cambios sin commitear.
2. `typecheck`, `lint`, `test` y `build` (aborta ante cualquier fallo; `--skip-checks` omite los
   tres primeros, el build siempre corre).
3. Verifica `dist/`: existe `index.html`, sin `<script>` inline ni handlers `on*=` (la CSP es
   `script-src 'self'`) y sin `*.map`.
4. Elige el primer host que acepte SSH con clave (`BatchMode`, timeout 5 s) y valida que el web
   root sea absoluto, no sea `/` y que el usuario pueda escribirlo. Nunca usa `sudo`.
5. Empaqueta `dist/` con `tar` (no requiere `rsync` local), lo sube con `scp` a un directorio
   temporal en `~/.cache/jarvis-deploy/` y en el servidor: backup del web root actual en
   `~/.cache/jarvis-deploy/backups/<timestamp>` (conserva 5), `rsync` de los assets, después
   `index.html` (cambio casi atómico) y finalmente borra lo que ya no existe en el build. Los
   temporales locales y remotos se limpian siempre.
6. Verifica que `https://jarvis.tail698388.ts.net/` sirva el nuevo bundle (hash del entry),
   `/api/health` (solo advierte si la API está caída) y las cabeceras CSP/HSTS/nosniff.

**Después de cada deploy, abrir la app y revisar la consola del navegador por violaciones de CSP.**

`--rollback` restaura el backup más reciente con el mismo mecanismo y lo **consume**: ejecutarlo
de nuevo retrocede un deploy más. La versión revertida no se guarda (se reconstruye desde git).

Configuración (flag o variable de entorno):

| Flag | Variable | Default |
|---|---|---|
| `--hosts` | `JARVIS_DEPLOY_HOSTS` | `jarvis.tail698388.ts.net,192.168.0.200` |
| `--user` | `JARVIS_DEPLOY_USER` | `mkz2` |
| `--remote-dir` | `JARVIS_DEPLOY_REMOTE_DIR` | `/var/www/jarvis` |
| `--port` | `JARVIS_DEPLOY_PORT` | `22` |
| `--identity` | `JARVIS_DEPLOY_SSH_KEY` | la de `~/.ssh/config` / agente |
| `--known-hosts` | `JARVIS_DEPLOY_KNOWN_HOSTS` | `~/.ssh/known_hosts` |
| `--url` | `JARVIS_DEPLOY_URL` | `https://<primer host>` |
| `--keep` | `JARVIS_DEPLOY_KEEP_BACKUPS` | `5` |

Otros flags: `--skip-checks`, `--skip-verify`, `--dry-run`, `--rollback`, `-y/--yes`, `--help`.
Códigos de salida: `2` uso, `3` checks/build, `4` host/validación remota, `5` transferencia/publicación,
`6` verificación (el servidor no sirve el bundle esperado).

Requisitos: haber entrado una vez por SSH a cada host (host key en `known_hosts`; con `BatchMode`
no se pregunta). En WSL hace falta Node dentro de WSL; en Windows conviene PowerShell o Git Bash.
Sin TTY (CI, pipes) exige `--yes`.

## Qué se verificó

Los tests unitarios cubren el parser SSE, la normalización de errores (incluido el 403 de
step-up), el header CSRF, el zero-fill/agregado de la serie de consumo, los formateadores, los
rangos de fecha y los helpers de JSON. **No hay tests de componentes ni e2e todavía**: las
pantallas se verificaron con typecheck, lint y build, no contra una API en ejecución.

## Pantallas

| Ruta | Pantalla | Datos (API) | Notas |
|---|---|---|---|
| `/` | Dashboard | `GET /system/status` (+ `GET /audit?limit=8` si admin) | Polling configurable (pausado / 10 s / 30 s / 1 min, persistido), se pausa con la pestaña oculta y refresca al volver. Secciones con `available:false` muestran el `reason`, nunca datos inventados (GPU hoy siempre sin datos). |
| `/chat`, `/chat/:id` | Chat | `/conversations` (list/create/PATCH), `POST /conversations/:id/messages` (SSE) | Enviar desde `/chat` crea la conversación (sensibilidad elegida). Enter envía, Shift+Enter nueva línea, botón para cancelar (AbortController). El texto se renderiza como texto plano (`white-space: pre-wrap`), sin HTML ni markdown. Respuestas parciales fallidas/canceladas se muestran marcadas como no guardadas. Proveedor/modelo opcionales (nube deshabilitada en conversaciones sensibles). Marcar sensible es de un solo sentido. Micrófono deshabilitado ("Próximamente", `useVoiceIO`). |
| `/voice` | Charla | `/voice/status`, `/voice/transcribe`, `/voice/synthesize`, `/conversations` (SSE) | Conversación por voz a pantalla completa con agente animado de fondo (estados `idle`, `listening`, `transcribing`, `thinking`, `searching`, `working`, `speaking`, `error` listos para animaciones locales en `public/agent-animations/`). Botón de micrófono para habilitar/mutear y enviar, subtítulos en vivo y modal de transcripción. |
| `/kanban` | Tablero | `/productivity/*`, `/profile/*`, `/automations` | Tablero Kanban reutilizable (`KanbanBoard`) por entidad o por estado con edición manual completa, drag-and-drop y navegación directa bidireccional con `/graph`. |
| `/graph` | Mapa mental | `GET /profile/graph` | Constelación 3D interactiva renderizada 100 % en el navegador con `<canvas>` y física force-directed 3D propia con anti-solapamiento (cero librerías 3D externas, cero carga en `jarvis`). |
| `/ai` | IA y modelos | `/ai/providers`, `/ai/providers/:id/models`; admin: `/ai/usage`, `/ai/usage/timeseries` | Miembros no ven la sección de consumo. Series en buckets UTC con relleno de ceros en el cliente (`utils/timeseries.ts`); por hora solo con rango de 7 días (límite de la API). |
| `/tools` | Herramientas | `/tools`, `/tools/invocations` (cursor), `/tools/invocations/:id`, `POST /tools/:id/invoke` | Argumentos como JSON validado en el cliente; L1/L2 piden confirmación; L2 solo crea la solicitud de aprobación. Admin puede ver "Todas" (`all=true`). |
| `/approvals` | Aprobaciones (admin) | `/approvals?status=`, `/approvals/:id`, `approve` / `reject` | Aprobar envía la `confirmation` firmada del detalle y pasa por `runWithReauth` (step-up ≤ 5 min). Nota opcional (≤ 500). Badge de pendientes en el sidebar (polling 60 s + eventos internos). |
| `/audit` | Auditoría (admin) | `GET /audit` (cursor) | Filtros del DTO: acción, usuario, resultado, rango `from`/`to` (hora local → ISO con offset). Metadata saneada como JSON en `<pre>`. |

Las listas de la API son paginadas por cursor (`nextCursor`, sin total): `useCursorTable`
recuerda el cursor de cada página visitada y el DataGrid muestra "total desconocido" con
anterior/siguiente.
