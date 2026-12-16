# CAMBIOS — NMG Academy (Seguridad, Privacidad, Base de Datos y Estabilidad)

## Actualización v1.2 — Operación, Seguridad y Estáticos

- **Aviso de Privacidad definitivo `2026-12-v1` (`src/privacy-notice.js`, `src/app.js`, `src/views/auth.js`, `src/views/settings.js`, `db/database.rb`):** Se reemplazó el borrador por el Aviso de Privacidad integral conforme a la LFPDPPP vigente (13 secciones, autoridad Secretaría Anticorrupción y Buen Gobierno), adaptado al funcionamiento real de la plataforma (visibilidad interna limitada a compañeros aprobados de la misma categoría, contraseñas con hash irreversible PBKDF2-HMAC-SHA256, y supresión real de `medical_notes` cuando un alumno pasa a `active_status = 'Baja'`). Integrado en el menú de cuenta del Portal de Alumno/Familias, en el Menú/Sidebar de Maestros, en Login/Registro y con campos editables de Domicilio y Correo ARCO en Configuración del Club.
- **Corrección de recordatorio automático de pagos (`db/database.rb`):** Corregida referencia inválida a `s['title']` en `process_scheduled_push_reminders!` al registrar recordatorios de mensualidad próximos a vencer (`<= 5 días`).
- **Notificaciones masivas asíncronas (`db/database.rb`, `src/store.js`):** `broadcast_push_notification` ahora despacha envíos mediante `dispatch_push_async` en lugar de `dispatch_push_sync`, evitando que la petición HTTP del Coach se bloquee esperando cada dispositivo (60–120 dispositivos) o se duplique por reintentos.
- **Compresión y validación real de fotos del Muro (`src/views/feed.js`, `db/database.rb`):** El cliente redimensiona y comprime fotos a máx. `1600px` (JPEG calidad `0.82`, entrada hasta `20 MB`) mediante `compressFeedImage` para ahorrar espacio en el disco de 1 GB; en el servidor, `save_uploaded_image` valida los *magic bytes* reales (`PNG`, `JPEG`, `WEBP`) mediante `valid_image_magic_bytes?` además del prefijo base64.
- **Rate limit por IP en registro y recuperación (`server.rb`):** Se agregó `IpActionRateLimiter` (`AUTH_ACTION_LIMITER`, máx. 10 intentos / 15 min por IP cuando no es loopback o con `TRUST_PROXY=1`) en `POST /api/auth/register` y `POST /api/auth/forgot-password`, devolviendo `HTTP 429`.
- **Verificación de origen en mutaciones API (`server.rb`):** `valid_same_origin_mutation?` valida `Sec-Fetch-Site` y `Origin` contra el `Host` efectivo en `POST`/`PUT`/`DELETE` de `/api/*`, rechazando peticiones cross-site con `HTTP 403` y permitiendo peticiones sin `Origin`/`Sec-Fetch-Site` (como `respaldo_externo.sh` o CLI).
- **Estáticos con `ETag`, `Last-Modified`, `304` y `gzip` (`server.rb`):** Los estáticos devuelven `ETag` (SHA-256 del contenido + `-gz` cuando aplica), `Last-Modified`, `Vary: Accept-Encoding`, respuesta `304 Not Modified` ante `If-None-Match` o `If-Modified-Since`, y compresión `gzip` para `.js`/`.mjs`/`.css`/`.html`/`.json`/`.webmanifest`/`.svg`. `sw.js` conserva `Cache-Control: no-cache` para recibir nuevas versiones tras cada despliegue.
- **Salud de disco y último respaldo en Ajustes (`db/database.rb`, `src/views/settings.js`):** `storage_health_summary` calcula el espacio usado en `NMG_DATA_DIR` respecto a `NMG_DISK_QUOTA_MB` (1024 MB por defecto) y la fecha del último respaldo diario; solo se incluye en `build_state_for` para Coach y se muestra en una línea discreta en Ajustes con aviso si supera el 80%.
- **Respaldo externo en vivo (`respaldo_externo.sh`):** Verificado contra `https://nmg-ui3g.onrender.com` con descarga íntegra (`Integridad SQLite: OK`).

---

## Resumen de Decisiones Aplicadas

