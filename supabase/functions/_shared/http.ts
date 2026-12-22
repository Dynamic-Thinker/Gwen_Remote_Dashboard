export function jsonResponse(body: unknown, status = 200, headers: HeadersInit = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

export function getAllowedOrigins() {
  return (Deno.env.get('APP_ORIGINS') || Deno.env.get('APP_ORIGIN') || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

export function corsHeaders(request: Request) {
  const origin = request.headers.get('origin') || '';
  const allowed = getAllowedOrigins();
  const allowOrigin = origin && (allowed.length === 0 || allowed.includes(origin)) ? origin : '';
  return {
    ...(allowOrigin ? { 'Access-Control-Allow-Origin': allowOrigin } : {}),
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

export function getPublicSupabaseKey() {
  const legacy = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY');
  if (legacy) return legacy;
  const keys = Deno.env.get('SUPABASE_PUBLISHABLE_KEYS');
  if (keys) {
    try {
      const parsed = JSON.parse(keys) as Record<string, string>;
      return parsed.default || Object.values(parsed)[0] || '';
    } catch { /* fall through */ }
  }
  return '';
}

export function getSecretSupabaseKey() {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SUPABASE_SECRET_KEY');
  if (legacy) return legacy;
  const keys = Deno.env.get('SUPABASE_SECRET_KEYS');
  if (keys) {
    try {
      const parsed = JSON.parse(keys) as Record<string, string>;
      return parsed.default || Object.values(parsed)[0] || '';
    } catch { /* fall through */ }
  }
  return '';
}

export function adminHeaders() {
  const key = getSecretSupabaseKey();
  if (!key) throw new Error('Missing Supabase secret/service-role key in Edge Function environment.');
  // Current sb_secret_* keys are API keys, not JWTs: send them only as `apikey`.
  // Legacy service_role keys are JWTs and are also supplied as a bearer token.
  const headers: Record<string, string> = {
    apikey: key,
    'Content-Type': 'application/json',
  };
  if (!key.startsWith('sb_secret_')) headers.Authorization = `Bearer ${key}`;
  return headers;
}

export function restUrl(path: string) {
  const base = Deno.env.get('SUPABASE_URL');
  if (!base) throw new Error('Missing SUPABASE_URL.');
  return `${base.replace(/\/$/, '')}/rest/v1/${path}`;
}
