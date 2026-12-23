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

export async function pingDeviceAndSyncStatus(opts: {
  deviceId: string;
  clientId: string;
  ownerId: string;
  commandId: string;
  emqxBase: string;
  emqxAuthHeader: string;
}) {
  const { deviceId, clientId, ownerId, commandId, emqxBase, emqxAuthHeader } = opts;
  const admin = adminHeaders();
  let isOnline = false;

  const clientResp = await fetch(`${emqxBase}/clients/${encodeURIComponent(clientId)}`, {
    method: 'GET',
    headers: { Authorization: emqxAuthHeader },
  });

  if (clientResp.ok) {
    const clientData = await clientResp.json().catch(() => ({})) as { connected?: boolean };
    if (clientData.connected === true) {
      const pubResp = await fetch(`${emqxBase}/publish`, {
        method: 'POST',
        headers: { Authorization: emqxAuthHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: `gwen/devices/${deviceId}/command`,
          payload: JSON.stringify({ commandId, action: 'ping' }),
          qos: 1,
          retain: false,
        }),
      });

      if (pubResp.ok) {
        const ackQuery = `device_events?device_id=eq.${encodeURIComponent(deviceId)}&topic=eq.${encodeURIComponent(`gwen/devices/${deviceId}/ack`)}&payload->>commandId=eq.${encodeURIComponent(commandId)}&select=id&limit=1`;
        for (let attempt = 0; attempt < 10; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          const ackResp = await fetch(restUrl(ackQuery), { headers: admin });
          if (ackResp.ok) {
            const rows = await ackResp.json().catch(() => []);
            if (Array.isArray(rows) && rows.length > 0) {
              isOnline = true;
              break;
            }
          }
        }
      }
    }
  } else if (clientResp.status !== 404) {
    throw new Error(`EMQX client check failed (${clientResp.status}).`);
  }

  const nowIso = new Date().toISOString();
  const upsertResp = await fetch(restUrl('device_status?on_conflict=device_id'), {
    method: 'POST',
    headers: { ...admin, Prefer: 'resolution=merge-duplicates,return=representation' },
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
    throw new Error(`Could not update device_status: ${await upsertResp.text()}`);
  }
  const rows = await upsertResp.json().catch(() => []);
  const status = Array.isArray(rows) ? rows[0] ?? null : rows;
  return { online: isOnline, status };
}
