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
- [ ] Pulsa **Run**. En la pestaña de resultados verás uno de estos mensajes:
  - `Administrador registrado: tu@correo.com`: listo.
  - `No existe ningún usuario con el correo ...`: el correo no coincide con el del
    paso anterior. Corrígelo y vuelve a ejecutar.
  - `Administrador NO registrado: cambia el correo...`: olvidaste cambiar el correo.

  El archivo se puede volver a ejecutar sin perder datos. Para agregar otro
  administrador, repite con otro correo.
- [ ] Entra al panel en `https://TU-SITIO/#gestion-nzo96ixucwib` con ese correo y contraseña.
      La dirección está en `ADMIN_CONFIG.ruta` (`config.js`) y no hay ningún enlace
      visible hacia ella. Sin el registro de admin verás "Sin permisos de administrador".
- [ ] **Database → Extensions → `pg_cron`**: actívala y vuelve a ejecutar la sección 11
      del SQL. Libera retenciones vencidas cada minuto. Es opcional: la app ya ignora
      retenciones vencidas por su timestamp.
- [ ] Comprueba la tarifa y la retención en la tabla `ajustes`. Valores por defecto:
      L 1,200, 5 minutos, máximo 2 retenciones por usuario, 10 pelotas por premio y
      zona horaria `America/Tegucigalpa`.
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
  - **Site URL**: la URL pública del sitio, p. ej. `https://dinksclubhouse.hn`.
  - **Redirect URLs**: agrega la URL pública y `http://localhost:8080` para pruebas.
- [ ] **SMTP propio** (Authentication → Emails → SMTP Settings). El SMTP incluido en
      Supabase solo envía a correos del equipo del proyecto y tiene un límite muy
      bajo. Sin SMTP propio, los clientes no recibirán la verificación ni la
      recuperación. Sirven Resend, SendGrid, Amazon SES u otro similar.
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
supabase functions deploy ficohsa-webhook --no-verify-jwt
```

```bash
supabase functions deploy eliminar-cuenta --no-verify-jwt
```

Las dos verifican la identidad dentro del código: la firma HMAC en el webhook y el JWT
del usuario en `eliminar-cuenta`.

Secretos (Edge Functions → Secrets, o con la CLI). **Nunca** van en el repositorio:

```bash
supabase secrets set ALLOWED_ORIGINS="https://dinksclubhouse.hn,http://localhost:8080"
```

```bash
supabase secrets set FICOHSA_WEBHOOK_SECRET="secreto-compartido-con-ficohsa"
```

`SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` las inyecta Supabase automáticamente.

## 4. Ficohsa

- [ ] Pide a Ficohsa:
  1. El **link de pago** y si acepta parámetros (referencia y monto).
  2. Cómo notifica el pago (webhook) y **cómo lo firma**.
  3. Los **nombres de los campos** (referencia, id de transacción, estado, monto) y
     qué valor significa "aprobado".
  4. Que devuelva en la notificación la **referencia** que enviamos (el `codigo` UUID
     de la reserva).
- [ ] Dales la URL del webhook:
      `https://hivhuspjoewtlroandyp.supabase.co/functions/v1/ficohsa-webhook`
- [ ] Ajusta los secretos según su formato, sin tocar código:
      `FICOHSA_SIGNATURE_HEADER`, `FICOHSA_CAMPO_REFERENCIA`,
      `FICOHSA_CAMPO_TRANSACCION`, `FICOHSA_CAMPO_ESTADO`, `FICOHSA_CAMPO_MONTO` y
      `FICOHSA_ESTADOS_APROBADOS`. Si la firma no es HMAC-SHA256 en hex, hay que
      adaptar `hmacSha256Hex` en `supabase/functions/ficohsa-webhook/index.ts`.
- [ ] En `config.js`, reemplaza `FICOHSA_CONFIG.urlPago`. Mientras contenga
      `REEMPLAZAR`, el botón de pago aparece deshabilitado y se ofrece WhatsApp.
- [ ] Revisa a diario la tabla `pagos`. Los estados `conflicto_reembolsar` y
      `pago_duplicado_revisar` requieren acción manual (reembolso o reubicación).

## 5. Prueba final

- [ ] Crear una cuenta, verificar el correo e iniciar sesión.
- [ ] Apartar un horario y ver el contador. En otra ventana, sin sesión, el horario
      aparece "Retenido".
- [ ] Esperar 5 minutos: el horario vuelve a "Disponible".
- [ ] "Olvidé mi contraseña": llega el correo y permite crear una contraseña nueva.
- [ ] Entrar a `#gestion-nzo96ixucwib` con la cuenta admin y escanear el QR del perfil desde un
      teléfono. La cámara solo funciona con HTTPS.
- [ ] Simular un pago firmado contra el webhook. La reserva pasa a "Ocupado" y el
      usuario suma 1 pelota.
