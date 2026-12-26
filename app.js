// app.js
import { createClient } from "./assets/vendor/supabase-js-2.121.0.js";
import {
  SUPABASE_CONFIG,
  BUSINESS_CONFIG,
  PAGO_CONFIG,
  AUTH_CONFIG,
  ADMIN_CONFIG
} from "./config.js?v=20270104c";

// Si otra página muestra este sitio dentro de un marco, podría engañar al usuario
// para que toque botones sin saberlo. GitHub Pages no permite enviar el
// encabezado que lo impide (frame-ancestors), así que el sitio no arranca ahí.
if (window.top !== window.self) {
  const enlace = document.createElement("a");
  enlace.href = "https://dinksclubhouse.com/";
  enlace.target = "_blank";
  enlace.rel = "noopener";
  enlace.textContent = "Abrir Dinks Club House";
  document.body.replaceChildren(enlace);
  throw new Error("El sitio no se puede mostrar dentro de otra página.");
}

// ======================================================
// INICIALIZACIÓN DE SUPABASE
// ======================================================

// Se lee antes de crear el cliente: Supabase limpia el hash al procesar el
// enlace de verificación / recuperación que llega por correo.
const URL_INICIAL = new URLSearchParams(
  window.location.hash.slice(1) || window.location.search.slice(1)
);

const isSupabaseConfigured = Boolean(SUPABASE_CONFIG.url && SUPABASE_CONFIG.anonKey);

const supabase = isSupabaseConfigured
  ? createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    })
  : null;

// URL a la que vuelven los correos de Supabase y el login con Google/Apple.
const REDIRECT_URL = window.location.origin + window.location.pathname;

const ACTIVE_STATES = ["retenido", "confirmado"];
const QR_PREFIX = "DINKS:";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)");

// ======================================================
// UTILIDADES
// ======================================================
const CLUB_TZ = BUSINESS_CONFIG.horario.zonaHoraria || "America/Tegucigalpa";

// Fecha y hora actuales en la zona horaria del club (no la del navegador).
function clubNow() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: CLUB_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date());
  const get = (type) => parts.find((p) => p.type === type).value;
  const hour = Number(get("hour"));
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    hour,
    minutes: hour * 60 + Number(get("minute"))
  };
}

function getTodayISO() {
  return clubNow().date;
}

// Minutos desde la medianoche a "HH:MM"
function minutesToTime(totalMin) {
  return `${String(Math.floor(totalMin / 60)).padStart(2, "0")}:${String(totalMin % 60).padStart(2, "0")}`;
}

// Horario del club para una fecha ISO (0 = domingo … 6 = sábado)
function scheduleFor(isoDate) {
  const dow = new Date(`${isoDate}T12:00:00Z`).getUTCDay();
  const dia = BUSINESS_CONFIG.horario.porDia[dow];
  return { apertura: timeToMinutes(dia.apertura), cierre: timeToMinutes(dia.cierre) };
}

// Apertura más temprana y cierre más tarde de la semana (formulario admin)
function weeklyRange() {
  const dias = Object.values(BUSINESS_CONFIG.horario.porDia);
  return {
    apertura: Math.min(...dias.map((d) => timeToMinutes(d.apertura))),
    cierre: Math.max(...dias.map((d) => timeToMinutes(d.cierre)))
  };
}

function durationFor(tipo) {
  return BUSINESS_CONFIG.duracionMinutos[tipo === "pickleball" ? "pickleball" : "padel"];
}

function priceFor(tipo) {
  return BUSINESS_CONFIG.precio[tipo === "pickleball" ? "pickleball" : "padel"];
}

function formatDuration(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

// Turnos web de una cancha: empiezan en la apertura y van seguidos.
// Debe coincidir con la validación de `crear_retencion` en el servidor.
function slotsFor(tipo, isoDate) {
  const { apertura, cierre } = scheduleFor(isoDate);
  const dur = durationFor(tipo);
  const starts = [];
  for (let t = apertura; t + dur <= cierre; t += dur) starts.push(t);
  return starts;
}

function normalizeTime(timeStr) {
  // Convierte "09:00:00" a "09:00"
  return String(timeStr || "").slice(0, 5);
}

function timeToMinutes(timeStr) {
  const [h, m] = normalizeTime(timeStr).split(":").map(Number);
  return h * 60 + m;
}

function formatDateReadable(isoDate) {
  const [y, m, d] = isoDate.split("-");
  return `${d}/${m}/${y}`;
}

function formatPrecioCorto(amount) {
  return `${BUSINESS_CONFIG.precio.moneda} ${Number(amount).toLocaleString("es-HN")}`;
}

function formatMoney(amount) {
  return `${BUSINESS_CONFIG.precio.moneda} ${Number(amount).toLocaleString("es-HN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  })}`;
}

function getSportLabel(tipo) {
  return tipo === "pickleball" ? "pickleball" : "pádel";
}

function getSportTitle(tipo) {
  return tipo === "pickleball" ? "Pickleball" : "Pádel";
}

// Nombre propio y característica de una cancha (config.js), si los tiene.
function courtDetails(court) {
  return BUSINESS_CONFIG.detallesCanchas?.[`${court?.tipo}-${court?.numero}`] || {};
}

function courtLabel(court) {
  if (!court) return "Cancha";
  const { nombre } = courtDetails(court);
  return `Cancha ${court.numero}${nombre ? ` ${nombre}` : ""} · ${getSportTitle(court.tipo)}`;
}

function buildWhatsAppUrl(message) {
  return `https://wa.me/${BUSINESS_CONFIG.whatsapp.numeroWa}?text=${encodeURIComponent(
    message
  )}`;
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text ?? "";
  return div.innerHTML;
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;
}

function passwordProblem(password) {
  if (password.length < 8) return "La contraseña debe tener al menos 8 caracteres.";
  if (password.length > 72) return "La contraseña no puede superar 72 caracteres.";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return "La contraseña debe combinar letras y números.";
  }
  return null;
}

// Carga un script local (librerías en assets/vendor) una sola vez y bajo demanda.
const scriptCache = new Map();
function loadScript(src) {
  if (!scriptCache.has(src)) {
    scriptCache.set(
      src,
      new Promise((resolve, reject) => {
        const el = document.createElement("script");
        el.src = src;
        el.async = true;
        el.onload = resolve;
        el.onerror = () => {
          scriptCache.delete(src);
          reject(new Error(`No se pudo cargar ${src}`));
        };
        document.head.appendChild(el);
      })
    );
  }
  return scriptCache.get(src);
}

// Traduce los códigos de error de las RPC a mensajes para el usuario.
const ERROR_MESSAGES = {
  AUTH_REQUERIDA: "Inicia sesión para continuar.",
  EMAIL_NO_VERIFICADO: "Verifica tu correo antes de reservar. Revisa tu bandeja de entrada y el correo no deseado.",
  CANCHA_INVALIDA: "Esa cancha no está disponible.",
  HORARIO_FUERA_DE_SERVICIO: "Ese horario está fuera del horario del club.",
  HORARIO_PASADO: "Ese horario ya pasó. Elige otro.",
  FECHA_MUY_LEJANA: "Todavía no se puede reservar con tanta anticipación.",
  CLUB_CERRADO: "El club está cerrado en ese horario. Elige otro.",
  CIERRE_INVALIDO: "Revisa las fechas, las horas y las canchas del cierre.",
  DEMASIADOS_APARTADOS:
    "Apartaste muchos horarios sin pagarlos. Espera un rato o escríbenos por WhatsApp.",
  LIMITE_RETENCIONES: "Ya tienes horarios apartados. Págalos o libéralos antes de apartar otro.",
  HORARIO_NO_DISPONIBLE: "Alguien acaba de apartar ese horario. Elige otro.",
  CLASE_INVALIDA: "No se pudo reservar esa clase. Recarga la página e intenta de nuevo.",
  CLASE_FUERA_DE_PLAZO: "Esa fecha pasa el plazo de 30 días para tomar tus clases.",
  CLASES_COMPLETAS: "Ya agendaste todas las clases de este paquete.",
  CLASE_CON_SALDO:
    "Esta clase guarda el saldo pendiente del paquete. Cobra el saldo antes de eliminarla, o edítala para cambiar la fecha.",
  NO_AUTORIZADO: "Tu cuenta no tiene permisos para esta acción.",
  QR_INVALIDO: "Código QR no reconocido.",
  SALDO_INSUFICIENTE: "El cliente no tiene pelotas suficientes para canjear.",
  PELOTAS_INSUFICIENTES: "Todavía no tienes pelotas suficientes para un juego gratis.",
  RETENCION_VENCIDA: "El tiempo para confirmar este horario se agotó. Apártalo de nuevo.",
  RESERVA_INVALIDA: "La reserva no es válida para esta acción.",
  USUARIO_INVALIDO: "Usuario no encontrado.",
  PAGO_NO_DISPONIBLE: "El pago en línea aún no está activo. Finaliza tu reserva por WhatsApp.",
  PAGO_OPCION_DISTINTA:
    "Ya elegiste otra forma de pago para este horario. Para cambiarla, libéralo y apártalo de nuevo.",
  PASARELA_ERROR: "No se pudo abrir el pago. Intenta de nuevo o escríbenos por WhatsApp."
};

function errorMessage(error, fallback = "Ocurrió un error. Intenta de nuevo.") {
  const text = `${error?.message || ""} ${error?.code || ""}`;
  const code = Object.keys(ERROR_MESSAGES).find((key) => text.includes(key));
  if (code) return ERROR_MESSAGES[code];
  if (error?.status === 429 || /rate limit/i.test(text)) {
    return "Demasiados intentos. Espera un momento y vuelve a intentar.";
  }
  return fallback;
}

// ======================================================
// AVISOS (TOASTS) Y MODALES
// ======================================================
function toast(message, type = "info") {
  const region = document.getElementById("toast-region");
  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.setAttribute("role", type === "error" ? "alert" : "status");
  el.textContent = message;
  region.appendChild(el);
  setTimeout(() => {
    el.classList.add("toast-leave");
    el.addEventListener("animationend", () => el.remove(), { once: true });
    if (REDUCED_MOTION.matches) el.remove();
  }, 4500);
}

function openDialog(dialog) {
  dialog.classList.remove("closing");
  if (!dialog.open) dialog.showModal();
}

function closeDialog(dialog) {
  if (!dialog.open || dialog.classList.contains("closing")) return;
  if (REDUCED_MOTION.matches) {
    dialog.close();
    return;
  }
  dialog.classList.add("closing");
  dialog.addEventListener(
    "animationend",
    () => {
      // Si se volvió a abrir mientras se cerraba, no se cierra.
      if (!dialog.classList.contains("closing")) return;
      dialog.classList.remove("closing");
      dialog.close();
    },
    { once: true }
  );
}

function setupDialogs() {
  document.querySelectorAll("dialog.modal").forEach((dialog) => {
    // Esc: cierre animado
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      closeDialog(dialog);
    });
    // Clic fuera del contenido
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) closeDialog(dialog);
    });
    dialog.querySelectorAll("[data-close]").forEach((btn) => {
      btn.addEventListener("click", () => closeDialog(dialog));
    });
  });
}

function showMessage(el, text, isSuccess = false) {
  el.textContent = text;
  el.classList.remove("hidden", "success");
  if (isSuccess) el.classList.add("success");
}

function hideMessage(el) {
  el.textContent = "";
  el.classList.add("hidden");
  el.classList.remove("success");
}

function setBusy(button, busy) {
  button.disabled = busy;
  button.classList.toggle("is-busy", busy);
  button.setAttribute("aria-busy", String(busy));
}

// ======================================================
// ESTADO GLOBAL DE LA APP
// ======================================================
let courtsCache = [];
let selectedSport = "padel";
let currentAdminBookings = [];
let currentSession = null;
let pendingSlot = null; // horario que el usuario tocó antes de iniciar sesión
let slotSinDatos = null; // horario que espera el nombre y teléfono del cliente
let holdState = null; // retención activa del usuario
let gridKey = "";
let deporteVisible = null; // deporte que muestra la cuadrícula ahora
let availabilityRequest = 0;
let currentClient = null; // cliente escaneado en el panel admin

// ======================================================
// POBLADO INICIAL DEL SITIO CON BUSINESS_CONFIG
// ======================================================
function hydrateBusinessInfo() {
  document.querySelectorAll('[data-bind="nombre"]').forEach((el) => {
    el.textContent = BUSINESS_CONFIG.nombre;
  });

  document.querySelectorAll('[data-bind="eslogan"]').forEach((el) => {
    el.textContent = BUSINESS_CONFIG.eslogan;
  });

  document.querySelectorAll('[data-bind="descripcion"]').forEach((el) => {
    el.textContent = BUSINESS_CONFIG.descripcion;
  });

  document.querySelectorAll('[data-bind="direccion"]').forEach((el) => {
    el.textContent = BUSINESS_CONFIG.direccion;
  });

  document.getElementById("stat-padel").textContent = BUSINESS_CONFIG.canchas.padel;
  document.getElementById("stat-pickleball").textContent =
    BUSINESS_CONFIG.canchas.pickleball;
  document.getElementById("stat-precio").textContent = `Desde ${formatPrecioCorto(
    Math.min(priceFor("padel"), priceFor("pickleball"))
  )}`;
  document.getElementById("info-precio").textContent = `Pádel ${formatPrecioCorto(
    priceFor("padel")
  )} por ${formatDuration(durationFor("padel"))}. Pickleball ${formatPrecioCorto(
    priceFor("pickleball")
  )} por ${formatDuration(durationFor("pickleball"))}.`;
  document.getElementById("stat-horario").textContent = BUSINESS_CONFIG.horario.resumen;

  document.getElementById("info-horario").textContent = BUSINESS_CONFIG.horario.texto;
  document.getElementById("footer-horario").textContent = BUSINESS_CONFIG.horario.texto;

  document.getElementById("hero-img").src = BUSINESS_CONFIG.imagenes.hero;
  document.getElementById("map-iframe").src = BUSINESS_CONFIG.mapaEmbedUrl;
  document.getElementById("map-link").href = BUSINESS_CONFIG.mapaEnlace;

  const waUrl = buildWhatsAppUrl(BUSINESS_CONFIG.whatsapp.mensajeInicial);
  document.getElementById("floating-whatsapp").href = waUrl;
  document.getElementById("contact-wa-btn").href = waUrl;
  document.getElementById("contact-wa-number").textContent =
    BUSINESS_CONFIG.whatsapp.numeroMostrar;

  const footerWa = document.getElementById("footer-wa");
  footerWa.href = waUrl;
  footerWa.textContent = BUSINESS_CONFIG.whatsapp.numeroMostrar;

  document.getElementById("contact-ig-btn").href = BUSINESS_CONFIG.instagramUrl;
  document.getElementById("contact-ig-handle").textContent =
    BUSINESS_CONFIG.instagramUsuario;

  const footerIg = document.getElementById("footer-ig");
  footerIg.href = BUSINESS_CONFIG.instagramUrl;
  footerIg.textContent = BUSINESS_CONFIG.instagramUsuario;

  document.getElementById("current-year").textContent = new Date().getFullYear();

  // Galería
  const galleryGrid = document.getElementById("gallery-grid");
  galleryGrid.innerHTML = BUSINESS_CONFIG.imagenes.galeria
    .map(
      (img) => `
      <figure class="gallery-item">
        <img src="${escapeHtml(img.url)}" alt="${escapeHtml(img.alt)}" loading="lazy" />
      </figure>
    `
    )
    .join("");

  // Botones de login social según configuración
  document.querySelectorAll("[data-oauth]").forEach((btn) => {
    if (!AUTH_CONFIG[btn.dataset.oauth]) btn.classList.add("hidden");
  });
  document.getElementById("loyalty-goal").textContent = BUSINESS_CONFIG.lealtad.pelotasPorPremio;
}

// ======================================================
// NAVEGACIÓN MÓVIL Y RUTAS HASH (panel admin en ruta secreta)
// ======================================================
function setupNavigation() {
  const menuToggle = document.getElementById("menu-toggle");
  const mainNav = document.getElementById("main-nav");

  menuToggle.addEventListener("click", () => {
    const isOpen = mainNav.classList.toggle("open");
    menuToggle.setAttribute("aria-expanded", String(isOpen));
  });

  mainNav.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", () => {
      mainNav.classList.remove("open");
      menuToggle.setAttribute("aria-expanded", "false");
    });
  });

  window.addEventListener("hashchange", handleRoute);
  handleRoute();
}

function isAdminRoute() {
  const ruta = String(ADMIN_CONFIG.ruta || "").trim();
  return ruta.length >= 8 && window.location.hash === `#${ruta}`;
}

function handleRoute() {
  const publicView = document.getElementById("public-view");
  const adminView = document.getElementById("admin-view");
  const waFloat = document.getElementById("floating-whatsapp");

  if (isAdminRoute()) {
    publicView.classList.add("hidden");
    adminView.classList.remove("hidden");
    waFloat.classList.add("hidden");
    window.scrollTo(0, 0);
    syncAdminSession();
  } else {
    stopScanner();
    adminView.classList.add("hidden");
    publicView.classList.remove("hidden");
    waFloat.classList.remove("hidden");
  }
}

// ======================================================
// CARGA DE CANCHAS DESDE SUPABASE (O RESPALDO LOCAL)
// ======================================================
function buildFallbackCourts() {
  const list = [];
  let id = 1;
  for (let i = 1; i <= BUSINESS_CONFIG.canchas.padel; i++) {
    list.push({ id: id++, numero: i, tipo: "padel", activa: true });
  }
  for (let i = 1; i <= BUSINESS_CONFIG.canchas.pickleball; i++) {
    list.push({ id: id++, numero: i, tipo: "pickleball", activa: true });
  }
  return list;
}

