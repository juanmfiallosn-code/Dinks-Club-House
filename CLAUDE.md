# CLAUDE.md — Dinks Club House

Guía de contexto del repositorio para Claude Code y para cualquier desarrollador que retome el proyecto.

## 1. Qué hace la app actualmente

Sitio web de una sola página (SPA ligera) para **Dinks Club House**, club de pádel y pickleball en Brisas de Altamira, Comayagua (Honduras). Tiene dos vistas en el mismo `index.html`:

**Vista pública** (por defecto):
- Portada (hero), sección "El Club" con estadísticas (4 canchas de pádel, 2 de pickleball, tarifas por turno y horario por día), ubicación con mapa de Google embebido.
- **Consulta de disponibilidad**: el visitante elige fecha y deporte (Pádel en azul, por defecto, o Pickleball en verde) y ve una cuadrícula de turnos por cancha (pádel 1 h 30 min a L 1,100; pickleball 1 h a L 650; los turnos empiezan en la apertura y van seguidos; lunes a sábado 6:00–23:30, domingo 10:00–21:30) con estados `disponible`, `retenido`, `ocupado`, `mio` (apartado por el usuario) y `pasado`. Se actualiza en tiempo real: un trigger en `reservas` envía un aviso Realtime Broadcast al canal público `disponibilidad` (solo fecha y cancha) y la página recarga la cuadrícula. También recarga cuando vence una retención ajena y, de respaldo, cada 20 s. Los botones cambian de estado en su sitio, con animación.
- **Reserva en línea**: al tocar un turno libre (con sesión iniciada y correo verificado) la página pide nombre, apellido y teléfono si faltan en el perfil (`clienteTieneDatos`) y la RPC `crear_retencion` lo aparta **5 minutos** (`estado='retenido'`, `reservado_hasta`). Un modal muestra el contador y el botón de pago. La Edge Function `pixelpay-crear-pago` crea el cobro en PixelPay (Hosted Payment) con el monto de la base de datos, extiende el apartado a **15 minutos** (`ajustes.minutos_pago`, una sola vez) y devuelve el link; el navegador va a PixelPay en la misma pestaña y vuelve con `?pago=ok|cancelado` (solo informativo). `pixelpay-webhook` recibe el aviso, lo verifica y confirma la reserva. El cliente elige **pagar todo o la mitad**; antes de la mitad ve un aviso ("Estoy consciente") y el resto lo paga en el club, donde el admin lo marca con "Cobrar L …" (`admin_registrar_saldo`). Creado el cobro no se puede cambiar de opción sin liberar el horario. `PAGO_CONFIG.modo` en `config.js`: `apagado`, `prueba` (solo administradores, sin cobros), `piloto` (solo administradores, cobros reales) o `activo`.
- **Cuenta de usuario** (modal "Ingresar / Mi cuenta"): registro con verificación por correo, login con email, Google y Apple, recuperación de contraseña, perfil con pelotas, QR personal, próximas reservas y edición de nombre y teléfono. "Eliminar mi cuenta" (dentro de "Mis datos") llama a la RPC `eliminar_mi_cuenta` (migración `20261221000000_eliminar_cuenta_rpc.sql`), que anonimiza y borra solo la cuenta de quien la llama.
- **Lealtad**: 1 pelota al pagar completo en línea; si paga la mitad, se suma en el club al escanear su QR el día de la reserva (también por visita o manual desde admin); 10 pelotas = 1 juego gratis. El cliente lo usa solo: aparta un horario y toca "Usar mi juego gratis" (RPC `canjear_juego_gratis`). El admin también puede canjearlo en el club. Un juego gratis no suma pelota.
- **Clases de pádel** (sección `#clases`): el cliente elige personas (1 a 4), paquete y una o más fechas, y paga completo o la mitad con el mismo flujo de retención. Las clases que falten las agenda después en "Mi cuenta" (`agendar_clase`), hasta 30 días después de pagar. Duran 1 h (1 o 2 personas) o 1 h 30 min (3 o 4). Un solo entrenador: una clase a la vez, en la cancha 3 o la 4 (la asigna el servidor). No suman pelotas ni se pagan con juego gratis. Sin la migración, la sección queda oculta.
- Galería de fotos, contacto (WhatsApp, Instagram), botón flotante de WhatsApp y pie de página.

