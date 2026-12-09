# Guía Paso a Paso: Despliegue en Render, Dominio Propio, Respaldos y Restauración

Esta guía está escrita paso a paso, sin asumir experiencia previa en servidores, para poner **NMG Academy** en internet de forma segura y saber exactamente cómo proteger y recuperar tus datos.

---

## Parte 1. Crear tus cuentas y subir el código a GitHub

Render necesita leer el código desde un repositorio privado en GitHub.

1. **Crea una cuenta en GitHub** (si aún no tienes): entra a https://github.com y regístrate gratis.
2. **Crea un repositorio privado nuevo**:
   - Pulsa el botón **+** (arriba a la derecha) → **New repository**.
   - Nombre sugerido: `nmg-academy-app`.
   - Marca **Private** (muy importante para que tu código sea privado).
   - No marques *Add a README* y pulsa **Create repository**.
3. **Sube tu carpeta desde la Terminal de tu Mac**:
   Abre la aplicación **Terminal**, pega estos comandos (cambiando `TU-USUARIO` por tu usuario de GitHub) y presiona Enter:
   ```bash
   cd /Users/leoamezcua/.gemini/antigravity/scratch/nmg-academy-app
   git init
   git add .
   git status
   ```
   > **Revisión visual rápida:** confirma que en `git status` **NO** aparezcan archivos `.sqlite`, `.env` ni `.txt` de volcado (el archivo `.gitignore` incluido ya los bloquea automáticamente).

   Luego continúa con:
   ```bash
   git commit -m "Versión inicial lista para producción"
   git branch -M main
   git remote add origin https://github.com/TU-USUARIO/nmg-academy-app.git
   git push -u origin main
   ```

---

## Parte 2. Crear cuenta en Render y conectar el Blueprint (`render.yaml`)

1. Entra a https://render.com y crea tu cuenta (puedes elegir **Continue with GitHub** para enlazarla en un clic).
2. Agrega un método de pago en **Billing**: el servicio usa el plan **Starter** con un **disco persistente de 1 GB** montado en `/data` (los planes gratuitos de Render no permiten disco persistente y borrarían los datos al reiniciar).
3. En el panel principal de Render, haz clic en **New +** → **Blueprint**.
4. Autoriza a Render para ver tu repositorio `nmg-academy-app` y selecciónalo.
5. Render leerá automáticamente el archivo `render.yaml` y te pedirá rellenar una sola variable secreta:
   - **`NMG_ADMIN_PASSWORD`**: escribe aquí una contraseña fuerte (mínimo 12 caracteres) para la cuenta inicial `coach@nmgacademy.mx`. Esta clave se guarda cifrada en Render y nunca queda escrita en ningún archivo. *(Nota: `NMG_ADMIN_PASSWORD` **solo aplica a instalaciones vacías**, cuando el disco `/data` aún no tiene `nmg_academy.sqlite`; cuando subas tu propia base existente en la Parte 4, la contraseña que valdrá será la que ya traiga guardada esa base).*
6. Haz clic en **Apply**. Render construirá la imagen Docker, montará el disco en `/data`, ajustará permisos automáticamente con `entrypoint.sh` y pondrá tu app en línea cuando `/api/health` responda `200 OK`.

---

## Parte 3. Conectar tu dominio propio (con HTTPS gratis)

1. Dentro de tu servicio `nmg-academy` en Render, entra en el menú izquierdo a **Settings** → sección **Custom Domains**.
2. Haz clic en **Add Custom Domain** y escribe tu dominio (por ejemplo `app.nmgacademy.mx` o `nmgacademy.mx`).
3. Render te mostrará el registro DNS exacto que debes copiar:
   - Si usas un subdominio (`app.nmgacademy.mx`), te dará un registro **CNAME** apuntando a `nmg-academy-xxxx.onrender.com`.
   - Si usas el dominio raíz (`nmgacademy.mx`), te dará un registro **A** (IP) y un **CNAME** para `www`.
4. Entra al panel donde compraste tu dominio (GoDaddy, Cloudflare, Namecheap, Hostinger, etc.), abre la sección **DNS**, agrega ese registro y guarda.
5. Vuelve a Render y pulsa **Verify**. En unos minutos Render emitirá e instalará gratis el certificado SSL (**HTTPS** con candado automático).

