import { adminHeaders, jsonResponse, restUrl } from '../_shared/http.ts';

function normalizePayload(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return '';
  try { return JSON.parse(trimmed); } catch { return trimmed; }
}

function plainText(value: unknown) {
  if (typeof value === 'string') return value.replace(/^"|"$/g, '').trim().toLowerCase();
  return String(value ?? '').trim().toLowerCase();
}

async function upsertStatus(headers: Record<string, string>, patch: Record<string, unknown>) {
  const response = await fetch(restUrl('device_status?on_conflict=device_id'), {
    method: 'POST',
    headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error(`Could not update device_status: ${await response.text()}`);
}

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  const expectedSecret = Deno.env.get('EMQX_WEBHOOK_SECRET') || '';
  const receivedSecret = request.headers.get('x-gwen-hook-secret') || '';
  if (!expectedSecret || receivedSecret !== expectedSecret) return jsonResponse({ error: 'Unauthorized webhook.' }, 401);

  try {
    const rawBody = await request.text();
    if (!rawBody.trim()) {
      return jsonResponse({ success: true, probe: true });
    }
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return jsonResponse({ error: 'Invalid JSON payload.' }, 400);
    }
    const topic = String(event.topic || '');
    const payload = normalizePayload(event.payload);
    const ownerId = Deno.env.get('OWNER_AUTH_USER_ID') || '';
    if (!ownerId) return jsonResponse({ error: 'Webhook is not configured.' }, 500);

    const topicMatch = /^gwen\/devices\/([a-z0-9_-]+)\/(state|availability|ack)$/.exec(topic);
    if (!topicMatch) return jsonResponse({ ignored: true, reason: 'Topic not handled.' });
    const deviceId = topicMatch[1];
    const kind = topicMatch[2];

    const headers = adminHeaders();
    const eventPayload = payload === undefined ? null : payload;
    const eventResponse = await fetch(restUrl('device_events'), {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({
        device_id: deviceId, owner_id: ownerId, topic,
        payload: eventPayload,
        client_id: event.clientid || null,
        qos: Number.isInteger(event.qos) ? event.qos : null,
        broker_timestamp: event.timestamp ? new Date(Number(event.timestamp)).toISOString() : null,
      }),
    });
    if (!eventResponse.ok) throw new Error(`Could not save device event: ${await eventResponse.text()}`);

    if (kind === 'state') {
      const state = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
      const relays = state.relays && typeof state.relays === 'object' ? state.relays : {};
      await upsertStatus(headers, {
        device_id: deviceId, owner_id: ownerId,
        online: true,
        wifi_connected: typeof state.wifiConnected === 'boolean' ? state.wifiConnected : null,
        mqtt_connected: typeof state.mqttConnected === 'boolean' ? state.mqttConnected : true,
        ip: typeof state.ip === 'string' ? state.ip : null,
        eeprom_valid: typeof state.eepromValid === 'boolean' ? state.eepromValid : null,
        relays,
        raw_payload: state,
        last_seen_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
    } else if (kind === 'availability') {
      const value = plainText(payload);
      await upsertStatus(headers, {
        device_id: deviceId, owner_id: ownerId,
        online: value === 'online',
        last_seen_at: value === 'online' ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      });
    } else if (kind === 'ack') {
      const ack = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
      const commandId = String(ack.commandId || ack.command_id || '');
      if (commandId) {
        await fetch(restUrl(`command_history?command_id=eq.${encodeURIComponent(commandId)}&device_id=eq.${encodeURIComponent(deviceId)}`), {
          method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' },
          body: JSON.stringify({ status: ack.accepted === false ? 'failed' : 'acknowledged', ack_payload: ack, error_message: ack.accepted === false ? 'ESP reported command not accepted.' : null, ack_at: new Date().toISOString() }),
        });
      }
    }

    return jsonResponse({ success: true });
  } catch (error) {
    console.error('EMQX webhook failed:', error instanceof Error ? error.message : 'Unknown error');
    return jsonResponse({ error: 'Unable to process MQTT event.' }, 500);
  }
});