**Panel de administrador** (ruta hash secreta `#gestion-nzo96ixucwib`, definida en `ADMIN_CONFIG.ruta` de `config.js`; no hay enlaces visibles. `#admin` muestra el sitio público. La ruta solo oculta el panel: la protección real es el login más el rol `admins`):
- Login con correo/contraseña vía Supabase Auth. El rol se verifica en el servidor con la RPC `es_admin()` (tabla `admins`). Una cuenta sin rol ve "Sin permisos de administrador", y RLS rechaza cualquier acción suya.
- **Escáner QR** (`html5-qrcode`, cámara; requiere HTTPS) o código manual. Al escanear, la RPC `admin_escanear_qr` suma la pelota sola: si el cliente tiene una reserva confirmada hoy sin asistencia, marca la asistencia y suma la pelota de esa reserva (no suma otra si ya la sumó al pagar en línea; un juego gratis no suma); si no tiene reserva, suma 1 pelota de visita (motivo `escaneo`), máximo una por día. Muestra cliente, pelotas y reservas de hoy, y permite además sumar una pelota manual y canjear un juego gratis (resta 10 pelotas de forma atómica).
- CRUD de registros en la tabla `reservas`: crear, editar y eliminar **reservas de clientes** o **bloqueos** (mantenimiento/torneo), con cancha, fecha, hora inicio/fin (intervalos de 30 min), nombre y teléfono opcionales.
- Listado de registros filtrado por fecha.
- **Pendientes** (`loadPendientes`): saldos por cobrar y pagos que no confirmaron una reserva, de cualquier fecha (RPC `admin_pendientes`; `admin_resolver_pago` solo marca `pagos.resuelto_en`, no devuelve dinero). Sin la migración, la sección queda oculta.
- **Cerrar el club** (`setupCierres`, `loadCierres`): cierres por días u horas y por cancha en la tabla `cierres` (motivo público). Un trigger en `reservas` rechaza reservas web nuevas con `CLUB_CERRADO`; las existentes no se tocan y el admin puede crear a mano. RPC `admin_revisar_cierre`, `admin_crear_cierre`, `admin_cierres`, `admin_quitar_cierre`. Sin la migración, la sección queda oculta.
- **Clases por agendar** (`loadPaquetesAdmin`): paquetes pagados con fechas pendientes; el admin puede agendar por el cliente o eliminar las pendientes (`admin_eliminar_paquete`: vence el paquete, no borra pagos ni clases con fecha). Las clases salen en el listado del día con la etiqueta "Clase", y el formulario permite crear una a mano (aparta al entrenador).
- Validación de traslapes en cliente (`hasClientOverlap`) y manejo del error de PostgreSQL `23P01` (restricción `EXCLUDE` llamada `sin_traslapes`) en servidor.

**Modo demostración**: si `SUPABASE_CONFIG` está vacío, la app genera canchas locales desde `BUSINESS_CONFIG.canchas`, muestra todo como disponible y desactiva login y reservas.

## 2. Stack tecnológico y arquitectura