async function fetchCourts() {
  if (!supabase) {
    courtsCache = buildFallbackCourts();
    return courtsCache;
  }

  const { data, error } = await supabase
    .from("canchas")
    .select("id, numero, tipo, activa")
    .eq("activa", true)
    .order("tipo", { ascending: true })
    .order("numero", { ascending: true });

  if (error || !data) {
    console.error("Error cargando canchas:", error);
    courtsCache = buildFallbackCourts();
    return courtsCache;
  }

  courtsCache = data;
  return courtsCache;
}

// ======================================================
// CONSULTA DE DISPONIBILIDAD (VISITANTES)
// ======================================================
function selectedDate() {
  return document.getElementById("visitor-date").value || getTodayISO();
}

async function loadPublicAvailability() {
  selectorCompra?.cargar();
  const statusEl = document.getElementById("availability-status");
  const gridEl = document.getElementById("availability-grid");
  const fecha = selectedDate();
  const requestId = ++availabilityRequest;

  if (courtsCache.length === 0) {
    await fetchCourts();
  }

  if (!gridEl.children.length) {
    gridEl.innerHTML = `<div class="card">Cargando disponibilidad...</div>`;
  }

  let occupiedSlots = [];
  let cierres = [];

  if (!supabase) {
    statusEl.textContent =
      "Modo demostración: configura Supabase en config.js para consultar reservas reales.";
    statusEl.classList.remove("hidden");
  } else {
    // SOLO consulta la vista pública sin datos personales de clientes
    const [{ data, error }, respuestaCierres] = await Promise.all([
      supabase
        .from("disponibilidad_publica")
        .select("cancha_id, fecha, hora_inicio, hora_fin, estado, reservado_hasta")
        .eq("fecha", fecha),
      supabase
        .from("cierres")
        .select("id, hora_inicio, hora_fin, canchas, motivo")
        .lte("fecha_inicio", fecha)
        .gte("fecha_fin", fecha)
        .order("hora_inicio", { ascending: true, nullsFirst: true })
    ]);

    if (requestId !== availabilityRequest) return; // llegó una respuesta más nueva
    // Si falla (o falta la migración) se sigue sin cierres: el servidor los exige.
    cierres = Array.isArray(respuestaCierres.data) ? respuestaCierres.data : [];

    if (error) {
      console.error("Error consultando disponibilidad:", error);
      statusEl.textContent =
        "No se pudo conectar con la base de datos en este momento. Intenta nuevamente.";
      statusEl.classList.remove("hidden");
    } else {
      statusEl.classList.add("hidden");
      occupiedSlots = data || [];
      scheduleHoldExpiryRefresh(occupiedSlots);
    }
  }

  const cambiaDeporte = deporteVisible !== null && deporteVisible !== selectedSport;
  const animar = cambiaDeporte && !REDUCED_MOTION.matches;
  const lado = selectedSport === "pickleball" ? 1 : -1; // hacia el lado de su botón
  if (animar) {
    // Sale lo anterior cuando ya llegaron los datos: nunca queda vacío esperando.
    await gridEl
      .animate({ opacity: 0, transform: `translateX(${-24 * lado}px)` }, {
        duration: 160,
        easing: "ease-in",
        fill: "forwards"
      })
      .finished.catch(() => {});
    if (requestId !== availabilityRequest) return; // tocó otro deporte mientras salía
  }

  renderClosureBanner(cierres);
  renderAvailabilityGrid(fecha, occupiedSlots, cierres);
  deporteVisible = selectedSport;
  gridEl.getAnimations().forEach((a) => a.cancel());
  if (animar) {
    [...gridEl.children].forEach((cancha, i) =>
      cancha.animate(
        { opacity: [0, 1], transform: [`translateX(${40 * lado}px)`, "none"] },
        { duration: 380, delay: i * 50, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "backwards" }
      )
    );
  }
}

// "todas las canchas", "canchas de pádel" o la lista de canchas de un cierre.
function closureCourtsLabel(canchas) {
  if (!canchas) return "Todas las canchas";
  const ids = canchas.map(Number);
  const elegidas = courtsCache.filter((c) => ids.includes(c.id));
  if (elegidas.length === courtsCache.length) return "Todas las canchas";
  for (const tipo of ["padel", "pickleball"]) {
    const delTipo = courtsCache.filter((c) => c.tipo === tipo);
    if (delTipo.length === elegidas.length && elegidas.every((c) => c.tipo === tipo)) {
      return `Canchas de ${getSportLabel(tipo)}`;
    }
  }
  return elegidas.map(courtLabel).join(", ") || "Canchas inactivas";
}

const closureHoursLabel = (c) =>
  c.hora_inicio ? `de ${normalizeTime(c.hora_inicio)} a ${normalizeTime(c.hora_fin)}` : "todo el día";

function renderClosureBanner(cierres) {
  const banner = document.getElementById("closure-banner");
  const visibles = cierres.filter(
    (c) =>
      !c.canchas ||
      courtsCache.some(
        (court) =>
          c.canchas.map(Number).includes(court.id) &&
          court.tipo === selectedSport
      )
  );
  banner.replaceChildren(
    ...visibles.map((c) => {
      const p = document.createElement("p");
      const titulo = document.createElement("strong");
      titulo.textContent = c.motivo ? `Cerrado: ${c.motivo}` : "Cerrado";
      p.append(titulo, ` · ${closureCourtsLabel(c.canchas)}, ${closureHoursLabel(c)}`);
      return p;
    })
  );
  banner.classList.toggle("hidden", !visibles.length);
}

// Cuando vence la retención de otro usuario, el horario se libera solo: se
// recarga en ese momento sin esperar el siguiente sondeo.
let expiryTimer = null;
function scheduleHoldExpiryRefresh(slots) {
  clearTimeout(expiryTimer);
  const ahora = Date.now();
  const proximos = slots
    .filter((o) => o.estado === "retenido" && o.reservado_hasta)
    .map((o) => new Date(o.reservado_hasta).getTime())
    .filter((t) => t > ahora);
  if (!proximos.length) return;
  const espera = Math.min(Math.min(...proximos) - ahora + 1500, 2147483000);
  expiryTimer = setTimeout(() => {
    if (!document.hidden && !isAdminRoute()) loadPublicAvailability();
  }, espera);
}

// Tiempo real: cada cambio en `reservas` llega como aviso Broadcast con solo la
// fecha y la cancha (sin datos personales). Se recarga lo que esté a la vista.
// Si Realtime no conecta, el sondeo de 20 s sigue funcionando.
// El canal es público: cualquiera podría enviar avisos falsos. Por eso, tras una
// recarga, la siguiente espera 3 s aunque lleguen muchos avisos.
const ESPERA_AVISOS_MS = 3000;
let disponibilidadTimer = null;
let ultimaRecargaAviso = 0;
function setupAvailabilityRealtime() {
  if (!supabase?.channel) return;
  supabase
    .channel("disponibilidad")
    .on("broadcast", { event: "cambio" }, (msg) => {
      const fecha = msg?.payload?.fecha;
      const visibles = isAdminRoute()
        ? [document.getElementById("admin-filter-date")?.value]
        : [selectedDate(), document.getElementById("clases-fecha").value];
      if (fecha && !visibles.includes(fecha)) return;
      if (disponibilidadTimer) return;
      const espera = Math.max(250, ultimaRecargaAviso + ESPERA_AVISOS_MS - Date.now());
      disponibilidadTimer = setTimeout(() => {
        disponibilidadTimer = null;
        ultimaRecargaAviso = Date.now();
        if (document.hidden) return;
        if (isAdminRoute()) {
          if (adminDashboardVisible()) loadAdminBookings({ silencioso: true });
        } else {
          loadPublicAvailability();
        }
      }, espera);
    })
    .subscribe();
}

// Construye la cuadrícula una vez por fecha/filtro; después solo actualiza el
// estado de cada botón para que los cambios se animen sin recargar.
const SOL_SVG = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" /></svg>`;

function renderAvailabilityGrid(fecha, occupiedSlots, cierres = []) {
  const gridEl = document.getElementById("availability-grid");
  const filteredCourts = courtsCache.filter((c) => c.tipo === selectedSport);

  if (filteredCourts.length === 0) {
    gridEl.innerHTML = `<div class="card">No hay canchas activas para este filtro.</div>`;
    gridKey = "";
    return;
  }

  const key = `${fecha}|${filteredCourts.map((c) => c.id).join(",")}`;

  if (key !== gridKey) {
    gridKey = key;
    gridEl.innerHTML = filteredCourts
      .map((court) => {
        const dur = durationFor(court.tipo);
        const { caracteristica } = courtDetails(court);
        const slots = slotsFor(court.tipo, fecha).map(
          (start) => `
            <button type="button" class="slot-btn" data-court="${court.id}" data-start="${start}">
              <span class="slot-time">${minutesToTime(start)}</span>
              <span class="slot-end">a ${minutesToTime(start + dur)}</span>
              <span class="slot-state"></span>
            </button>
          `
        );
        return `
          <article class="card court-card">
            <div class="court-card-header">
              <h3>${escapeHtml(courtLabel(court))}</h3>
              <div class="court-tags">
                ${
                  caracteristica
                    ? `<span class="court-type-tag court-feature-tag">${SOL_SVG}${escapeHtml(caracteristica)}</span>`
                    : ""
                }
                <span class="court-type-tag">${formatDuration(dur)} · ${formatPrecioCorto(
                  priceFor(court.tipo)
                )}</span>
              </div>
            </div>
            <div class="slots-grid">${slots.join("")}</div>
          </article>
        `;
      })
      .join("");
  }

  const now = clubNow();
  gridEl.querySelectorAll(".slot-btn").forEach((btn) => {
    const courtId = Number(btn.dataset.court);
    const court = courtsCache.find((c) => c.id === courtId);
    const slotStart = Number(btn.dataset.start);
    const slotEnd = slotStart + durationFor(court?.tipo);

    // Busca reservas o retenciones que se traslapen con este turno
    const match = occupiedSlots.find(
      (o) =>
        Number(o.cancha_id) === courtId &&
        timeToMinutes(o.hora_inicio) < slotEnd &&
        timeToMinutes(o.hora_fin) > slotStart
    );

    let estado = "disponible";
    if (fecha < now.date || (fecha === now.date && slotStart <= now.minutes)) {
      estado = "pasado";
    } else if (
      holdState &&
      holdState.courtId === courtId &&
      holdState.fecha === fecha &&
      holdState.start === slotStart
    ) {
      estado = "mio";
    } else if (match) {
      estado = match.estado === "retenido" ? "retenido" : "ocupado";
    } else if (
      cierres.some(
        (c) =>
          (!c.canchas || c.canchas.map(Number).includes(courtId)) &&
          (!c.hora_inicio ||
            (timeToMinutes(c.hora_inicio) < slotEnd && timeToMinutes(c.hora_fin) > slotStart))
      )
    ) {
      estado = "cerrado";
    }
    setSlotState(btn, estado);
  });
}

const SLOT_LABELS = {
  disponible: "Disponible",
  retenido: "Retenido",
  ocupado: "Ocupado",
  cerrado: "Cerrado",
  mio: "Tuyo · pagar",
  pasado: "No disponible",
  cargando: "Apartando…"
};

function setSlotState(btn, estado) {
  const previous = btn.dataset.estado;
  if (previous === estado) return;
  btn.dataset.estado = estado;
  btn.disabled = !(estado === "disponible" || estado === "mio");
  btn.querySelector(".slot-state").textContent = SLOT_LABELS[estado];

  const court = courtsCache.find((c) => c.id === Number(btn.dataset.court));
  const hora = minutesToTime(Number(btn.dataset.start));
  btn.setAttribute(
    "aria-label",
    `${courtLabel(court)}, ${hora}: ${SLOT_LABELS[estado]}`
  );

  // Pequeño pulso cuando un horario cambia de estado en vivo
  if (previous && previous !== "cargando" && !REDUCED_MOTION.matches) {
    btn.classList.remove("slot-pulse");
    void btn.offsetWidth; // reinicia la animación
    btn.classList.add("slot-pulse");
  }
}

function setupAvailabilitySection() {
  const dateInput = document.getElementById("visitor-date");
  const today = getTodayISO();
  dateInput.value = today;
  dateInput.min = today;

  dateInput.addEventListener("change", loadPublicAvailability);

  document.querySelectorAll(".filter-pills .pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      document
        .querySelectorAll(".filter-pills .pill")
        .forEach((p) => p.setAttribute("aria-pressed", String(p === pill)));
      selectedSport = pill.dataset.sport;
      loadPublicAvailability();
    });
  });

  // Tarjetas "Canchas de Pádel / Pickleball": filtran ese deporte y bajan
  // hasta sus canchas.
  document.querySelectorAll("[data-ver-deporte]").forEach((enlace) => {
    enlace.addEventListener("click", (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return; // abrir en otra pestaña
      e.preventDefault();
      document
        .querySelector(`.filter-pills .pill[data-sport="${enlace.dataset.verDeporte}"]`)
        .click();
      const grid = document.getElementById("availability-grid");
      grid.focus({ preventScroll: true });
      grid.scrollIntoView({ behavior: REDUCED_MOTION.matches ? "auto" : "smooth", block: "start" });
    });
  });

  // Delegación de eventos: un solo listener para todos los horarios
  document.getElementById("availability-grid").addEventListener("click", (e) => {
    const btn = e.target.closest(".slot-btn");
    if (!btn || btn.disabled) return;
    if (btn.dataset.estado === "mio") {
      openDialog(document.getElementById("hold-dialog"));
      return;
    }
    requestHold({
      courtId: Number(btn.dataset.court),
      fecha: selectedDate(),
      start: Number(btn.dataset.start)
    }, btn);
  });

  // Refresco periódico: otros usuarios pueden apartar o liberar horarios
  setInterval(() => {
    if (!document.hidden && !isAdminRoute()) loadPublicAvailability();
  }, 20000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !isAdminRoute()) loadPublicAvailability();
  });

  setupAvailabilityRealtime();
  loadPublicAvailability();
}

// ======================================================
// RESERVA EN LÍNEA: RETENCIÓN DE 5 MINUTOS Y PAGO PIXELPAY
// ======================================================
const HOLD_STORAGE_KEY = "dinks_retencion";

const PAGO_EN_ESPERA = "Estamos confirmando tu pago. Esto puede tardar unos segundos.";

// En "prueba" y "piloto" el botón es solo para administradores.
async function puedePagar() {
  if (PAGO_CONFIG.modo === "activo") return true;
  if (!["prueba", "piloto"].includes(PAGO_CONFIG.modo) || !supabase) return false;
  const { data } = await supabase.rpc("es_admin");
  return data === true;
}

// La mitad se redondea a centavos, igual que en el servidor.
function mitadDe(monto) {
  return Math.round(monto * 50) / 100;
}

async function renderPayButton() {
  const codigo = holdState?.codigo;
  const btn = document.getElementById("hold-pay-btn");
  const halfBtn = document.getElementById("hold-half-btn");
  const statusEl = document.getElementById("hold-status");
  setBusy(btn, false);
  setBusy(halfBtn, false);
  setBusy(document.getElementById("half-accept-btn"), false);
  document.getElementById("half-back-btn").disabled = false;
  btn.disabled = halfBtn.disabled = true;

  const activo = await puedePagar();
  if (!holdState || holdState.codigo !== codigo) return;
  const { monto, mitad, pagado, pagoIniciado } = holdState;

  // `mitad` queda definido al crear el cobro: desde ahí solo sirve esa opción.
  btn.disabled = halfBtn.disabled = !activo || Boolean(pagado);
  btn.classList.toggle("hidden", activo && mitad === true);
  halfBtn.classList.toggle("hidden", !activo || mitad === false);
  if (!activo) {
    btn.textContent = "Pago en línea próximamente";
    statusEl.textContent = "El pago en línea aún no está activo. Finaliza tu reserva por WhatsApp.";
  } else {
    const nota = { prueba: " (prueba)", piloto: " (cobro real)" }[PAGO_CONFIG.modo] || "";
    btn.textContent = `Pagar todo · ${formatMoney(monto)}${nota}`;
    halfBtn.textContent = `Pagar la mitad · ${formatMoney(mitadDe(monto))}${nota}`;
    statusEl.textContent = pagado
      ? PAGO_EN_ESPERA
      : pagoIniciado
        ? "Si ya pagaste, espera aquí la confirmación."
        : typeof mitad === "boolean"
          ? "Para cambiar la forma de pago, libera el horario y apártalo de nuevo."
          : "";
  }
  statusEl.classList.toggle("waiting", activo && Boolean(pagado));
}

// Aviso antes de pagar la mitad: el resto se paga en el club.
function showHalfWarning(visible) {
  if (visible && !holdState) return;
  if (visible) {
    const ahora = mitadDe(holdState.monto);
    document.getElementById("half-now").textContent = formatMoney(ahora);
    document.getElementById("half-later").textContent = formatMoney(holdState.monto - ahora);
  }
  document.getElementById("hold-active").classList.toggle("hidden", visible);
  document.getElementById("hold-half").classList.toggle("hidden", !visible);
  if (visible) document.getElementById("hold-half-title").focus();
}

const TELEFONO_RE = /^[+\d\s()-]{7,30}$/;
const telefonoValido = (t) => TELEFONO_RE.test(t) && t.replace(/\D/g, "").length >= 8;
// Nombre y apellido: el recibo de PixelPay los pide por separado.
const nombreCompleto = (n) => /^\S{2,}\s+\S{2,}/.test(n);