---

## Parte 4. Cómo subir tu base de datos local al disco de Render por primera vez

> **Regla de oro:** **NUNCA** copies el archivo `nmg_academy.sqlite` arrastrándolo en el Finder ni con `cp` mientras la app esté abierta. SQLite trabaja en modo `WAL` y una copia directa en caliente puede dejar datos incompletos o corruptos. Siempre genera primero un respaldo limpio con SQLite.

### Paso 4.1 — Genera en tu Mac una copia de trabajo verificada con SQLite (`/tmp/nmg-prep`)
Abre **Terminal** en tu Mac y crea una copia limpia dentro de una carpeta temporal `/tmp/nmg-prep` (para no tocar tu archivo original):
```bash
rm -rf /tmp/nmg-prep && mkdir -p /tmp/nmg-prep
sqlite3 /Users/leoamezcua/.gemini/antigravity/scratch/nmg-academy-data/nmg_academy.sqlite ".backup '/tmp/nmg-prep/nmg_academy.sqlite'"
sqlite3 /tmp/nmg-prep/nmg_academy.sqlite "PRAGMA integrity_check;"
```
Debes ver la palabra **`ok`**.

### Paso 4.2 — Limpia los datos demo y rota la clave del Coach sobre esa COPIA
Antes de subir la base, elimina cualquier registro de demostración y define tu contraseña real del Coach trabajando únicamente sobre `/tmp/nmg-prep`:

1. **Corre primero la simulación (`--dry-run`)** para revisar en pantalla qué IDs reales se conservan y qué datos demo se eliminarían (sin modificar nada todavía):
   ```bash
   cd /Users/leoamezcua/.gemini/antigravity/scratch/nmg-academy-app
   NMG_DATA_DIR=/tmp/nmg-prep ruby cleanup_demo_seed.rb
   ```
2. **Aplica la limpieza real (`--apply`) con tu nueva contraseña** y genera el archivo final compacto `nmg_lista_para_subir.sqlite`:
   ```bash
   NMG_DATA_DIR=/tmp/nmg-prep NMG_NEW_COACH_PASSWORD='TuNuevaClaveRealSegura!' ruby cleanup_demo_seed.rb --apply
   sqlite3 /tmp/nmg-prep/nmg_academy.sqlite ".backup '/tmp/nmg-prep/nmg_lista_para_subir.sqlite'"
   sqlite3 /tmp/nmg-prep/nmg_lista_para_subir.sqlite "PRAGMA integrity_check;"
   ```
   Debes volver a ver **`ok`**.
   > **Importante:** Recuerda que `NMG_ADMIN_PASSWORD` del panel de Render **solo se usa cuando la instalación arranca vacía** (sin base de datos en `/data`). Al subir tu base ya existente, la contraseña activa del Coach será la que acabas de fijar aquí con `NMG_NEW_COACH_PASSWORD`.

### Paso 4.3 — Activa el acceso SSH en Render (solo se hace una vez)
1. En tu Mac, mira si ya tienes llave SSH:
   ```bash
   cat ~/.ssh/id_ed25519.pub
   ```
   *(Si dice "No such file", créala con `ssh-keygen -t ed25519 -N "" -f ~/.ssh/id_ed25519` y vuelve a ejecutar `cat ~/.ssh/id_ed25519.pub`).*
2. Copia toda la línea que empieza con `ssh-ed25519 ...`.
3. En Render, haz clic en tu foto/perfil (arriba a la derecha) → **Account Settings** → **SSH Public Keys** → **Add SSH Public Key**, pega tu llave y guarda.
4. En tu servicio `nmg-academy` en Render, haz clic arriba a la derecha en **Connect** → pestaña **SSH** y copia la dirección SSH de tu servicio (se ve como `srv-xxxxxxxxxxxx@ssh.oregon.render.com`).

### Paso 4.4 — Sube el archivo ya limpio al disco `/data` y reinicia el servicio
En la Terminal de tu Mac (reemplazando `TU_SSH_DE_RENDER` por el texto que copiaste en el paso anterior):

