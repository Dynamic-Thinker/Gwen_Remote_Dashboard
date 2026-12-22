import { corsHeaders, getPublicSupabaseKey, jsonResponse } from '../_shared/http.ts';

Deno.serve(async (request: Request) => {
  const cors = corsHeaders(request);
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405, cors);

  const origin = request.headers.get('origin') || '';
  const configuredOrigins = (Deno.env.get('APP_ORIGINS') || Deno.env.get('APP_ORIGIN') || '')
    .split(',').map((value) => value.trim()).filter(Boolean);
  if (origin && configuredOrigins.length > 0 && !configuredOrigins.includes(origin)) {
    return jsonResponse({ error: 'Origin is not allowed.' }, 403, cors);
  }

  try {
    const body = await request.json();
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    const expectedUsername = Deno.env.get('OWNER_USERNAME') || '';
    const authEmail = Deno.env.get('OWNER_AUTH_EMAIL') || '';
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const publicKey = getPublicSupabaseKey();

    if (!expectedUsername || !authEmail || !supabaseUrl || !publicKey) {
      console.error('Owner login is missing required server configuration.');
      return jsonResponse({ error: 'Login service is not configured.' }, 500, cors);
    }
    if (!username || !password || username !== expectedUsername) {
      return jsonResponse({ error: 'Invalid username or password.' }, 401, cors);
    }

    // Supabase Auth performs password verification and stores the password hash.
    // The private Auth email is never sent to the browser or included in the UI.
    const authResponse = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: publicKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: authEmail, password }),
    });
    const authBody = await authResponse.json().catch(() => ({}));

    if (!authResponse.ok) {
      return jsonResponse({ error: 'Invalid username or password.' }, 401, cors);
    }

    return jsonResponse({
      access_token: authBody.access_token,
      refresh_token: authBody.refresh_token,
      expires_in: authBody.expires_in,
      token_type: authBody.token_type,
    }, 200, cors);
  } catch (error) {
    console.error('Owner login failed:', error instanceof Error ? error.message : 'Unknown error');
    return jsonResponse({ error: 'Unable to sign in. Please try again.' }, 400, cors);
  }
});