// Pide nombre y teléfono si faltan. Devuelve true si ya se puede apartar.
async function clienteTieneDatos(slot) {
  const { data: perfil, error } = await supabase
    .from("perfiles")
    .select("nombre, telefono")
    .eq("id", currentSession.user.id)
    .maybeSingle();
  if (error) return true; // un fallo de lectura no debe impedir reservar
  const nombre = (perfil?.nombre || "").trim();
  const telefono = (perfil?.telefono || "").trim();
  if (nombreCompleto(nombre) && telefonoValido(telefono)) return true;

  slotSinDatos = slot;
  document.getElementById("datos-name").value = nombre;
  document.getElementById("datos-phone").value = telefono;
  openAccount("datos");
  return false;
}

async function requestHold(slot, btn = null, datosListos = false) {
  if (!supabase) {
    toast("Modo demostración: configura Supabase para reservar en línea.");
    return;
  }

  if (holdState) {
    toast("Ya tienes un horario apartado. Págalo o libéralo primero.");
    openDialog(document.getElementById("hold-dialog"));
    return;
  }

  if (!currentSession) {
    pendingSlot = slot;
    openAccount("auth", "Inicia sesión o crea tu cuenta para reservar. Guardamos el horario que elegiste.");
    return;
  }

  if (btn) setSlotState(btn, "cargando");

  if (!datosListos && !(await clienteTieneDatos(slot))) {
    if (btn) setSlotState(btn, "disponible");
    return;
  }

  const { data, error } = slot.clase
    ? await supabase.rpc("crear_retencion_clases", {
        p_personas: slot.clase.personas,
        p_clases: slot.clase.clases,
        p_sesiones: slot.clase.sesiones
      })
    : await supabase.rpc("crear_retencion", {
        p_cancha_id: slot.courtId,
        p_fecha: slot.fecha,
        p_hora_inicio: minutesToTime(slot.start)
      });

  if (error || !data || !data.length) {
    toast(errorMessage(error, "No se pudo apartar el horario."), "error");
    await loadPublicAvailability();
    return;
  }

  const row = data[0];
  startHold({
    codigo: row.codigo,
    courtId: slot.courtId,
    fecha: slot.fecha,
    start: slot.start,
    clase: slot.clase,
    monto: Number(row.monto),
    reservadoHasta: row.reservado_hasta,
    ahora: row.ahora
  });
  await loadPublicAvailability();
}

function startHold(info) {
  stopHoldTimers();

  // Ajusta por la diferencia entre el reloj del servidor y el del dispositivo
  const restanteMs = new Date(info.reservadoHasta) - new Date(info.ahora);
  holdState = {
    ...info,
    expiraMs: Date.now() + restanteMs,
    totalMs: Math.max(restanteMs, info.totalMs || 0, 1),
    pagoIniciado: Boolean(info.pagoIniciado),
    tick: null,
    poll: null
  };

  sessionStorage.setItem(
    HOLD_STORAGE_KEY,
    JSON.stringify({
      codigo: info.codigo,
      courtId: info.courtId,
      fecha: info.fecha,
      start: info.start,
      clase: info.clase,
      monto: info.monto,
      mitad: info.mitad,
      totalMs: holdState.totalMs,
      pagoIniciado: holdState.pagoIniciado
    })
  );

  const court = courtsCache.find((c) => c.id === info.courtId);
  const fin = info.start + durationFor(court?.tipo);
  const { caracteristica } = courtDetails(court);
  document.getElementById("hold-summary").textContent = info.clase
    ? [
        `${paqueteLabel(info.clase)} · ${formatMoney(info.monto).replace(" ", "\u00a0")}`,
        ...info.clase.sesiones.map((x) => sesionLabel(x, info.clase.duracion))
      ].join("\n")
    : `${courtLabel(court)}${
    caracteristica ? ` (${caracteristica.toLowerCase()})` : ""
  } · ${formatDateReadable(
    info.fecha
  )} · ${minutesToTime(info.start)}–${minutesToTime(fin)} · ${formatMoney(info.monto)}`;

  document.getElementById("half-pelota").classList.toggle("hidden", Boolean(info.clase));

  document.getElementById("hold-wa-link").href = buildWhatsAppUrl(
    info.clase
      ? `Hola, aparté clases de pádel (${paqueteLabel(info.clase)}), la primera el ${sesionLabel(
          info.clase.sesiones[0],
          info.clase.duracion
        )}, y quiero pagar por otro método.`
      : `Hola, aparté la cancha ${court ? court.numero : ""} de ${getSportLabel(
      court?.tipo
    )} el ${formatDateReadable(info.fecha)} a las ${minutesToTime(info.start)} y quiero pagar por otro método.`
  );

  renderPayButton();
  updateFreeGameButton();
  refreshPelotas();

  document.getElementById("hold-active").classList.remove("hidden");
  document.getElementById("hold-half").classList.add("hidden");
  document.getElementById("hold-done").classList.add("hidden");
  openDialog(document.getElementById("hold-dialog"));

  updateCountdown();
  holdState.tick = setInterval(updateCountdown, 250);
  holdState.poll = setInterval(checkHoldStatus, 5000);
  updateHoldChip();
}

function updateCountdown() {
  if (!holdState) return;
  const remaining = Math.max(0, holdState.expiraMs - Date.now());
  const seconds = Math.ceil(remaining / 1000);
  const timer = document.getElementById("hold-timer");
  timer.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  timer.classList.toggle("urgent", seconds <= 30);
  document.getElementById("hold-progress").style.transform = `scaleX(${
    remaining / holdState.totalMs
  })`;
  document.getElementById("hold-progress").classList.toggle("urgent", seconds <= 30);

  const chipTime = document.getElementById("hold-chip-time");
  if (chipTime) chipTime.textContent = timer.textContent;

  if (remaining <= 0) {
    checkHoldStatus(true);
  }
}

async function checkHoldStatus(expired = false) {
  if (!holdState || !supabase || holdState.canjeando) return;
  const codigo = holdState.codigo;
  const { data, error } = await supabase.rpc("mi_reserva", { p_codigo: codigo });
  if (!holdState || holdState.codigo !== codigo) return;
  if (error) {
    if (expired) finishHold("expirado");
    return;
  }
  const estado = data?.[0]?.estado;
  if (estado === "confirmado") {
    finishHold("confirmado");
  } else if (estado === "expirado" || estado === "cancelado" || !estado || expired) {
    finishHold("expirado");
  }
}

function stopHoldTimers() {
  if (holdState) {
    clearInterval(holdState.tick);
    clearInterval(holdState.poll);
  }
}

function clearHold() {
  stopHoldTimers();
  holdState = null;
  sessionStorage.removeItem(HOLD_STORAGE_KEY);
  updateHoldChip();
}

function finishHold(resultado) {
  const { pagoIniciado, mitad, monto, clase } = holdState || {};
  clearHold();

  const icon = document.getElementById("hold-done-icon");
  const title = document.getElementById("hold-done-title");
  const text = document.getElementById("hold-done-text");

  if (resultado === "gratis") {
    icon.className = "result-icon result-ok";
    title.textContent = "¡Juego gratis confirmado!";
    text.textContent = `Usaste ${BUSINESS_CONFIG.lealtad.pelotasPorPremio} pelotas. Te esperamos en la cancha: muestra tu QR al llegar.`;
    refreshProfileIfOpen();
  } else if (resultado === "confirmado" && clase) {
    icon.className = "result-icon result-ok";
    title.textContent = "¡Clases confirmadas!";
    const faltan = clase.clases - clase.sesiones.length;
    text.textContent = [
      mitad
        ? `Pagaste la mitad. Recuerda pagar ${formatMoney(monto - mitadDe(monto))} en el local.`
        : "Tu pago fue recibido. Te esperamos en la cancha.",
      faltan > 0 &&
        `Te ${faltan === 1 ? "falta 1 clase" : `faltan ${faltan} clases`} por agendar: hazlo en “Mi cuenta” en los próximos ${
          BUSINESS_CONFIG.clases.vigenciaDias
        } días.`
    ]
      .filter(Boolean)
      .join(" ");
    limpiarSesiones();
    refreshProfileIfOpen();
  } else if (resultado === "confirmado") {
    icon.className = "result-icon result-ok";
    title.textContent = "¡Reserva confirmada!";
    text.textContent = mitad
      ? `Pagaste la mitad. Recuerda pagar ${formatMoney(
          monto - mitadDe(monto)
        )} en el local. Muestra tu QR al llegar para sumar tu pelota.`
      : "Tu pago fue recibido y sumaste 1 pelota. Te esperamos en la cancha: muestra tu QR al llegar.";
    refreshProfileIfOpen();
  } else {
    icon.className = "result-icon result-time";
    title.textContent = "Tiempo agotado";
    text.textContent = pagoIniciado
      ? "El horario se liberó. Si completaste el pago, revisa “Mis reservas” en unos minutos; si el horario ya no estaba libre, te contactaremos para el reembolso."
      : "El horario se liberó porque no se completó el pago. Puedes intentarlo de nuevo.";
  }

  document.getElementById("hold-active").classList.add("hidden");
  document.getElementById("hold-half").classList.add("hidden");
  const done = document.getElementById("hold-done");
  done.classList.remove("hidden");
  done.classList.add("panel-enter");
  openDialog(document.getElementById("hold-dialog"));
  loadPublicAvailability();
}

async function goToPayment(mitad) {
  if (!holdState || !supabase) return;
  const codigo = holdState.codigo;
  const btn = document.getElementById(mitad ? "half-accept-btn" : "hold-pay-btn");
  const otro = document.getElementById(mitad ? "half-back-btn" : "hold-half-btn");
  setBusy(btn, true);
  otro.disabled = true;

  const { data, error } = await supabase.functions.invoke("pixelpay-crear-pago", {
    body: { codigo, mitad }
  });

  // Seguro: no mandar a pagar el total a quien eligió la mitad, por ejemplo si
  // la función desplegada es una versión anterior.
  let opcionCorrecta = true;
  if (mitad && !error) {
    const { data: fila } = await supabase
      .from("reservas")
      .select("pago_mitad")
      .eq("codigo", codigo)
      .maybeSingle();
    opcionCorrecta = fila?.pago_mitad === true;
  }

  const liberar = () => {
    setBusy(btn, false);
    otro.disabled = false;
  };
  if (!holdState || holdState.codigo !== codigo) return liberar();

  if (error || !opcionCorrecta || !data?.url?.startsWith("https://")) {
    liberar();
    showHalfWarning(false);
    // El código del error viene en el cuerpo de la respuesta.
    const detalle = await error?.context?.json?.().catch(() => null);
    toast(errorMessage({ message: detalle?.error }, ERROR_MESSAGES.PASARELA_ERROR), "error");
    // El servidor solo lo envía a administradores.
    if (detalle?.detalle) {
      document.getElementById("hold-status").textContent = `Detalle: ${detalle.detalle}`;
    }
    return;
  }

  // Misma pestaña: al volver, restoreHold() retoma el horario apartado.
  const saved = JSON.parse(sessionStorage.getItem(HOLD_STORAGE_KEY) || "{}");
  sessionStorage.setItem(
    HOLD_STORAGE_KEY,
    JSON.stringify({
      ...saved,
      pagoIniciado: true,
      mitad,
      totalMs: new Date(data.reservado_hasta) - new Date(data.ahora)
    })
  );
  window.location.assign(data.url);
}

// Lee y limpia ?pago=ok|cancelado, que agrega PixelPay al regresar.
// Es solo informativo: la reserva la confirma el servidor.
function takePaymentReturn() {
  const url = new URL(window.location.href);
  const resultado = url.searchParams.get("pago");
  if (!resultado) return null;
  url.searchParams.delete("pago");
  url.searchParams.delete("paymentHash");
  url.searchParams.delete("r");
  window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  return resultado;
}

async function cancelHold() {
  if (!holdState) return;
  const btn = document.getElementById("hold-cancel-btn");
  setBusy(btn, true);
  await supabase.rpc("cancelar_retencion", { p_codigo: holdState.codigo });
  setBusy(btn, false);
  clearHold();
  closeDialog(document.getElementById("hold-dialog"));
  toast("Horario liberado.");
  loadPublicAvailability();
}

// Si el usuario recarga o vuelve de la pasarela, retoma su retención.
async function restoreHold() {
  const regreso = takePaymentReturn();
  const saved = JSON.parse(sessionStorage.getItem(HOLD_STORAGE_KEY) || "null");
  if (!saved || !supabase || !currentSession || !UUID_RE.test(saved.codigo || "")) {
    if (regreso === "ok") toast("Estamos confirmando tu pago. Tu reserva aparecerá en “Mi cuenta”.");
    return;
  }
  if (regreso === "cancelado") saved.pagoIniciado = false;
  if (regreso === "ok") saved.pagoIniciado = saved.pagado = true;
  if (saved.start == null && saved.hour != null) saved.start = Number(saved.hour) * 60;

  const { data, error } = await supabase.rpc("mi_reserva", { p_codigo: saved.codigo });
  const row = data?.[0];
  if (error || !row) {
    sessionStorage.removeItem(HOLD_STORAGE_KEY);
    return;
  }
  if (row.estado === "retenido") {
    startHold({ ...saved, reservadoHasta: row.reservado_hasta, ahora: row.ahora });
  } else if (row.estado === "confirmado") {
    holdState = { ...saved };
    finishHold("confirmado");
  } else {
    holdState = { ...saved };
    finishHold("expirado");
  }
}

// Recordatorio flotante cuando el usuario cierra el modal con un horario apartado
function updateHoldChip() {
  let chip = document.getElementById("hold-chip");
  if (!holdState) {
    chip?.remove();
    return;
  }
  if (!chip) {
    chip = document.createElement("button");
    chip.type = "button";
    chip.id = "hold-chip";
    chip.className = "hold-chip";
    chip.innerHTML = `<span class="hold-chip-dot" aria-hidden="true"></span> Horario apartado · <strong id="hold-chip-time"></strong>`;
    chip.addEventListener("click", () => openDialog(document.getElementById("hold-dialog")));
    document.body.appendChild(chip);
  }
}

// Juego gratis: con suficientes pelotas, el cliente confirma su horario sin pagar.
function updateFreeGameButton() {
  const btn = document.getElementById("hold-free-btn");
  const meta = BUSINESS_CONFIG.lealtad.pelotasPorPremio;
  const puede = Boolean(holdState) && !holdState.clase && typeof shownPelotas === "number" && shownPelotas >= meta;
  btn.classList.toggle("hidden", !puede);
  btn.textContent = `Usar mi juego gratis (${meta} pelotas)`;
}

async function useFreeGame() {
  if (!holdState) return;
  const meta = BUSINESS_CONFIG.lealtad.pelotasPorPremio;
  if (!window.confirm(`¿Usar tu juego gratis? Se descontarán ${meta} pelotas de tu cuenta.`)) return;

  const btn = document.getElementById("hold-free-btn");
  holdState.canjeando = true;
  setBusy(btn, true);
  const { error } = await supabase.rpc("canjear_juego_gratis", { p_codigo: holdState.codigo });
  setBusy(btn, false);
  if (!holdState) return;
  holdState.canjeando = false;
  if (error) {
    toast(errorMessage(error, "No se pudo usar el juego gratis."), "error");
    refreshPelotas();
    return;
  }
  // El aviso de "sumaste pelotas" no aplica: la resta llega por Realtime.
  finishHold("gratis");
}

function setupHoldDialog() {
  document.getElementById("hold-free-btn").addEventListener("click", useFreeGame);
  document.getElementById("hold-pay-btn").addEventListener("click", () => goToPayment(false));
  document.getElementById("hold-half-btn").addEventListener("click", () => showHalfWarning(true));
  document.getElementById("half-back-btn").addEventListener("click", () => showHalfWarning(false));
  document.getElementById("half-accept-btn").addEventListener("click", () => goToPayment(true));
  // Al volver con el botón "atrás", el navegador puede mostrar la página congelada.
  window.addEventListener("pageshow", (e) => {
    if (e.persisted && holdState) restoreHold();
  });
  document.getElementById("hold-cancel-btn").addEventListener("click", cancelHold);
}

// ======================================================
// CLASES DE PÁDEL
// ======================================================
// Se compra un paquete (personas × clases) y se eligen una o más fechas. Las que
// falten se agendan después desde "Mi cuenta". Precios, horas libres y cancha
// los decide el servidor. Sin la migración 20270101000000 todo queda oculto.
let tarifasClases = [];
let selectorCompra = null; // horas de la sección pública
const compraClases = { personas: 1, clases: 1, sesiones: [] };

const PERSONAS_LABEL = { 1: "1 persona", 2: "1 persona + invitado", 3: "3 personas", 4: "4 personas" };
const nClases = (n) => (n === 1 ? "1 clase" : `${n} clases`);
const paqueteLabel = (p) =>
  `${nClases(Number(p.clases))} · ${PERSONAS_LABEL[p.personas] || `${Number(p.personas)} personas`}`;
const columnasClase = () =>
  tarifasClases.length
    ? ", id, es_clase, paquete_id, paquetes_clases(personas, clases, reservas(id, fecha, hora_inicio, estado))"
    : "";

// "Clase 2 de 4": lugar que ocupa por fecha y hora entre las de su paquete.
function claseLabel(r) {
  const total = Number(r.paquetes_clases?.clases);
  if (!(total > 1)) return "Clase";
  const orden = (r.paquetes_clases.reservas || [])
    .filter((x) => x.estado === "confirmado" || x.estado === r.estado)
    .sort((a, b) => `${a.fecha}${a.hora_inicio}`.localeCompare(`${b.fecha}${b.hora_inicio}`));
  const n = orden.findIndex((x) => Number(x.id) === Number(r.id)) + 1;
  return n ? `Clase ${n} de ${total}` : "Clase";
}

