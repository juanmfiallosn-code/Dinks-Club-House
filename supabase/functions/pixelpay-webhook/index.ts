// Edge Function: pixelpay-webhook
// Recibe el aviso de pago de PixelPay (_callback), lo verifica y confirma la
// reserva de forma atómica.
//
// Verificación:
//   1. payment_hash = md5(orden|Key ID|Secret Key).
//   2. En producción, además, se pregunta a PixelPay si el cobro está pagado:
//      el hash también viaja en la URL de regreso del cliente.
//   3. En modo de prueba las llaves son públicas, así que la base de datos solo
//      acepta pagos para reservas de un administrador.
//
// Usa los mismos secretos que pixelpay-crear-pago.
// PixelPay reintenta a los 5 minutos, hasta 3 veces, si no recibe HTTP 200.
import { createClient } from "npm:@supabase/supabase-js@2";
import { md5 } from "npm:@noble/hashes@1.8.0/legacy";
import { hmac } from "npm:@noble/hashes@1.8.0/hmac";
import { sha512 } from "npm:@noble/hashes@1.8.0/sha2";
import { sha3_512 } from "npm:@noble/hashes@1.8.0/sha3";
import { bytesToHex, utf8ToBytes } from "npm:@noble/hashes@1.8.0/utils";

const PRUEBA = Deno.env.get("PIXELPAY_MODO") !== "produccion";
const ENDPOINT = (Deno.env.get("PIXELPAY_ENDPOINT") || (PRUEBA ? "https://pixelpay.dev" : "")).trim().replace(/\/+$/, "");
const KEY_ID = PRUEBA ? "1234567890" : Deno.env.get("PIXELPAY_KEY_ID") ?? "";
const SECRET_KEY = PRUEBA ? "@s4ndb0x-abcd-1234-n1l4-p1x3l" : Deno.env.get("PIXELPAY_SECRET_KEY") ?? "";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAMANO_MAXIMO = 64 * 1024;

function responder(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// Comparación en tiempo constante para no filtrar el hash por tiempos.
function iguales(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diferencia = 0;
  for (let i = 0; i < a.length; i++) diferencia |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diferencia === 0;
}

async function estaPagado(uuid: string): Promise<boolean> {
  const firma = bytesToHex(
    hmac(sha3_512, utf8ToBytes(SECRET_KEY), utf8ToBytes([KEY_ID, uuid, ENDPOINT].join("|"))),
  );
  const res = await fetch(`${ENDPOINT}/api/v2/transaction/status`, {
    method: "POST",
    headers: {
      "Accept": "application/json",
      "Content-Type": "application/json",
      "x-auth-key": KEY_ID,
      "x-auth-hash": bytesToHex(sha512(utf8ToBytes(SECRET_KEY))),
      "x-client-signature": firma,
    },
    body: JSON.stringify({ payment_uuid: uuid }),
    signal: AbortSignal.timeout(20_000),
  });
  const texto = await res.text();
  try {
    const datos = JSON.parse(texto);
    if (datos?.success === true && datos?.data?.status === "paid") return true;
  } catch {
    // Se registra abajo.
  }
  console.error(`Estado de ${uuid} no verificado (HTTP ${res.status})`, texto.slice(0, 300));
  return false;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return responder(405, { error: "METODO_NO_PERMITIDO" });
  if (!KEY_ID || !SECRET_KEY || !ENDPOINT.startsWith("https://")) {
    console.error("Faltan secretos de PixelPay o PIXELPAY_ENDPOINT no empieza con https://");
    return responder(500, { error: "NO_CONFIGURADO" });
  }

  const crudo = await req.text();
  if (crudo.length > TAMANO_MAXIMO) return responder(413, { error: "DEMASIADO_GRANDE" });

  let datos: Record<string, unknown> | null;
  try {
    datos = JSON.parse(crudo);
  } catch {
    return responder(400, { error: "CUERPO_INVALIDO" });
  }

  const orden = String(datos?.order ?? "").trim();
  const uuid = String(datos?.uuid ?? "").trim();
  const hash = String(datos?.payment_hash ?? "").trim().toLowerCase();
  if (!datos || !UUID_RE.test(orden) || !/^[\w-]{8,100}$/.test(uuid)) {
    return responder(400, { error: "DATOS_INCOMPLETOS" });
  }

  const esperado = bytesToHex(md5(utf8ToBytes([orden, KEY_ID, SECRET_KEY].join("|"))));
  if (!iguales(hash, esperado)) return responder(401, { error: "FIRMA_INVALIDA" });

  if (datos.status !== "paid") return responder(200, { ok: true, resultado: "ignorado" });

  // Sin verificar no se confirma. Responder error hace que PixelPay reintente.
  if (!PRUEBA) {
    const pagado = await estaPagado(uuid).catch((err) => {
      console.error("No se pudo consultar el estado en PixelPay", err);
      return false;
    });
    if (!pagado) return responder(503, { error: "PAGO_SIN_VERIFICAR" });
  }

  // Otra moneda se registra como monto insuficiente para revisarlo a mano.
  const monto = Number(datos.amount);
  const montoValido = datos.currency === "HNL" && Number.isFinite(monto) ? monto : null;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data, error } = await supabase.rpc(PRUEBA ? "confirmar_pago_prueba" : "confirmar_pago", {
    p_codigo: orden,
    p_transaccion_id: uuid,
    p_monto: montoValido,
    p_aprobado: true,
    p_payload: datos,
  });
  if (error) {
    // 500 para que PixelPay reintente; la RPC es idempotente.
    console.error("confirmar_pago", error);
    return responder(500, { error: "ERROR_INTERNO" });
  }
  if (data !== "confirmada" && data !== "duplicado") {
    console.warn(`Pago ${uuid} requiere revisión manual: ${data}`);
  }
  return responder(200, { ok: true, resultado: data });
});
