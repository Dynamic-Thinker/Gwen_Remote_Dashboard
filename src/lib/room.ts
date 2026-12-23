import { supabase } from './supabase';

export type RoomState = {
  connected: boolean;
  main: boolean;
  tube: boolean;
  plug: boolean;
  fan: boolean;
  speed: number;
  cooler: 0 | 1 | 2;
};

export const initialRoomState: RoomState = {
  connected: false,
  main: false,
  tube: false,
  plug: false,
  fan: false,
  speed: 0,
  cooler: 2,
};

export type RoomPayload = Partial<RoomState> & {
  deviceId?: string;
  wifiConnected?: boolean;
  ip?: string;
  mqttConnected?: boolean;
};

export type RoomOnlineStatus = {
  device_id: string;
  online: boolean | null;
  wifi_connected: boolean | null;
  mqtt_connected: boolean | null;
  ip: string | null;
  raw_payload: RoomPayload | null;
  updated_at: string;
};

export type RoomTarget = 'main' | 'tube' | 'plug' | 'fan' | 'speed' | 'cooler';

export async function loadRoomStatus() {
  const { data, error } = await supabase
    .from('device_status')
    .select('*')
    .eq('device_id', 'room')
    .maybeSingle();
  if (error) throw error;
  return data as RoomOnlineStatus | null;
}

export async function refreshRoomStatus() {
  const { data, error } = await supabase.functions.invoke('room-command', {
    body: { action: 'ping', commandId: crypto.randomUUID() },
  });
  if (error) throw error;
  if (!data?.success) throw new Error(data?.error || 'Could not refresh Room status.');
  return (data.status ?? null) as RoomOnlineStatus | null;
}

export async function sendRoomCommand(target: RoomTarget, value: boolean | number) {
  const commandId = crypto.randomUUID();
  const { data, error } = await supabase.functions.invoke('room-command', {
    body: { commandId, target, value },
  });
  if (error) throw error;
  if (!data?.success) throw new Error(data?.error || 'Room command could not be published.');
  return commandId;
}