function sesionLabel({ fecha, hora }, duracion) {
  const dia = new Date(`${fecha}T12:00:00Z`).toLocaleDateString("es-HN", {
    weekday: "long",
    timeZone: "UTC"
  });
  return `${dia.charAt(0).toUpperCase()}${dia.slice(1)} ${formatDateReadable(fecha)}, ${hora}–${minutesToTime(
    timeToMinutes(hora) + duracion
  )}`;
}

function sumarDias(isoDate, dias) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

async function fetchTarifas() {
  if (!supabase) return;
  const { data, error } = await supabase
    .from("tarifas_clases")
    .select("personas, clases, precio, duracion_min")
    .order("personas", { ascending: true })
    .order("clases", { ascending: true });
  if (!error && Array.isArray(data)) tarifasClases = data;
}

// Botones de hora de un día. Se usa en la sección pública y en el modal de
// agendar. `elegidas` devuelve las horas marcadas de una fecha.
function crearSelectorHoras({ input, caja, duracion, elegidas, alTocar, alCargar }) {
  let clave = "";
  let turnos = [];
  let peticion = 0;

  const pintar = () => {
    const marcadas = elegidas(input.value);
    caja.querySelectorAll(".slot-btn").forEach((btn, i) => {
      const { hora, libre } = turnos[i];
      const elegida = marcadas.includes(hora);
      btn.dataset.estado = elegida ? "elegida" : libre ? "disponible" : "ocupado";
      btn.disabled = !libre && !elegida;
      btn.setAttribute("aria-pressed", String(elegida));
      btn.querySelector(".slot-state").textContent = elegida ? "Elegida" : libre ? "Disponible" : "No disponible";
    });
  };

  const cargar = async () => {
    const fecha = input.value;
    const dur = duracion();
    if (!fecha || !dur) return;
    const id = ++peticion;
    const { data, error } = await supabase.rpc("disponibilidad_clases", {
      p_fecha: fecha,
      p_duracion: dur
    });
    if (id !== peticion) return; // llegó una petición más nueva
    if (error || !Array.isArray(data)) {
      if (clave !== `${fecha}|${dur}`) {
        clave = "";
        caja.innerHTML = `<p class="muted small">No se pudieron cargar las horas. Intenta de nuevo.</p>`;
      }
      return;
    }
    turnos = data;
    const nueva = `${fecha}|${dur}`;
    if (nueva !== clave || caja.querySelectorAll(".slot-btn").length !== data.length) {
      clave = nueva;
      caja.innerHTML = data
        .map(
          ({ hora }) => `
          <button type="button" class="slot-btn" data-hora="${escapeHtml(hora)}">
            <span class="slot-time">${escapeHtml(hora)}</span>
            <span class="slot-end">a ${minutesToTime(timeToMinutes(hora) + dur)}</span>
            <span class="slot-state"></span>
          </button>`
        )
        .join("");
    }
    alCargar?.(fecha, data);
    pintar();
  };

  input.addEventListener("change", cargar);
  caja.addEventListener("click", (e) => {
    const btn = e.target.closest(".slot-btn");
    if (!btn || btn.disabled) return;
    alTocar(input.value, btn.dataset.hora);
    pintar();
  });
  return { cargar, pintar };
}

const tarifaElegida = () =>
  tarifasClases.find(
    (t) => t.personas === compraClases.personas && t.clases === compraClases.clases
  );

function limpiarSesiones() {
  compraClases.sesiones = [];
  if (tarifasClases.length) renderCompraClases();
}

function renderCompraClases() {
  const opcion = (activa, datos, contenido) =>
    `<button type="button" class="clases-opcion" aria-pressed="${activa}" ${datos}>${contenido}</button>`;
  const personas = [...new Set(tarifasClases.map((t) => t.personas))];
  const paquetes = tarifasClases.filter((t) => t.personas === compraClases.personas);
  if (!tarifaElegida()) compraClases.clases = paquetes[0].clases;
  const tarifa = tarifaElegida();
  const dur = tarifa.duracion_min;
  const { sesiones } = compraClases;
  const faltan = tarifa.clases - sesiones.length;
  const { vigenciaDias, canchas } = BUSINESS_CONFIG.clases;

  document.getElementById("clases-personas").innerHTML = personas
    .map((n) => opcion(n === compraClases.personas, `data-personas="${Number(n)}"`, PERSONAS_LABEL[n]))
    .join("");
  document.getElementById("clases-paquetes").innerHTML = paquetes
    .map((t) =>
      opcion(
        t === tarifa,
        `data-clases="${Number(t.clases)}"`,
        `${nClases(t.clases)} <strong>${formatPrecioCorto(t.precio)}</strong>`
      )
    )
    .join("");

  document.getElementById("clases-paso-hora").textContent =
    tarifa.clases === 1 ? "Elige tu fecha y hora" : "Elige tus fechas y horas";
  document.getElementById("clases-ayuda").textContent =
    tarifa.clases === 1
      ? `La clase dura ${formatDuration(dur)}.`
      : `Cada clase dura ${formatDuration(dur)}. Elige al menos la primera: las demás puedes agendarlas después en “Mi cuenta”, hasta ${vigenciaDias} días después de comprar.`;
  document.getElementById("clases-detalle").textContent = `${paqueteLabel(tarifa)} · ${formatDuration(
    dur
  )}${tarifa.clases === 1 ? "" : " cada una"} · ${canchas}`;

  document.getElementById("clases-elegidas").innerHTML =
    sesiones
      .map(
        (x, i) => `
        <li>
          <span>${escapeHtml(sesionLabel(x, dur))}</span>
          <button type="button" data-quitar="${i}" aria-label="Quitar ${escapeHtml(sesionLabel(x, dur))}">&times;</button>
        </li>`
      )
      .join("") +
    (faltan > 0
      ? `<li class="clases-falta">${
          sesiones.length
            ? faltan === 1
                ? "Falta 1 clase: elígela ahora o después"
                : `Faltan ${faltan} clases: elígelas ahora o después`
            : "Aún no eliges fecha y hora"
        }</li>`
      : "");
  document.getElementById("clases-total").textContent = formatMoney(tarifa.precio);
  document.getElementById("clases-reservar").disabled = !sesiones.length;
}

function setupClases() {
  if (!tarifasClases.length) return;
  const seccion = document.getElementById("clases");
  const fecha = document.getElementById("clases-fecha");
  document.getElementById("clases-horario").textContent = BUSINESS_CONFIG.clases.horario;
  document.getElementById("booking-type-clase").hidden = false;
  document.getElementById("booking-type-clase").disabled = false;

  const hoy = getTodayISO();
  fecha.min = hoy;
  fecha.max = sumarDias(hoy, BUSINESS_CONFIG.clases.vigenciaDias);
  fecha.value = sumarDias(hoy, 1);

  selectorCompra = crearSelectorHoras({
    input: fecha,
    caja: document.getElementById("clases-horas"),
    duracion: () => tarifaElegida()?.duracion_min,
    elegidas: (dia) => compraClases.sesiones.filter((x) => x.fecha === dia).map((x) => x.hora),
    alTocar: (dia, hora) => {
      const i = compraClases.sesiones.findIndex((x) => x.fecha === dia && x.hora === hora);
      if (i >= 0) compraClases.sesiones.splice(i, 1);
      else if (compraClases.clases === 1) compraClases.sesiones = [{ fecha: dia, hora }];
      else if (compraClases.sesiones.length >= compraClases.clases) {
        toast(`Ya elegiste tus ${compraClases.clases} clases. Quita una para cambiarla.`);
        return;
      } else compraClases.sesiones.push({ fecha: dia, hora });
      compraClases.sesiones.sort((a, b) => `${a.fecha}${a.hora}`.localeCompare(`${b.fecha}${b.hora}`));
      renderCompraClases();
    },
    // Si alguien tomó una hora que estaba elegida, se quita. Las propias que ya
    // están apartadas también salen ocupadas: esas no se tocan.
    alCargar: (dia, turnos) => {
      if (holdState?.clase) return;
      const antes = compraClases.sesiones.length;
      compraClases.sesiones = compraClases.sesiones.filter(
        (x) => x.fecha !== dia || turnos.some((t) => t.hora === x.hora && t.libre)
      );
      if (compraClases.sesiones.length === antes) return;
      toast("Alguien acaba de tomar una de las horas que elegiste. Elige otra.");
      renderCompraClases();
    }
  });

  seccion.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-personas], [data-clases], [data-quitar]");
    if (!btn) return;
    const { personas, clases, quitar } = btn.dataset;
    const duracionAntes = tarifaElegida()?.duracion_min;
    if (quitar !== undefined) compraClases.sesiones.splice(Number(quitar), 1);
    if (personas) compraClases.personas = Number(personas);
    if (clases) compraClases.clases = Number(clases);
    renderCompraClases();
    // Otra duración tiene otras horas; un paquete menor admite menos fechas.
    const cambioDuracion = tarifaElegida().duracion_min !== duracionAntes;
    if (cambioDuracion) compraClases.sesiones = [];
    compraClases.sesiones.length = Math.min(compraClases.sesiones.length, compraClases.clases);
    renderCompraClases();
    if (cambioDuracion) selectorCompra.cargar();
    else selectorCompra.pintar();
    // Los botones se redibujan: el foco del teclado vuelve al mismo.
    if (personas) seccion.querySelector(`[data-personas="${personas}"]`)?.focus({ preventScroll: true });
    if (clases) seccion.querySelector(`[data-clases="${clases}"]`)?.focus({ preventScroll: true });
  });

  document.getElementById("clases-reservar").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const tarifa = tarifaElegida();
    setBusy(btn, true);
    await requestHold({
      clase: {
        personas: tarifa.personas,
        clases: tarifa.clases,
        duracion: tarifa.duracion_min,
        sesiones: compraClases.sesiones.map((x) => ({ ...x }))
      }
    });
    setBusy(btn, false);
    renderCompraClases();
  });

  renderCompraClases();
  seccion.classList.remove("hidden");
  document.getElementById("nav-clases").classList.remove("hidden");
  setupAgendarClase();
  if (window.location.hash === "#clases") seccion.scrollIntoView();
}

// ---------- Agendar una clase de un paquete ya pagado ----------
let agenda = null; // { paquete, sesion, alGuardar }
let selectorAgenda = null;

function setupAgendarClase() {
  const dialog = document.getElementById("clase-dialog");
  const guardar = document.getElementById("clase-guardar");
  selectorAgenda = crearSelectorHoras({
    input: document.getElementById("clase-fecha"),
    caja: document.getElementById("clase-horas"),
    duracion: () => agenda?.paquete.duracion_min,
    elegidas: (dia) => (agenda?.sesion?.fecha === dia ? [agenda.sesion.hora] : []),
    alTocar: (fecha, hora) => {
      agenda.sesion = { fecha, hora };
      guardar.disabled = false;
      guardar.textContent = `Agendar ${formatDateReadable(fecha)}, ${hora}`;
    }
  });
  guardar.addEventListener("click", async () => {
    if (!agenda?.sesion) return;
    const { paquete, sesion, alGuardar } = agenda;
    setBusy(guardar, true);
    const { error } = await supabase.rpc("agendar_clase", {
      p_paquete_id: paquete.id,
      p_fecha: sesion.fecha,
      p_hora: sesion.hora
    });
    setBusy(guardar, false);
    if (error) {
      toast(errorMessage(error, "No se pudo agendar la clase."), "error");
      selectorAgenda.cargar();
      return;
    }
    closeDialog(dialog);
    toast(`Clase agendada: ${sesionLabel(sesion, paquete.duracion_min)}.`, "success");
    alGuardar();
  });
}

function abrirAgenda(paquete, alGuardar) {
  agenda = { paquete, sesion: null, alGuardar };
  const fecha = document.getElementById("clase-fecha");
  const manana = sumarDias(getTodayISO(), 1);
  fecha.min = getTodayISO();
  fecha.max = paquete.vence;
  fecha.value = manana <= paquete.vence ? manana : paquete.vence;
  document.getElementById("clase-info").textContent = `${
    paquete.nombre ? `${paquete.nombre} · ` : ""
  }${paqueteLabel(paquete)} · ${formatDuration(paquete.duracion_min)}. Se puede agendar hasta el ${formatDateReadable(
    paquete.vence
  )}.`;
  const guardar = document.getElementById("clase-guardar");
  guardar.disabled = true;
  guardar.textContent = "Elige una hora";
  document.getElementById("clase-horas").innerHTML = `<p class="muted small">Cargando horas…</p>`;
  selectorAgenda.cargar();
  openDialog(document.getElementById("clase-dialog"));
}

const faltanLabel = (p) => {
  const n = p.clases - p.agendadas;
  return `${n === 1 ? "Falta" : "Faltan"} ${n} de ${nClases(p.clases)} por agendar`;
};

// "Mi cuenta": paquetes pagados a los que les faltan fechas.
async function loadMisPaquetes() {
  if (!tarifasClases.length || !currentSession) return;
  const box = document.getElementById("profile-clases");
  const { data, error } = await supabase
    .from("paquetes_clases")
    .select("id, personas, clases, duracion_min, pagado_en, vence, reservas(estado)")
    .eq("usuario_id", currentSession.user.id)
    .gte("vence", getTodayISO())
    .order("vence", { ascending: true });
  if (error) return;
  const pendientes = (data || [])
    .map((p) => ({ ...p, agendadas: (p.reservas || []).filter((x) => x.estado === "confirmado").length }))
    .filter((p) => p.pagado_en && p.agendadas < p.clases);
  box.classList.toggle("hidden", !pendientes.length);
  box.replaceChildren(
    ...pendientes.map((p) => {
      const fila = document.createElement("div");
      fila.className = "mini-booking clases-pendiente";
      fila.innerHTML = `
        <div>
          <strong>${faltanLabel(p)}</strong>
          <span class="muted small">${paqueteLabel(p)} · Hasta el ${formatDateReadable(p.vence)}</span>
        </div>
        <button type="button" class="btn btn-primary btn-sm">Agendar clase</button>`;
      fila.querySelector("button").addEventListener("click", () =>
        abrirAgenda(p, () => {
          loadMyBookings();
          loadPublicAvailability();
        })
      );
      return fila;
    })
  );
}

// Panel: los mismos paquetes, de todos los clientes.
let paquetesMostrados = null;
async function loadPaquetesAdmin() {
  if (!tarifasClases.length) return;
  const { data, error } = await supabase.rpc("admin_paquetes_clases");
  if (error || !Array.isArray(data)) return;
  const firma = JSON.stringify(data);
  if (firma === paquetesMostrados) return; // no redibujar bajo el dedo del admin
  paquetesMostrados = firma;
  document.getElementById("admin-clases").classList.toggle("hidden", !data.length);
  document.getElementById("admin-clases-list").replaceChildren(
    ...data.map((p) => {
      const fila = document.createElement("div");
      fila.className = "booking-item";
      fila.innerHTML = `
        <div class="booking-item-top">
          <strong>${escapeHtml(p.nombre || p.email || "Sin nombre registrado")}</strong>
          <span class="booking-tags"><span class="booking-tag saldo">${faltanLabel(p)}</span></span>
        </div>
        <div class="booking-meta">
          ${escapeHtml([p.telefono, p.email].filter(Boolean).join(" · "))}<br />
          ${paqueteLabel(p)} · Hasta el ${formatDateReadable(p.vence)}
        </div>
        <div class="booking-actions">
          <button type="button" class="btn btn-outline btn-sm" data-agendar>Agendar por el cliente</button>
          <button type="button" class="btn btn-dark btn-sm" data-eliminar>Eliminar</button>
        </div>`;
      fila.querySelector("[data-agendar]").addEventListener("click", () => abrirAgenda(p, loadAdminBookings));
      fila.querySelector("[data-eliminar]").addEventListener("click", (e) => eliminarPaquete(p, e.currentTarget));
      return fila;
    })
  );
}

async function eliminarPaquete(p, btn) {
  const n = p.clases - p.agendadas;
  const aviso = [
    `¿Eliminar ${n === 1 ? "la clase pendiente" : `las ${n} clases pendientes`} de ${p.nombre || p.email || "este cliente"}?`,
    `Ya ${n === 1 ? "está pagada" : "están pagadas"} y no podrá agendar${n === 1 ? "la" : "las"}. Esto no devuelve dinero y no se puede deshacer.`,
    p.agendadas > 0 && "Las clases que ya tienen fecha se mantienen."
  ];
  if (!window.confirm(aviso.filter(Boolean).join("\n\n"))) return;
  setBusy(btn, true);
  const { error } = await supabase.rpc("admin_eliminar_paquete", { p_paquete_id: p.id });
  setBusy(btn, false);
  if (error) return toast(errorMessage(error, "No se pudo eliminar el paquete."), "error");
  toast("Clases pendientes eliminadas.", "success");
  loadPaquetesAdmin();
}

// ======================================================
// CUENTA DE USUARIO (SUPABASE AUTH)
// ======================================================
const accountDialog = () => document.getElementById("account-dialog");

function showPanel(name) {
  const dialog = accountDialog();
  dialog.querySelectorAll("[data-panel]").forEach((panel) => {
    const isTarget = panel.id === `panel-${name}`;
    panel.classList.toggle("hidden", !isTarget);
    if (isTarget) {
      panel.classList.remove("panel-enter");
      void panel.offsetWidth;
      panel.classList.add("panel-enter");
    }
  });
  dialog.querySelectorAll("[data-msg]").forEach(hideMessage);
  // Espera a que el modal sea visible: el botón necesita conocer su ancho.
  if (name === "auth") requestAnimationFrame(renderGoogleButton);
}

