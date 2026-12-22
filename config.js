// config.js
// Toda la configuración de Supabase y del negocio en un solo lugar.

export const SUPABASE_CONFIG = {
  // Reemplaza estos valores con los de tu proyecto en Supabase (Settings -> API)
  url: "https://hivhuspjoewtlroandyp.supabase.co",
  anonKey: "sb_publishable_BNJ2ike47bqc5cCeKXgHmw_XZNz2hGj"
};

// Pasarela de pago Ficohsa.
// Reemplaza `urlPago` por el link real cuando Ficohsa lo entregue. Mientras
// contenga "REEMPLAZAR", el botón de pago se muestra deshabilitado.
// Marcadores opcionales que la app sustituye antes de redirigir:
//   {referencia} -> código único de la reserva (UUID). Ficohsa debe devolverlo
//                   en el webhook para confirmar el pago.
//   {monto}      -> monto a cobrar (ej. 1200.00)
// Los secretos de Ficohsa NUNCA van aquí: solo en las variables de entorno de
// la Edge Function `ficohsa-webhook`.
export const FICOHSA_CONFIG = {
  urlPago: "https://REEMPLAZAR-LINK-DE-PAGO-FICOHSA?referencia={referencia}&monto={monto}"
};

// Dirección secreta del panel de administrador: https://dinksclubhouse.com/#gestion-nzo96ixucwib
// No hay ningún enlace visible hacia ella. Cámbiala por otra palabra difícil
// de adivinar si se filtra. La protección real sigue siendo el login y el rol
// `admins` verificado en Supabase: esta dirección solo evita que los visitantes
// encuentren el panel por casualidad.
export const ADMIN_CONFIG = {
  ruta: "gestion-nzo96ixucwib"
};

// Inicio de sesión social. Pon en `false` un proveedor que no esté activado en
// Supabase → Authentication → Providers para ocultar su botón.
export const AUTH_CONFIG = {
  google: true,
  apple: false,
  // ID de cliente de Google (público; el Client Secret va solo en Supabase).
  // Debe ser el mismo que está en Supabase → Authentication → Providers → Google.
  googleClientId:
    "437446868083-6gsn2lutcf6kdnpgc0ceibvgk3n0j2tc.apps.googleusercontent.com",
  // Direcciones registradas en Google como "Orígenes autorizados de JavaScript".
  // En cualquier otra (p. ej. localhost) se usa el acceso con redirección.
  googleOrigenes: ["https://dinksclubhouse.com", "https://www.dinksclubhouse.com"]
};

export const BUSINESS_CONFIG = {
  nombre: "Dinks Club House",
  eslogan: "Tu punto de encuentro para Pádel y Pickleball.",
  descripcion:
    "Disfruta de instalaciones modernas de primer nivel diseñadas para jugadores principiantes y competitivos. Ambiente deportivo, iluminación profesional y la mejor energía en cada partido.",

  // Canchas configuradas (deben coincidir con la tabla `canchas` en Supabase)
  canchas: {
    padel: 4,
    pickleball: 2
  },

  // Horario por día (0 = domingo … 6 = sábado), formato 24 horas "HH:MM".
  // Debe coincidir con la tabla `horarios` en Supabase.
  horario: {
    texto: "Lunes a sábado, 6:00 a. m. a 11:30 p. m. · Domingo, 10:00 a. m. a 9:30 p. m.",
    resumen: "6am - 11:30pm",
    porDia: {
      0: { apertura: "10:00", cierre: "21:30" },
      1: { apertura: "06:00", cierre: "23:30" },
      2: { apertura: "06:00", cierre: "23:30" },
      3: { apertura: "06:00", cierre: "23:30" },
      4: { apertura: "06:00", cierre: "23:30" },
      5: { apertura: "06:00", cierre: "23:30" },
      6: { apertura: "06:00", cierre: "23:30" }
    },
    // Zona horaria del club: define "hoy" y qué horarios ya pasaron.
    // Debe coincidir con `ajustes.zona_horaria` en Supabase.
    zonaHoraria: "America/Tegucigalpa"
  },

  // Precio y duración de cada turno por deporte. Deben coincidir con
  // `ajustes.precio_padel`, `precio_pickleball`, `duracion_padel_min` y
  // `duracion_pickleball_min` en Supabase (el cobro real lo fija el servidor).
  precio: {
    moneda: "L",
    padel: 1100,
    pickleball: 650
  },
  duracionMinutos: {
    padel: 90,
    pickleball: 60
  },

  // Programa de lealtad: 1 pelota por reserva pagada; 10 pelotas = 1 juego gratis
  // que el cliente usa al reservar. Debe coincidir con `ajustes.pelotas_por_premio`.
  lealtad: {
    pelotasPorPremio: 10
  },

  // Ubicación
  direccion: "Brisas de Altamira, conjunto a la gasolinera uno",
  mapaEmbedUrl:
    "https://www.google.com/maps?q=Brisas+de+Altamira&output=embed",
  mapaEnlace:
    "https://www.google.com/maps/search/?api=1&query=Brisas+de+Altamira",

  // Contacto y redes sociales
  whatsapp: {
    numeroMostrar: "+504 3201-7050",
    // Solo dígitos con código de país para enlaces wa.me
    numeroWa: "50432017050",
    mensajeInicial:
      "Hola Dinks Club House, quiero consultar información sobre sus canchas."
  },
  instagramUrl: "https://www.instagram.com/dinksclubhouse.hn/",
  instagramUsuario: "@dinksclubhouse.hn",

  // Fotos reales del club (archivos en assets/img/)
  imagenes: {
    hero: "./assets/img/club-vista-aerea.jpg",
    galeria: [
      {
        url: "./assets/img/club-vista-aerea.jpg",
        alt: "Vista aérea de la cancha de pádel y las canchas de pickleball"
      },
      {
        url: "./assets/img/club-ambiente.jpg",
        alt: "Zona social con césped, toldos y canchas al atardecer"
      }
    ]
  }
};
