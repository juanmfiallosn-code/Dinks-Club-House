// Edge Function: pixelpay-crear-pago
// Crea el cobro en PixelPay (Hosted Payment) y devuelve el link de pago.
// El monto sale de la base de datos, nunca del navegador.
//
// Secretos (Supabase → Edge Functions → Secrets):
//   PIXELPAY_MODO        "prueba" (por defecto) o "produccion"
//   PIXELPAY_ENDPOINT    dominio del comercio, p. ej. https://pixelpay.app.
//                        Obligatorio en producción; opcional en pruebas.
//   PIXELPAY_KEY_ID      solo en producción
//   PIXELPAY_SECRET_KEY  solo en producción
//   PIXELPAY_ZONA        opcional, p. ej. America/Tegucigalpa. Si está, se envía
//                        el vencimiento del link en esa zona. PixelPay no
//                        documenta cuál usa: confirmarla antes de activarlo.
import { createClient } from "npm:@supabase/supabase-js@2";
import { hmac } from "npm:@noble/hashes@1.8.0/hmac";
import { sha3_512 } from "npm:@noble/hashes@1.8.0/sha3";
import { bytesToHex, utf8ToBytes } from "npm:@noble/hashes@1.8.0/utils";

const PRUEBA = Deno.env.get("PIXELPAY_MODO") !== "produccion";
const ENDPOINT = (Deno.env.get("PIXELPAY_ENDPOINT") || (PRUEBA ? "https://pixelpay.dev" : ""))
  .trim().replace(/\/+$/, "");
// Las llaves de prueba son públicas (están en la documentación de PixelPay).
const KEY_ID = PRUEBA ? "1234567890" : Deno.env.get("PIXELPAY_KEY_ID") ?? "";
const SECRET_KEY = PRUEBA ? "@s4ndb0x-abcd-1234-n1l4-p1x3l" : Deno.env.get("PIXELPAY_SECRET_KEY") ?? "";
const ZONA = Deno.env.get("PIXELPAY_ZONA") ?? "";
const MINUTOS_PAGO = 15;

// Dónde pedir el cobro: [dominio, módulo]. La guía de PixelPay no deja claro
// dónde está el módulo de prueba, así que se intentan las variantes en orden.
// En producción hay una sola, para no crear nunca dos cobros.
const DESTINOS: [string, string][] = PRUEBA
  ? [
    [ENDPOINT, "sandbox"],
    ...(ENDPOINT === "https://pixelpay.dev" ? [] : [["https://pixelpay.dev", "sandbox"] as [string, string]]),
    ["https://pixelpay.dev", "other"],
  ]
  : [[ENDPOINT, "other"]];

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const SITIO = "https://dinksclubhouse.com";
const ORIGENES = [SITIO, "https://www.dinksclubhouse.com", "http://localhost:8080"];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODIGOS = ["PAGO_NO_DISPONIBLE", "PAGO_OPCION_DISTINTA", "RESERVA_INVALIDA", "RETENCION_VENCIDA"];

Deno.serve(async (req) => {
  const origen = req.headers.get("origin") ?? "";
  const sitio = ORIGENES.includes(origen) ? origen : SITIO;
  const responder = (status: number, body: unknown) =>
    new Response(body === null ? null : JSON.stringify(body), {
      status,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": sitio,
        "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Vary": "Origin",
      },
    });

  if (req.method === "OPTIONS") return responder(204, null);
  if (req.method !== "POST") return responder(405, { error: "METODO_NO_PERMITIDO" });
  if (!KEY_ID || !SECRET_KEY || !ENDPOINT.startsWith("https://")) {
    console.error("Faltan secretos de PixelPay o PIXELPAY_ENDPOINT no empieza con https://");
    return responder(500, { error: "PAGO_NO_DISPONIBLE" });
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1. Quién paga: se valida la sesión, no se confía en el cuerpo.
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: sesion } = await supabase.auth.getUser(token);
  const usuario = sesion?.user;
  if (!usuario) return responder(401, { error: "AUTH_REQUERIDA" });

  const cuerpo = await req.json().catch(() => null);
  const codigo = String(cuerpo?.codigo ?? "").toLowerCase();
  if (!UUID_RE.test(codigo)) return responder(400, { error: "RESERVA_INVALIDA" });
  // El navegador solo elige total o mitad; el monto lo calcula la base de datos.
  const mitad = cuerpo?.mitad === true;

  const fallo = (error: { message: string }) => {
    const conocido = CODIGOS.find((c) => error.message.includes(c));
    if (!conocido) console.error(error);
    return responder(conocido ? 409 : 500, { error: conocido ?? "ERROR_INTERNO" });
  };

  // 2. Datos y precio desde la base de datos.
  const { data: reserva, error: errorDatos } = await supabase.rpc("preparar_pago", {
    p_codigo: codigo,
    p_usuario: usuario.id,
    p_prueba: PRUEBA,
    p_mitad: mitad,
  });
  if (errorDatos) return fallo(errorDatos);

  let url: string | null = reserva.pago_url;
  if (!url) {
    const motivos: string[] = [];
    for (const [base, modulo] of DESTINOS) {
      const cobro = await crearCobro(base, modulo, codigo, reserva, sitio);
      if (cobro.url) {
        url = cobro.url;
        break;
      }
      motivos.push(`${new URL(base).hostname}/${modulo}: ${cobro.motivo}`);
      console.error("PixelPay", motivos.at(-1));
    }
    if (!url) {
      // El detalle técnico solo lo ve un administrador.
      const { data: admin } = await supabase
        .from("admins").select("usuario_id").eq("usuario_id", usuario.id).maybeSingle();
      return responder(502, { error: "PASARELA_ERROR", ...(admin && { detalle: motivos.join(" | ") }) });
    }
  }

  // 3. Guarda el link y extiende el apartado.
  const { data: pago, error: errorPago } = await supabase.rpc("registrar_pago_iniciado", {
    p_codigo: codigo,
    p_usuario: usuario.id,
    p_url: url,
    p_mitad: mitad,
  });
  if (errorPago) return fallo(errorPago);
  return responder(200, pago);
});