// Botón oficial de Google (Google Identity Services). El acceso se abre desde
// este sitio, así Google muestra el dominio del club y no el de Supabase.
// El botón de Google apenas permite cambiar su aspecto, así que se coloca
// transparente sobre el nuestro: se ve nuestro diseño y Google recibe el toque.
// Si no se puede cargar, el toque llega al nuestro, que usa la redirección.
let googleBtnState = "pendiente"; // pendiente | cargando | listo

async function renderGoogleButton() {
  const { google, googleClientId, googleOrigenes = [] } = AUTH_CONFIG;
  if (!supabase || !google || !googleClientId || googleBtnState !== "pendiente") return;
  if (!googleOrigenes.includes(window.location.origin)) return;

  googleBtnState = "cargando";
  const box = document.getElementById("google-btn");
  const fallback = document.querySelector('[data-oauth="google"]');
  try {
    await loadScript("https://accounts.google.com/gsi/client");

    // Google recibe el hash y Supabase el valor original: evita que un token
    // robado se pueda reutilizar.
    const nonce = crypto.randomUUID() + crypto.randomUUID();
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(nonce));
    const hashedNonce = [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    window.google.accounts.id.initialize({
      client_id: googleClientId,
      nonce: hashedNonce,
      ux_mode: "popup",
      callback: async ({ credential }) => {
        const { error } = await supabase.auth.signInWithIdToken({
          provider: "google",
          token: credential,
          nonce
        });
        if (error) {
          console.error(error);
          toast("No se pudo iniciar sesión con Google. Intenta de nuevo.", "error");
        }
      }
    });

    box.classList.remove("hidden");
    const ancho = box.clientWidth || fallback.clientWidth || 320;
    window.google.accounts.id.renderButton(box, {
      type: "standard",
      size: "large",
      text: "continue_with",
      shape: "rectangular",
      logo_alignment: "center",
      locale: "es-419",
      width: Math.min(400, Math.max(200, Math.floor(ancho)))
    });
    // El lector de pantalla y el teclado usan solo el botón de Google.
    fallback.tabIndex = -1;
    fallback.setAttribute("aria-hidden", "true");
    googleBtnState = "listo";
  } catch (err) {
    console.error(err);
    box.classList.add("hidden");
    googleBtnState = "pendiente";
  }
}

function openAccount(panel = null, context = "") {
  if (!supabase) {
    toast("Modo demostración: configura Supabase en config.js para usar cuentas.");
    return;
  }
  const target = panel || (currentSession ? "profile" : "auth");
  const contextEl = document.getElementById("auth-context");
  contextEl.textContent = context;
  contextEl.classList.toggle("hidden", !context);

  showPanel(target);
  if (target === "profile") loadProfile();
  openDialog(accountDialog());
}

function switchAuthTab(tab) {
  const isSignup = tab === "signup";
  document.getElementById("tab-login").classList.toggle("active", !isSignup);
  document.getElementById("tab-signup").classList.toggle("active", isSignup);
  document.getElementById("tab-login").setAttribute("aria-selected", String(!isSignup));
  document.getElementById("tab-signup").setAttribute("aria-selected", String(isSignup));
  document.querySelector("#panel-auth .tabs").dataset.active = tab;

  const show = document.getElementById(isSignup ? "form-signup" : "form-login");
  const hide = document.getElementById(isSignup ? "form-login" : "form-signup");
  hide.classList.add("hidden");
  show.classList.remove("hidden", "panel-enter");
  void show.offsetWidth;
  show.classList.add("panel-enter");
}

function updateAccountButton() {
  document.getElementById("account-btn-label").textContent = currentSession ? "Mi cuenta" : "Ingresar";
  document.getElementById("account-btn").classList.toggle("is-guest", !currentSession);
}

function setupAccount() {
  document.getElementById("account-btn").addEventListener("click", () => openAccount());
  document.getElementById("tab-login").addEventListener("click", () => switchAuthTab("login"));
  document.getElementById("tab-signup").addEventListener("click", () => switchAuthTab("signup"));

  accountDialog().querySelectorAll("[data-go]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.go === "profile") loadProfile();
      showPanel(btn.dataset.go);
    });
  });

  // Login social
  document.querySelectorAll("[data-oauth]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      setBusy(btn, true);
      const { error } = await supabase.auth.signInWithOAuth({
        provider: btn.dataset.oauth,
        options: { redirectTo: REDIRECT_URL }
      });
      if (error) {
        setBusy(btn, false);
        toast("Ese método de acceso no está disponible por ahora.", "error");
      }
    });
  });

  // Ingresar con correo
  const loginForm = document.getElementById("form-login");
  const resendBtn = document.getElementById("resend-verification-btn");
  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = loginForm.querySelector("[data-msg]");
    const submit = loginForm.querySelector('[type="submit"]');
    hideMessage(msg);
    resendBtn.classList.add("hidden");

    const email = document.getElementById("login-user-email").value.trim().toLowerCase();
    const password = document.getElementById("login-user-password").value;
    if (!isValidEmail(email) || !password) {
      showMessage(msg, "Escribe un correo y una contraseña válidos.");
      return;
    }

    setBusy(submit, true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(submit, false);

    if (error) {
      if (error.code === "email_not_confirmed" || /not confirmed/i.test(error.message)) {
        showMessage(msg, "Tu correo aún no está verificado. Revisa tu bandeja de entrada y el correo no deseado.");
        resendBtn.classList.remove("hidden");
      } else {
        // Mensaje genérico: no revela si el correo existe
        showMessage(msg, errorMessage(error, "Correo o contraseña incorrectos."));
      }
      return;
    }
    loginForm.reset();
  });

  resendBtn.addEventListener("click", async () => {
    const email = document.getElementById("login-user-email").value.trim().toLowerCase();
    if (!isValidEmail(email)) return;
    setBusy(resendBtn, true);
    await supabase.auth.resend({ type: "signup", email, options: { emailRedirectTo: REDIRECT_URL } });
    setBusy(resendBtn, false);
    resendBtn.classList.add("hidden");
    toast("Si la cuenta existe, te reenviamos el correo de verificación.", "success");
  });

  // Crear cuenta
  const signupForm = document.getElementById("form-signup");
  signupForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = signupForm.querySelector("[data-msg]");
    const submit = signupForm.querySelector('[type="submit"]');
    hideMessage(msg);

    const nombre = document.getElementById("signup-name").value.trim().slice(0, 120);
    const email = document.getElementById("signup-email").value.trim().toLowerCase();
    const password = document.getElementById("signup-password").value;
    const password2 = document.getElementById("signup-password2").value;

    if (nombre.length < 2) return showMessage(msg, "Escribe tu nombre.");
    if (!isValidEmail(email)) return showMessage(msg, "Escribe un correo válido.");
    const problem = passwordProblem(password);
    if (problem) return showMessage(msg, problem);
    if (password !== password2) return showMessage(msg, "Las contraseñas no coinciden.");

    setBusy(submit, true);
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: REDIRECT_URL, data: { nombre } }
    });
    setBusy(submit, false);

    if (error) {
      if (/password/i.test(error.message)) {
        showMessage(msg, "Esa contraseña es muy débil o común. Prueba otra.");
      } else {
        showMessage(msg, errorMessage(error, "No se pudo crear la cuenta."));
      }
      return;
    }

    signupForm.reset();
    if (!data.session) {
      // Verificación obligatoria por correo
      document.getElementById("verify-email").textContent = email;
      showPanel("verify");
    }
  });

  // Olvidé mi contraseña
  const forgotForm = document.getElementById("form-forgot");
  forgotForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = forgotForm.querySelector("[data-msg]");
    const submit = forgotForm.querySelector('[type="submit"]');
    const email = document.getElementById("forgot-email").value.trim().toLowerCase();
    if (!isValidEmail(email)) return showMessage(msg, "Escribe un correo válido.");

    setBusy(submit, true);
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: REDIRECT_URL });
    setBusy(submit, false);
    if (error && (error.status === 429 || /rate limit/i.test(error.message))) {
      return showMessage(msg, errorMessage(error));
    }
    // Mismo mensaje exista o no la cuenta (evita enumerar usuarios)
    showMessage(msg, "Si el correo está registrado, recibirás un enlace para restablecer tu contraseña. Revisa también el correo no deseado.", true);
    forgotForm.reset();
  });

  // Nueva contraseña
  const newPassForm = document.getElementById("form-new-password");
  newPassForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = newPassForm.querySelector("[data-msg]");
    const submit = newPassForm.querySelector('[type="submit"]');
    const password = document.getElementById("new-password").value;
    const password2 = document.getElementById("new-password2").value;
    const problem = passwordProblem(password);
    if (problem) return showMessage(msg, problem);
    if (password !== password2) return showMessage(msg, "Las contraseñas no coinciden.");

    setBusy(submit, true);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(submit, false);
    if (error) {
      return showMessage(msg, errorMessage(error, "No se pudo cambiar la contraseña. Solicita un enlace nuevo."));
    }
    newPassForm.reset();
    toast("Contraseña actualizada.", "success");
    showPanel("profile");
    loadProfile();
  });

  // Nombre y teléfono antes de la primera reserva
  const datosForm = document.getElementById("form-datos");
  datosForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = datosForm.querySelector("[data-msg]");
    const submit = datosForm.querySelector('[type="submit"]');
    const nombre = document.getElementById("datos-name").value.trim().slice(0, 120);
    const telefono = document.getElementById("datos-phone").value.trim().slice(0, 30);
    hideMessage(msg);
    if (!nombreCompleto(nombre)) return showMessage(msg, "Escribe tu nombre y apellido.");
    if (!telefonoValido(telefono)) {
      return showMessage(msg, "Escribe un teléfono válido, por ejemplo 9999-9999.");
    }
    if (!currentSession) return showPanel("auth");

    setBusy(submit, true);
    const { error } = await supabase
      .from("perfiles")
      .update({ nombre, telefono })
      .eq("id", currentSession.user.id);
    setBusy(submit, false);
    if (error) return showMessage(msg, "No se pudieron guardar tus datos. Intenta de nuevo.");

    const slot = slotSinDatos;
    slotSinDatos = null;
    closeDialog(accountDialog());
    if (slot) requestHold(slot, null, true);
  });

  // Perfil: datos, QR, cerrar sesión
  const profileForm = document.getElementById("form-profile");
  profileForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = profileForm.querySelector("[data-msg]");
    const submit = profileForm.querySelector('[type="submit"]');
    const nombre = document.getElementById("profile-name-input").value.trim().slice(0, 120) || null;
    const telefono = document.getElementById("profile-phone-input").value.trim().slice(0, 30) || null;
    if (telefono && !telefonoValido(telefono)) {
      return showMessage(msg, "Escribe un teléfono válido.");
    }

    setBusy(submit, true);
    const { error } = await supabase
      .from("perfiles")
      .update({ nombre, telefono })
      .eq("id", currentSession.user.id);
    setBusy(submit, false);
    if (error) return showMessage(msg, "No se pudieron guardar tus datos.");
    showMessage(msg, "Datos guardados.", true);
    document.getElementById("profile-name").textContent = nombre || currentSession.user.email;
  });

  document.getElementById("qr-regenerate-btn").addEventListener("click", async () => {
    if (!window.confirm("Tu código QR actual dejará de funcionar. ¿Generar uno nuevo?")) return;
    const { data, error } = await supabase.rpc("regenerar_qr");
    if (error) return toast("No se pudo generar el código.", "error");
    renderQr(data);
    toast("Nuevo código QR generado.", "success");
  });

  document.getElementById("logout-user-btn").addEventListener("click", async () => {
    await supabase.auth.signOut();
    closeDialog(accountDialog());
    toast("Sesión cerrada.");
  });

  // Eliminar cuenta (doble confirmación: escribir ELIMINAR)
  const deleteInput = document.getElementById("delete-confirm");
  const deleteBtn = document.getElementById("delete-submit");
  deleteInput.addEventListener("input", () => {
    deleteBtn.disabled = deleteInput.value.trim() !== "ELIMINAR";
  });

  document.getElementById("form-delete").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = e.target.querySelector("[data-msg]");
    if (deleteInput.value.trim() !== "ELIMINAR") return;

    setBusy(deleteBtn, true);
    // RPC segura: solo puede borrar la cuenta de quien la llama (auth.uid()).
    const { error } = await supabase.rpc("eliminar_mi_cuenta", {
      p_confirmacion: "ELIMINAR"
    });
    setBusy(deleteBtn, false);
    if (error) {
      console.error("eliminar_mi_cuenta", error);
      return showMessage(msg, "No se pudo eliminar la cuenta. Intenta más tarde o contáctanos.");
    }
    await supabase.auth.signOut({ scope: "local" });
    e.target.reset();
    deleteBtn.disabled = true;
    closeDialog(accountDialog());
    toast("Tu cuenta fue eliminada.", "success");
  });
}

// ======================================================
// PERFIL: PELOTAS, QR Y RESERVAS
// ======================================================
async function loadProfile() {
  if (!currentSession) return;
  const user = currentSession.user;

  const { data: perfil } = await supabase
    .from("perfiles")
    .select("nombre, telefono, pelotas, qr_token")
    .eq("id", user.id)
    .maybeSingle();

  const nombre = perfil?.nombre || user.user_metadata?.nombre || user.user_metadata?.full_name || "";
  document.getElementById("profile-name").textContent = nombre || user.email;
  document.getElementById("profile-email").textContent = user.email || "";
  document.getElementById("profile-avatar").textContent = (nombre || user.email || "?")
    .trim()
    .charAt(0)
    .toUpperCase();
  document.getElementById("profile-name-input").value = perfil?.nombre || "";
  document.getElementById("profile-phone-input").value = perfil?.telefono || "";

  renderLoyalty(perfil?.pelotas || 0);
  shownPelotas = perfil?.pelotas || 0;
  updateFreeGameButton();
  if (perfil?.qr_token) renderQr(perfil.qr_token);
  loadMyBookings();
}

function renderLoyalty(pelotas) {
  const goal = BUSINESS_CONFIG.lealtad.pelotasPorPremio;
  const premios = Math.floor(pelotas / goal);
  const progreso = pelotas % goal;

  document.getElementById("loyalty-count").textContent = progreso;
  const bar = document.getElementById("loyalty-progress");
  bar.style.transform = "scaleX(0)";
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      bar.style.transform = `scaleX(${progreso / goal})`;
    });
  });

  const balls = document.getElementById("loyalty-balls");
  balls.innerHTML = Array.from(
    { length: goal },
    (_, i) => `<span class="ball${i < progreso ? " filled" : ""}" style="--i:${i}"></span>`
  ).join("");

  const faltan = goal - progreso;
  document.getElementById("loyalty-text").textContent =
    premios > 0
      ? `¡Tienes ${premios === 1 ? "un juego gratis" : `${premios} juegos gratis`}! Elige un horario disponible y toca “Usar mi juego gratis”.`
      : `Te ${faltan === 1 ? "falta 1 pelota" : `faltan ${faltan} pelotas`} para tu próximo juego gratis.`;
}

async function renderQr(token) {
  const box = document.getElementById("profile-qr");
  try {
    await loadScript("./assets/vendor/qrcode-generator-1.4.4.js");
    const qr = window.qrcode(0, "M");
    qr.addData(`${QR_PREFIX}${token}`);
    qr.make();
    const img = document.createElement("img");
    img.src = qr.createDataURL(6, 8);
    img.alt = "Tu código QR personal";
    img.width = 168;
    img.height = 168;
    box.replaceChildren(img);
  } catch (err) {
    console.error(err);
    box.textContent = "No se pudo mostrar el QR.";
  }
}

// Lo que falta pagar en el club cuando se pagó la mitad en línea.
function saldoDe(r) {
  if (!r.pagado_en || r.saldo_cobrado_en || r.monto_pagado == null) return 0;
  return Math.max(0, Number(r.monto) - Number(r.monto_pagado));
}

async function loadMyBookings() {
  loadMisPaquetes();
  const list = document.getElementById("profile-bookings");
  const { data, error } = await supabase
    .from("reservas")
    .select("cancha_id, fecha, hora_inicio, hora_fin, estado, reservado_hasta, pagado_en, pagado_con_pelotas, monto, monto_pagado, saldo_cobrado_en" + columnasClase())
    .eq("usuario_id", currentSession.user.id)
    .gte("fecha", getTodayISO())
    .in("estado", ACTIVE_STATES)
    .order("fecha", { ascending: true })
    .order("hora_inicio", { ascending: true })
    .limit(20);

  if (error) {
    list.innerHTML = `<p class="muted small">No se pudieron cargar tus reservas.</p>`;
    return;
  }

  const vigentes = (data || []).filter(
    (r) => r.estado === "confirmado" || new Date(r.reservado_hasta) > new Date()
  );
  if (!vigentes.length) {
    list.innerHTML = `<p class="muted small">Aún no tienes reservas próximas.</p>`;
    return;
  }

  list.innerHTML = vigentes
    .map((r) => {
      const court = courtsCache.find((c) => c.id === Number(r.cancha_id));
      const tag =
        r.estado === "confirmado"
          ? `<span class="booking-tag confirmado">${
              r.pagado_con_pelotas
                ? "Juego gratis"
                : saldoDe(r) > 0
                  ? `Debes ${formatMoney(saldoDe(r))}`
                  : r.pagado_en || r.paquete_id
                    ? "Pagada"
                    : "Confirmada"
            }</span>`
          : `<span class="booking-tag retenido">Pendiente de pago</span>`;
      return `
        <div class="mini-booking">
          <div>
            <strong>${r.es_clase ? `${claseLabel(r)} · ` : ""}${escapeHtml(courtLabel(court))}</strong>
            <span class="muted small">${formatDateReadable(r.fecha)} · ${normalizeTime(
              r.hora_inicio
            )}–${normalizeTime(r.hora_fin)}</span>
          </div>
          ${tag}
        </div>`;
    })
    .join("");
}

