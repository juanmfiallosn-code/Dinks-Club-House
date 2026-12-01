// config.js
// Toda la configuración de Supabase y del negocio en un solo lugar.

export const SUPABASE_CONFIG = {
  // Reemplaza estos valores con los de tu proyecto en Supabase (Settings -> API)
  url: "https://hivhuspjoewtlroandyp.supabase.co",
  anonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhpdmh1c3Bqb2V3dGxyb2FuZHlwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxMzMzNjUsImV4cCI6MjExMTcwOTM2NX0.yKJPF5BamPbkCbDuUbufjfcOop6kQ8K0lfSTGkehzao"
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

  // Imágenes temporales de ejemplo (reemplázalas con tus fotos reales)
  imagenes: {
    hero: "https://images.unsplash.com/photo-1554068865-24cecd4e34b8?auto=format&fit=crop&w=1200&q=80",
    galeria: [
      {
        url: "https://images.unsplash.com/photo-1622279457486-62dcc4a431d6?auto=format&fit=crop&w=900&q=80",
        alt: "Canchas de pádel con iluminación"
      },
      {
        url: "https://images.unsplash.com/photo-1595435934249-5df7ed86e1c0?auto=format&fit=crop&w=900&q=80",
        alt: "Partido de raqueta en cancha exterior"
      },
      {
        url: "https://images.unsplash.com/photo-1587280501635-68a0e82cd5ff?auto=format&fit=crop&w=900&q=80",
        alt: "Equipamiento deportivo en cancha"
      },
      {
        url: "https://images.unsplash.com/photo-1626224583764-f87db24ac4ea?auto=format&fit=crop&w=900&q=80",
        alt: "Zona de juegos y entrenamiento"
      }
    ]
  }
};
