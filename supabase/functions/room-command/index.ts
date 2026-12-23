import { adminHeaders, corsHeaders, getAllowedOrigins, getPublicSupabaseKey, jsonResponse, pingDeviceAndSyncStatus, restUrl } from '../_shared/http.ts';

const SWITCH_TARGETS = new Set(['main', 'tube', 'plug', 'fan']);

function validateCommand(target: string, value: unknown): string | null {
  if (SWITCH_TARGETS.has(target)) {
    if (typeof value !== 'boolean') return `Value for ${target} must be boolean.`;
    return null;
  }
  if (target === 'speed') {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100) {
      return 'Speed must be an integer between 0 and 100.';
    }
    return null;
  }
  if (target === 'cooler') {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 2) {
      return 'Cooler mode must be 0, 1, or 2.';
    }
    return null;
  }
  return 'Invalid room target.';
}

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
        deviceId: 'room',
        clientId: 'gwen-room-esp01',
        ownerId,
        commandId,
        emqxBase,
        emqxAuthHeader,
      });
      return jsonResponse({ success: true, ...result }, 200, cors);
    }

    const target = String(body.target || '').trim();
    const value = body.value;
    const validationError = validateCommand(target, value);
    if (validationError) return jsonResponse({ error: validationError }, 400, cors);

    const admin = adminHeaders();
    const commandPayload = { commandId, target, value };
    const historyResponse = await fetch(restUrl('command_history'), {
      method: 'POST',
      headers: { ...admin, Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        command_id: commandId,
        device_id: 'room',
        owner_id: ownerId,
        action_target: target,
        action_value: value,
        status: 'publishing',
        command_payload: commandPayload,
      }),
    });
    if (!historyResponse.ok) {
      console.error('Could not create room command history:', await historyResponse.text());
      return jsonResponse({ error: 'Could not record command.' }, 500, cors);
    }

    const publishResponse = await fetch(`${emqxBase}/publish`, {
      method: 'POST',
      headers: {
        Authorization: emqxAuthHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        topic: 'gwen/devices/room/command',
        payload: JSON.stringify(commandPayload),
        qos: 1,
        retain: false,
      }),
    });
    const publishBody = await publishResponse.json().catch(() => ({}));

    if (!publishResponse.ok) {
      await fetch(restUrl(`command_history?command_id=eq.${encodeURIComponent(commandId)}`), {
        method: 'PATCH',
        headers: admin,
        body: JSON.stringify({ status: 'failed', error_message: `EMQX publish failed (${publishResponse.status}).` }),
      });
      console.error('EMQX room publish failed:', publishResponse.status, JSON.stringify(publishBody));
      return jsonResponse({ error: 'EMQX rejected the command.' }, 502, cors);
    }

    await fetch(restUrl(`command_history?command_id=eq.${encodeURIComponent(commandId)}`), {
      method: 'PATCH',
      headers: admin,
      body: JSON.stringify({ status: 'published', broker_message_id: publishBody.id || null }),
    });

    return jsonResponse({ success: true, commandId, target, value, brokerMessageId: publishBody.id || null }, 200, cors);
  } catch (error) {
    console.error('Room command failed:', error instanceof Error ? error.message : 'Unknown error');
    return jsonResponse({ error: error instanceof Error ? error.message : 'Unable to publish command.' }, 500, cors);
  }
});