// Saldo de pelotas en vivo: si el admin suma o canjea en el club, el perfil
// abierto se actualiza solo, sin recargar la página.
let shownPelotas = null;

function profileIsOpen() {
  const panel = document.getElementById("panel-profile");
  return accountDialog().open && !panel.classList.contains("hidden");
}

function applyPelotas(pelotas) {
  if (typeof pelotas !== "number" || pelotas === shownPelotas) return;
  const antes = shownPelotas;
  shownPelotas = pelotas;
  renderLoyalty(pelotas);
  updateFreeGameButton();
  if (profileIsOpen()) loadMyBookings();
  if (antes !== null && pelotas > antes) {
    const n = pelotas - antes;
    toast(`¡Sumaste ${n} pelota${n > 1 ? "s" : ""}! Ahora tienes ${pelotas}.`, "success");
  }
}

async function refreshPelotas() {
  if (!supabase || !currentSession || document.hidden) return;
  const { data } = await supabase
    .from("perfiles")
    .select("pelotas")
    .eq("id", currentSession.user.id)
    .maybeSingle();
  if (data) applyPelotas(data.pelotas);
}

// Realtime: cambios del perfil propio llegan al instante (RLS filtra la fila).
// Si Realtime no está activo, el sondeo de refreshPelotas lo cubre.
let perfilChannel = null;
let perfilChannelUser = null;
let perfilRealtimeOk = false;

function syncPerfilRealtime(session) {
  const uid = session?.user?.id || null;
  if (!supabase?.channel || uid === perfilChannelUser) return;
  if (perfilChannel) supabase.removeChannel(perfilChannel);
  perfilChannel = null;
  perfilRealtimeOk = false;
  perfilChannelUser = uid;
  if (!uid) {
    shownPelotas = null;
    return;
  }
  perfilChannel = supabase
    .channel(`perfil-${uid}`)
    .on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "perfiles", filter: `id=eq.${uid}` },
      (payload) => applyPelotas(payload.new?.pelotas)
    )
    .subscribe((status) => {
      perfilRealtimeOk = status === "SUBSCRIBED";
    });
  refreshPelotas();
}

setInterval(() => {
  if (profileIsOpen() || !perfilRealtimeOk) refreshPelotas();
}, 8000);
document.addEventListener("visibilitychange", refreshPelotas);

function refreshProfileIfOpen() {
  const panel = document.getElementById("panel-profile");
  if (accountDialog().open && !panel.classList.contains("hidden")) loadProfile();
}

// ======================================================
// CAMBIOS DE SESIÓN
// ======================================================
async function handleAuthChange(event, session) {
  currentSession = session;
  updateAccountButton();
  syncPerfilRealtime(session);

  if (event === "PASSWORD_RECOVERY") {
    openAccount("new-password");
    return;
  }

  if (event === "SIGNED_IN") {
    if (URL_INICIAL.get("type") === "signup" && !handleAuthChange.verifiedShown) {
      handleAuthChange.verifiedShown = true;
      toast("¡Correo verificado! Ya puedes reservar.", "success");
    }

    if (pendingSlot) {
      const slot = pendingSlot;
      pendingSlot = null;
      closeDialog(accountDialog());
      requestHold(slot);
    } else if (accountDialog().open) {
      const authPanel = document.getElementById("panel-auth");
      if (!authPanel.classList.contains("hidden")) {
        showPanel("profile");
        loadProfile();
      }
    }
  }

  if (event === "SIGNED_OUT") {
    clearHold();
    pendingSlot = null;
    slotSinDatos = null;
    if (accountDialog().open) showPanel("auth");
  }

  if (isAdminRoute() && (event === "SIGNED_IN" || event === "SIGNED_OUT")) {
    syncAdminSession();
  }
}

// Errores de enlaces de correo vencidos o inválidos (#error=...)
function handleAuthUrlErrors() {
  if (!URL_INICIAL.get("error")) return;
  const code = URL_INICIAL.get("error_code") || "";
  toast(
    code === "otp_expired"
      ? "El enlace expiró o ya fue usado. Solicita uno nuevo."
      : "No se pudo completar el acceso. Intenta de nuevo.",
    "error"
  );
  history.replaceState(null, "", REDIRECT_URL);
}

// ======================================================
// PANEL DE ADMINISTRADOR (ROL VERIFICADO EN EL SERVIDOR)
// ======================================================
function populateTimeSelects() {
  const startSelect = document.getElementById("booking-start");
  const endSelect = document.getElementById("booking-end");

  const { apertura, cierre } = weeklyRange();

  const startOptions = [];
  const endOptions = [];

  for (let t = apertura; t <= cierre; t += 30) {
    const val = minutesToTime(t);
    if (t < cierre) startOptions.push(`<option value="${val}">${val}</option>`);
    if (t > apertura) endOptions.push(`<option value="${val}">${val}</option>`);
  }

  startSelect.innerHTML = startOptions.join("");
  endSelect.innerHTML = endOptions.join("");
  endSelect.value = minutesToTime(Math.min(apertura + durationFor("padel"), cierre));
}

function populateCourtSelect() {
  const select = document.getElementById("booking-court");
  select.innerHTML = courtsCache
    .map((c) => `<option value="${c.id}">${escapeHtml(courtLabel(c))}</option>`)
    .join("");
}

function showAdminBox(box) {
  ["admin-login-box", "admin-denied-box", "admin-dashboard"].forEach((id) => {
    document.getElementById(id).classList.toggle("hidden", id !== box);
  });
}

async function syncAdminSession() {
  const loginError = document.getElementById("login-error");

  if (!supabase) {
    showAdminBox("admin-login-box");
    showMessage(
      loginError,
      "Configura la URL y anon key de Supabase en config.js para habilitar el acceso."
    );
    return;
  }

  const {
    data: { session }
  } = await supabase.auth.getSession();

  if (!session?.user) {
    stopScanner();
    showAdminBox("admin-login-box");
    return;
  }

  // El rol se consulta al servidor. Aunque alguien manipule este JS, las
  // políticas RLS y las RPC rechazan cualquier acción sin rol admin.
  const { data: esAdmin, error } = await supabase.rpc("es_admin");
  if (error || !esAdmin) {
    stopScanner();
    document.getElementById("admin-denied-email").textContent = session.user.email || "";
    document.getElementById("admin-denied-detail").textContent = error
      ? `No se pudo verificar el rol (${error.code || error.message}). Revisa que la migración SQL se haya ejecutado completa.`
      : "Esta cuenta inició sesión, pero su correo no está en la tabla admins.";
    showAdminBox("admin-denied-box");
    return;
  }

  showAdminBox("admin-dashboard");
  document.getElementById("admin-user-email").textContent = session.user.email;
  await fetchCourts();
  populateCourtSelect();
  await loadAdminBookings();
}

// Qué hacer con los pagos en línea que no confirmaron una reserva.
const PAGOS_POR_REVISAR = {
  conflicto_reembolsar: ["Devolver", "Pagó tarde y otra persona ya tenía el horario."],
  pago_duplicado_revisar: ["Pago repetido", "Esa reserva ya estaba pagada. Revisa si hay que devolver este cobro."],
  monto_insuficiente: ["Monto incorrecto", "Pagó menos de lo esperado y la reserva no se confirmó."],
  referencia_desconocida: ["Sin reserva", "No se encontró la reserva de este pago. Búscalo en PixelPay."]
};

// Las listas del panel vienen de RPC que no dicen si una reserva es clase: aquí
// se agrega `clase` (texto del paquete, si tiene) a las filas que lo son.
async function marcarClases(reservas, pagos = []) {
  if (!tarifasClases.length) return;
  const paquete = "es_clase, paquetes_clases(personas, clases)";
  const marcar = (fila, info) => {
    if (info?.es_clase) fila.clase = info.paquetes_clases ? paqueteLabel(info.paquetes_clases) : "Clase";
  };
  await Promise.all([
    reservas.length &&
      supabase
        .from("reservas")
        .select(`id, ${paquete}`)
        .eq("es_clase", true)
        .in("id", [...new Set(reservas.map((x) => x.id))])
        .then(({ data }) =>
          reservas.forEach((x) => marcar(x, data?.find((d) => Number(d.id) === Number(x.id))))
        ),
    pagos.length &&
      supabase
        .from("pagos")
        .select(`id, reservas(${paquete})`)
        .in("id", pagos.map((x) => x.id))
        .then(({ data }) =>
          pagos.forEach((x) => marcar(x, data?.find((d) => Number(d.id) === Number(x.id))?.reservas))
        )
  ]);
}
const CLASE_TAG = `<span class="booking-tag reserva">Clase</span>`;

// Saldos por cobrar y pagos por revisar, sin importar la fecha.
let pendientesMostrados = null;
async function loadPendientes() {
  const box = document.getElementById("admin-pending");
  const { data, error } = await supabase.rpc("admin_pendientes");
  if (error) {
    // Sin la migración 20261228000000 la sección no se muestra.
    if (error.code !== "PGRST202") console.error("Error cargando pendientes:", error);
    if (error.code === "PGRST202" || pendientesMostrados === null) box.classList.add("hidden");
    return;
  }

  const saldos = data?.saldos || [];
  const pagos = data?.pagos || [];
  await marcarClases(saldos, pagos);

  // Si no cambió nada no se redibuja: evita perder un toque en un botón.
  const firma = JSON.stringify(data) + getTodayISO();
  if (firma === pendientesMostrados) return;
  pendientesMostrados = firma;

  box.classList.remove("hidden");

  const total = saldos.reduce((suma, s) => suma + Number(s.saldo), 0);
  document.getElementById("admin-pending-summary").textContent =
    [
      saldos.length &&
        `${formatMoney(total)} por cobrar en ${saldos.length} ${saldos.length === 1 ? "reserva" : "reservas"}`,
      pagos.length && `${pagos.length} ${pagos.length === 1 ? "pago" : "pagos"} por revisar`
    ]
      .filter(Boolean)
      .join(" · ") || "Todo al día: nadie debe y no hay pagos por revisar.";

  const horario = (x) => {
    if (!x.fecha) return "";
    const court = courtsCache.find((c) => c.id === Number(x.cancha_id));
    const cancha = court ? courtLabel(court) : `Cancha #${Number(x.cancha_id)}`;
    return `${cancha} · ${formatDateReadable(x.fecha)} · ${x.hora_inicio}–${x.hora_fin}`;
  };
  const cliente = (x) =>
    escapeHtml([x.nombre || "Sin nombre registrado", x.telefono, x.email].filter(Boolean).join(" · ")) +
    (x.clase ? `<br />${escapeHtml(x.clase)}` : "");
  const hoy = getTodayISO();

  const htmlPagos = pagos.map((p) => {
    const [etiqueta, detalle] = PAGOS_POR_REVISAR[p.estado] || ["Revisar", ""];
    const monto = p.monto === null ? "Monto desconocido" : formatMoney(Number(p.monto));
    const recibido = new Date(p.recibido_en).toLocaleString("es-HN", {
      timeZone: CLUB_TZ,
      dateStyle: "short",
      timeStyle: "short"
    });
    return `
      <div class="booking-item">
        <div class="booking-item-top">
          <strong>${escapeHtml(monto)}${p.fecha ? ` · ${escapeHtml(horario(p))}` : ""}</strong>
          <span class="booking-tags">${p.clase ? CLASE_TAG : ""}<span class="booking-tag devolver">${etiqueta}</span></span>
        </div>
        <div class="booking-meta">
          ${p.fecha ? `${cliente(p)}<br />` : ""}${detalle}<br />
          Pagado el ${escapeHtml(recibido)} · Transacción <span class="pending-ref">${escapeHtml(p.transaccion_id)}</span>
        </div>
        <div class="booking-actions">
          <button type="button" class="btn btn-outline btn-sm" data-pago="${Number(p.id)}">Marcar como resuelto</button>
        </div>
      </div>`;
  });

  const htmlSaldos = saldos.map(
    (s) => `
      <div class="booking-item">
        <div class="booking-item-top">
          <strong>${escapeHtml(horario(s))}</strong>
          <span class="booking-tags">
            ${s.clase ? CLASE_TAG : ""}
            ${s.fecha < hoy ? `<span class="booking-tag devolver">Ya pasó</span>` : ""}
            ${s.fecha === hoy ? `<span class="booking-tag confirmado">Hoy</span>` : ""}
            <span class="booking-tag saldo">Debe ${formatMoney(Number(s.saldo))}</span>
          </span>
        </div>
        <div class="booking-meta">${cliente(s)}</div>
        <div class="booking-actions">
          <button type="button" class="btn btn-primary btn-sm" data-saldo="${Number(s.id)}" data-monto="${Number(
            s.saldo
          )}">Cobrar ${formatMoney(Number(s.saldo))}</button>
        </div>
      </div>`
  );

  const list = document.getElementById("admin-pending-list");
  list.innerHTML = [...htmlPagos, ...htmlSaldos].join("");
  list.querySelectorAll("[data-saldo]").forEach((btn) => {
    btn.addEventListener("click", () =>
      collectBalance(Number(btn.dataset.saldo), Number(btn.dataset.monto), btn)
    );
  });
  list.querySelectorAll("[data-pago]").forEach((btn) => {
    btn.addEventListener("click", () => resolvePayment(Number(btn.dataset.pago), btn));
  });
}

async function resolvePayment(id, btn) {
  if (
    !window.confirm(
      "¿Ya devolviste el dinero o aclaraste este pago con el cliente? Esto solo lo quita de la lista: no devuelve dinero."
    )
  )
    return;
  setBusy(btn, true);
  const { error } = await supabase.rpc("admin_resolver_pago", { p_pago_id: id });
  setBusy(btn, false);
  if (error) return toast(errorMessage(error, "No se pudo guardar."), "error");
  toast("Pago marcado como resuelto.", "success");
  loadPendientes();
}

// ---------- Cierres del club ----------
const closureDatesLabel = (c) =>
  c.fecha_inicio === c.fecha_fin
    ? formatDateReadable(c.fecha_inicio)
    : `Del ${formatDateReadable(c.fecha_inicio)} al ${formatDateReadable(c.fecha_fin)}`;

function affectedListHtml(reservas) {
  return `<ul class="affected-list">${reservas
    .map((r) => {
      const court = courtsCache.find((c) => c.id === Number(r.cancha_id));
      const cliente = [r.nombre || "Sin nombre registrado", r.telefono, r.email]
        .filter(Boolean)
        .join(" · ");
      return `<li><strong>${escapeHtml(formatDateReadable(r.fecha))} · ${escapeHtml(
        r.hora_inicio
      )}–${escapeHtml(r.hora_fin)} · ${escapeHtml(
        court ? courtLabel(court) : `Cancha #${Number(r.cancha_id)}`
      )}${r.clase ? " · Clase" : ""}</strong><br />${escapeHtml(cliente)}${r.estado === "retenido" ? " · <em>pagando ahora</em>" : ""}</li>`;
    })
    .join("")}</ul>`;
}

let cierresMostrados = null;
async function loadCierres() {
  const box = document.getElementById("admin-closures");
  const { data, error } = await supabase.rpc("admin_cierres");
  if (error) {
    // Sin la migración 20261229000000 la sección no se muestra.
    if (error.code !== "PGRST202") console.error("Error cargando cierres:", error);
    if (error.code === "PGRST202" || cierresMostrados === null) box.classList.add("hidden");
    return;
  }
  await marcarClases((data || []).flatMap((c) => c.reservas));
  const firma = JSON.stringify(data);
  if (firma === cierresMostrados) return;
  cierresMostrados = firma;
  box.classList.remove("hidden");

  const list = document.getElementById("closures-list");
  list.innerHTML = (data || [])
    .map((c) => {
      const n = c.reservas.length;
      return `
        <div class="booking-item">
          <div class="booking-item-top">
            <strong>${escapeHtml(closureDatesLabel(c))}, ${escapeHtml(closureHoursLabel(c))}</strong>
            <span class="booking-tags"><span class="booking-tag bloqueo">Cerrado</span></span>
          </div>
          <div class="booking-meta">${escapeHtml(closureCourtsLabel(c.canchas))}${
        c.motivo ? ` · ${escapeHtml(c.motivo)}` : ""
      }</div>
          ${
            n
              ? `<details class="closure-pending" data-cierre="${Number(c.id)}"><summary>${n} ${
                  n === 1 ? "reserva sigue en pie" : "reservas siguen en pie"
                }: avísales</summary>${affectedListHtml(c.reservas)}</details>`
              : ""
          }
          <div class="booking-actions">
            <button type="button" class="btn btn-outline btn-sm" data-quitar-cierre="${Number(c.id)}">Volver a abrir</button>
          </div>
        </div>`;
    })
    .join("");

  list.querySelectorAll("[data-quitar-cierre]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!window.confirm("¿Volver a abrir? Los clientes podrán reservar en esas fechas de nuevo.")) return;
      setBusy(btn, true);
      const { error: err } = await supabase.rpc("admin_quitar_cierre", {
        p_cierre_id: Number(btn.dataset.quitarCierre)
      });
      setBusy(btn, false);
      if (err) return toast(errorMessage(err, "No se pudo volver a abrir."), "error");
      toast("Listo: ya se puede reservar de nuevo.", "success");
      loadCierres();
      loadPublicAvailability();
    });
  });
}

