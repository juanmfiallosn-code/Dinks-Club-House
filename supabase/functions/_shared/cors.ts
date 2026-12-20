// CORS restringido a los orígenes de la web (variable ALLOWED_ORIGINS,
// separada por comas). Ej.: "https://dinksclubhouse.hn,http://localhost:8080"
const permitidos = (Deno.env.get("ALLOWED_ORIGINS") ?? "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

export function corsHeaders(req: Request): Record<string, string> {
  const origen = req.headers.get("origin") ?? "";
  const permitido = permitidos.includes(origen) ? origen : permitidos[0] ?? "";
  return {
    "Access-Control-Allow-Origin": permitido,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}

export function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), "Content-Type": "application/json" },
  });
}