| Capa | Tecnología |
|---|---|
| Frontend | HTML5 + CSS3 + JavaScript vanilla (ES Modules), sin framework |
| Build | Ninguno. No hay `package.json`, bundler, transpilador ni dependencias npm |
| Backend / BD | [Supabase](https://supabase.com) (PostgreSQL + Auth + API REST/PostgREST) |
| Cliente Supabase | `@supabase/supabase-js` 2.121.0, copiado en `assets/vendor/` (sin CDN) |
| Edge Functions | Deno + TypeScript en `supabase/functions/` (`pixelpay-crear-pago`, `pixelpay-webhook`) |
| Librerías QR | Copiadas en `assets/vendor/` (sin CDN) y cargadas bajo demanda: `qrcode-generator@1.4.4` (generar), `html5-qrcode@2.3.8` (escanear) |
| Fuentes | Google Fonts — Plus Jakarta Sans |
| Integraciones | WhatsApp (`wa.me`), Instagram, Google Maps embed |
| Marca | Azul `#083da6` (`--brand-blue`, footer) y verde lima del logo; acento de UI lima `#a3e635` (`--lime`) |
| Idioma de UI y código | Español (variables, comentarios, columnas de BD) |

**Arquitectura**:
- `config.js` exporta `SUPABASE_CONFIG` (url + clave publicable/anon), `PAGO_CONFIG` (modo del pago en línea), `AUTH_CONFIG` (mostrar/ocultar Google y Apple), `ADMIN_CONFIG` (ruta secreta del panel) y `BUSINESS_CONFIG` (nombre, textos, canchas, `horario.porDia` + `zonaHoraria`, `precio` y `duracionMinutos` por deporte, `lealtad`, dirección, contacto, imágenes). Es la fuente de datos de negocio del frontend. Los valores que el servidor necesita viven en las tablas `ajustes` (precios, duraciones, minutos de retención, meta de pelotas, zona horaria) y `horarios` (apertura y cierre por día), y deben coincidir. Los turnos web se calculan con `slotsFor()` y el servidor los valida igual en `crear_retencion`.
- `BUSINESS_CONFIG.detallesCanchas` ("deporte-número") da nombre propio y característica a una cancha (p. ej. pádel 4: Estadio, sin techo).
- `app.js` es el único módulo de lógica. Flujo de arranque en `init()`:
  1. `hydrateBusinessInfo()` — vuelca `BUSINESS_CONFIG` en el DOM (atributos `data-bind="..."` e IDs específicos).
  2. `fetchCourts()` — carga canchas activas de Supabase (o fallback local) en `courtsCache`.
  3. `setupAvailabilitySection()` — fecha, filtros y cuadrícula pública.
  4. `setupAdminPanel()` — login/logout y formulario CRUD.
  5. `setupNavigation()` — menú móvil y enrutado por hash (`#` + `ADMIN_CONFIG.ruta` muestra el panel; cualquier otro hash, la vista pública).
- `init()` también registra `onAuthStateChange` (envuelto en `setTimeout` para no llamar a Supabase dentro del callback) y ejecuta `restoreHold()`, que retoma una retención guardada en `sessionStorage` al recargar o al volver de la pasarela.
- Estado global en variables de módulo: `courtsCache`, `selectedSport`, `currentAdminBookings`, `currentSession`, `pendingSlot`, `holdState`, `currentClient`.
- HTML se renderiza con template strings + `innerHTML`; los datos de clientes pasan por `escapeHtml()`.
- Modales con `<dialog>` nativo y animación fade + scale (`openDialog`/`closeDialog`); avisos con `toast()`. Animaciones solo con `transform`/`opacity`, desactivadas con `prefers-reduced-motion`.
- **Entrada de la página** (referencia: linkerfinance.com): portada con CSS (texto desde la izquierda, foto de 75 % a 100 %); el resto sube 100 px al aparecer (`setupAnimaciones()` + `.revelar`) y los números ruedan (`rodarNumero()`). `animar.js` va en `<head>` para evitar parpadeos. La cuadrícula de horarios solo se anima al cambiar de deporte (sale y entra de lado, en `loadPublicAvailability`); al cambiar de fecha no, a propósito.
- "Hoy" y los horarios pasados se calculan en la zona horaria del club (`clubNow()`), no en la del navegador.
- `index.html` define una Content-Security-Policy en `<meta>`: scripts solo propios y de `accounts.google.com/gsi/`; conexiones solo a `*.supabase.co` y Google Identity Services. `app.js` no arranca dentro de un marco de otra página (clickjacking).
- **Apple oculto** (`AUTH_CONFIG.apple = false`): no está configurado en Supabase. Al activarlo, mencionarlo también en `privacidad.html`.
- **Login con Google**: `renderGoogleButton()` usa Google Identity Services + `signInWithIdToken`, para que Google muestre el dominio del club. El botón real de Google va transparente sobre el nuestro (`.google-wrap`), porque Google no deja cambiar su tamaño ni estilo. Solo en los orígenes de `AUTH_CONFIG.googleOrigenes`; en los demás, o si el script no carga, queda el botón con `signInWithOAuth`.

**Modelo de datos en Supabase**: versionado en `supabase/migrations/20261220000000_reservas_pagos_lealtad.sql` (idempotente; probado en PostgreSQL 16 con stubs de Supabase). Resumen:
- `canchas` (`id`, `numero`, `tipo`, `activa`) — lectura pública.
- `reservas` — columnas originales + `usuario_id`, `estado` (`retenido|confirmado|expirado|cancelado`), `reservado_hasta`, `codigo` (UUID único: referencia de pago), `origen` (`admin|web`), `monto`, `pagado_en`, `asistencia_en`, `creado_en`, `actualizado_en`. La restricción `sin_traslapes` (EXCLUDE gist) aplica solo a filas `retenido|confirmado`, lo que evita condiciones de carrera. Un trigger marca como `expirado` las retenciones vencidas antes de cada insert o update.
- `ajustes` (fila única): zona horaria, `precio_padel` (1100), `precio_pickleball` (650), `duracion_padel_min` (90), `duracion_pickleball_min` (60), `minutos_retencion` (5), `max_retenciones_por_usuario` (2), `pelotas_por_premio` (10), `dias_maximos_anticipacion` (30).
- `horarios` (`dia_semana` 0 = domingo … 6 = sábado, `apertura`, `cierre`): lectura pública, edición solo admin. Migración `20261223000000_precios_horarios_juego_gratis.sql`. Las columnas viejas `ajustes.hora_apertura`, `hora_cierre` y `precio_hora` ya no se usan.
- `reservas.pagado_con_pelotas`: reserva confirmada con un juego gratis (`monto` = 0).
- Pago de la mitad: `reservas.monto` es siempre el precio total; `pago_mitad`, `monto_pagado` (cobrado en línea) y `saldo_cobrado_en`. El saldo se calcula con `_saldo_reserva()` en SQL y `saldoDe()` en `app.js`.
- Clases: `tarifas_clases` (precio y duración por personas × clases; única fuente de precios, no están en `config.js`), `paquetes_clases` (cada compra, `vence`), `canchas.da_clases`, `ajustes.clases_apertura`, `clases_cierre` y `dias_vigencia_clases`. Cada clase es una fila de `reservas` con `es_clase` y `paquete_id`; la primera lleva el cobro del paquete en `monto` y las demás `monto` null. El trigger `reservas_a_sincronizar_paquete` hace que las demás sigan a la primera (confirmar, vencer, cancelar). La restricción `sin_traslapes_clases` impide dos clases a la vez. No se puede borrar la primera clase si tiene saldo (`CLASE_CON_SALDO`).
- `perfiles` (1 por usuario de `auth.users`, creado por trigger): `nombre`, `telefono`, `pelotas`, `qr_token` (UUID secreto del QR).
- `admins` (`usuario_id`): rol de administrador.
- `movimientos_pelotas`: historial auditable; índice único que permite una sola pelota por reserva.
- `pagos`: notificaciones de PixelPay (`PRUEBA-` al inicio de `transaccion_id` en modo de prueba); `transaccion_id` único (idempotencia); `estado` = `confirmada|duplicado|rechazado|monto_insuficiente|referencia_desconocida|conflicto_reembolsar|pago_duplicado_revisar`.
- Vista `disponibilidad_publica`: `cancha_id`, `fecha`, `hora_inicio`, `hora_fin`, `estado` (`retenido|ocupado`), `reservado_hasta`. No contiene datos personales y excluye retenciones vencidas por timestamp.
- RPC de clases: `disponibilidad_clases` (pública), `crear_retencion_clases`, `agendar_clase`, `admin_paquetes_clases`.
- RPC de usuario: `crear_retencion`, `cancelar_retencion`, `mi_reserva`, `regenerar_qr`, `canjear_juego_gratis`, `es_admin`. RPC de admin (verifican el rol en el servidor): `admin_escanear_qr` (la usa el escáner), `admin_buscar_por_qr`, `admin_registrar_asistencia`, `admin_acreditar_pelota_manual`, `admin_canjear_premio`, `admin_registrar_saldo`, `admin_pendientes`, `admin_resolver_pago`. Usuario: `eliminar_mi_cuenta('ELIMINAR')`. Solo `service_role`: `confirmar_pago`, `confirmar_pago_prueba`, `preparar_pago`, `registrar_pago_iniciado`, `anonimizar_usuario`, `liberar_retenciones_expiradas` (pg_cron cada minuto, opcional).
- Errores de las RPC: se lanzan como texto en mayúsculas (`HORARIO_NO_DISPONIBLE`, `LIMITE_RETENCIONES`, …) y `ERROR_MESSAGES` en `app.js` los traduce.

**Modelo de seguridad**:
- RLS en todas las tablas. La migración borra cualquier política previa y concede permisos mínimos. Los usuarios solo leen sus propias reservas, perfil y movimientos. Solo pueden editar `perfiles.nombre` y `perfiles.telefono` (permiso por columna). Nunca pueden tocar `pelotas`, `qr_token` ni el `estado` de una reserva.
- Escritura en `reservas`, `canchas` y `ajustes` solo para admin (`es_admin()`). Las retenciones se crean únicamente vía RPC `SECURITY DEFINER`, con validaciones: correo verificado, horario y fecha válidos, límite de retenciones y bloqueo por usuario.
- Confirmación de pago solo desde la Edge Function, que verifica `payment_hash`, consulta en producción el estado del cobro a PixelPay y usa la `service_role` key del entorno del servidor. En el frontend solo va la clave publicable.

**Conexión verificada (2026-12-20)** contra `https://hivhuspjoewtlroandyp.supabase.co` con la clave publicable:
- `canchas` → HTTP 200, 6 canchas activas: IDs 1–4 pádel (números 1–4), IDs 5–6 pickleball (números 1–2).
- `disponibilidad_publica` → HTTP 200 (existe; sin registros en el momento de la prueba).
- `reservas` → HTTP 401 `permission denied for table reservas` para el rol `anon`: los datos de clientes no son públicos, como se espera.
- Auth: solo proveedor email, `disable_signup: true` (nadie puede auto-registrarse).

## 3. Estructura de carpetas principal

```
Dinks-Club-House/
├── index.html   # Vistas pública + admin, modales (retención/pago y cuenta), CSP
├── styles.css   # Estilos, variables CSS en :root, estados de horarios, modales, animaciones
├── app.js       # Toda la lógica del frontend (~2000 líneas, dividida en secciones)
├── animar.js    # Oculta antes de pintar lo que entra con animación
├── config.js    # Supabase, modo de pago, proveedores OAuth y datos del negocio
├── privacidad.html  # Política de privacidad (enlazada en footer y registro; la pide Google)
├── robots.txt, sitemap.xml  # Para buscadores (no mencionar ahí la ruta del panel)
├── favicon.ico  # Icono 16, 32 y 48 px (derivado de logo-icono.png, como favicon.png de 192 px)
├── CNAME        # Dominio de GitHub Pages: dinksclubhouse.com
├── SUPABASE_SETUP.md  # Pasos manuales en el dashboard de Supabase, Google, Apple y PixelPay
├── supabase/
│   ├── config.toml                  # verify_jwt=false (las funciones validan por su cuenta)
│   ├── migrations/20261220000000_reservas_pagos_lealtad.sql
│   ├── migrations/20261221000000_eliminar_cuenta_rpc.sql  # RPC eliminar_mi_cuenta
│   ├── migrations/20261222000000_realtime_perfiles.sql    # Realtime de perfiles (pelotas en vivo)
│   ├── migrations/20261223000000_precios_horarios_juego_gratis.sql  # Precio/duración por deporte, horario por día, juego gratis
│   ├── migrations/20261224000000_escaneo_y_tiempo_real.sql  # admin_escanear_qr y aviso Broadcast de disponibilidad
│   ├── migrations/20261225000000_pagos_pixelpay.sql  # preparar_pago, registrar_pago_iniciado, confirmar_pago_prueba
│   ├── migrations/20261226000000_pago_mitad.sql  # Pagar la mitad en línea y saldo en el club
│   ├── migrations/20261227000000_seguridad.sql  # Límite de apartados sin pagar y tope del monto acreditado
│   ├── migrations/20261228000000_pendientes.sql  # Saldos por cobrar y pagos por revisar en el panel
│   ├── migrations/20261229000000_cierres.sql  # Cerrar el club por días u horas
│   ├── migrations/20261230000000_aviso_reserva.sql  # Correo al club por cada reserva web
│   ├── migrations/20261231000000_pelota_pago_mitad.sql  # La pelota del pago de la mitad se suma al escanear
│   ├── migrations/20270101000000_clases.sql  # Clases de pádel: tarifas, paquetes y agenda
│   ├── migrations/20270102000000_eliminar_paquete.sql  # Eliminar clases pendientes desde el panel
│   ├── migrations/20270103000000_correos_clientes.sql  # Confirmación y recordatorios por correo al cliente
│   ├── migrations/20270105000000_diseno_correos.sql  # Diseño de los correos al cliente y al club (incluye 20270103)
│   ├── migrations/20270107000000_saldo_aviso_clase.sql  # Saldo pendiente en el aviso "Clase agendada" del club
│   ├── plantillas/  # HTML de los correos de Supabase Auth
│   └── functions/
│       ├── pixelpay-crear-pago/index.ts # Crea el cobro y devuelve el link
│       └── pixelpay-webhook/index.ts    # Verifica el aviso y confirma la reserva
├── assets/vendor/  # qrcode-generator y html5-qrcode y supabase-js (copias fijadas + licencias)
├── assets/correo/  # Logo, foto e íconos de los correos
├── assets/img/  # Logos y fotos reales del club
│   ├── logo-dinks.webp       # Logo completo (texto blanco, fondo transparente: solo sobre fondo oscuro; se usa en el footer azul)
│   ├── logo-icono.png        # Icono "D" (encabezado)
│   ├── favicon.png, apple-touch-icon.png  # Derivados del icono
│   ├── club-vista-aerea.jpg  # Hero y galería
│   └── club-ambiente.jpg     # Galería
└── CLAUDE.md    # Este archivo
```

Ramas: `main` (producción) y `claude/awesome-wozniak-mnfxbj` (trabajo).

**Dominio**: `https://dinksclubhouse.com` (archivo `CNAME`, GitHub Pages). Panel admin: `https://dinksclubhouse.com/#gestion-nzo96ixucwib`. Las redirecciones de Auth usan `window.location.origin`, así que el código no depende del dominio; el dominio solo se configura en Supabase (Site URL y Redirect URLs) y en las etiquetas `canonical`/`og:` de `index.html`.

**Historial reciente** (todos los commits del 2026-12-01, hechos desde la UI web de GitHub):
- Creación de `config.js`, `index.html`, `styles.css`, `app.js` (merge del PR #1 desde la rama `second`).
- `79c3b85` — cambio de la clave anon JWT antigua por la nueva clave publicable `sb_publishable_...`.
- `2d7b1f2` / `76e820a` — se eliminó una comprobación que trataba las credenciales reales como "placeholder" (lo que dejaba la app siempre en modo demo). Ahora `isSupabaseConfigured = Boolean(url && anonKey)`.

## 4. Estado de los módulos

### Terminados / funcionales
- **Hidratación de contenido desde `config.js`**.
- **Navegación**: menú móvil, ruta secreta del admin y botón de cuenta en el encabezado.
- **Disponibilidad pública** con estados en vivo y refresco cada 20 s.
- **Retención de 5 min + contador + estado del pago** (sondeo de `mi_reserva` cada 5 s). Recordatorio flotante cuando el modal está cerrado.
- **Cuenta de usuario**: registro con verificación, login por email/Google/Apple, recuperación de contraseña, perfil, eliminar cuenta.
- **Lealtad + QR** (perfil) y **escáner/canje** (admin).
- **CRUD admin de reservas/bloqueos**, ahora con etiquetas de estado (retenido, pagada, asistió) y hora de fin sugerida.
- **SQL + RLS + RPC** probados localmente: retención, carrera, expiración, pagos idempotentes, pagos tardíos con conflicto, canje atómico y permisos por rol.
- **Edge Functions**: pasan `deno check`; la verificación de firma del webhook se probó en local.

### Incompletos, pendientes o con riesgos
- **PixelPay activo desde 2026-12-22** (pago real de prueba confirmado por el dueño): el sandbox de Hosted Payment no existe en `hn.ficoposonline.com` (Endpoint del comercio) ni en `pixelpay.app`/`pixelpay.dev` ("El módulo de pago sandbox no existe"). Las pruebas automáticas usan un PixelPay simulado según `docs.pixelpay.com` (su sitio responde con un reto antibots de Cloudflare a algunas IP de servidores; si bloquea a Supabase, PixelPay debe permitirlo). Sin confirmar: zona horaria de `expired_at` (por eso `PIXELPAY_ZONA` es opcional). La anulación por API solo sirve el mismo día.
- **Las llaves de prueba de PixelPay son públicas**: por eso el modo de prueba solo confirma reservas de administradores, validado en SQL (`confirmar_pago_prueba`). No quitar esa validación.
- **Pasos manuales pendientes**: ejecutar la migración, registrar el admin, activar el registro y SMTP propio, configurar Google y Apple y desplegar las funciones (ver `SUPABASE_SETUP.md`). **El frontend nuevo falla al leer la disponibilidad si se publica antes de ejecutar la migración.**
- **Pagos tardíos**: si el pago llega después de vencer la retención y otro usuario tomó el horario, la reserva no se confirma y el pago queda como `conflicto_reembolsar`. El reembolso es manual.
- **Turnos sueltos al cierre**: como los turnos van seguidos desde la apertura, el final del día queda sin turno web (pádel 22:30–23:30 de lunes a sábado y 20:30–21:30 el domingo; pickleball 23:00–23:30 y 21:00–21:30). El admin puede reservarlos a mano.
- **Correos**: Supabase Auth envía por SMTP de Resend (`reservas@dinksclubhouse.com`). El trigger `reservas_avisar_club` avisa al club de cada reserva web confirmada con `pg_net` y la API de Resend; la clave y el destinatario están en Supabase Vault (`resend_api_key`, `correo_avisos`), nunca en el repo. Prueba: `select public.probar_aviso_reserva();`. Al cliente le llegan, además del recibo de PixelPay, la confirmación (triggers `reservas_avisar_cliente*`) y los recordatorios (`enviar_recordatorios()`, pg_cron cada hora, envía de 10:00 a 19:59 hora del club): el día anterior, y a 7 y 2 días del plazo de las clases por agendar. El diseño de todos está en `_plantilla_correo()` y `_correo_datos()` (migración `20270105000000_diseno_correos.sql`); las imágenes se cargan desde `assets/correo/` del sitio publicado, no borrarlas ni renombrarlas. Las plantillas de Supabase Auth están en `supabase/plantillas/` (se pegan a mano en el dashboard). La dirección, el mapa y el WhatsApp del correo están en `_correo_cliente()` y deben coincidir con `config.js`. Prueba: `select public.probar_correos_cliente();`.
- **Tiempo real**: disponibilidad y panel admin con Realtime Broadcast (canal público `disponibilidad`, requiere que Realtime permita canales públicos) y sondeo de respaldo cada 20 s. Pelotas del usuario con Realtime sobre `perfiles` (filtrado por RLS) y sondeo de respaldo cada 8 s.
- **Caché del navegador**: `index.html` y `app.js` cargan `app.js`, `styles.css` y `config.js` con `?v=AAAAMMDDx`. Cambia ese valor en cada publicación para que los usuarios reciban la versión nueva. `buscarVersionNueva()` compara ese valor con el publicado al abrir y al volver a la pestaña, y recarga una vez si cambió (no con un modal abierto, un campo en uso ni en el panel al volver).
- **Datos estructurados**: el JSON-LD de `index.html` repite horario, teléfono y dirección de `config.js`; cámbialos en los dos.
- **Galería corta**: solo 2 fotos reales; la vista aérea se repite en hero y galería.
- **Sin tooling**: no hay `package.json`, linter, tests automatizados ni CI/CD; no se ve configuración de despliegue.
- **Historial de git**: contiene la clave anon JWT antigua. Las claves anon/publicables son públicas por diseño, pero conviene rotarla si no se usa.

## 5. Cómo correr el proyecto localmente

No hay instalación de dependencias. Solo hace falta un servidor HTTP estático, porque `app.js` es un ES Module y los navegadores bloquean módulos cargados desde `file://`.

Requisitos: navegador moderno y conexión a internet (Supabase, Google Fonts, Google Maps). Login con Google/Apple y correos de verificación necesitan que `http://localhost:8080` esté en las Redirect URLs de Supabase.

Opción A — Python:

```bash
python3 -m http.server 8080
```

Opción B — Node:

```bash
npx serve .
```

Abrir `http://localhost:8080` (o el puerto que indique `serve`). Panel admin: `http://localhost:8080/#gestion-nzo96ixucwib`.

**Configurar Supabase**: seguir `SUPABASE_SETUP.md`. Resumen: crear el usuario admin en Authentication → Users, escribir su correo en la sección 12 de la migración, ejecutarla, configurar Auth y desplegar las Edge Functions. En `config.js`, dejar `SUPABASE_CONFIG.url` y `anonKey` vacíos (`""`) activa el modo demostración.

**Comprobación rápida de sintaxis** (no hay tests):

```bash
for f in app config; do node --input-type=module --check < $f.js; done
```

## Convenciones para futuros cambios
- Mantener nombres, textos y columnas en español, coherentes con el código existente.
- Datos del negocio van en `BUSINESS_CONFIG`, no hardcodeados en HTML/JS.
- Escapar con `escapeHtml()` todo dato de usuario antes de insertarlo vía `innerHTML`.
- La vista pública solo debe leer `disponibilidad_publica`, nunca `reservas` (privacidad de clientes).
- Toda acción sensible (pelotas, pagos, estado de reservas, rol admin) se valida en SQL (RLS o RPC `SECURITY DEFINER` con `set search_path = ''`) o en una Edge Function, nunca solo en el frontend.
- Cambios de esquema: nueva migración en `supabase/migrations/` (idempotente). Revocar `EXECUTE` de `public`/`anon` en cada función nueva y conceder solo a quien corresponda.
- Librerías de terceros: copiar una versión fijada en `assets/vendor/` en lugar de cargarlas desde un CDN sin versión.