function setupCierres() {
  const el = (id) => document.getElementById(id);
  const form = el("closure-form");
  const feedback = el("closure-feedback");
  const affected = el("closure-affected");
  const submit = el("closure-submit");
  let revisado = null; // datos ya revisados con el admin: el siguiente toque cierra

  const { apertura, cierre } = weeklyRange();
  const horas = [];
  for (let t = apertura; t <= cierre; t += 30) horas.push(minutesToTime(t));
  const opciones = (lista) => lista.map((h) => `<option value="${h}">${h}</option>`).join("");
  el("closure-start").innerHTML = opciones(horas.slice(0, -1));
  el("closure-end").innerHTML = opciones(horas.slice(1));
  el("closure-end").value = horas.at(-1);

  const reiniciar = () => {
    revisado = null;
    affected.classList.add("hidden");
    affected.innerHTML = "";
    submit.textContent = "Cerrar";
    hideMessage(feedback);
  };
  const fechasIniciales = () => {
    const hoy = getTodayISO();
    ["closure-from", "closure-to"].forEach((id) => {
      el(id).min = hoy;
      el(id).value = hoy;
    });
  };
  fechasIniciales();

  form.addEventListener("input", reiniciar);
  el("closure-from").addEventListener("change", () => {
    const desde = el("closure-from").value;
    el("closure-to").min = desde || getTodayISO();
    if (desde && el("closure-to").value < desde) el("closure-to").value = desde;
  });
  el("closure-all-day").addEventListener("change", (e) => {
    el("closure-hours").classList.toggle("hidden", e.target.checked);
  });
  el("closure-scope").addEventListener("change", (e) => {
    const box = el("closure-courts");
    const elegir = e.target.value === "custom";
    box.classList.toggle("hidden", !elegir);
    if (elegir) {
      box.querySelectorAll("label").forEach((l) => l.remove());
      box.insertAdjacentHTML(
        "beforeend",
        courtsCache
          .map(
            (c) =>
              `<label class="check-row"><input type="checkbox" value="${Number(c.id)}" /> ${escapeHtml(courtLabel(c))}</label>`
          )
          .join("")
      );
    }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const todoElDia = el("closure-all-day").checked;
    const alcance = el("closure-scope").value;
    const canchas =
      alcance === "all"
        ? null
        : alcance === "custom"
          ? [...el("closure-courts").querySelectorAll("input:checked")].map((i) => Number(i.value))
          : courtsCache.filter((c) => c.tipo === alcance).map((c) => c.id);
    const datos = {
      p_fecha_inicio: el("closure-from").value,
      p_fecha_fin: el("closure-to").value,
      p_hora_inicio: todoElDia ? null : el("closure-start").value,
      p_hora_fin: todoElDia ? null : el("closure-end").value,
      p_canchas: canchas
    };

    if (!datos.p_fecha_inicio || !datos.p_fecha_fin) return showMessage(feedback, "Elige las fechas.");
    if (datos.p_fecha_fin < datos.p_fecha_inicio || datos.p_fecha_fin < getTodayISO()) {
      return showMessage(feedback, "La fecha final no puede ser anterior al inicio ni a hoy.");
    }
    if (!todoElDia && datos.p_hora_fin <= datos.p_hora_inicio) {
      return showMessage(feedback, "La hora final debe ser después de la hora de inicio.");
    }
    if (canchas && !canchas.length) return showMessage(feedback, "Elige al menos una cancha.");
    hideMessage(feedback);

    // Primer toque: muestra a quién hay que avisar. Segundo toque: cierra.
    const firma = JSON.stringify(datos);
    if (revisado !== firma) {
      setBusy(submit, true);
      const { data, error } = await supabase.rpc("admin_revisar_cierre", datos);
      if (!error) await marcarClases(data || []);
      setBusy(submit, false);
      if (error) return showMessage(feedback, errorMessage(error, "No se pudo revisar el cierre."));
      const n = (data || []).length;
      const resumen = `${closureDatesLabel({ fecha_inicio: datos.p_fecha_inicio, fecha_fin: datos.p_fecha_fin })}, ${closureHoursLabel({ hora_inicio: datos.p_hora_inicio, hora_fin: datos.p_hora_fin })}. ${closureCourtsLabel(canchas)}.`;
      affected.innerHTML = `<p><strong>${escapeHtml(resumen)}</strong></p>${
        n
          ? `<p>Ya hay ${n} ${n === 1 ? "reserva" : "reservas"}. <strong>No se cancelan solas</strong>: avísales tú.</p>${affectedListHtml(data)}`
          : "<p>No hay reservas en ese horario.</p>"
      }`;
      affected.classList.remove("hidden");
      submit.textContent = "Confirmar cierre";
      revisado = firma;
      return;
    }

    setBusy(submit, true);
    const { error } = await supabase.rpc("admin_crear_cierre", {
      ...datos,
      p_motivo: el("closure-reason").value.trim() || null
    });
    setBusy(submit, false);
    if (error) return showMessage(feedback, errorMessage(error, "No se pudo cerrar."));
    form.reset();
    reiniciar();
    fechasIniciales();
    el("closure-end").value = horas.at(-1);
    el("closure-hours").classList.add("hidden");
    el("closure-courts").classList.add("hidden");
    el("closure-details").open = false;
    toast("Cierre guardado. Nadie podrá reservar en ese horario.", "success");
    loadCierres();
    loadPublicAvailability();
  });
}

