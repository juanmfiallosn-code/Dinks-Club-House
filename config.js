// config.js
// Toda la configuración de Supabase y del negocio en un solo lugar.

export const SUPABASE_CONFIG = {
  // Reemplaza estos valores con los de tu proyecto en Supabase (Settings -> API)
  url: "https://hivhuspjoewtlroandyp.supabase.co",
  anonKey: "sb_publishable_BNJ2ike47bqc5cCeKXgHmw_XZNz2hGj"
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
    horaCierre: 22    // 22:00 (último turno de 1 hora inicia a las 21:00)
  },

  // Precios
  precio: {
    monto: 1200,
    moneda: "L",
    texto: "L 1,200 / hora"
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
