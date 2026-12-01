// app.js
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_CONFIG, BUSINESS_CONFIG } from "./config.js";

// ======================================================
// INICIALIZACIÓN DE SUPABASE
// ======================================================
const isSupabaseConfigured =
  SUPABASE_CONFIG.url &&
  SUPABASE_CONFIG.anonKey &&
  !SUPABASE_CONFIG.url.includes("https://hivhuspjoewtlroandyp.supabase.co") &&
  !SUPABASE_CONFIG.anonKey.includes("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhpdmh1c3Bqb2V3dGxyb2FuZHlwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxMzMzNjUsImV4cCI6MjExMTcwOTM2NX0.yKJPF5BamPbkCbDuUbufjfcOop6kQ8K0lfSTGkehzao");

const supabase = isSupabaseConfigured
  ? createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey)
  : null;

// ======================================================
// UTILIDADES
// ======================================================
function getTodayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatHour(hourNum) {
  return `${String(hourNum).padStart(2, "0")}:00`;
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

function getSportLabel(tipo) {
  return tipo === "pickleball" ? "pickleball" : "pádel";
}

function getSportTitle(tipo) {
  return tipo === "pickleball" ? "Pickleball" : "Pádel";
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

// ======================================================
// ESTADO GLOBAL DE LA APP
// ======================================================
let courtsCache = [];
let selectedSport = "all";
let currentAdminBookings = [];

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
  document.getElementById(
    "stat-precio"
  ).textContent = `${BUSINESS_CONFIG.precio.moneda} ${BUSINESS_CONFIG.precio.monto.toLocaleString(
    "es-HN"
  )}`;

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
}

// ======================================================
// NAVEGACIÓN MÓVIL Y RUTAS HASH (#admin)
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

function handleRoute() {
  const isAdminRoute = window.location.hash === "#admin";
  const publicView = document.getElementById("public-view");
  const adminView = document.getElementById("admin-view");
  const waFloat = document.getElementById("floating-whatsapp");

  if (isAdminRoute) {
    publicView.classList.add("hidden");
    adminView.classList.remove("hidden");
    waFloat.classList.add("hidden");
    window.scrollTo(0, 0);
    syncAdminSession();
  } else {
    adminView.classList.add("hidden");
    publicView.classList.remove("hidden");
    waFloat.classList.remove("hidden");
  }
}

// ======================================================
// CARGA DE CANCHAS DESDE SUPABASE (O RESPUESTO LOCAL)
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
async function loadPublicAvailability() {
  const dateInput = document.getElementById("visitor-date");
  const statusEl = document.getElementById("availability-status");
  const gridEl = document.getElementById("availability-grid");
  const selectedDate = dateInput.value || getTodayISO();

  statusEl.classList.add("hidden");
  gridEl.innerHTML = `<div class="card">Cargando disponibilidad...</div>`;

  if (courtsCache.length === 0) {
    await fetchCourts();
  }

  let occupiedSlots = [];

  if (!supabase) {
    statusEl.textContent =
      "Modo demostración: configura Supabase en config.js para consultar reservas reales.";
    statusEl.classList.remove("hidden");
  } else {
    // SOLO consulta la vista pública sin datos personales de clientes
    const { data, error } = await supabase
      .from("disponibilidad_publica")
      .select("cancha_id, fecha, hora_inicio, hora_fin")
      .eq("fecha", selectedDate);

    if (error) {
      console.error("Error consultando disponibilidad:", error);
      statusEl.textContent =
        "No se pudo conectar con la base de datos en este momento. Intenta nuevamente.";
      statusEl.classList.remove("hidden");
    } else {
      occupiedSlots = data || [];
    }
  }

  renderAvailabilityGrid(selectedDate, occupiedSlots);
}

function renderAvailabilityGrid(selectedDate, occupiedSlots) {
  const gridEl = document.getElementById("availability-grid");
  const filteredCourts =
    selectedSport === "all"
      ? courtsCache
      : courtsCache.filter((c) => c.tipo === selectedSport);

  if (filteredCourts.length === 0) {
    gridEl.innerHTML = `<div class="card">No hay canchas activas para este filtro.</div>`;
    return;
  }

  const startHour = BUSINESS_CONFIG.horario.horaApertura;
  const endHour = BUSINESS_CONFIG.horario.horaCierre;
  const readableDate = formatDateReadable(selectedDate);

  gridEl.innerHTML = filteredCourts
    .map((court) => {
      const courtOccupied = occupiedSlots.filter((o) => o.cancha_id === court.id);
      const buttonsHtml = [];

      for (let h = startHour; h < endHour; h++) {
        const slotStartMin = h * 60;
        const slotEndMin = (h + 1) * 60;
        const slotLabel = formatHour(h);

        // Verifica si algún bloque o reserva se traslapa con este turno de 1 hora
        const isOccupied = courtOccupied.some((res) => {
          const rStart = timeToMinutes(res.hora_inicio);
          const rEnd = timeToMinutes(res.hora_fin);
          return rStart < slotEndMin && rEnd > slotStartMin;
        });

        if (isOccupied) {
          buttonsHtml.push(`
            <button type="button" class="slot-btn slot-occupied" disabled>
              <span class="slot-time">${slotLabel}</span>
              <span class="slot-state">Ocupado</span>
            </button>
          `);
        } else {
          const msg = `Hola, quiero reservar la cancha ${court.numero} de ${getSportLabel(
            court.tipo
          )} el ${readableDate} a las ${slotLabel}`;
          const waHref = buildWhatsAppUrl(msg);

          buttonsHtml.push(`
            <a
              class="slot-btn slot-available"
              href="${waHref}"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Reservar cancha ${court.numero} de ${getSportLabel(
            court.tipo
          )} el ${readableDate} a las ${slotLabel}"
            >
              <span class="slot-time">${slotLabel}</span>
              <span class="slot-state">Disponible</span>
            </a>
          `);
        }
      }

      return `
        <article class="card">
          <div class="court-card-header">
            <h3>Cancha ${court.numero} · ${getSportTitle(court.tipo)}</h3>
            <span class="court-type-tag">${getSportTitle(court.tipo)}</span>
          </div>
          <div class="slots-grid">
            ${buttonsHtml.join("")}
          </div>
        </article>
      `;
    })
    .join("");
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
        .forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      selectedSport = pill.dataset.sport;
      loadPublicAvailability();
    });
  });

  loadPublicAvailability();
}