async function loadAdminBookings({ silencioso = false } = {}) {
  if (!supabase) return;
  loadPendientes();
  loadCierres();
  loadPaquetesAdmin();

  const filterDate = document.getElementById("admin-filter-date").value || getTodayISO();
  const listEl = document.getElementById("admin-bookings-list");
  const statusEl = document.getElementById("admin-list-status");

  hideMessage(statusEl);
  if (!silencioso) {
    listEl.innerHTML = `<p class="muted">Cargando reservas...</p>`;
  }

  const { data, error } = await supabase
    .from("reservas")
    .select(
      "id, cancha_id, fecha, hora_inicio, hora_fin, nombre_cliente, telefono_cliente, tipo, estado, reservado_hasta, origen, pagado_en, pagado_con_pelotas, asistencia_en, monto, monto_pagado, saldo_cobrado_en" +
        columnasClase().replace(", id", "")
    )
    .eq("fecha", filterDate)
    .in("estado", ACTIVE_STATES)
    .order("hora_inicio", { ascending: true });

  if (error) {
    console.error("Error cargando reservas admin:", error);
    showMessage(statusEl, "Error al cargar las reservas del día.");
    listEl.innerHTML = "";
    return;
  }

  // Oculta retenciones vencidas
  currentAdminBookings = (data || []).filter(
    (r) => r.estado === "confirmado" || new Date(r.reservado_hasta) > new Date()
  );

  if (currentAdminBookings.length === 0) {
    listEl.innerHTML = `<p class="muted">No hay reservas ni bloqueos para el ${formatDateReadable(
      filterDate
    )}.</p>`;
    return;
  }

  listEl.innerHTML = currentAdminBookings
    .map((item) => {
      const court = courtsCache.find((c) => c.id === Number(item.cancha_id));
      const label = court ? courtLabel(court) : `Cancha #${item.cancha_id}`;

      const start = normalizeTime(item.hora_inicio);
      const end = normalizeTime(item.hora_fin);
      const clientInfo = item.nombre_cliente
        ? escapeHtml(item.nombre_cliente)
        : "Sin nombre registrado";
      const phoneInfo = item.telefono_cliente
        ? ` · ${escapeHtml(item.telefono_cliente)}`
        : "";
      const tipo = item.tipo === "bloqueo" ? "bloqueo" : "reserva";

      const extraTags = [
        item.estado === "retenido" ? `<span class="booking-tag retenido">Retenido</span>` : "",
        saldoDe(item) > 0
          ? `<span class="booking-tag saldo">Debe ${formatMoney(saldoDe(item))}</span>`
          : item.pagado_en
            ? `<span class="booking-tag confirmado">Pagada${item.saldo_cobrado_en ? "" : " en línea"}</span>`
            : "",
        item.pagado_con_pelotas ? `<span class="booking-tag confirmado">Juego gratis</span>` : "",
        item.origen === "web" && !item.pagado_en && !item.paquete_id && item.estado === "confirmado"
          ? `<span class="booking-tag confirmado">Web</span>`
          : "",
        item.asistencia_en ? `<span class="booking-tag asistio">Asistió</span>` : ""
      ].join("");

      return `
        <div class="booking-item" data-id="${Number(item.id)}">
          <div class="booking-item-top">
            <strong>${escapeHtml(label)} (${start} - ${end})</strong>
            <span class="booking-tags">
              <span class="booking-tag ${tipo}">${
                tipo === "bloqueo" ? "Bloqueo" : item.es_clase ? claseLabel(item) : "Reserva"
              }</span>
              ${extraTags}
            </span>
          </div>
          <div class="booking-meta">
            ${clientInfo}${phoneInfo}${
              item.paquetes_clases ? `<br />${paqueteLabel(item.paquetes_clases)}` : ""
            }
          </div>
          <div class="booking-actions">
            ${
              saldoDe(item) > 0
                ? `<button type="button" class="btn btn-primary btn-sm saldo-booking-btn" data-id="${Number(
                    item.id
                  )}">Cobrar ${formatMoney(saldoDe(item))}</button>`
                : ""
            }
            <button type="button" class="btn btn-outline btn-sm edit-booking-btn" data-id="${Number(item.id)}">
              Editar
            </button>
            <button type="button" class="btn btn-dark btn-sm delete-booking-btn" data-id="${Number(item.id)}">
              Eliminar
            </button>
          </div>
        </div>
      `;
    })
    .join("");

  listEl.querySelectorAll(".edit-booking-btn").forEach((btn) => {
    btn.addEventListener("click", () => startEditBooking(Number(btn.dataset.id)));
  });

  listEl.querySelectorAll(".saldo-booking-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = currentAdminBookings.find((b) => Number(b.id) === Number(btn.dataset.id));
      if (item) collectBalance(Number(item.id), saldoDe(item), btn);
    });
  });

  listEl.querySelectorAll(".delete-booking-btn").forEach((btn) => {
    btn.addEventListener("click", () => deleteBooking(Number(btn.dataset.id)));
  });
}

// El cliente pagó la mitad en línea y entrega el resto en el club.
async function collectBalance(id, saldo, btn) {
  if (!window.confirm(`¿Ya recibiste ${formatMoney(saldo)} en el club?`)) return;
  setBusy(btn, true);
  const { error } = await supabase.rpc("admin_registrar_saldo", { p_reserva_id: id });
  setBusy(btn, false);
  if (error) {
    toast(errorMessage(error, "No se pudo registrar el pago."), "error");
    return;
  }
  toast("Saldo cobrado. La reserva quedó pagada por completo.", "success");
  loadAdminBookings();
}

function resetBookingForm() {
  document.getElementById("booking-id").value = "";
  document.getElementById("booking-form-title").textContent =
    "Nueva reserva o bloqueo";
  document.getElementById("booking-submit-btn").textContent = "Guardar reserva";
  document.getElementById("booking-cancel-edit").classList.add("hidden");
  document.getElementById("booking-type").value = "reserva";
  document.getElementById("booking-type").disabled = false;
  document.getElementById("booking-client-name").value = "";
  document.getElementById("booking-client-phone").value = "";
  document.getElementById("booking-date").value =
    document.getElementById("admin-filter-date").value || getTodayISO();
}

function startEditBooking(id) {
  const item = currentAdminBookings.find((b) => Number(b.id) === id);
  if (!item) return;

  document.getElementById("booking-id").value = item.id;
  document.getElementById("booking-type").value = item.es_clase ? "clase" : item.tipo;
  document.getElementById("booking-type").disabled = Boolean(item.paquete_id);
  document.getElementById("booking-court").value = String(item.cancha_id);
  document.getElementById("booking-date").value = item.fecha;
  document.getElementById("booking-start").value = normalizeTime(item.hora_inicio);
  document.getElementById("booking-end").value = normalizeTime(item.hora_fin);
  document.getElementById("booking-client-name").value = item.nombre_cliente || "";
  document.getElementById("booking-client-phone").value = item.telefono_cliente || "";

  document.getElementById("booking-form-title").textContent = "Editar registro";
  document.getElementById("booking-submit-btn").textContent = "Actualizar registro";
  document.getElementById("booking-cancel-edit").classList.remove("hidden");
  hideMessage(document.getElementById("booking-feedback"));
}

async function deleteBooking(id) {
  if (!supabase) return;
  const dePaquete = currentAdminBookings.find((b) => Number(b.id) === id)?.paquete_id;
  const confirmed = window.confirm(
    `¿Seguro que deseas eliminar este registro? El horario quedará disponible nuevamente.${
      dePaquete ? " El cliente podrá agendar esta clase en otra fecha." : ""
    }`
  );
  if (!confirmed) return;

  const { error } = await supabase.from("reservas").delete().eq("id", id);
  if (error) {
    toast(errorMessage(error, "No se pudo eliminar el registro: " + error.message), "error");
    return;
  }

  await loadAdminBookings();
  await loadPublicAvailability();
}

async function hasClientOverlap(canchaId, fecha, horaInicio, horaFin, excludeId = null) {
  // Verificación previa para mostrar aviso inmediato. La garantía real es la
  // restricción `sin_traslapes` en la base de datos.
  let query = supabase
    .from("reservas")
    .select("id, hora_inicio, hora_fin, estado, reservado_hasta")
    .eq("cancha_id", canchaId)
    .eq("fecha", fecha)
    .in("estado", ACTIVE_STATES);

  if (excludeId) {
    query = query.neq("id", excludeId);
  }

  const { data, error } = await query;
  if (error || !data) return false;

  const newStart = timeToMinutes(horaInicio);
  const newEnd = timeToMinutes(horaFin);

  return data.some((existing) => {
    if (existing.estado === "retenido" && new Date(existing.reservado_hasta) <= new Date()) {
      return false; // retención vencida: no bloquea
    }
    const exStart = timeToMinutes(existing.hora_inicio);
    const exEnd = timeToMinutes(existing.hora_fin);
    return exStart < newEnd && exEnd > newStart;
  });
}

function setupAdminPanel() {
  populateTimeSelects();
  setupCierres();

  const today = getTodayISO();
  const bookingDate = document.getElementById("booking-date");
  const filterDate = document.getElementById("admin-filter-date");
  bookingDate.value = today;
  filterDate.value = today;

  filterDate.addEventListener("change", loadAdminBookings);

  // Al cambiar la hora de inicio o la cancha, propone la hora de fin según la
  // duración del turno de ese deporte (pádel 1 h 30 min, pickleball 1 h).
  const suggestEnd = () => {
    const endSelect = document.getElementById("booking-end");
    const startMin = timeToMinutes(document.getElementById("booking-start").value);
    const court = courtsCache.find(
      (c) => c.id === Number(document.getElementById("booking-court").value)
    );
    const esClase = document.getElementById("booking-type").value === "clase";
    const target = Math.min(startMin + (esClase ? 60 : durationFor(court?.tipo)), weeklyRange().cierre);
    const value = minutesToTime(target);
    if ([...endSelect.options].some((o) => o.value === value)) endSelect.value = value;
  };
  document.getElementById("booking-start").addEventListener("change", suggestEnd);
  document.getElementById("booking-court").addEventListener("change", suggestEnd);
  document.getElementById("booking-type").addEventListener("change", suggestEnd);

  // Login
  const loginForm = document.getElementById("login-form");
  const loginError = document.getElementById("login-error");

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideMessage(loginError);

    if (!supabase) {
      showMessage(loginError, "Supabase no está configurado en config.js.");
      return;
    }

    const email = document.getElementById("login-email").value.trim();
    const password = document.getElementById("login-password").value;
    const submit = loginForm.querySelector('[type="submit"]');

    setBusy(submit, true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(submit, false);
    if (error) {
      showMessage(loginError, errorMessage(error, "Credenciales inválidas o usuario no autorizado."));
      return;
    }

    loginForm.reset();
    await syncAdminSession();
  });

  // Logout
  const logout = async () => {
    if (!supabase) return;
    stopScanner();
    await supabase.auth.signOut();
    await syncAdminSession();
  };
  document.getElementById("logout-btn").addEventListener("click", logout);
  document.getElementById("admin-denied-logout").addEventListener("click", logout);

  // Cancelar edición
  document.getElementById("booking-cancel-edit").addEventListener("click", () => {
    resetBookingForm();
    hideMessage(document.getElementById("booking-feedback"));
  });

  // Guardar / Actualizar reserva o bloqueo
  const bookingForm = document.getElementById("booking-form");
  const feedbackEl = document.getElementById("booking-feedback");

  bookingForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideMessage(feedbackEl);

    if (!supabase) return;

    const editIdRaw = document.getElementById("booking-id").value;
    const editId = editIdRaw ? Number(editIdRaw) : null;
    const tipo = document.getElementById("booking-type").value;
    const cancha_id = Number(document.getElementById("booking-court").value);
    const fecha = document.getElementById("booking-date").value;
    const hora_inicio = document.getElementById("booking-start").value;
    const hora_fin = document.getElementById("booking-end").value;
    const nombre_cliente =
      document.getElementById("booking-client-name").value.trim().slice(0, 120) || null;
    const telefono_cliente =
      document.getElementById("booking-client-phone").value.trim().slice(0, 30) || null;

    if (timeToMinutes(hora_fin) <= timeToMinutes(hora_inicio)) {
      showMessage(
        feedbackEl,
        "La hora de fin debe ser posterior a la hora de inicio."
      );
      return;
    }

    const overlaps = await hasClientOverlap(
      cancha_id,
      fecha,
      hora_inicio,
      hora_fin,
      editId
    );

    if (overlaps) {
      showMessage(
        feedbackEl,
        "Aviso: ya existe una reserva o bloqueo que se traslapa en esa cancha y horario."
      );
      return;
    }

    const payload = {
      cancha_id,
      fecha,
      hora_inicio,
      hora_fin,
      nombre_cliente,
      telefono_cliente,
      tipo: tipo === "clase" ? "reserva" : tipo,
      ...(tarifasClases.length && { es_clase: tipo === "clase" })
    };

    const submit = document.getElementById("booking-submit-btn");
    setBusy(submit, true);
    const query = editId
      ? supabase.from("reservas").update(payload).eq("id", editId)
      : supabase.from("reservas").insert([payload]);

    const { error } = await query;
    setBusy(submit, false);

    if (error) {
      if ((error.message || "").includes("sin_traslapes_clases")) {
        showMessage(feedbackEl, "No se pudo guardar: el entrenador ya tiene otra clase a esa hora.");
        return;
      }
      // Código 23P01 = violación de restricción EXCLUDE (sin_traslapes) en PostgreSQL
      if (error.code === "23P01" || (error.message || "").includes("sin_traslapes")) {
        showMessage(
          feedbackEl,
          "No se pudo guardar: el horario se traslapa con otra reserva en la misma cancha."
        );
      } else if (error.code === "42501") {
        showMessage(feedbackEl, ERROR_MESSAGES.NO_AUTORIZADO);
      } else {
        showMessage(feedbackEl, `Error al guardar: ${error.message}`);
      }
      return;
    }

    document.getElementById("admin-filter-date").value = fecha;
    resetBookingForm();
    showMessage(
      feedbackEl,
      editId ? "Registro actualizado correctamente." : "Registro guardado correctamente.",
      true
    );

    await loadAdminBookings();
    await loadPublicAvailability();
  });

  setupScanner();
}

// ======================================================
// ADMIN: ESCÁNER QR, ASISTENCIA Y PELOTAS
// ======================================================
let qrScanner = null;
let scanBusy = false;

function setupScanner() {
  document.getElementById("scan-start-btn").addEventListener("click", startScanner);
  document.getElementById("scan-stop-btn").addEventListener("click", stopScanner);
  document.getElementById("scan-manual-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const value = document.getElementById("scan-manual-input").value.trim();
    if (value) processQrCode(value.startsWith(QR_PREFIX) ? value : `${QR_PREFIX}${value}`);
  });

  // Acciones sobre el cliente escaneado (delegación)
  document.getElementById("scan-result").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn || !currentClient) return;
    const action = btn.dataset.action;

    let rpc;
    let params;
    let okMessage;
    if (action === "asistencia") {
      rpc = "admin_registrar_asistencia";
      params = { p_reserva_id: Number(btn.dataset.id) };
      okMessage = "Asistencia registrada.";
    } else if (action === "saldo") {
      if (!window.confirm(`¿Ya recibiste ${btn.dataset.monto} en el club?`)) return;
      rpc = "admin_registrar_saldo";
      params = { p_reserva_id: Number(btn.dataset.id) };
      okMessage = "Saldo cobrado. La reserva quedó pagada por completo.";
    } else if (action === "pelota") {
      if (!window.confirm(`¿Sumar 1 pelota manual a ${currentClient.nombre || currentClient.email}?`)) return;
      rpc = "admin_acreditar_pelota_manual";
      params = { p_usuario: currentClient.usuario_id };
      okMessage = "Pelota sumada.";
    } else if (action === "canje") {
      if (
        !window.confirm(
          `¿Canjear 1 juego gratis? Se restarán ${currentClient.pelotas_por_premio} pelotas.`
        )
      )
        return;
      rpc = "admin_canjear_premio";
      params = { p_usuario: currentClient.usuario_id };
      okMessage = "Juego gratis canjeado.";
    } else {
      return;
    }

    setBusy(btn, true);
    const { data, error } = await supabase.rpc(rpc, params);
    setBusy(btn, false);
    if (error) {
      toast(errorMessage(error), "error");
      return;
    }
    renderClient(data);
    toast(okMessage, "success");
    loadAdminBookings({ silencioso: true });
  });

  // Refresco automático del panel: pagos web, retenciones y asistencias
  // aparecen sin recargar la página.
  setInterval(() => {
    if (adminDashboardVisible()) loadAdminBookings({ silencioso: true });
  }, 20000);
  document.addEventListener("visibilitychange", () => {
    if (adminDashboardVisible()) loadAdminBookings({ silencioso: true });
  });
}

function adminDashboardVisible() {
  return (
    !document.hidden &&
    isAdminRoute() &&
    !document.getElementById("admin-dashboard").classList.contains("hidden")
  );
}

async function startScanner() {
  const status = document.getElementById("scan-status");
  hideMessage(status);

  if (!window.isSecureContext) {
    showMessage(status, "La cámara solo funciona en HTTPS (o en localhost).");
    return;
  }

  try {
    await loadScript("./assets/vendor/html5-qrcode-2.3.8.min.js");
    const Html5Qrcode = window.__Html5QrcodeLibrary__?.Html5Qrcode || window.Html5Qrcode;
    const reader = document.getElementById("qr-reader");
    reader.classList.remove("hidden");
    document.getElementById("scan-start-btn").classList.add("hidden");
    document.getElementById("scan-stop-btn").classList.remove("hidden");

    qrScanner = new Html5Qrcode("qr-reader", { verbose: false });
    await qrScanner.start(
      { facingMode: "environment" },
      { fps: 10, qrbox: { width: 220, height: 220 } },
      (text) => {
        if (scanBusy) return;
        stopScanner();
        processQrCode(text);
      },
      () => {}
    );
  } catch (err) {
    console.error(err);
    await stopScanner();
    const denied = /NotAllowed|Permission/i.test(String(err?.name || err));
    showMessage(
      status,
      denied
        ? "Permite el acceso a la cámara en tu navegador para escanear."
        : "No se pudo abrir la cámara. Usa el campo de código manual."
    );
  }
}

async function stopScanner() {
  const scanner = qrScanner;
  qrScanner = null;
  document.getElementById("qr-reader")?.classList.add("hidden");
  document.getElementById("scan-start-btn")?.classList.remove("hidden");
  document.getElementById("scan-stop-btn")?.classList.add("hidden");
  if (scanner) {
    try {
      if (scanner.isScanning) await scanner.stop();
      scanner.clear();
    } catch (err) {
      console.warn(err);
    }
  }
}

async function processQrCode(text) {
  const status = document.getElementById("scan-status");
  hideMessage(status);
  const token = String(text).trim().slice(QR_PREFIX.length);
  if (!String(text).trim().startsWith(QR_PREFIX) || !UUID_RE.test(token)) {
    showMessage(status, "Este código no es un QR de Dinks Club House.");
    return;
  }

  // El servidor marca la asistencia o suma la pelota de visita (máximo una
  // por día), así que escanear dos veces no suma pelotas de más.
  scanBusy = true;
  const { data, error } = await supabase.rpc("admin_escanear_qr", { p_token: token });
  scanBusy = false;
  if (error || !data) {
    showMessage(status, errorMessage(error, "No se pudo leer el código."));
    return;
  }
  document.getElementById("scan-manual-input").value = "";
  renderClient(data);
  toast(scanResultMessage(data), data.pelota_sumada ? "success" : "info");
  loadAdminBookings({ silencioso: true });
}

function scanResultMessage(data) {
  const nombre = data.nombre || data.email || "Cliente";
  switch (data.accion) {
    case "asistencia":
      return data.pelota_sumada
        ? `Asistencia registrada. +1 pelota para ${nombre}.`
        : `Asistencia registrada. La pelota de esta reserva ya se había sumado al pagar.`;
    case "asistencia_gratis":
      return `Asistencia registrada. Es un juego gratis: no suma pelota.`;
    case "asistencia_clase":
      return "Asistencia a la clase registrada. Las clases no suman pelota.";
    case "clase_ya_registrada":
      return `${nombre} ya tiene registrada su clase de hoy.`;
    case "visita":
      return `+1 pelota para ${nombre}.`;
    case "ya_sumada_hoy":
      return `${nombre} ya sumó su pelota de hoy.`;
    default:
      return "Cliente encontrado.";
  }
}

function renderClient(client) {
  currentClient = client;
  const box = document.getElementById("scan-result");
  const goal = client.pelotas_por_premio;
  const progreso = client.pelotas % goal;

  const reservas = (client.reservas_hoy || [])
    .map(
      (r) => `
      <div class="mini-booking">
        <div>
          <strong>${r.clase ? "Clase · " : ""}${escapeHtml(courtLabel({ numero: Number(r.cancha_numero), tipo: r.cancha_tipo }))}</strong>
          <span class="muted small">${escapeHtml(r.hora_inicio)}–${escapeHtml(r.hora_fin)}${
        r.gratis
          ? " · Juego gratis"
          : Number(r.saldo) > 0
            ? ` · <strong>Debe ${formatMoney(Number(r.saldo))}</strong>`
            : r.pagada
              ? " · Pagada"
              : ""
      }</span>
        </div>
        ${
          Number(r.saldo) > 0
            ? `<button type="button" class="btn btn-dark btn-sm" data-action="saldo" data-id="${Number(
                r.id
              )}" data-monto="${formatMoney(Number(r.saldo))}">Cobrar ${formatMoney(Number(r.saldo))}</button>`
            : ""
        }
        ${
          r.asistencia
            ? `<span class="booking-tag asistio">Asistió${r.pelota_acreditada ? " · +1 pelota" : ""}</span>`
            : `<button type="button" class="btn btn-primary btn-sm" data-action="asistencia" data-id="${Number(
                r.id
              )}">Marcar asistencia</button>`
        }
      </div>`
    )
    .join("");

  box.innerHTML = `
    <div class="client-card panel-enter">
      <div class="profile-head">
        <div class="avatar" aria-hidden="true">${escapeHtml(
          (client.nombre || client.email || "?").charAt(0).toUpperCase()
        )}</div>
        <div>
          <h4>${escapeHtml(client.nombre || "Sin nombre")}</h4>
          <p class="muted small">${escapeHtml(client.email || "")}${
    client.telefono ? ` · ${escapeHtml(client.telefono)}` : ""
  }</p>
        </div>
      </div>

      <div class="loyalty card-soft">
        <div class="loyalty-top">
          <strong>Pelotas</strong>
          <span><strong>${Number(client.pelotas)}</strong> en total · ${Number(
    client.premios_disponibles
  )} juego(s) gratis</span>
        </div>
        <div class="progress progress-lg">
          <span class="progress-fill" style="transform:scaleX(${progreso / goal})"></span>
        </div>
      </div>

      <div>
        <strong>Reservas de hoy</strong>
        <div class="profile-bookings">${
          reservas || `<p class="muted small">Sin reservas confirmadas para hoy.</p>`
        }</div>
      </div>

      <div class="form-actions">
        <button type="button" class="btn btn-outline btn-sm" data-action="pelota">Sumar pelota manual</button>
        <button type="button" class="btn btn-dark btn-sm" data-action="canje" ${
          client.premios_disponibles >= 1 ? "" : "disabled"
        }>Canjear juego gratis</button>
      </div>
    </div>
  `;
}

// ======================================================
// ANIMACIONES DE LA PÁGINA PÚBLICA
// ======================================================
// La portada se anima con CSS. Aquí: la foto al terminar de cargar y las
// secciones al aparecer en pantalla. Sin JS, todo queda visible.
// La cuadrícula de horarios solo se anima al cambiar de deporte
// (loadPublicAvailability): se usa mucho y debe responder al instante.
function setupAnimaciones() {
  const foto = document.getElementById("hero-img");
  const mostrarFoto = () => foto.parentElement.classList.add("lista");
  if (foto.complete) mostrarFoto();
  else {
    foto.addEventListener("load", mostrarFoto, { once: true });
    foto.addEventListener("error", mostrarFoto, { once: true });
  }

  // Botones con texto que rueda al pasar el cursor (solo los de texto fijo).
  document
    .querySelectorAll(".hero-actions .btn, #map-link, .contact-card .btn")
    .forEach((btn) => {
      const texto = document.createElement("span");
      texto.className = "texto-rueda";
      texto.textContent = btn.textContent.trim();
      texto.dataset.texto = texto.textContent;
      btn.replaceChildren(texto);
    });

  if (REDUCED_MOTION.matches || !("IntersectionObserver" in window)) return;

  const DURACION_MS = 1000;
  const PASO_MS = 100;
  const observer = new IntersectionObserver(
    (entradas) => {
      entradas.forEach(({ isIntersecting, target }) => {
        if (!isIntersecting) return;
        observer.unobserve(target);
        target.classList.add("visible");
        target.querySelectorAll("#stat-padel, #stat-pickleball, #stat-precio").forEach(rodarNumero);
        // Al terminar se quitan las clases: el elemento recupera sus transiciones.
        const espera = parseInt(target.style.getPropertyValue("--retraso"), 10) || 0;
        setTimeout(() => {
          target.classList.remove("revelar", "visible");
          target.style.removeProperty("--retraso");
        }, DURACION_MS + espera + 100);
      });
    },
    { threshold: 0.01 }
  );

  const grupos =
    "#public-view .section-header, .info-cards, .location-box, .availability-controls, .clases-card, .gallery-grid, .contact-grid";
  const raiz = document.documentElement;
  const ocultoDesdeElInicio = raiz.classList.contains("animar"); // ver animar.js
  document.querySelectorAll(grupos).forEach((grupo) => {
    const suelto = grupo.matches(".location-box, .availability-controls, .clases-card");
    (suelto ? [grupo] : [...grupo.children]).forEach((el, i) => {
      if (!ocultoDesdeElInicio) {
        // Ya se mostró todo: no se oculta lo que el usuario está viendo.
        const { top, bottom } = el.getBoundingClientRect();
        if (bottom > 0 && top < window.innerHeight && bottom !== top) return;
      }
      // Lo que se ve al abrir espera a que entre primero el título de la portada.
      const alAbrir = el.getBoundingClientRect().top < window.innerHeight ? 400 : 0;
      el.style.setProperty("--retraso", `${alAbrir + Math.min(i, 4) * PASO_MS}ms`);
      el.classList.add("revelar");
      observer.observe(el);
    });
  });
  raiz.classList.remove("animar");
}

// Cada dígito gira como un odómetro hasta su valor. Al final vuelve a ser texto.
function rodarNumero(el) {
  const final = el.textContent;
  const caja = document.createElement("span");
  caja.setAttribute("aria-hidden", "true");
  let columnas = 0;
  for (const letra of final) {
    if (!/\d/.test(letra)) {
      caja.append(letra);
      continue;
    }
    const digito = document.createElement("span");
    digito.className = "digito";
    digito.append(letra); // reserva el ancho y la altura del número final
    const columna = document.createElement("span");
    columna.className = "digito-columna";
    columna.style.animationDuration = `${columnas++ ? 1500 : 1000}ms`;
    for (let n = 0; n < 10; n++) {
      const fila = document.createElement("span");
      fila.textContent = (Number(letra) - n + 10) % 10;
      columna.append(fila);
    }
    digito.append(columna);
    caja.append(digito);
  }
  el.setAttribute("aria-label", final);
  el.replaceChildren(caja);
  setTimeout(() => {
    el.textContent = final;
    el.removeAttribute("aria-label");
  }, 1900);
}

// ======================================================
// ARRANQUE
// ======================================================
async function init() {
  hydrateBusinessInfo();
  setupAnimaciones();
  setupDialogs();
  setupHoldDialog();
  setupAccount();

  if (supabase) {
    // setTimeout: evita llamar a Supabase dentro del callback (puede bloquearse)
    supabase.auth.onAuthStateChange((event, session) => {
      setTimeout(() => handleAuthChange(event, session), 0);
    });
    const {
      data: { session }
    } = await supabase.auth.getSession();
    currentSession = session;
    updateAccountButton();
    syncPerfilRealtime(session);
  }
  handleAuthUrlErrors();

  await Promise.all([fetchCourts(), fetchTarifas()]);
  setupClases();
  setupAvailabilitySection();
  setupAdminPanel();
  setupNavigation();
  restoreHold();
}

// ======================================================
// SIEMPRE LA ÚLTIMA VERSIÓN
// ======================================================
// El navegador puede guardar index.html unos 10 minutos, y una pestaña puede
// quedar abierta por días. Al abrir y al volver a la pestaña se compara el `?v=`
// publicado con el de este archivo y, si cambió, se recarga una sola vez.
const VERSION = new URL(import.meta.url).searchParams.get("v");
let ultimaRevision = 0;

async function buscarVersionNueva() {
  if (!VERSION || Date.now() - ultimaRevision < 60000) return;
  ultimaRevision = Date.now();
  try {
    const res = await fetch(`./?nc=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) return;
    const publicada = (await res.text()).match(/app\.js\?v=(\w+)/)?.[1];
    if (!publicada || publicada === VERSION) return;

    // No interrumpir un pago, un formulario ni un horario que se está apartando.
    const ocupado =
      document.querySelector('dialog[open], .slot-btn[data-estado="cargando"]') ||
      document.activeElement?.matches("input, select, textarea");
    if (ocupado) {
      ultimaRevision = 0; // se intenta de nuevo al volver a la pestaña
      return;
    }
    if (sessionStorage.getItem("dinks_version") === publicada) return; // ya se intentó
    sessionStorage.setItem("dinks_version", publicada);
    window.location.reload();
  } catch {
    // Sin conexión o sin sessionStorage: se sigue con la versión actual.
  }
}

document.addEventListener("visibilitychange", () => {
  // En el panel no se recarga solo: podría haber un registro a medio llenar.
  if (!document.hidden && !isAdminRoute()) buscarVersionNueva();
});

init().finally(buscarVersionNueva);
