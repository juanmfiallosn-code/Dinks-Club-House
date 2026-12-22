# Configuración manual en Supabase — lista de verificación

Sigue los pasos **en este orden**. El paso 1 debe completarse antes de publicar el
nuevo frontend: la web nueva lee columnas que solo existen después de la migración.

Proyecto: `https://hivhuspjoewtlroandyp.supabase.co`

## 0. Acceso al proyecto

Necesitas entrar al dashboard de Supabase (https://supabase.com/dashboard) con la
cuenta que creó el proyecto `hivhuspjoewtlroandyp`. Si la creó otra persona, pídele
que te invite: **Organization → Team → Invite**, con rol *Owner* o *Administrator*.
Sin ese acceso no se puede hacer ninguno de los pasos siguientes.

## 1. Base de datos

- [ ] **Crea tu usuario administrador** (si aún no existe):
      **Authentication → Users → Add user → Create new user**. Escribe tu correo y una
      contraseña segura, y marca **Auto Confirm User**.
- [ ] **SQL Editor → New query**: pega todo
      `supabase/migrations/20261220000000_reservas_pagos_lealtad.sql`.
- [ ] **Antes de pulsar Run**, baja hasta la sección **12. REGISTRAR ADMINISTRADOR**
      (al final) y cambia `TU_CORREO_ADMIN@ejemplo.com` por tu correo. Deja las
      comillas simples.
- [ ] Pulsa **Run**. Abajo aparece una tabla con todas las cuentas y la columna
      `es_admin`. Tu correo debe salir con `es_admin = true`. Si sale `false` o no
      aparece, el correo de la sección 12 no coincide con el de la cuenta: corrígelo
      y vuelve a ejecutar.

  El archivo se puede volver a ejecutar sin perder datos. Para agregar otro
  administrador, repite con otro correo.
- [ ] Entra al panel en `https://dinksclubhouse.com/#gestion-nzo96ixucwib` con ese correo y contraseña.
      La dirección está en `ADMIN_CONFIG.ruta` (`config.js`) y no hay ningún enlace
      visible hacia ella. Sin el registro de admin verás "Sin permisos de administrador".
- [ ] **Eliminar cuenta**: en otra query, pega y ejecuta
      `supabase/migrations/20261221000000_eliminar_cuenta_rpc.sql`. Debe mostrar
      `Función eliminar_mi_cuenta lista`.
- [ ] **Pelotas en vivo**: en otra query, pega y ejecuta
      `supabase/migrations/20261222000000_realtime_perfiles.sql`. Debe mostrar
      `Realtime activo para perfiles`. Sin este paso, el saldo igual se actualiza,
      pero cada 8 segundos y no al instante.
- [ ] **Precios, horarios y juego gratis**: en otra query, pega y ejecuta
      `supabase/migrations/20261223000000_precios_horarios_juego_gratis.sql`. Debe
      mostrar `Precios, horarios y juego gratis listos`. **Ejecútala antes de publicar
      el sitio nuevo**: sin ella, el servidor rechaza los turnos de pádel de 1 h 30 min.
- [ ] **Escaneo y tiempo real**: en otra query, pega y ejecuta
      `supabase/migrations/20261224000000_escaneo_y_tiempo_real.sql`. Debe mostrar
      `Escaneo con pelota automática y tiempo real listos`. Ejecútala antes de publicar
      el sitio nuevo: sin ella, el escáner del admin falla.
      En **Realtime → Settings**, deja permitido el acceso a canales públicos (no
      actives "solo canales privados"); si no, la disponibilidad se actualiza cada 20 s.
- [ ] **Database → Extensions → `pg_cron`**: actívala y vuelve a ejecutar la sección 11
      del SQL. Libera retenciones vencidas cada minuto. Es opcional: la app ya ignora
      retenciones vencidas por su timestamp.
- [ ] Comprueba precios y duración en la tabla `ajustes`: pádel L 1,100 por 90 min
      (`precio_padel`, `duracion_padel_min`), pickleball L 650 por 60 min
      (`precio_pickleball`, `duracion_pickleball_min`), 5 minutos de retención, máximo 2
      retenciones por usuario, 10 pelotas por premio y zona horaria `America/Tegucigalpa`.
      El horario por día está en la tabla `horarios` (0 = domingo … 6 = sábado).
      Si cambias algo, cámbialo también en `BUSINESS_CONFIG` de `config.js`.
- [ ] El **Security Advisor** marcará `disponibilidad_publica` como "Security Definer
      View". Es intencional: la vista solo expone cancha, fecha, horas y estado, sin
      datos personales.

## 2. Autenticación

- [ ] **Authentication → Sign In / Providers → Email**:
  - Activa **Allow new users to sign up**. Hazlo después del paso 1: antes de la
    migración, cualquier cuenta nueva podía entrar al panel admin.
  - Activa **Confirm email** (verificación obligatoria).
  - Contraseña: longitud mínima **8** y requisito de **letras y números**.
  - Si tu plan lo permite, activa **Leaked password protection**.
- [ ] **Authentication → URL Configuration**:
  - **Site URL**: `https://dinksclubhouse.com`.
  - **Redirect URLs**: `https://dinksclubhouse.com/**`, `https://www.dinksclubhouse.com/**`
    y `http://localhost:8080/**` para pruebas. Borra las direcciones viejas del sitio.
- [ ] **SMTP propio** (Authentication → Emails → SMTP Settings). El SMTP incluido en
      Supabase solo envía a correos del equipo del proyecto y tiene un límite muy
      bajo. Sin SMTP propio, los clientes no recibirán la verificación ni la
      recuperación. Sirven Resend, SendGrid, Amazon SES u otro similar: verifica el
      dominio `dinksclubhouse.com` en el servicio (registros DNS que te indique) y usa
      un remitente como `reservas@dinksclubhouse.com`.
- [ ] **Plantillas de correo** (Authentication → Emails → Templates), en español:
  - *Confirm signup* — asunto: `Confirma tu cuenta en Dinks Club House`.
    Cuerpo: `Hola, confirma tu correo para empezar a reservar: <a href="{{ .ConfirmationURL }}">Confirmar mi cuenta</a>`
  - *Reset password* — asunto: `Restablece tu contraseña`.
    Cuerpo: `Para crear una contraseña nueva, abre este enlace: <a href="{{ .ConfirmationURL }}">Restablecer contraseña</a>. Si no lo pediste, ignora este correo.`
- [ ] **Rate limits** (Authentication → Rate Limits): revisa los límites de correos y
      de inicios de sesión.

### Google

- [ ] En Google Cloud Console → APIs & Services → Credentials, crea un
      **OAuth client ID** de tipo *Web application*.
- [ ] **Authorized redirect URI**: `https://hivhuspjoewtlroandyp.supabase.co/auth/v1/callback`
- [ ] **Authorized JavaScript origins**: `https://dinksclubhouse.com` y
      `https://www.dinksclubhouse.com`. Sin esto, el botón de Google del sitio falla.
- [ ] Para que Google muestre "Dinks Club House": verifica el dominio en Google Search
      Console y, en Google Auth Platform → Branding, pon la página principal, la política
      `https://dinksclubhouse.com/privacidad.html` y envía la marca a verificación.
- [ ] En Supabase → Authentication → Providers → **Google**: pega *Client ID* y
      *Client Secret* y actívalo.

### Apple

- [ ] En Apple Developer, crea un **Services ID** con *Sign in with Apple*. Return URL:
      `https://hivhuspjoewtlroandyp.supabase.co/auth/v1/callback`
- [ ] Crea una **Key** con *Sign in with Apple* y descarga el archivo `.p8`.
- [ ] En Supabase → Providers → **Apple**: Services ID, Team ID, Key ID y el secreto
      generado con la `.p8`. Apple obliga a renovar ese secreto **cada 6 meses**:
      anótalo en el calendario.
- [ ] Si un proveedor no está listo, pon `google: false` o `apple: false` en
      `AUTH_CONFIG` (`config.js`) para ocultar su botón.

## 3. Edge Functions

Con la [Supabase CLI](https://supabase.com/docs/guides/cli), desde la raíz del repo:

```bash
supabase login
```

```bash
supabase link --project-ref hivhuspjoewtlroandyp
```

```bash
supabase functions deploy pixelpay-crear-pago pixelpay-webhook
```

Desde el dashboard: Edge Functions → Deploy a new function → Via Editor, con esos
nombres exactos y el código de `supabase/functions/<nombre>/index.ts`. Después, en
los detalles de **cada una**, apaga **Verify JWT**: las funciones validan por su cuenta
y PixelPay no envía un JWT de Supabase.

`SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` las inyecta Supabase automáticamente.

## 4. PixelPay (Ficohsa)

**Modo de prueba** (sin cobros, solo administradores). Al 2026-12-22 PixelPay no lo tiene
activo para este comercio ("El módulo de pago sandbox no existe"):

- [ ] Ejecuta `supabase/migrations/20261225000000_pagos_pixelpay.sql`.
- [ ] Despliega las dos funciones (sección 3).
- [ ] Con tu cuenta de administrador, aparta un horario y toca "Pagar (modo de prueba)".

**Producción**:

- [ ] En PixelPay → Preferencias → Opciones del API, copia Endpoint, Key ID y Secret Key.
- [ ] En Supabase → Edge Functions → Secrets, crea:
      `PIXELPAY_ENDPOINT` (`https://hn.ficoposonline.com`), `PIXELPAY_KEY_ID`, `PIXELPAY_SECRET_KEY` y,
      al final, `PIXELPAY_MODO` = `produccion`. La Secret Key **nunca** va en el repositorio.
- [ ] Con `PAGO_CONFIG.modo` en `"piloto"`, haz un cobro real pequeño con la cuenta admin y
      anúlalo el mismo día desde PixelPay.
- [ ] Cuando funcione, cambia `PAGO_CONFIG.modo` a `"activo"` en `config.js`.
- [ ] Revisa a diario la tabla `pagos` y compárala con el panel de PixelPay. Los estados
      `conflicto_reembolsar`, `pago_duplicado_revisar` y `monto_insuficiente` requieren
      acción manual. Un pago que no se pudo verificar solo queda en los logs de
      `pixelpay-webhook`.

Si el pago no abre, un administrador ve el motivo en la ventana de pago. También está en Edge Functions → `pixelpay-crear-pago` → Logs.

## 5. Prueba final

- [ ] Crear una cuenta, verificar el correo e iniciar sesión.
- [ ] Apartar un horario y ver el contador. En otra ventana, sin sesión, el horario
      aparece "Retenido".
- [ ] Esperar 5 minutos: el horario vuelve a "Disponible".
- [ ] Con 10 pelotas o más, apartar un horario y tocar "Usar mi juego gratis": la
      reserva queda confirmada y se restan 10 pelotas.
- [ ] "Olvidé mi contraseña": llega el correo y permite crear una contraseña nueva.
- [ ] Entrar a `#gestion-nzo96ixucwib` con la cuenta admin y escanear el QR del perfil desde un
      teléfono. La cámara solo funciona con HTTPS.
- [ ] Pagar en modo de prueba con la cuenta admin. La reserva pasa a "Ocupado" y el
      usuario suma 1 pelota.