```bash
# 1. Subir el archivo YA LIMPIO a un nombre temporal dentro de /data
scp /tmp/nmg-prep/nmg_lista_para_subir.sqlite TU_SSH_DE_RENDER:/data/nmg_lista_para_subir.sqlite

# 2. (Opcional) Si ya tenías fotos reales del Muro en tu Mac, súbelas a /data/uploads/
scp /Users/leoamezcua/.gemini/antigravity/scratch/nmg-academy-data/uploads/* TU_SSH_DE_RENDER:/data/uploads/ 2>/dev/null || true

# 3. Activar la base limpia eliminando archivos WAL/SHM anteriores
ssh TU_SSH_DE_RENDER "rm -f /data/nmg_academy.sqlite-wal /data/nmg_academy.sqlite-shm && mv /data/nmg_lista_para_subir.sqlite /data/nmg_academy.sqlite"
```

Inmediatamente después, ve al panel de Render → botón **Manual Deploy** (arriba a la derecha) → **Restart service**.
Al arrancar, `entrypoint.sh` asegurará los permisos del usuario `nmg` sobre `/data` y tu app abrirá con tu base ya limpia y tus datos reales intactos. Finalmente borra la carpeta temporal de tu Mac con `rm -rf /tmp/nmg-prep`.

---

## Parte 5. Cómo actualizar el código de la app sin perder datos

En `render.yaml` dejamos `autoDeploy: false` a propósito para que la app nunca se reinicie sola a mitad de un entrenamiento cuando subas cambios a GitHub.

Cada vez que tengas mejoras en el código:
1. **Haz primero un respaldo externo** en tu Mac (ver Parte 6 abajo) por buena costumbre.
2. Sube los cambios de código a GitHub:
   ```bash
   cd /Users/leoamezcua/.gemini/antigravity/scratch/nmg-academy-app
   git add .
   git commit -m "Descripción breve del cambio"
   git push
   ```
3. Entra al panel de Render → tu servicio `nmg-academy` → botón **Manual Deploy** → **Deploy latest commit**.

**¿Por qué no se pierden los datos?**
Porque el código de la app vive en `/app` (dentro del contenedor nuevo), mientras que tu base de datos (`nmg_academy.sqlite`), respaldos diarios (`backups/`) y fotos del muro (`uploads/`) viven en el **disco persistente `/data`**, que Render conserva intacto entre despliegues y reinicios.

---

## Parte 6. Respaldos externos en tu Mac y cómo restaurarlos paso a paso

Aunque la app guarda automáticamente 14 respaldos diarios dentro de `/data/backups/`, **siempre debes guardar copias fuera de Render** (en tu Mac y en iCloud Drive / Google Drive) por si algún día tuvieras un problema con la cuenta del proveedor.

### 6.1 Cómo hacer un respaldo externo en un clic (`respaldo_externo.sh`)
Desde la Terminal de tu Mac:
```bash
cd /Users/leoamezcua/.gemini/antigravity/scratch/nmg-academy-app
./respaldo_externo.sh
```
1. El programa te preguntará:
   - La URL de tu app (ej. `https://app.nmgacademy.mx`).
   - El correo del Coach (`coach@nmgacademy.mx`).
   - Tu contraseña de Coach (al escribirla no se ven letras por seguridad; presiona Enter al terminar).
2. El script inicia sesión, descarga una copia segura en caliente (`SQLite3::Backup`) desde `/api/admin/backup`, cierra la sesión temporal, **verifica automáticamente que la base no esté dañada (`PRAGMA integrity_check = ok`)** y la guarda en tu carpeta:
   `~/Respaldos-NMG-Academy/nmg-academy-AAAA-MM-DD_HHMMSS.sqlite`
3. *(Recomendado)* Haz esto al menos **una vez por semana** (por ejemplo los domingos) y copia esa carpeta a iCloud Drive, Google Drive o una memoria USB.
4. Si también publicas fotos nuevas en el Muro del Club, puedes descargar las fotos de `/data/uploads` a tu Mac cuando quieras con:
   ```bash
   mkdir -p ~/Respaldos-NMG-Academy/uploads
   scp "TU_SSH_DE_RENDER:/data/uploads/*" ~/Respaldos-NMG-Academy/uploads/
   ```

