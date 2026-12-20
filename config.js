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

// Dirección secreta del panel de administrador: https://TU-SITIO/#gestion-nzo96ixucwib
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
  apple: true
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

  // Horarios (formato 24 horas para la cuadrícula de disponibilidad)
  horario: {
    texto: "Lunes a domingo, 9:00 a. m. a 10:00 p. m.",
    horaApertura: 9,  // 09:00
    horaCierre: 22,   // 22:00 (último turno de 1 hora inicia a las 21:00)
    // Zona horaria del club: define "hoy" y qué horarios ya pasaron.
    // Debe coincidir con `ajustes.zona_horaria` en Supabase.
    zonaHoraria: "America/Tegucigalpa"
  },

  // Precios
  precio: {
    monto: 1200,
    moneda: "L",
    texto: "L 1,200 / hora"
  },

  // Programa de lealtad: 1 pelota por reserva pagada; 10 pelotas = 1 cancha gratis.
  // Debe coincidir con `ajustes.pelotas_por_premio` en Supabase.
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
