import { adminHeaders, corsHeaders, getAllowedOrigins, getPublicSupabaseKey, jsonResponse, restUrl } from '../_shared/http.ts';

const DEVICE_CLIENTS: Record<string, string> = {
  portico: 'gwen-portico-esp01',
  room: 'gwen-room-esp01',
};

Deno.serve(async (request: Request) => {
  const cors = corsHeaders(request);
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405, cors);

  const origin = request.headers.get('origin') || '';
  const allowedOrigins = getAllowedOrigins();
  if (origin && allowedOrigins.length > 0 && !allowedOrigins.includes(origin)) {
    return jsonResponse({ error: 'Origin is not allowed.' }, 403, cors);
  }

  try {
    const authorization = request.headers.get('authorization') || '';
    const token = authorization.replace(/^Bearer\s+/i, '').trim();
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const publicKey = getPublicSupabaseKey();
    const ownerId = Deno.env.get('OWNER_AUTH_USER_ID') || '';
    if (!token || !supabaseUrl || !publicKey || !ownerId) {
      return jsonResponse({ error: 'Authentication is required.' }, 401, cors);
    }

    const userResponse = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/user`, {
      headers: { apikey: publicKey, Authorization: `Bearer ${token}` },
    });
    if (!userResponse.ok) return jsonResponse({ error: 'Your session is invalid. Please sign in again.' }, 401, cors);
    const user = await userResponse.json();
    if (user.id !== ownerId) return jsonResponse({ error: 'Not authorized.' }, 403, cors);

    const body = await request.json().catch(() => ({}));
    const deviceId = String(body.deviceId || '').trim();
    const clientId = DEVICE_CLIENTS[deviceId];
    if (!clientId) return jsonResponse({ error: 'Invalid deviceId.' }, 400, cors);

    const emqxBase = (Deno.env.get('EMQX_API_BASE') || '').replace(/\/$/, '');
    const emqxKey = Deno.env.get('EMQX_API_KEY') || '';
    const emqxSecret = Deno.env.get('EMQX_API_SECRET') || '';
    if (!emqxBase || !emqxKey || !emqxSecret) {
      return jsonResponse({ error: 'EMQX API is not configured.' }, 500, cors);
    }

    const clientResp = await fetch(`${emqxBase}/clients/${encodeURIComponent(clientId)}`, {
      method: 'GET',
      headers: {
        Authorization: `Basic ${btoa(`${emqxKey}:${emqxSecret}`)}`,
      },
    });

    let isOnline = false;
    if (clientResp.ok) {
      const clientData = await clientResp.json().catch(() => ({})) as { connected?: boolean };
      isOnline = clientData.connected === true;
    } else if (clientResp.status !== 404) {
      console.error('EMQX client lookup failed:', clientResp.status, await clientResp.text());
      return jsonResponse({ error: 'Could not check device status from EMQX.' }, 502, cors);
    }

    const headers = adminHeaders();
    const nowIso = new Date().toISOString();
    const upsertResp = await fetch(restUrl('device_status?on_conflict=device_id'), {
      method: 'POST',
      headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify({
        device_id: deviceId,
        owner_id: ownerId,
        online: isOnline,
        mqtt_connected: isOnline,
        ...(isOnline ? { last_seen_at: nowIso } : {}),
        updated_at: nowIso,
      }),
    });

    if (!upsertResp.ok) {
      console.error('Could not update device_status:', await upsertResp.text());
      return jsonResponse({ error: 'Could not update device status.' }, 500, cors);
    }

    const rows = await upsertResp.json().catch(() => []);
    const statusRow = Array.isArray(rows) ? rows[0] ?? null : rows;
    return jsonResponse({ success: true, online: isOnline, status: statusRow }, 200, cors);
  } catch (error) {
    console.error('Device refresh failed:', error instanceof Error ? error.message : 'Unknown error');
    return jsonResponse({ error: error instanceof Error ? error.message : 'Unable to refresh device.' }, 500, cors);
  }
});
