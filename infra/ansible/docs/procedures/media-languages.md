# Idiomas predeterminados del stack multimedia

Reglas configuradas para Radarr v5, Sonarr v4 y Jellyfin (sin separar bibliotecas):

| Tipo de contenido | Perfil | Modo | Puntajes clave |
|---|---|---|---|
| Películas normales | `Peliculas - Dual (Latino + Ingles)` | Flexible (`min=0`, `cutoff=3000`) | Dual +2000, Latino +1000, Multi +500, Solo Castellano -10000 |
| Películas animadas | `Peliculas Animadas - Espanol Latino` | Solo Latino (`min=2000`, `cutoff=2000`) | Latino +2000, Dual +500, Multi 0, Solo Castellano -10000 |
| Series normales | `Series - Dual (Latino + Ingles)` | Flexible (`min=0`, `cutoff=3000`) | Dual +2000, Latino +1000, Multi +500, Solo Castellano -10000 |
| Dibujos animados / Anime | `Dibujos Animados - Espanol Latino` | Solo Latino (`min=2000`, `cutoff=2000`) | Latino +2000, Dual +500, Multi 0, Solo Castellano -10000 |

- **Jellyfin:** `AudioLanguagePreference=spa`, `PlayDefaultAudioTrack=false`,
  `SubtitleLanguagePreference=spa`, `SubtitleMode=OnlyForced`.
- **Bibliotecas:** se mantienen juntas (`/srv/data/media/movies` y `/srv/data/media/series`).

## Script idempotente

[scripts/configure-media-languages.mjs](../../../../scripts/configure-media-languages.mjs)
crea/actualiza los 4 Custom Formats y los 4 Quality Profiles (2 en Radarr, 2 en Sonarr), actualiza
las preferencias de reproducción de los usuarios de Jellyfin y reporta los indexadores y bibliotecas
existentes. Por defecto corre en `--dry-run`.

```bash
export RADARR_API_KEY=...
export SONARR_API_KEY=...
export JELLYFIN_API_KEY=...

node scripts/configure-media-languages.mjs --dry-run
node scripts/configure-media-languages.mjs --apply
```

## Variables en `jarvis-api` (Ansible Vault → `core/.env`)

Para que `media.request` elija automáticamente el perfil según el género (`Animation` / `Anime`)
o `seriesType: 'anime'`, agregar en `vault_deploy_stack_env.core` y redesplegar `jarvis/api`:

```dotenv
RADARR_QUALITY_PROFILE=Peliculas - Dual (Latino + Ingles)
RADARR_ANIMATION_QUALITY_PROFILE=Peliculas Animadas - Espanol Latino
SONARR_QUALITY_PROFILE=Series - Dual (Latino + Ingles)
SONARR_ANIMATION_QUALITY_PROFILE=Dibujos Animados - Espanol Latino
```

El parámetro opcional `audioProfile` (`"dual"` o `"latino"`) en `media.request` permite forzar una
excepción puntual.

## Verificaciones manuales recomendadas

1. **Prowlarr:** confirmar que haya indexadores activos que publiquen releases en Español Latino /
   Dual Audio y que estén sincronizados con Radarr (`http://radarr:7878`) y Sonarr
   (`http://sonarr:8989`).
2. **Jellyfin (*Dashboard → Bibliotecas → Administrar biblioteca*):** si las bibliotecas aún no
   tienen idioma de metadatos configurado, elegir idioma preferido `Español (México)` o
   `Español (Argentina)` y país `Argentina`.
3. **Radarr / Sonarr (*Settings → Media Management*):** opcionalmente activar renombrado con
   `{MediaInfo AudioLanguages}` para ver en el nombre de archivo los idiomas reales descargados.
