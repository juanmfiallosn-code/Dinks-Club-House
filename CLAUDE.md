# CLAUDE.md — Dinks Club House

Guía de contexto del repositorio para Claude Code y para cualquier desarrollador que retome el proyecto.

## 1. Qué hace la app actualmente

Sitio web de una sola página (SPA ligera) para **Dinks Club House**, club de pádel y pickleball en Brisas de Altamira (Honduras). Tiene dos vistas en el mismo `index.html`:

**Vista pública** (por defecto):
- Portada (hero), sección "El Club" con estadísticas (4 canchas de pádel, 2 de pickleball, L 1,200/hora, horario 9:00–22:00), ubicación con mapa de Google embebido.
- **Consulta de disponibilidad**: el visitante elige fecha y deporte (Todas / Pádel / Pickleball) y ve una cuadrícula de turnos de 1 hora por cancha. Los turnos libres son enlaces a WhatsApp (`wa.me`) con un mensaje prellenado ("Hola, quiero reservar la cancha N de pádel el DD/MM/AAAA a las HH:00"). Los ocupados aparecen deshabilitados.
- Galería de fotos, contacto (WhatsApp, Instagram), botón flotante de WhatsApp y pie de página.
- **La reserva NO se hace en la web**: el cliente la solicita por WhatsApp y el administrador la registra manualmente.

**Panel de administrador** (ruta hash `#admin`):
- Login con correo/contraseña vía Supabase Auth.
- CRUD de registros en la tabla `reservas`: crear, editar y eliminar **reservas de clientes** o **bloqueos** (mantenimiento/torneo), con cancha, fecha, hora inicio/fin (intervalos de 30 min), nombre y teléfono opcionales.
- Listado de registros filtrado por fecha.
- Validación de traslapes en cliente (`hasClientOverlap`) y manejo del error de PostgreSQL `23P01` (restricción `EXCLUDE` llamada `sin_traslapes`) en servidor.

**Modo demostración**: si `SUPABASE_CONFIG` está vacío, la app genera canchas locales desde `BUSINESS_CONFIG.canchas`, muestra todo como disponible y desactiva el login.

## 2. Stack tecnológico y arquitectura

