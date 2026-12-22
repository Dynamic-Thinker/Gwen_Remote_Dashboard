const baseUrl = (import.meta.env.VITE_ROOM_ESP_BASE_URL || 'http://192.168.1.50').replace(/\/$/, '');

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

type LocalRequestInit = RequestInit & { targetAddressSpace?: 'local' };

async function localFetch(path: string, init: RequestInit = {}) {
  const options: LocalRequestInit = {
    ...init,
    mode: 'cors',
    cache: 'no-store',
    targetAddressSpace: 'local',
  };
  const response = await fetch(`${baseUrl}${path}`, options);
  if (!response.ok) throw new Error(`Room ESP returned HTTP ${response.status}`);
  return response;
}

export async function getRoomStatus(): Promise<RoomState> {
  const response = await localFetch('/status', { method: 'GET' });
  const body = await response.json() as Partial<RoomState>;
  return {
    connected: Boolean(body.connected),
    main: Boolean(body.main),
    tube: Boolean(body.tube),
    plug: Boolean(body.plug),
    fan: Boolean(body.fan),
    speed: Number(body.speed ?? 0),
    cooler: body.cooler === 0 || body.cooler === 1 ? body.cooler : 2,
  };
}

export async function postRoomCommand(path: '/toggle' | '/speed' | '/cooler', body: Record<string, string | number>) {
  const response = await localFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(Object.entries(body).map(([key, value]) => [key, String(value)] as [string, string])),
  });
  return response.text();
}

export function getRoomBaseUrl() {
  return baseUrl;
}

export type LocalPorticoStatus = {
  deviceId?: string;
  wifiConnected?: boolean;
  ip?: string;
  mqttConnected?: boolean;
  eepromValid?: boolean;
  relays?: Record<string, { name: string; state: boolean }>;
};

export async function getLocalPorticoStatus(): Promise<LocalPorticoStatus> {
  const response = await localFetch('/api/devices/portico/status', { method: 'GET' });
  return response.json() as Promise<LocalPorticoStatus>;
}

export async function postLocalPorticoRelay(relay: number, state: boolean) {
  const response = await localFetch('/api/devices/portico/relay', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ relay: String(relay), state: String(state) }),
  });
  return response.json();
}
