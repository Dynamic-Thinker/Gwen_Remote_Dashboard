import { supabase } from './supabase';

export type RelayState = { name: string; state: boolean };
export type PorticoPayload = {
  deviceId?: string;
  wifiConnected?: boolean;
  ip?: string;
  mqttConnected?: boolean;
  eepromValid?: boolean;
  stateSource?: string;
  hardwareFeedbackAvailable?: boolean;
  relays?: Record<string, RelayState>;
};

export type PorticoStatus = {
  device_id: string;
  online: boolean | null;
  wifi_connected: boolean | null;
  mqtt_connected: boolean | null;
  ip: string | null;
  eeprom_valid: boolean | null;
  relays: Record<string, RelayState> | null;
  raw_payload: PorticoPayload | null;
  updated_at: string;
};

export async function loadPorticoStatus() {
  const { data, error } = await supabase
    .from('device_status')
    .select('*')
    .eq('device_id', 'portico')
    .maybeSingle();
  if (error) throw error;
  return data as PorticoStatus | null;
}

export async function refreshPorticoStatus() {
  const { data, error } = await supabase.functions.invoke('portico-command', {
    body: { action: 'ping', commandId: crypto.randomUUID() },
  });
  if (error) throw error;
  if (!data?.success) throw new Error(data?.error || 'Could not refresh Portico status.');
  return (data.status ?? null) as PorticoStatus | null;
}

export async function sendPorticoCommand(relay: number, state: boolean) {
  const commandId = crypto.randomUUID();
  const { data, error } = await supabase.functions.invoke('portico-command', {
    body: { commandId, relay, state },
  });
  if (error) throw error;
  if (!data?.success) throw new Error(data?.error || 'Command could not be published.');
  return commandId;
}
