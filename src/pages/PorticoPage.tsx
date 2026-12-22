import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Lightbulb, RefreshCw, Wifi, WifiOff, Cloud, ShieldCheck, Zap } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { loadPorticoStatus, sendPorticoCommand, type PorticoStatus, type RelayState } from '../lib/portico';
import { getLocalPorticoStatus, getRoomBaseUrl, postLocalPorticoRelay, type LocalPorticoStatus } from '../lib/localRoom';

type ConnectionMode = 'online' | 'local';

const relays = [
  { id: 1, name: 'Gate Light', key: '1', description: 'Entrance lighting' },
  { id: 2, name: 'Tube Light 1', key: '2', description: 'Portico tube light' },
  { id: 3, name: 'Tube Light 2', key: '3', description: 'Portico tube light' },
  { id: 4, name: 'Bulb', key: '4', description: 'Portico bulb' },
];

const emptyRelays: Record<string, RelayState> = {
  '1': { name: 'gate_light', state: false },
  '2': { name: 'tube_light_1', state: false },
  '3': { name: 'tube_light_2', state: false },
  '4': { name: 'bulb', state: false },
};

export function PorticoPage() {
  const [mode, setMode] = useState<ConnectionMode>('online');
  const [status, setStatus] = useState<PorticoStatus | null>(null);
  const [localStatus, setLocalStatus] = useState<LocalPorticoStatus | null>(null);
  const [localConnected, setLocalConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [busyRelay, setBusyRelay] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lastCommand, setLastCommand] = useState<string | null>(null);
  const pollTimer = useRef<number | null>(null);

  const refreshOnline = useCallback(async () => {
    try {
      const next = await loadPorticoStatus();
      setStatus(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load Portico status.');
    }
  }, []);

  const refreshLocal = useCallback(async () => {
    try {
      const next = await getLocalPorticoStatus();
      setLocalStatus(next);
      setLocalConnected(true);
      setError('');
      return true;
    } catch (e) {
      setLocalConnected(false);
      setError(e instanceof Error ? e.message : 'Portico unreachable via Room ESP.');
      return false;
    }
  }, []);

  useEffect(() => {
    if (mode !== 'online') return;
    void refreshOnline();
    const channel = supabase
      .channel('gwen-portico-status')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'device_status', filter: 'device_id=eq.portico' }, payload => {
        setStatus(payload.new as PorticoStatus);
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'device_events', filter: 'device_id=eq.portico' }, payload => {
        const event = payload.new as { topic?: string; payload?: unknown };
        if (event.topic?.endsWith('/ack')) {
          const ack = event.payload as { accepted?: boolean } | null;
          if (ack?.accepted === false) setError('Portico received the command but reported that it was not accepted.');
          else setNotice('Portico acknowledged a command.');
        }
      })
      .subscribe();
    const timer = window.setInterval(() => void refreshOnline(), 15000);
    return () => { window.clearInterval(timer); void supabase.removeChannel(channel); };
  }, [mode, refreshOnline]);

  useEffect(() => {
    if (mode !== 'local' && pollTimer.current !== null) {
      window.clearInterval(pollTimer.current);
      pollTimer.current = null;
    }
    return () => {
      if (pollTimer.current !== null) {
        window.clearInterval(pollTimer.current);
        pollTimer.current = null;
      }
    };
  }, [mode]);

  const connectLocal = async () => {
    setConnecting(true);
    setError('');
    setNotice('');
    const ok = await refreshLocal();
    setConnecting(false);
    if (ok && pollTimer.current === null) {
      pollTimer.current = window.setInterval(() => void refreshLocal(), 4000);
    }
  };

  const relayStates = useMemo(() => {
    if (mode === 'local') return localStatus?.relays ?? emptyRelays;
    return status?.relays ?? status?.raw_payload?.relays ?? emptyRelays;
  }, [mode, localStatus, status]);

  const online = status?.online === true;
  const mqttConnected = mode === 'online'
    ? (status?.mqtt_connected ?? status?.raw_payload?.mqttConnected ?? null)
    : (localStatus?.mqttConnected ?? null);
  const wifiConnected = mode === 'online'
    ? (status?.wifi_connected ?? status?.raw_payload?.wifiConnected ?? null)
    : (localStatus?.wifiConnected ?? null);
  const eepromValid = mode === 'online'
    ? (status?.eeprom_valid ?? status?.raw_payload?.eepromValid ?? null)
    : (localStatus?.eepromValid ?? null);
  const localIp = mode === 'online' ? status?.ip : localStatus?.ip;

  const canControl = mode === 'online' ? mqttConnected !== false : localConnected;

  async function setRelay(relay: number, nextState: boolean) {
    setError('');
    setNotice('');
    setBusyRelay(relay);
    try {
      if (mode === 'online') {
        const commandId = await sendPorticoCommand(relay, nextState);
        setLastCommand(commandId);
        setNotice(`Command sent for ${relays[relay - 1].name}. Waiting for device update…`);
        window.setTimeout(() => void refreshOnline(), 1800);
      } else {
        await postLocalPorticoRelay(relay, nextState);
        window.setTimeout(() => void refreshLocal(), 300);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Command could not be sent.');
    } finally {
      setBusyRelay(null);
    }
  }

  const chipOnline = mode === 'online' ? online : localConnected;
  const chipLabel = mode === 'online'
    ? (online ? 'ONLINE' : 'STATUS UNKNOWN')
    : (localConnected ? 'LOCAL VIA ROOM ESP' : 'NOT CONNECTED');

  return (
    <section className="device-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{mode === 'online' ? 'CLOUD DEVICE CONTROL' : 'LOCAL GATEWAY CONTROL'}</p>
          <h2>Portico</h2>
          <p className="page-description">
            {mode === 'online'
              ? 'Gate and outdoor lighting controlled through EMQX Cloud.'
              : 'Gate and outdoor lighting forwarded locally through Room ESP.'}
          </p>
        </div>
        <div className="heading-actions">
          <div className="mode-switch" role="group" aria-label="Connection mode">
            <button type="button" className={`mode-pill ${mode === 'online' ? 'active' : ''}`} onClick={() => { setError(''); setNotice(''); setMode('online'); }}>
              <Cloud size={14} /> Online
            </button>
            <button type="button" className={`mode-pill ${mode === 'local' ? 'active' : ''}`} onClick={() => { setError(''); setNotice(''); setMode('local'); }}>
              <Wifi size={14} /> Local LAN
            </button>
          </div>
          <div className={`connection-chip ${chipOnline ? 'is-online' : 'is-offline'}`}><span className="status-dot" />{chipLabel}</div>
        </div>
      </div>

      {mode === 'local' && (
        <>
          <div className="local-connect-panel">
            <div className="local-connect-info"><span className="metric-icon"><Wifi size={18}/></span><div><strong>Local gateway via Room ESP</strong><small>{getRoomBaseUrl()}/api/devices/portico → Portico LAN</small></div></div>
            <button className="primary-button connect-button" onClick={() => void connectLocal()} disabled={connecting}>{connecting ? 'Connecting…' : localConnected ? 'Reconnect' : 'Connect locally'}</button>
          </div>
          <p className="permission-hint">All local LAN requests are routed through your Room ESP ({getRoomBaseUrl()}).</p>
        </>
      )}

      <div className="device-metrics">
        <div className="metric-card"><span className="metric-icon"><Wifi size={17}/></span><div><small>Wi-Fi</small><strong>{wifiConnected === true ? 'Connected' : wifiConnected === false ? 'Disconnected' : 'Unknown'}</strong></div></div>
        <div className="metric-card"><span className="metric-icon"><Cloud size={17}/></span><div><small>MQTT Cloud</small><strong>{mqttConnected === true ? 'Connected' : mqttConnected === false ? 'Disconnected' : 'Unknown'}</strong></div></div>
        <div className="metric-card"><span className="metric-icon"><ShieldCheck size={17}/></span><div><small>EEPROM</small><strong>{eepromValid === true ? 'Valid' : eepromValid === false ? 'Invalid' : 'Unknown'}</strong></div></div>
        <div className="metric-card"><span className="metric-icon"><Zap size={17}/></span><div><small>Local IP</small><strong>{localIp || '—'}</strong></div></div>
      </div>

      {error && <div className="banner banner-error"><WifiOff size={16}/><span>{error}</span></div>}
      {notice && <div className="banner banner-info">{notice}</div>}

      <div className="section-title-row">
        <div>
          <h3>Portico appliances</h3>
          <p>{mode === 'online' ? 'Commands are delivered through EMQX Cloud.' : 'Commands are forwarded locally by Room ESP.'}</p>
        </div>
        <button className="icon-button" onClick={() => void (mode === 'online' ? refreshOnline() : refreshLocal())} disabled={mode === 'local' && !localConnected} title="Refresh status"><RefreshCw size={17}/></button>
      </div>

      <div className="appliance-grid portico-grid">
        {relays.map(item => {
          const isOn = Boolean(relayStates[item.key]?.state);
          const pending = busyRelay === item.id;
          return (
            <article className={`card appliance-card ${isOn ? 'appliance-on' : ''}`} key={item.id}>
              <div className="appliance-card-top"><span className={`appliance-icon ${isOn ? 'lit' : ''}`}><Lightbulb size={25}/></span><span className={`state-label ${isOn ? 'state-on' : 'state-off'}`}>{isOn ? 'ON' : 'OFF'}</span></div>
              <div className="appliance-copy"><h3>{item.name}</h3><p>{item.description}</p></div>
              <div className="control-row"><span className="control-caption">Relay {item.id}</span><label className="switch" aria-label={`${isOn ? 'Turn off' : 'Turn on'} ${item.name}`}><input type="checkbox" checked={isOn} disabled={pending || !canControl} onChange={e => void setRelay(item.id, e.target.checked)}/><span className="slider"/></label></div>
              {pending && <div className="pending-line">Sending command…</div>}
            </article>
          );
        })}
      </div>
      <div className="device-footnote"><span className="status-dot muted-dot"/> State is based on ESP-published commanded state. The STM8 does not provide physical relay feedback.</div>
      {mode === 'online' && lastCommand && <div className="command-reference">Last command ID: <code>{lastCommand}</code></div>}
    </section>
  );
}