- **Respaldo previo y ruta de datos (`NMG_DATA_DIR`):** Se respaldó el proyecto y la base con `SQLite3::Backup` y se verificó su restauración tabla por tabla (`14/14` tablas idénticas, `PRAGMA integrity_check = ok`). La base activa vive fuera de la carpeta servible (`NMG_DATA_DIR`, por defecto `../nmg-academy-data`), conservando una copia intacta del archivo original `db/nmg_academy.sqlite` hasta confirmación final.
- **1.1 (Archivos expuestos y `/uploads/`):** Se eliminó `DocumentRoot` de WEBrick, sirviendo solo lista blanca estricta del front y exigiendo sesión aprobada + validación `\Apost-[0-9a-f]{12}\.(jpg|jpeg|png|webp)\z` en `/uploads/` (y excluyendo `/uploads/` del `CacheStorage` en `sw.js`).
- **1.2 (Secuestro de perfil y bloqueo de cuentas `pending`):** Todo registro (`coach`, `parent`, `player`) queda en `status = 'pending'` y `player_id = NULL`, sin crear ni vincular jugadores hasta que el Coach apruebe en *Solicitudes*. `allowed_player_ids_for` usa exclusivamente `player_id` y `guardian_user_id` (nunca `guardian_name`; `0` familias actuales afectadas). Usuarios no aprobados reciben colecciones vacías en `/api/me`, `403` en rutas protegidas y ven `renderRestrictedStatusScreen` en `app.js`.
- **1.3 (Credenciales por defecto):** `seed_if_empty` solo crea al Coach inicial con clave desde `ENV['NMG_ADMIN_PASSWORD']` o aleatoria impresa una sola vez en consola; los datos de demostración solo se insertan si `ENV['NMG_SEED_DEMO'] == '1'`.
- **1.4 (Sesiones y contraseñas):**
  - **1.4a:** `user_by_token` valida expiración de 30 días (`TOKEN_TTL_SECONDS`) y purga tokens vencidos.
  - **1.4b:** `LoginRateLimiter` en memoria bloquea con `HTTP 429` tras 5 fallos en 15 min por correo y 20 por IP; cuando `TRUST_PROXY` no está activo y la IP cliente es loopback (`127.0.0.1` o `::1`), se omite el límite por IP y se conserva el límite por correo.
  - **1.4c:** `PBKDF2_ITERATIONS = 600_000` (`~205 ms` medidos en este equipo), formato `pbkdf2_sha256$<iteraciones>$<salt>$<dk>`, verificación retrocompatible con hashes de `20,000` iteraciones y re-hash transparente al iniciar sesión.
  - **1.4d:** `change_password` invalida todos los demás tokens del usuario conservando únicamente el token de la sesión actual.