type Reserva = {
  monto: number;
  mitad: boolean;
  tipo: string;
  cancha: number;
  fecha: string;
  hora: string;
  nombre: string | null;
  email: string;
  pago_url: string | null;
};

async function crearCobro(
  base: string,
  modulo: string,
  codigo: string,
  r: Reserva,
  sitio: string,
): Promise<{ url?: string; motivo?: string }> {
  const firma = bytesToHex(
    hmac(sha3_512, utf8ToBytes(SECRET_KEY), utf8ToBytes([KEY_ID, codigo, base].join("|"))),
  );
  const monto = Number(r.monto).toFixed(2);

  // PixelPay exige nombre (mín. 3) y apellido (mín. 2) por separado.
  const [nombre = "", ...resto] = (r.nombre ?? "").trim().split(/\s+/);
  const apellido = resto.join(" ");

  const deporte = r.tipo === "padel" ? "Padel" : "Pickleball";
  const detalle = [{
    code: deporte.toUpperCase(),
    title: `${deporte} cancha ${r.cancha} - ${r.fecha} ${r.hora}${r.mitad ? " (mitad)" : ""}`,
    price: Number(monto),
    qty: 1,
    tax: 0,
    total: Number(monto),
  }];

  const campos = new URLSearchParams({
    _key: KEY_ID,
    _client_signature: firma,
    _order_id: codigo,
    _order_content: btoa(JSON.stringify(detalle)),
    _amount: monto,
    _currency: "HNL",
    _first_name: nombre.length >= 3 ? nombre.slice(0, 120) : "Cliente",
    _last_name: apellido.length >= 2 ? apellido.slice(0, 120) : "Dinks",
    _email: r.email,
    _callback: `${SUPABASE_URL}/functions/v1/pixelpay-webhook`,
    // `r` hace única la dirección: si no, al volver el navegador podría mostrar
    // una copia guardada de una versión anterior del sitio.
    _complete: `${sitio}/?pago=ok&r=${codigo.slice(0, 8)}`,
    _cancel: `${sitio}/?pago=cancelado&r=${codigo.slice(0, 8)}`,
    json: "true",
  });
  if (ZONA) campos.set("expired_at", vencimiento(ZONA));

  try {
    const res = await fetch(`${base}/api/v2/transaction/hosted/${modulo}`, {
      method: "POST",
      headers: {
        "Accept": "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
        // La guía pide la firma en el campo y, en otra página, en este header.
        "x-client-signature": firma,
      },
      body: campos,
      signal: AbortSignal.timeout(PRUEBA ? 10_000 : 20_000),
    });
    const texto = await res.text();
    let datos: { success?: boolean; url?: string; errors?: unknown; message?: string };
    try {
      datos = JSON.parse(texto);
    } catch {
      return {
        motivo: /just a moment|challenge/i.test(texto)
          ? `HTTP ${res.status}, su protección antibots bloqueó la llamada`
          : `HTTP ${res.status}, respuesta inesperada: ${texto.slice(0, 200)}`,
      };
    }
    if (!datos.success || !datos.url) {
      return { motivo: `HTTP ${res.status}, ${JSON.stringify(datos.errors ?? datos.message ?? datos).slice(0, 400)}` };
    }
    if (!linkValido(datos.url, base)) return { motivo: `link de pago no reconocido: ${datos.url.slice(0, 200)}` };
    return { url: datos.url };
  } catch (err) {
    return { motivo: `sin conexión: ${err instanceof Error ? err.message : err}` };
  }
}

// Solo se redirige al cliente a PixelPay, a Ficohsa o al dominio del comercio.
function linkValido(url: string, base: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" &&
      (hostname === new URL(base).hostname || /(^|\.)(pixelpay\.(app|dev|com)|ficoposonline\.com)$/.test(hostname));
  } catch {
    return false;
  }
}

// "yyyy/mm/dd hh:mm" en la zona indicada.
function vencimiento(zona: string): string {
  const texto = new Date(Date.now() + MINUTOS_PAGO * 60_000).toLocaleString("sv-SE", { timeZone: zona });
  return texto.slice(0, 16).replaceAll("-", "/");
}
