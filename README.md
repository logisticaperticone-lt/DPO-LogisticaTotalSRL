# Seguimiento DPO · Logística Total

Página web para el seguimiento de los 7 pilares DPO (Seguridad, Gente, Gestión, Entrega, Flota, Almacén y Planeamiento).
Cada persona entra con su mail y ve lo suyo: lo que tiene que **Trabajar**, lo que tiene que **Supervisar** (su árbol del organigrama) y lo que **Acompaña**.
Dirección (Jorge, Nelsa, Andrés) y los admins ven todos los pilares.

```
index.html                            la página (va a GitHub Pages)
firestore.rules                       reglas de seguridad de la base (se pegan en Firebase)
scripts/resumen.mjs                   arma y manda el mail cada 2 lunes
.github/workflows/resumen-quincenal.yml   la acción programada de GitHub
contenido_dpo.json                    ⚠ NO va a GitHub: pilares, handbooks y organigrama. Se carga desde la página (ADMIN).
```

> **Por qué el contenido no va a GitHub:** los handbooks dicen "Confidencial AB InBev" y GitHub Pages es público.
> El código va al repo; el contenido queda solo en Firebase, detrás del login.

---

## 1. Firebase (proyecto nuevo)

1. Entrá a <https://console.firebase.google.com> → **Agregar proyecto** → nombre `dpo-logistica-total` → sin Analytics. Queda en el plan gratis (Spark), alcanza de sobra.
2. **Authentication** → Comenzar → **Método de acceso**: habilitá **Google** y **Correo electrónico/contraseña**.
3. **Authentication → Configuración → Dominios autorizados** → Agregar: `TU-USUARIO.github.io` (el mismo dominio donde publicás el tablero).
4. **Firestore Database** → Crear base de datos → modo producción → ubicación `southamerica-east1` (São Paulo).
5. **Firestore → Reglas**: pegá todo `firestore.rules`, **cambiá `cambiar@gmail.com` por tu mail** (en minúsculas) y Publicar.
6. **⚙ Configuración del proyecto → Tus apps → Web (`</>`)** → registrá la app → copiá el bloque `firebaseConfig`.

## 2. La página

1. Abrí `index.html` y pegá arriba de todo:
   - `FIREBASE_CONFIG` → el bloque que copiaste en el paso 1.6.
   - `ADMINS_INICIALES` → tu mail (el mismo que pusiste en las reglas).
2. Creá un repo nuevo en GitHub (por ejemplo `dpo-logistica-total`) y subí: `index.html`, `firestore.rules`, `README.md`, la carpeta `scripts/` y la carpeta `.github/`. **No subas `contenido_dpo.json`.**
3. **Settings → Pages** → Source: *Deploy from a branch* → `main` / `(root)` → Save. En un minuto queda en `https://TU-USUARIO.github.io/dpo-logistica-total/`.

## 3. Primer ingreso y carga del contenido

1. Entrá a la página con tu mail de admin (Google o usuario y clave).
2. Te lleva a **ADMIN → Carga de contenido** → elegí `contenido_dpo.json` → **Cargar**.
   Carga los 7 pilares, los 167 puntos con sus requisitos, los comentarios de la auditoría H2 2026, el contexto de cada handbook, el organigrama (40 personas), los estados de Almacén según la auditoría y 25 rutinas de Almacén.
3. **ADMIN → Organigrama**: revisá a quién reporta cada uno (salió de las láminas del PowerPoint; las líneas no venían, así que algunas relaciones las deduje por niveles).
4. **ADMIN → Asignar puntos**: asigná responsables. Ya vienen cargados Almacén, Entrega, Planeamiento y Gestión (de la planilla); Seguridad, Gente y Flota quedan para asignar.

## 4. Usuarios

- Cada persona entra una vez a la página → queda **Pendiente**.
- Vos, en **ADMIN → Usuarios**: le asociás la persona del organigrama y el rol:
  - **Usuario**: ve lo suyo (Trabajar / Supervisar / Acompañar). Los jefes ven todo su árbol hacia abajo.
  - **Dirección**: ve todos los pilares (Jorge, Nelsa, Andrés).
  - **Admin**: todo + la pestaña ADMIN.
  - **Bloqueado**: no puede entrar.
- Para alguien sin Gmail: Firebase → Authentication → **Agregar usuario** (mail + contraseña) y después lo habilitás igual.
- "Acompañar" lo elige cada uno en **Mi configuración**.

## 5. Mail cada 2 lunes (GitHub Action)

1. **Cuenta que envía**: usá un Gmail (ideal uno propio del DPO). En esa cuenta: Cuenta de Google → Seguridad → **Verificación en 2 pasos** (activar) → **Contraseñas de aplicaciones** → crear una ("DPO") → copiá las 16 letras.
2. **Clave de Firebase para el robot**: Firebase → ⚙ Configuración del proyecto → **Cuentas de servicio** → **Generar nueva clave privada** → se baja un `.json`. Guardalo bien, no lo subas al repo.
3. En el repo de GitHub → **Settings → Secrets and variables → Actions**:
   - pestaña *Secrets* → **New repository secret**:
     - `FIREBASE_SA` → pegá **todo** el contenido del `.json` del paso 2
     - `GMAIL_USER` → el mail que envía
     - `GMAIL_APP_PASS` → las 16 letras
   - pestaña *Variables* → **New repository variable**: `APP_URL` → la dirección de la página.
4. **Probar**: pestaña **Actions** → *Resumen DPO cada 2 lunes* → **Run workflow** (con "PRUEBA" tildado: todos los mails te llegan a vos, con el destinatario en el asunto).
5. Listo: corre todos los lunes a las 8 y **solo manda si pasaron 2 semanas** del último envío. Cada persona recibe sus puntos, PDAs vencidos/cerrados/próximos, requisitos actualizados y rutinas atrasadas; Dirección y admins reciben además la tabla de los 7 pilares. En cada envío guarda una "foto" de los puntajes para comparar con el siguiente.

> GitHub pausa las acciones programadas si el repo pasa 60 días sin cambios (te avisa por mail; se reactiva con un clic en Actions).
> Si preferís no depender de eso, cron-job.org puede disparar el workflow con la API de GitHub (`workflow_dispatch`).

## 6. Modo prueba (sin Firebase)

Abrí `index.html?demo` en el navegador y elegí `contenido_dpo.json`. Todo queda guardado solo en ese navegador.
Para ver la página como otra persona: `index.html?demo=belen&rol=usuario` (o `jorge&rol=direccion`).

## Qué protege la base y qué la página

- **La base (reglas de Firestore)**: nadie lee nada sin estar habilitado; solo el admin cambia usuarios, organigrama, puntos y responsables;
  cada uno edita o borra solo lo que cargó (PDAs y registros de rutinas), salvo Dirección y los jefes del responsable del PDA.
- **La página**: muestra a cada usuario solo sus pilares y puntos. A nivel base, un usuario habilitado podría leer los puntos de otros pilares
  (no editarlos). Si algún día hace falta blindar también eso, se resuelve con Cloud Functions (requiere el plan pago de Firebase).
