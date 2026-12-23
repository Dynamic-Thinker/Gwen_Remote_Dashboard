import { adminHeaders, corsHeaders, getAllowedOrigins, getPublicSupabaseKey, jsonResponse, pingDeviceAndSyncStatus, restUrl } from '../_shared/http.ts';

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

    const body = await request.json();
    const commandId = String(body.commandId || crypto.randomUUID());
    if (!/^[a-zA-Z0-9-]{8,80}$/.test(commandId)) {
      return jsonResponse({ error: 'Invalid command ID.' }, 400, cors);
    }

    const emqxBase = (Deno.env.get('EMQX_API_BASE') || '').replace(/\/$/, '');
    const emqxKey = Deno.env.get('EMQX_API_KEY') || '';
    const emqxSecret = Deno.env.get('EMQX_API_SECRET') || '';
    if (!emqxBase || !emqxKey || !emqxSecret) {
      return jsonResponse({ error: 'MQTT publishing service is not configured.' }, 500, cors);
    }
    const emqxAuthHeader = `Basic ${btoa(`${emqxKey}:${emqxSecret}`)}`;

    if (body.action === 'ping') {
      const result = await pingDeviceAndSyncStatus({
        deviceId: 'portico',
        clientId: 'gwen-portico-esp01',
        ownerId,
        commandId,
        emqxBase,
        emqxAuthHeader,
      });
      return jsonResponse({ success: true, ...result }, 200, cors);
    }

    const relay = Number(body.relay);
    const state = body.state;
    if (!Number.isInteger(relay) || relay < 1 || relay > 4 || typeof state !== 'boolean') {
      return jsonResponse({ error: 'Invalid command. Relay must be 1–4 and state must be boolean.' }, 400, cors);
    }

    const admin = adminHeaders();
    const ownerRowId = Deno.env.get('OWNER_AUTH_USER_ID')!;
    const commandPayload = { commandId, relay, state };
    const historyResponse = await fetch(restUrl('command_history'), {
      method: 'POST',
      headers: { ...admin, Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        command_id: commandId,
        device_id: 'portico',
        owner_id: ownerRowId,
        relay,
        target_state: state,
        status: 'publishing',
        command_payload: commandPayload,
      }),
    });
    if (!historyResponse.ok) {
      console.error('Could not create command history:', await historyResponse.text());
      return jsonResponse({ error: 'Could not record command.' }, 500, cors);
    }

    const publishResponse = await fetch(`${emqxBase}/publish`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${btoa(`${emqxKey}:${emqxSecret}`)}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        topic: 'gwen/devices/portico/command',
        payload: JSON.stringify(commandPayload),
        qos: 1,
        retain: false,
      }),
    });
    const publishBody = await publishResponse.json().catch(() => ({}));

    if (!publishResponse.ok) {
      await fetch(restUrl(`command_history?command_id=eq.${encodeURIComponent(commandId)}`), {
        method: 'PATCH', headers: admin,
        body: JSON.stringify({ status: 'failed', error_message: `EMQX publish failed (${publishResponse.status}).` }),
      });
      console.error('EMQX publish failed:', publishResponse.status, JSON.stringify(publishBody));
      return jsonResponse({ error: 'EMQX rejected the command.' }, 502, cors);
    }

    await fetch(restUrl(`command_history?command_id=eq.${encodeURIComponent(commandId)}`), {
      method: 'PATCH', headers: admin,
      body: JSON.stringify({ status: 'published', broker_message_id: publishBody.id || null }),
    });

    return jsonResponse({ success: true, commandId, relay, state, brokerMessageId: publishBody.id || null }, 200, cors);
  } catch (error) {
    console.error('Portico command failed:', error instanceof Error ? error.message : 'Unknown error');
    return jsonResponse({ error: error instanceof Error ? error.message : 'Unable to publish command.' }, 500, cors);
  }
});
