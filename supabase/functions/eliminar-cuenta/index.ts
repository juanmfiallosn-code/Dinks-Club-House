// Edge Function: eliminar-cuenta
// Borra los datos personales del usuario autenticado y su cuenta en auth.users.
// Usa la service_role key, que solo existe aquí (variable de entorno del
// servidor); nunca en el frontend ni en el repositorio.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }
  if (req.method !== "POST") {
    return json(req, { error: "METODO_NO_PERMITIDO" }, 405);
  }

  // 1. Identifica al usuario por su JWT (no por un id enviado en el body).
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return json(req, { error: "AUTH_REQUERIDA" }, 401);

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await admin.auth.getUser(jwt);
  if (userError || !userData?.user) {
    return json(req, { error: "SESION_INVALIDA" }, 401);
  }
  const usuarioId = userData.user.id;

  // 2. Confirmación explícita.
  let body: { confirmacion?: string } = {};
  try {
    body = await req.json();
  } catch {
    // body vacío o inválido
  }
  if (body.confirmacion !== "ELIMINAR") {
    return json(req, { error: "CONFIRMACION_REQUERIDA" }, 400);
  }

  // 3. Anonimiza reservas y borra perfil; luego elimina la cuenta.
  const { error: rpcError } = await admin.rpc("anonimizar_usuario", { p_usuario: usuarioId });
  if (rpcError) {
    console.error("anonimizar_usuario", rpcError);
    return json(req, { error: "NO_SE_PUDO_ELIMINAR" }, 500);
  }

  const { error: deleteError } = await admin.auth.admin.deleteUser(usuarioId);
  if (deleteError) {
    console.error("deleteUser", deleteError);
    return json(req, { error: "NO_SE_PUDO_ELIMINAR" }, 500);
  }

  return json(req, { ok: true });
});