- **2.1 (Gema `sqlite3`, lock reentrante y transacciones):** Conexión persistente `SQLite3::Database` protegida con `Monitor` reentrante (`with_transaction`), normalización de filas solo con llaves `String` (compatible con Ruby `2.6`–`3.3` y `sqlite3` `1.3.x`–`2.x`), consultas parametrizadas (`?`) y transacciones en `save_roll_call`, `create_bulk_charges`, `register_user`, `update_registration_status`, `vote_poll`, `toggle_reaction`, `delete_player` y `delete_user_account` (más `delete_session`, `update_session_status`, `change_password`, `admin_reset_user_password` y `update_own_player_profile`). `PRAGMA foreign_keys = ON` activado sin romper datos existentes (nota: las tablas existentes no declaran cláusulas `FOREIGN KEY` en su DDL original, por lo que no se recrearon tablas para respetar la regla de cero migraciones destructivas).
- **2.2 (Folios únicos):** `generate_unique_folio` verifica en `payments` que el folio `NMG-XXXXXX` no exista antes de usarlo (reemplazados los 7 puntos de generación).
- **2.3 (Respaldo diario automático):** `ensure_daily_backup` usa `SQLite3::Backup` hacia `NMG_DATA_DIR/backups/nmg-academy-YYYY-MM-DD.sqlite` conservando los últimos 14 respaldos; `/api/admin/backup` también usa `create_backup_snapshot` con `SQLite3::Backup`.
- **3 (Quitar comprobantes):** Eliminados únicamente `POST /payments/:id/report`, `POST /payments/:id/reject-proof`, `report_parent_payment`, `reject_payment_proof`, `reportParentPayment`, `rejectPaymentProof` y la salida `proofImageUrl` en `build_state_for`. La **Agenda de Pagos** y los otros 6 endpoints sin uso se conservaron intactos.
- **4.1 (Borrador de pase de lista en `localStorage`):** `store.js` guarda borradores por usuario y sesión (`nmg_rollcall_draft_<userId>_<sessionId>`), no los pisa en `applyServerState` mientras haya cambios sin guardar y los limpia al completar `saveRollCall`.
- **4.2 (Refresco en `visibilitychange`):** `app.js` refresca con `/api/me` al volver la pestaña a primer plano si pasaron `> 60 s` y no hay modal abierto (`#modal-root`), ni borrador de pase de lista sin guardar, ni un campo `INPUT`/`TEXTAREA`/`SELECT` enfocado.
- **Decisión A (Asistencia y racha reales):** `recalculate_player_attendance!` calcula `round((present + late) * 100.0 / (present + late + absent))` sobre sesiones `Completada` de la categoría del alumno (o `'Todas'`) en las que tenga registro distinto de `'excused'`, y calcula la racha consecutiva cronológica. Se ejecuta al final de `run_migrations` (`recalculate_category_attendance!(nil)` en cada arranque, de forma idempotente), al guardar lista y al cambiar estado o eliminar sesiones.
- **Decisión B (Actualizada — Nombres completos + filtro de categoría y habilidades):** Todos los usuarios aprobados ven **nombres completos** en `leaderboard` y `teamMates`. Para padres/alumnos, `teamMates` se filtra en el servidor solo a la categoría propia y `leaderboard` expone en niños ajenos únicamente `{ tiro, defensa }` (necesarias para los filtros *Mejor tiro* y *Mejor defensa* de `ranking.js`), ocultando las otras 4 habilidades. El Coach ve todo completo.
- **Decisión C (Aviso de privacidad BORRADOR en registro):** Casilla obligatoria `#reg-privacy` y modal en `auth.js` usando `legalName` (si no está vacío) o `clubName` de los ajustes del club como responsable, informando explícitamente que el nombre y desempeño deportivo (puntos, asistencia y ranking) son visibles para otros miembros aprobados del club, y marcado como **BORRADOR SUJETO A REVISIÓN LEGAL** (`2026-12-BORRADOR-v1`). Guarda `privacy_accepted_at` y `privacy_version` en `users`. El valor por defecto de `legalName` es cadena vacía `''` y se edita en `src/views/settings.js` ("Razón social (para el Aviso de Privacidad)").
- **Decisión D:** No se modificó el comportamiento de cobros `"Sesión ..."`.
- **Bloqueo de categoría (`tutor-categoría`):** En `update_own_player_profile` (`db/database.rb`) solo un Coach aprobado puede modificar `category`; en `openSelfEditProfileModal` (`src/views/roster.js`) `#sp-cat` queda `disabled` para alumnos y padres.

---

## Detalle por Archivo Modificado / Creado

### 1. `Gemfile` (Nuevo)
- Declara `gem 'sqlite3', '>= 1.3.13', '< 2'` y `gem 'webrick', '>= 1.4'` para compatibilidad en la rama `1.x` desde Ruby 2.6 hasta Ruby 3.3+.

### 2. `server.rb`
- Eliminado `DocumentRoot: ROOT`.
- Agregados `resolve_allowed_static_file` + `mount_proc('/')` (lista blanca estricta de archivos estáticos) y `mount_proc('/uploads')` (requiere sesión con `status == 'approved'` y nombre `\Apost-[0-9a-f]{12}\.(jpg|jpeg|png|webp)\z`).
- Agregado `LoginRateLimiter` (`1.4b`: 5 fallos / 15 min por correo y 20 por IP → `HTTP 429`).
- Bloqueo global `403` en `/api/*` para cuentas con `status != 'approved'` (salvo `/me`, `/auth/logout` y `/account/password`).
- Paso de `token` actual a `DB.change_password` (`1.4d`).
- Disparo ligero de `DB.ensure_daily_backup` y descarga segura en `GET /api/admin/backup` mediante `DB.create_backup_snapshot` (`2.3`).
- Eliminadas las rutas `POST /payments/:id/reject-proof` y `POST /payments/:id/report` (`Fase 3`).

