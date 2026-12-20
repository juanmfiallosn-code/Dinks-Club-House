// Edge Function: ficohsa-webhook
// Recibe la notificación de pago de Ficohsa, verifica la firma HMAC y confirma
// la reserva de forma atómica con la RPC `confirmar_pago` (service_role).
//
// El formato exacto del webhook de Ficohsa aún no está definido. Todo lo que
// depende de él se ajusta con variables de entorno, sin tocar código:
//   FICOHSA_WEBHOOK_SECRET      (obligatoria) secreto compartido para la firma
//   FICOHSA_SIGNATURE_HEADER    cabecera con la firma   (def. x-ficohsa-signature)
//   FICOHSA_CAMPO_REFERENCIA    campo con nuestra referencia (def. referencia)
//   FICOHSA_CAMPO_TRANSACCION   id de transacción        (def. transaccion_id)
//   FICOHSA_CAMPO_ESTADO        estado del pago          (def. estado)
//   FICOHSA_CAMPO_MONTO         monto cobrado            (def. monto)
//   FICOHSA_ESTADOS_APROBADOS   valores que significan pago aprobado
//                               (def. "aprobado,approved,00")
// Los campos admiten rutas con punto, p. ej. "data.order.reference".
import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SECRETO = Deno.env.get("FICOHSA_WEBHOOK_SECRET") ?? "";
const CABECERA_FIRMA = (Deno.env.get("FICOHSA_SIGNATURE_HEADER") ?? "x-ficohsa-signature").toLowerCase();
const CAMPO_REFERENCIA = Deno.env.get("FICOHSA_CAMPO_REFERENCIA") ?? "referencia";
const CAMPO_TRANSACCION = Deno.env.get("FICOHSA_CAMPO_TRANSACCION") ?? "transaccion_id";
const CAMPO_ESTADO = Deno.env.get("FICOHSA_CAMPO_ESTADO") ?? "estado";
const CAMPO_MONTO = Deno.env.get("FICOHSA_CAMPO_MONTO") ?? "monto";
const ESTADOS_APROBADOS = (Deno.env.get("FICOHSA_ESTADOS_APROBADOS") ?? "aprobado,approved,00")
  .split(",")
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAMANO_MAXIMO = 64 * 1024;

function responder(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function hmacSha256Hex(secreto: string, mensaje: string): Promise<string> {
  const clave = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secreto),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const firma = await crypto.subtle.sign("HMAC", clave, new TextEncoder().encode(mensaje));
  return Array.from(new Uint8Array(firma))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Comparación en tiempo constante para no filtrar la firma por tiempos.
function iguales(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diferencia = 0;
  for (let i = 0; i < a.length; i++) diferencia |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diferencia === 0;
}

function leerCampo(datos: Record<string, unknown>, ruta: string): unknown {
  return ruta.split(".").reduce<unknown>(
    (acc, clave) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[clave] : undefined),
    datos,
  );
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return responder(405, { error: "METODO_NO_PERMITIDO" });
  if (!SECRETO) {
    console.error("FICOHSA_WEBHOOK_SECRET no configurado");
    return responder(500, { error: "NO_CONFIGURADO" });
  }

  const crudo = await req.text();
  if (crudo.length > TAMANO_MAXIMO) return responder(413, { error: "DEMASIADO_GRANDE" });

  // 1. Firma: HMAC-SHA256 del cuerpo crudo, en hex (acepta prefijo "sha256=").
  const recibida = (req.headers.get(CABECERA_FIRMA) ?? "").replace(/^sha256=/i, "").trim().toLowerCase();
  const esperada = await hmacSha256Hex(SECRETO, crudo);
  if (!recibida || !iguales(recibida, esperada)) {
    return responder(401, { error: "FIRMA_INVALIDA" });
  }

  // 2. Cuerpo JSON o formulario.
  let datos: Record<string, unknown>;
  try {
    const tipo = req.headers.get("content-type") ?? "";
    datos = tipo.includes("application/x-www-form-urlencoded")
      ? Object.fromEntries(new URLSearchParams(crudo))
      : JSON.parse(crudo);
  } catch {
    return responder(400, { error: "CUERPO_INVALIDO" });
  }

  const referencia = String(leerCampo(datos, CAMPO_REFERENCIA) ?? "").trim();
  const transaccion = String(leerCampo(datos, CAMPO_TRANSACCION) ?? "").trim();
  const estado = String(leerCampo(datos, CAMPO_ESTADO) ?? "").trim().toLowerCase();
  const montoCrudo = Number(leerCampo(datos, CAMPO_MONTO));
  const monto = Number.isFinite(montoCrudo) ? montoCrudo : null;

  if (!UUID_RE.test(referencia) || !transaccion || transaccion.length > 200) {
    return responder(400, { error: "DATOS_INCOMPLETOS" });
  }

  // 3. Confirmación atómica en la BD (idempotente por transaccion_id).
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.rpc("confirmar_pago", {
    p_codigo: referencia,
    p_transaccion_id: transaccion,
    p_monto: monto,
    p_aprobado: ESTADOS_APROBADOS.includes(estado),
    p_payload: datos,
  });

  if (error) {
    // 500 para que Ficohsa reintente; la RPC es idempotente.
    console.error("confirmar_pago", error);
    return responder(500, { error: "ERROR_INTERNO" });
  }

  if (data === "conflicto_reembolsar" || data === "pago_duplicado_revisar") {
    console.warn(`Pago ${transaccion} requiere revisión manual: ${data}`);
  }
  return responder(200, { ok: true, resultado: data });
});