// ======================================================
// PANEL DE ADMINISTRADOR (SUPABASE AUTH + CRUD RESERVAS)
// ======================================================
function populateTimeSelects() {
  const startSelect = document.getElementById("booking-start");
  const endSelect = document.getElementById("booking-end");

  const startHour = BUSINESS_CONFIG.horario.horaApertura;
  const endHour = BUSINESS_CONFIG.horario.horaCierre;

  const startOptions = [];
  const endOptions = [];

  for (let h = startHour; h <= endHour; h++) {
    for (const m of [0, 30]) {
      if (h === endHour && m > 0) continue;
      const val = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
      if (h < endHour) {
        startOptions.push(`<option value="${val}">${val}</option>`);
      }
      if (!(h === startHour && m === 0)) {
        endOptions.push(`<option value="${val}">${val}</option>`);
      }
    }
  }

  startSelect.innerHTML = startOptions.join("");
  endSelect.innerHTML = endOptions.join("");
  endSelect.value = formatHour(startHour + 1);
}

function populateCourtSelect() {
  const select = document.getElementById("booking-court");
  select.innerHTML = courtsCache
    .map(
      (c) =>
        `<option value="${c.id}">Cancha ${c.numero} · ${getSportTitle(c.tipo)}</option>`
    )
    .join("");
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

async function syncAdminSession() {
  const loginBox = document.getElementById("admin-login-box");
  const dashboard = document.getElementById("admin-dashboard");
  const loginError = document.getElementById("login-error");

  if (!supabase) {
    loginBox.classList.remove("hidden");
    dashboard.classList.add("hidden");
    showMessage(
      loginError,
      "Configura la URL y anon key de Supabase en config.js para habilitar el acceso."
    );
    return;
  }

  const {
    data: { session }
  } = await supabase.auth.getSession();

  if (session && session.user) {
    loginBox.classList.add("hidden");
    dashboard.classList.remove("hidden");
    document.getElementById("admin-user-email").textContent = session.user.email;
    await fetchCourts();
    populateCourtSelect();
    await loadAdminBookings();
  } else {
    loginBox.classList.remove("hidden");
    dashboard.classList.add("hidden");
  }
}

async function loadAdminBookings() {
  if (!supabase) return;

  const filterDate = document.getElementById("admin-filter-date").value || getTodayISO();
  const listEl = document.getElementById("admin-bookings-list");
  const statusEl = document.getElementById("admin-list-status");

  hideMessage(statusEl);
  listEl.innerHTML = `<p class="muted">Cargando reservas...</p>`;

  const { data, error } = await supabase
    .from("reservas")
    .select(
      "id, cancha_id, fecha, hora_inicio, hora_fin, nombre_cliente, telefono_cliente, tipo"
    )
    .eq("fecha", filterDate)
    .order("hora_inicio", { ascending: true });

  if (error) {
    console.error("Error cargando reservas admin:", error);
    showMessage(statusEl, "Error al cargar las reservas del día.");
    listEl.innerHTML = "";
    return;
  }

  currentAdminBookings = data || [];

  if (currentAdminBookings.length === 0) {
    listEl.innerHTML = `<p class="muted">No hay reservas ni bloqueos para el ${formatDateReadable(
      filterDate
    )}.</p>`;
    return;
  }

  listEl.innerHTML = currentAdminBookings
    .map((item) => {
      const court = courtsCache.find((c) => c.id === item.cancha_id);
      const courtLabel = court
        ? `Cancha ${court.numero} · ${getSportTitle(court.tipo)}`
        : `Cancha #${item.cancha_id}`;

      const start = normalizeTime(item.hora_inicio);
      const end = normalizeTime(item.hora_fin);
      const clientInfo = item.nombre_cliente
        ? escapeHtml(item.nombre_cliente)
        : "Sin nombre registrado";
      const phoneInfo = item.telefono_cliente
        ? ` · ${escapeHtml(item.telefono_cliente)}`
        : "";

      return `
        <div class="booking-item" data-id="${item.id}">
          <div class="booking-item-top">
            <strong>${courtLabel} (${start} - ${end})</strong>
            <span class="booking-tag ${item.tipo}">
              ${item.tipo === "bloqueo" ? "Bloqueo" : "Reserva"}
            </span>
          </div>
          <div class="booking-meta">
            ${clientInfo}${phoneInfo}
          </div>
          <div class="booking-actions">
            <button type="button" class="btn btn-outline btn-sm edit-booking-btn" data-id="${
              item.id
            }">
              Editar
            </button>
            <button type="button" class="btn btn-dark btn-sm delete-booking-btn" data-id="${
              item.id
            }">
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

  listEl.querySelectorAll(".delete-booking-btn").forEach((btn) => {
    btn.addEventListener("click", () => deleteBooking(Number(btn.dataset.id)));
  });
}

function resetBookingForm() {
  document.getElementById("booking-id").value = "";
  document.getElementById("booking-form-title").textContent =
    "Nueva reserva o bloqueo";
  document.getElementById("booking-submit-btn").textContent = "Guardar reserva";
  document.getElementById("booking-cancel-edit").classList.add("hidden");
  document.getElementById("booking-type").value = "reserva";
  document.getElementById("booking-client-name").value = "";
  document.getElementById("booking-client-phone").value = "";
  document.getElementById("booking-date").value =
    document.getElementById("admin-filter-date").value || getTodayISO();
}

function startEditBooking(id) {
  const item = currentAdminBookings.find((b) => b.id === id);
  if (!item) return;

  document.getElementById("booking-id").value = item.id;
  document.getElementById("booking-type").value = item.tipo;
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
  const confirmed = window.confirm(
    "¿Seguro que deseas eliminar este registro? El horario quedará disponible nuevamente."
  );
  if (!confirmed) return;

  const { error } = await supabase.from("reservas").delete().eq("id", id);
  if (error) {
    alert("No se pudo eliminar el registro: " + error.message);
    return;
  }

  await loadAdminBookings();
  await loadPublicAvailability();
}

async function hasClientOverlap(canchaId, fecha, horaInicio, horaFin, excludeId = null) {
  // Verificación previa directa en Supabase para mostrar aviso inmediato
  let query = supabase
    .from("reservas")
    .select("id, hora_inicio, hora_fin")
    .eq("cancha_id", canchaId)
    .eq("fecha", fecha);

  if (excludeId) {
    query = query.neq("id", excludeId);
  }

  const { data, error } = await query;
  if (error || !data) return false;

  const newStart = timeToMinutes(horaInicio);
  const newEnd = timeToMinutes(horaFin);

  return data.some((existing) => {
    const exStart = timeToMinutes(existing.hora_inicio);
    const exEnd = timeToMinutes(existing.hora_fin);
    return exStart < newEnd && exEnd > newStart;
  });
}

function setupAdminPanel() {
  populateTimeSelects();

  const today = getTodayISO();
  const bookingDate = document.getElementById("booking-date");
  const filterDate = document.getElementById("admin-filter-date");
  bookingDate.value = today;
  filterDate.value = today;

  filterDate.addEventListener("change", loadAdminBookings);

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

    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      showMessage(loginError, "Credenciales inválidas o usuario no autorizado.");
      return;
    }

    loginForm.reset();
    await syncAdminSession();
  });

  // Logout
  document.getElementById("logout-btn").addEventListener("click", async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
    await syncAdminSession();
  });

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
      document.getElementById("booking-client-name").value.trim() || null;
    const telefono_cliente =
      document.getElementById("booking-client-phone").value.trim() || null;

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
      tipo
    };

    const query = editId
      ? supabase.from("reservas").update(payload).eq("id", editId)
      : supabase.from("reservas").insert([payload]);

    const { error } = await query;

    if (error) {
      // Código 23P01 = violación de restricción EXCLUDE (sin_traslapes) en PostgreSQL
      if (error.code === "23P01" || (error.message || "").includes("sin_traslapes")) {
        showMessage(
          feedbackEl,
          "No se pudo guardar: el horario se traslapa con otra reserva en la misma cancha."
        );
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
}

// ======================================================
// ARRANQUE
// ======================================================
async function init() {
  hydrateBusinessInfo();
  await fetchCourts();
  setupAvailabilitySection();
  setupAdminPanel();
  setupNavigation();
}

init();