### 3. `db/database.rb`
- Configuración `NMG_DATA_DIR`, copia inicial segura con `SQLite3::Backup` (`bootstrap_data_dir_copy`), conexión persistente `@db` (`sqlite3` gem), lock reentrante `@lock = Monitor.new` y `with_transaction` (`1.1`, `2.1`).
- Normalización de `query(sql, params)` a hashes con llaves `String` únicamente, normalización de cadenas `ASCII-8BIT` de sockets WEBrick a `UTF-8` en `normalize_bind_params` (para que `sqlite3 1.3.x` enlace `TEXT` y no `BLOB`), retorno del valor del bloque en `with_transaction` y soporte de lotes en `exec` (`2.1`).
- `PBKDF2_ITERATIONS = 600_000`, formato `pbkdf2_sha256$<iter>$<salt>$<dk>`, `verify_password` dual y re-hash en `authenticate` (`1.4c`).
- Validación de TTL de 30 días en `user_by_token` (`1.4a`) e invalidación de otros tokens en `change_password` (`1.4d`).
- `register_user` sin auto-aprobación ni auto-vinculación (`status = 'pending'`), guardando `registration_meta_json`, `privacy_accepted_at` y `privacy_version`; `update_registration_status` vincula o crea al jugador al aprobar (`1.2`, `C`).
- `allowed_player_ids_for` restringido a `status == 'approved'` usando solo `player_id` y `guardian_user_id` (`1.2`).
- `build_state_for` devuelve colecciones vacías para no aprobados (`1.2`), nombres completos para miembros aprobados, `teamMates` filtrado a categoría propia y `skills` de terceros reducido a `{ 'tiro', 'defensa' }` (`B`), sin `proofImageUrl` (`Fase 3`).
- `recalculate_player_attendance!` y `recalculate_category_attendance!` invocados en `save_roll_call`, `update_session_status` y `delete_session` (`A`).
- `generate_unique_folio` en los 7 puntos de creación de pagos (`2.2`).
- `backup_database_to`, `ensure_daily_backup`, `prune_old_backups` (14 días) y `create_backup_snapshot` (`2.3`).
- Eliminados `reject_payment_proof` y `report_parent_payment` (`Fase 3`).
- `update_own_player_profile` restringe cambios de `category` solo a Coach aprobado (`tutor-categoría`).
- `seed_if_empty` usa `NMG_ADMIN_PASSWORD` o clave aleatoria impresa una vez y condiciona datos demo (incluidas evaluaciones base de ejemplo) a `NMG_SEED_DEMO=1` (`1.3`).
- `run_migrations` idempotente agregando columnas `registration_meta_json`, `privacy_accepted_at` y `privacy_version`, sin insertar evaluaciones falsas y ejecutando `recalculate_category_attendance!(nil)` al final.

### 4. `sw.js`
- Excluye `/uploads/` del `CacheStorage` del Service Worker (`1.1`).

### 5. `src/store.js`
- Persistencia de borradores de pase de lista en `localStorage` (`nmg_rollcall_draft_<userId>_<sessionId>`), protección contra sobrescritura en `applyServerState` y limpieza al guardar en `saveRollCall` (`4.1`).
- `getLastStateSyncAt`, `hasUnsavedRollCallDraft` y `refreshStateSilently` para refresco seguro (`4.2`).
- Ajuste del toast en `register()` para cuentas pendientes (`1.2`).
- Eliminadas `rejectPaymentProof` y `reportParentPayment` (`Fase 3`).

### 6. `src/app.js`
- Muestra `renderRestrictedStatusScreen` para cualquier cuenta con `status !== 'approved'` (`pending_coach` y `pending_member`) (`1.2`).
- Listener `visibilitychange` que refresca estado si pasaron `> 60 s` sin modal abierto, sin borrador de lista pendiente y sin inputs enfocados (`4.2`).

### 7. `src/views/auth.js`
- Casilla obligatoria `#reg-privacy` y modal de Aviso de Privacidad marcado como **BORRADOR SUJETO A REVISIÓN LEGAL** (`2026-12-BORRADOR-v1`), usando `legalName` del club e informando visibilidad interna de nombre y desempeño deportivo (`C`).

### 8. `src/views/roster.js`
- En `openSelfEditProfileModal`, el selector `#sp-cat` queda `disabled` cuando el usuario no es Coach aprobado (`tutor-categoría`).

### 9. `src/views/settings.js`
- Agrega el campo de texto `"Razón social (para el Aviso de Privacidad)"` ligado a `legalName`.

### 10. `index.html` y módulos `src/**/*.js`
- Actualización de sufijo de caché de módulos ES (`?v=38`) para mantener una única instancia singleton de `store.js`.

---

## Verificación y Despliegue en el Servidor de Producción (detrás de Caddy)

Ejecuta estos comandos en el servidor real antes de levantar el servicio:

```bash
ruby -v
bundle install
```