### 6.2 Procedimiento de restauración paso a paso (en caso de emergencia)
Si algún día necesitas regresar la app a un respaldo anterior guardado en `~/Respaldos-NMG-Academy/`:

1. **Elige el archivo `.sqlite` que quieres restaurar** y comprueba en tu Mac que esté sano:
   ```bash
   sqlite3 ~/Respaldos-NMG-Academy/NOMBRE_DEL_RESPALDO.sqlite "PRAGMA integrity_check;"
   ```
   Confirmar que responda **`ok`** antes de continuar.

2. **Sube el respaldo al disco `/data` de Render con un nombre temporal**:
   ```bash
   scp ~/Respaldos-NMG-Academy/NOMBRE_DEL_RESPALDO.sqlite TU_SSH_DE_RENDER:/data/restauracion.sqlite
   ```

3. **Guarda por precaución la base actual, limpia los archivos `-wal`/`-shm` y activa el respaldo**:
   ```bash
   ssh TU_SSH_DE_RENDER "cp -f /data/nmg_academy.sqlite /data/backups/antes-de-restaurar.sqlite 2>/dev/null || true && rm -f /data/nmg_academy.sqlite-wal /data/nmg_academy.sqlite-shm && mv /data/restauracion.sqlite /data/nmg_academy.sqlite"
   ```
   *(Nota importante: borrar `.sqlite-wal` y `.sqlite-shm` es indispensable para que SQLite no mezcle transacciones viejas con el respaldo recién restaurado).*

4. **Reinicia el servicio inmediatamente en Render**:
   Ve al panel de Render → **Manual Deploy** → **Restart service**.

5. **Comprueba que todo regresó a la normalidad**:
   Abre tu dominio en el navegador, inicia sesión como Coach y verifica tus jugadores, asistencia y pagos.

---

## Parte 7. Checklist Final de Lanzamiento en Producción

Antes de compartir el enlace con padres y alumnos, verifica estos 5 puntos sobre tu dominio final (`https://tu-dominio.com`):

- [ ] **1. Archivos internos devuelven `404`:**
  Ejecuta en tu Terminal (cambiando `https://tu-dominio.com`):
  ```bash
  for ruta in /server.rb /db/database.rb /Gemfile /Dockerfile /render.yaml /.env /CAMBIOS.md /db/nmg_academy.sqlite; do
    printf "%-25s -> HTTP " "$ruta"
    curl -s -o /dev/null -w "%{http_code}\n" "https://tu-dominio.com$ruta"
  done
  ```
  **Resultado esperado:** todas las líneas deben decir `HTTP 404` (y `/uploads/post-000000000000.jpg` sin sesión debe devolver `401`).

- [ ] **2. `/api/health` responde `200 OK`:**
  ```bash
  curl -i https://tu-dominio.com/api/health
  ```
  **Resultado esperado:** `HTTP/2 200` y JSON con `"ok":true`.

- [ ] **3. HTTPS activo y cookies protegidas (`Secure` + `HttpOnly`):**
  - Entrar a `http://tu-dominio.com` redirige automáticamente a `https://tu-dominio.com` con candado válido en el navegador.
  - Al iniciar sesión, la cabecera `Set-Cookie` incluye `HttpOnly; SameSite=Lax; Secure`.

- [ ] **4. Inicio de sesión real:**
  - Entra con `coach@nmgacademy.mx` y tu contraseña real (verifica que la clave demo anterior ya no funcione).
  - Revisa en **Ajustes** el nombre del club, WhatsApp, Razón social para el Aviso de Privacidad, sedes y cuotas de referencia, y pulsa **Guardar configuración**.

- [ ] **5. Persistencia real tras reiniciar el servicio:**
  - Después de guardar tus datos en **Ajustes**, entra al panel de Render → **Manual Deploy** → **Restart service**.
  - Espera ~30 segundos a que diga **Live**, recarga la app en el navegador y confirma que los ajustes y jugadores siguen exactamente igual (confirmando que `/data` está bien montado en el disco persistente).