| Capa | Tecnología |
|---|---|
| Frontend | HTML5 + CSS3 + JavaScript vanilla (ES Modules), sin framework |
| Build | Ninguno. No hay `package.json`, bundler, transpilador ni dependencias npm |
| Backend / BD | [Supabase](https://supabase.com) (PostgreSQL + Auth + API REST/PostgREST) |
| Cliente Supabase | `@supabase/supabase-js@2` importado desde CDN: `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm` |
| Fuentes | Google Fonts — Plus Jakarta Sans |
| Integraciones | WhatsApp (`wa.me`), Instagram, Google Maps embed |
| Marca | Azul `#083da6` (`--brand-blue`, footer) y verde lima del logo; acento de UI lima `#a3e635` (`--lime`) |
| Idioma de UI y código | Español (variables, comentarios, columnas de BD) |

**Arquitectura**:
- `config.js` exporta dos objetos: `SUPABASE_CONFIG` (url + clave publicable/anon) y `BUSINESS_CONFIG` (nombre, textos, canchas, horario, precio, dirección, contacto, imágenes). Es la única fuente de datos de negocio.
- `app.js` es el único módulo de lógica. Flujo de arranque en `init()`:
  1. `hydrateBusinessInfo()` — vuelca `BUSINESS_CONFIG` en el DOM (atributos `data-bind="..."` e IDs específicos).
  2. `fetchCourts()` — carga canchas activas de Supabase (o fallback local) en `courtsCache`.
  3. `setupAvailabilitySection()` — fecha, filtros y cuadrícula pública.
  4. `setupAdminPanel()` — login/logout y formulario CRUD.
  5. `setupNavigation()` — menú móvil y enrutado por hash (`#admin` muestra el panel; cualquier otro hash, la vista pública).
- Estado global en variables de módulo: `courtsCache`, `selectedSport`, `currentAdminBookings`.
- HTML se renderiza con template strings + `innerHTML`; los datos de clientes pasan por `escapeHtml()`.

**Modelo de datos en Supabase (inferido del código; el SQL NO está en el repo)**:
- Tabla `canchas`: `id`, `numero`, `tipo` (`'padel'` | `'pickleball'`), `activa` (bool).
- Tabla `reservas`: `id` (numérico), `cancha_id` → `canchas.id`, `fecha` (date), `hora_inicio`, `hora_fin` (time), `nombre_cliente`, `telefono_cliente`, `tipo` (`'reserva'` | `'bloqueo'`). Restricción `EXCLUDE` `sin_traslapes` contra solapamiento de horarios en la misma cancha.
- Vista `disponibilidad_publica`: `cancha_id`, `fecha`, `hora_inicio`, `hora_fin` (sin datos personales). La vista pública solo consulta esta vista; las tablas de `reservas` solo las consulta el panel admin.
- Se asume RLS: lectura anónima de `canchas` y `disponibilidad_publica`; lectura/escritura de `reservas` solo para usuarios autenticados.

**Conexión verificada (2026-12-20)** contra `https://hivhuspjoewtlroandyp.supabase.co` con la clave publicable:
- `canchas` → HTTP 200, 6 canchas activas: IDs 1–4 pádel (números 1–4), IDs 5–6 pickleball (números 1–2).
- `disponibilidad_publica` → HTTP 200 (existe; sin registros en el momento de la prueba).
- `reservas` → HTTP 401 `permission denied for table reservas` para el rol `anon`: los datos de clientes no son públicos, como se espera.
- Auth: solo proveedor email, `disable_signup: true` (nadie puede auto-registrarse).

## 3. Estructura de carpetas principal

Repositorio plano, sin subcarpetas:

```
Dinks-Club-House/
├── index.html   # Marcado de ambas vistas (pública + #admin), ~440 líneas
├── styles.css   # Estilos, variables CSS en :root (acento lima #a3e635), responsive, ~890 líneas
├── app.js       # Toda la lógica: Supabase, disponibilidad, auth, CRUD, navegación, ~760 líneas
├── config.js    # Configuración de Supabase y datos del negocio
├── assets/img/  # Logos y fotos reales del club
│   ├── logo-dinks.webp       # Logo completo (texto blanco, fondo transparente: solo sobre fondo oscuro; se usa en el footer azul)
│   ├── logo-icono.png        # Icono "D" (encabezado)
│   ├── favicon.png, apple-touch-icon.png  # Derivados del icono
│   ├── club-vista-aerea.jpg  # Hero y galería
│   └── club-ambiente.jpg     # Galería
└── CLAUDE.md    # Este archivo
```

Ramas: `main` (producción) y `claude/awesome-wozniak-mnfxbj` (trabajo).

**Historial reciente** (todos los commits del 2026-12-01, hechos desde la UI web de GitHub):
- Creación de `config.js`, `index.html`, `styles.css`, `app.js` (merge del PR #1 desde la rama `second`).
- `79c3b85` — cambio de la clave anon JWT antigua por la nueva clave publicable `sb_publishable_...`.
- `2d7b1f2` / `76e820a` — se eliminó una comprobación que trataba las credenciales reales como "placeholder" (lo que dejaba la app siempre en modo demo). Ahora `isSupabaseConfigured = Boolean(url && anonKey)`.

## 4. Estado de los módulos

### Terminados / funcionales
- **Hidratación de contenido desde `config.js`** — completa.
- **Navegación** — menú móvil con `aria-expanded`, enrutado `#admin`.
- **Consulta de disponibilidad pública** — fecha (mínimo hoy), filtro por deporte, cuadrícula por hora, detección de traslapes, enlaces de WhatsApp prellenados.
- **Autenticación admin** — login, logout, sincronización de sesión con `supabase.auth.getSession()`.
- **CRUD de reservas/bloqueos** — crear, editar, eliminar (con `confirm`), validación hora fin > inicio, aviso de traslape en cliente y en servidor.
- **Modo demostración** sin Supabase.
- **Estilos responsive** y galería.

### Incompletos, pendientes o con riesgos
No hay comentarios `TODO`/`FIXME` en el código. Los pendientes se infieren:

- **Esquema de BD no versionado**: no existe ningún archivo `.sql` ni migraciones para `canchas`, `reservas`, `disponibilidad_publica`, la restricción `sin_traslapes` ni las políticas RLS. Recrear el backend hoy requiere adivinarlo desde `app.js`.
- **Autorización admin depende de Supabase**: el frontend muestra el dashboard a *cualquier* usuario autenticado. Hoy está mitigado (registro público desactivado, `anon` sin acceso a `reservas`), pero todo usuario creado en Auth es de facto administrador.
- **Galería corta**: solo 2 fotos reales (`BUSINESS_CONFIG.imagenes.galeria`); la vista aérea se repite en hero y galería. Agregar más fotos en `assets/img/` y en `config.js`.
- **"Tiempo real" no es tiempo real**: la disponibilidad se consulta solo al cargar o al cambiar fecha/filtro; no hay suscripción Realtime de Supabase.
- **Texto fijo en HTML**: el stat "9am - 10pm" no se hidrata desde `BUSINESS_CONFIG.horario`.
- **`hasClientOverlap` falla en silencio**: si la consulta da error devuelve `false` (la restricción de BD sigue protegiendo).
- **Selects de hora**: cambiar "Hora inicio" no ajusta "Hora fin"; el usuario debe corregirlo a mano.
- **Fallback de canchas**: si Supabase falla, se generan IDs locales 1..6. Hoy coinciden con la BD, pero dejarían de coincidir si se agregan o desactivan canchas.
- **Zona horaria**: "hoy" se calcula con la hora local del navegador, no con la del club.
- **Sin tooling**: no hay README, `package.json`, linter, formateador, tests ni CI/CD. No se ve configuración de despliegue (GitHub Pages, Netlify, etc.).
- **Historial de git**: contiene la clave anon JWT antigua. Las claves anon/publicables son públicas por diseño, pero conviene rotarla si no se usa.

## 5. Cómo correr el proyecto localmente

No hay instalación de dependencias. Solo hace falta un servidor HTTP estático, porque `app.js` es un ES Module y los navegadores bloquean módulos cargados desde `file://`.

Requisitos: navegador moderno y conexión a internet (Supabase, CDN de jsDelivr, Google Fonts, Google Maps).

Opción A — Python:

```bash
python3 -m http.server 8080
```

Opción B — Node:

```bash
npx serve .
```

Abrir `http://localhost:8080` (o el puerto que indique `serve`). Panel admin: `http://localhost:8080/#admin`.

**Configurar Supabase**:
1. En `config.js`, `SUPABASE_CONFIG.url` y `anonKey` (Supabase → Settings → API). Dejarlos vacíos (`""`) activa el modo demostración.
2. El proyecto Supabase debe tener las tablas, la vista, la restricción y las políticas RLS descritas en la sección 2.
3. Crear el usuario administrador en Supabase → Authentication → Users.

**Comprobación rápida de sintaxis** (no hay tests):

```bash
node --check app.js && node --check config.js
```

## Convenciones para futuros cambios
- Mantener nombres, textos y columnas en español, coherentes con el código existente.
- Datos del negocio van en `BUSINESS_CONFIG`, no hardcodeados en HTML/JS.
- Escapar con `escapeHtml()` todo dato de usuario antes de insertarlo vía `innerHTML`.
- La vista pública solo debe leer `disponibilidad_publica`, nunca `reservas` (privacidad de clientes).