Para arrancar el servidor detrás de **Caddy** (escuchando solo en loopback, leyendo `X-Forwarded-For` real y marcando cookies `Secure`):

```bash
NMG_DATA_DIR=/var/lib/nmg-academy HOST=127.0.0.1 PORT=4173 TRUST_PROXY=1 FORCE_HTTPS=1 bundle exec ruby server.rb
```

Ejemplo mínimo de `Caddyfile`:

```caddyfile
tu-dominio.com {
    reverse_proxy 127.0.0.1:4173
}
```

---

## Empaquetado Docker, Blueprint de Render y Respaldos Externos

Se agregaron los artefactos de despliegue y operación en la nube **sin modificar el código de la aplicación (`server.rb`, `db/database.rb`, `src/**`)**:

1. **`entrypoint.sh` + `Dockerfile` (`ruby:3.3-slim`):**
   - Instala `build-essential`, `libsqlite3-dev` y `gosu`, copia `Gemfile` (`Gemfile.lock*`) y ejecuta `bundle install`.
   - Crea el usuario sin privilegios `nmg` y prepara `/data/backups` y `/data/uploads`.
   - `ENTRYPOINT ["/app/entrypoint.sh"]` arranca como `root` únicamente para crear `/data/backups` y `/data/uploads`, corregir permisos del disco persistente montado por Render (`chown -R nmg:nmg /data`) y ceder ejecución como **PID 1** al usuario `nmg` mediante `exec gosu nmg "$@"` (apagado limpio con `SIGTERM` en `CMD ["ruby", "server.rb"]`).
   - Variables por defecto en la imagen: `HOST=0.0.0.0`, `PORT=4173`, `FORCE_HTTPS=1`, `TRUST_PROXY=1`, `NMG_DATA_DIR=/data`.

2. **`.dockerignore` y `.gitignore`:**
   - `.dockerignore` excluye `.git`, `.env*`, `db/*.sqlite*`, `backups/`, `uploads/`, `*.zip`, `*.log`, los volcados `*.txt`, `test_nmg.sh`, `respaldo_externo.sh`, `render.yaml`, `CAMBIOS.md` y `GUIA_DESPLIEGUE_Y_RESPALDOS.md` para mantener la imagen limpia.
   - `.gitignore` evita subir por error `.env*`, `db/*.sqlite*`, `backups/`, `uploads/`, `*.zip` o los volcados `.txt` al repositorio de GitHub.

3. **`render.yaml` (Blueprint para Render):**
   - Servicio `web` con `runtime: docker`, plan de pago (`plan: starter`), `autoDeploy: false` y `healthCheckPath: /api/health`.
   - Disco persistente `nmg-data` de `1 GB` montado en `/data`.
   - Variables: `NMG_DATA_DIR=/data`, `HOST=0.0.0.0`, `TRUST_PROXY="1"`, `FORCE_HTTPS="1"` y `NMG_ADMIN_PASSWORD` con `sync: false` (se captura únicamente en el panel de Render).

4. **`respaldo_externo.sh` y `GUIA_DESPLIEGUE_Y_RESPALDOS.md`:**
   - `respaldo_externo.sh`: script interactivo o automatizable por variables de entorno que inicia sesión como Coach, descarga una instantánea en caliente (`SQLite3::Backup`) desde `GET /api/admin/backup`, cierra la sesión temporal, verifica la cabecera SQLite y `PRAGMA integrity_check = ok`, guarda en `~/Respaldos-NMG-Academy/` con permisos `0600` y rota conservando las últimas 30 copias.
   - `GUIA_DESPLIEGUE_Y_RESPALDOS.md`: guía paso a paso en español sin tecnicismos (GitHub + Render Blueprint, dominio propio con SSL, carga inicial de la base usando `.backup` de SQLite y nunca copiando en caliente, actualizaciones manuales sin perder datos, respaldos externos, restauración segura limpiando `-wal`/`-shm` y checklist final de lanzamiento).

### Comandos para generar `Gemfile.lock` y validar Docker en una máquina con Docker instalado

En esta Mac local no hay runtime de contenedores instalado (`docker`, `podman`, `colima`, `orbctl` ausentes) y el Ruby del sistema es `2.6.10` con `bundler 1.17.2` + `sqlite3 1.3.13` (generar `Gemfile.lock` con Ruby `2.6` fijaría `sqlite3 1.3.13` y `BUNDLED WITH 1.17.2`, rompiendo la compilación en `ruby:3.3-slim`). Por ello se mantuvo `COPY Gemfile Gemfile.lock* ./` para que Render construya limpiamente, y al contar con Docker puedes extraer el `Gemfile.lock` genuino de `ruby:3.3-slim` y correr las pruebas de contenedor así:

```bash
# 1. Construir imagen y extraer Gemfile.lock real generado en Ruby 3.3
docker build -t nmg-academy .
docker run --rm --entrypoint cat nmg-academy /app/Gemfile.lock > Gemfile.lock

# 2. Simular disco /data propiedad de root (como Render) y comprobar creación de BD y /api/health
VOL_ROOT="$(mktemp -d)"
docker run --rm -v "$VOL_ROOT:/data" --entrypoint chown nmg-academy root:root /data
docker run -d --name nmg-render-sim -p 4173:4173 \
  -e NMG_ADMIN_PASSWORD="ClavePruebaSegura123!" \
  -v "$VOL_ROOT:/data" \
  nmg-academy
sleep 2
curl -fsS http://127.0.0.1:4173/api/health
docker exec nmg-render-sim stat -c "%U:%G %n" /data /data/nmg_academy.sqlite /data/backups /data/uploads
docker rm -f nmg-render-sim && rm -rf "$VOL_ROOT"

# 3. Correr test_nmg.sh dentro del contenedor contra una carpeta temporal aislada (/tmp/nmg-test)
docker run --rm \
  -v "$PWD/test_nmg.sh:/tmp/test_nmg.sh:ro" \
  -e NMG_DATA_DIR=/tmp/nmg-test \
  -e PORT=4174 \
  -e HOST=127.0.0.1 \
  -e TRUST_PROXY=0 \
  -e NMG_SEED_DEMO=1 \
  -e NMG_ADMIN_PASSWORD="ClaveTestContenedor2026!" \
  --entrypoint /bin/sh \
  nmg-academy -c '
    mkdir -p /tmp/nmg-test && chown -R nmg:nmg /tmp/nmg-test
    gosu nmg ruby /app/server.rb >/tmp/srv.log 2>&1 &
    sleep 2
    NMG_TEST_URL=http://127.0.0.1:4174 gosu nmg /tmp/test_nmg.sh
  '
```

### Registro transparente de pruebas ejecutadas vs. no ejecutadas en este entorno

- **Probado de verdad en esta Mac:**
  - Validación de sintaxis POSIX/Bash (`sh -n entrypoint.sh`, `bash -n respaldo_externo.sh`).
  - Copia limpia del árbol de código aplicando las exclusiones exactas de `.dockerignore` (sin `db/*.sqlite*`), arrancando vía `./entrypoint.sh ruby server.rb` contra un directorio `NMG_DATA_DIR` vacío: creó `nmg_academy.sqlite`, `backups/` y `uploads/`, y `GET /api/health` respondió `200` con `{"ok":true,"dbSizeBytes":4096,"usersCount":1,"playersCount":0}`.
  - Ejecución completa de `./test_nmg.sh` contra una carpeta temporal aislada (`/tmp/...`, **sin tocar la base real** en `nmg-academy-data`): **`12 pasaron, 0 fallaron`**.
  - Ejecución real extremo a extremo de `./respaldo_externo.sh` contra `http://127.0.0.1:4173`: login, descarga de `/api/admin/backup`, logout, verificación de cabecera y `PRAGMA integrity_check = ok`.
  - Verificación HTTP en el servidor activo de que `/entrypoint.sh`, `/render.yaml`, `/respaldo_externo.sh`, `/GUIA_DESPLIEGUE_Y_RESPALDOS.md`, `/.dockerignore` y `/.gitignore` devuelven **`404`**.
- **No se pudo probar de verdad en esta Mac (por ausencia de Docker / Podman / Colima / OrbStack):**
  - `docker build` real de `ruby:3.3-slim` e instalación de `gosu` + `bundle install` dentro del contenedor Linux.
  - Generación de `Gemfile.lock` desde dentro de la imagen `ruby:3.3-slim` (no se generó con el Ruby `2.6.10` local a propósito para no fijar `sqlite3 1.3.13` ni `BUNDLED WITH 1.17.2`, que fallarían en Ruby `3.3`).
  - Ejecución de la rama `id -u == 0` (`chown -R nmg:nmg /data` + `exec gosu nmg "$@"`) sobre un volumen Docker real propiedad de `root` y corrida de `test_nmg.sh` dentro del contenedor Linux.
