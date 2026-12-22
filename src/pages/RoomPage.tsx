import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Cloud, Cpu, Fan, Lightbulb, Plug, Power, RefreshCw, Wifi, WifiOff, Zap } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { getRoomBaseUrl, getRoomStatus, initialRoomState, postRoomCommand, type RoomState } from '../lib/localRoom';
import { loadRoomStatus, sendRoomCommand, type RoomOnlineStatus, type RoomTarget } from '../lib/room';

type ConnectionMode = 'online' | 'local';

export function RoomPage() {
  const [mode, setMode] = useState<ConnectionMode>('online');

  // Local LAN state
  const [localState, setLocalState] = useState<RoomState>(initialRoomState);
  const [localConnected, setLocalConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [lastLocalUpdated, setLastLocalUpdated] = useState<Date | null>(null);
  const pollTimer = useRef<number | null>(null);

  // Online Cloud MQTT state
  const [onlineStatus, setOnlineStatus] = useState<RoomOnlineStatus | null>(null);
  const [lastCommand, setLastCommand] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refreshLocal = useCallback(async () => {
    try {
      const next = await getRoomStatus();
      setLocalState(next);
      setLocalConnected(true);
      setLastLocalUpdated(new Date());
      setError('');
      return true;
    } catch (e) {
      setLocalConnected(false);
      setLocalState(current => ({ ...current, connected: false }));
      setError(e instanceof Error ? e.message : 'Room ESP is unreachable.');
      return false;
    }
  }, []);

  const refreshOnline = useCallback(async () => {
    try {
      const next = await loadRoomStatus();
      setOnlineStatus(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load Room status.');
    }
  }, []);

  useEffect(() => {
    if (mode !== 'online') return;
    void refreshOnline();
    const channel = supabase
      .channel('gwen-room-status')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'device_status', filter: 'device_id=eq.room' }, payload => {
        setOnlineStatus(payload.new as RoomOnlineStatus);
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'device_events', filter: 'device_id=eq.room' }, payload => {
        const event = payload.new as { topic?: string; payload?: unknown };
        if (event.topic?.endsWith('/ack')) {
          const ack = event.payload as { accepted?: boolean } | null;
          if (ack?.accepted === false) setError('Room ESP received the command but reported that it was not accepted.');
          else setNotice('Room ESP acknowledged the command.');
        }
      })
      .subscribe();
    const timer = window.setInterval(() => void refreshOnline(), 15000);
    return () => {
      window.clearInterval(timer);
      void supabase.removeChannel(channel);
    };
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

  const onlineState: RoomState = useMemo(() => {
    const raw = onlineStatus?.raw_payload;
    if (!raw) return initialRoomState;
    return {
      connected: Boolean(raw.connected),
      main: Boolean(raw.main),
      tube: Boolean(raw.tube),
      plug: Boolean(raw.plug),
      fan: Boolean(raw.fan),
      speed: Number(raw.speed ?? 0),
      cooler: raw.cooler === 0 || raw.cooler === 1 ? raw.cooler : 2,
    };
  }, [onlineStatus]);

  const state = mode === 'online' ? onlineState : localState;
  const isOnline = onlineStatus?.online === true;
  const mqttConnected = onlineStatus?.mqtt_connected ?? onlineStatus?.raw_payload?.mqttConnected ?? null;
  const wifiConnected = onlineStatus?.wifi_connected ?? onlineStatus?.raw_payload?.wifiConnected ?? null;
  const canControl = mode === 'online' ? mqttConnected !== false : localConnected;

  async function runRoomAction(
    target: RoomTarget,
    value: boolean | number,
    localPath: '/toggle' | '/speed' | '/cooler',
    localBody: Record<string, string | number>,
  ) {
    if (busy || !canControl) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (mode === 'online') {
        const commandId = await sendRoomCommand(target, value);
        setLastCommand(commandId);
        setNotice(`Command sent for ${target}. Waiting for device update…`);
        window.setTimeout(() => void refreshOnline(), 1500);
      } else {
        await postRoomCommand(localPath, localBody);
        window.setTimeout(() => void refreshLocal(), 350);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Room command failed.');
      if (mode === 'local') setLocalConnected(false);
    } finally {
      setBusy(false);
    }
  }

  const chipOnline = mode === 'online' ? isOnline : localConnected;
  const chipLabel = mode === 'online'
    ? (isOnline ? 'ONLINE' : 'STATUS UNKNOWN')
    : (localConnected ? 'LOCAL CONNECTED' : 'NOT CONNECTED');

  return (
    <section className="device-page room-device-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{mode === 'online' ? 'CLOUD DEVICE CONTROL' : 'LOCAL DEVICE CONTROL'}</p>
          <h2>Ashraq's Room</h2>
          <p className="page-description">
            {mode === 'online'
              ? 'Room appliances controlled independently through EMQX Cloud.'
              : 'Room appliances through the Room ESP local LAN API.'}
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

      {mode === 'online' ? (
        <div className="device-metrics">
          <div className="metric-card"><span className="metric-icon"><Wifi size={17}/></span><div><small>Wi-Fi</small><strong>{wifiConnected === true ? 'Connected' : wifiConnected === false ? 'Disconnected' : 'Unknown'}</strong></div></div>
          <div className="metric-card"><span className="metric-icon"><Cloud size={17}/></span><div><small>MQTT Cloud</small><strong>{mqttConnected === true ? 'Connected' : mqttConnected === false ? 'Disconnected' : 'Unknown'}</strong></div></div>
          <div className="metric-card"><span className="metric-icon"><Cpu size={17}/></span><div><small>Arduino Link</small><strong>{onlineState.connected ? 'Connected' : 'Waiting'}</strong></div></div>
          <div className="metric-card"><span className="metric-icon"><Zap size={17}/></span><div><small>Local IP</small><strong>{onlineStatus?.ip || '—'}</strong></div></div>
        </div>
      ) : (
        <>
          <div className="local-connect-panel">
            <div className="local-connect-info"><span className="metric-icon"><Wifi size={18}/></span><div><strong>Home network connection</strong><small>{getRoomBaseUrl()} · Direct LAN access</small></div></div>
            <button className="primary-button connect-button" onClick={() => void connectLocal()} disabled={connecting}>{connecting ? 'Connecting…' : localConnected ? 'Reconnect' : 'Connect to room'}</button>
          </div>
          <p className="permission-hint">Connect while your phone is on your home Wi-Fi. Your browser may ask permission to access devices on the local network.</p>
        </>
      )}

      {error && <div className="banner banner-error"><WifiOff size={16}/><span>{error}</span></div>}
      {notice && <div className="banner banner-info">{notice}</div>}

      <div className="section-title-row">
        <div>
          <h3>Room appliances</h3>
          <p>
            {mode === 'online'
              ? 'Commands are delivered through EMQX Cloud.'
              : (localConnected ? `Last update ${lastLocalUpdated?.toLocaleTimeString() ?? 'just now'}` : 'Connect to the room ESP to load live states.')}
          </p>
        </div>
        <button className="icon-button" onClick={() => void (mode === 'online' ? refreshOnline() : refreshLocal())} disabled={mode === 'local' && !localConnected} title="Refresh room state"><RefreshCw size={17}/></button>
      </div>

      <div className="appliance-grid room-grid">
        <article className={`card appliance-card main-power-card ${state.main ? 'appliance-on' : ''}`}>
          <div className="main-switch-layout"><div><p className="eyebrow">MASTER CONTROL</p><h3>Master Switch</h3><p className="appliance-desc">Control the room's main appliances together.</p></div><div className={`mcbBox ${state.main ? 'mcb-active' : ''}`}><div className={`mcbLever ${state.main ? 'on' : ''}`}><Power size={20}/></div></div></div>
          <div className="control-row"><span className="control-caption">{state.main ? 'Power ON' : 'Power OFF'}</span><label className="switch"><input type="checkbox" checked={state.main} disabled={!canControl || busy} onChange={e => void runRoomAction('main', e.target.checked, '/toggle', { d: 'main' })}/><span className="slider"/></label></div>
        </article>

        <article className={`card appliance-card ${state.tube ? 'appliance-on' : ''}`}>
          <div className="appliance-card-top"><span className={`appliance-icon ${state.tube ? 'lit' : ''}`}><Lightbulb size={25}/></span><span className={`state-label ${state.tube ? 'state-on' : 'state-off'}`}>{state.tube ? 'ON' : 'OFF'}</span></div>
          <div className="tubeContainer"><div className={`tube ${state.tube ? 'on' : ''}`}/></div><div className="appliance-copy"><h3>Tube Light</h3><p>Ceiling lighting</p></div>
          <div className="control-row"><span className="control-caption">Switch</span><label className="switch"><input type="checkbox" checked={state.tube} disabled={!canControl || busy} onChange={e => void runRoomAction('tube', e.target.checked, '/toggle', { d: 'tube' })}/><span className="slider"/></label></div>
        </article>

        <article className={`card appliance-card ${state.plug ? 'appliance-on' : ''}`}>
          <div className="appliance-card-top"><span className={`appliance-icon ${state.plug ? 'lit' : ''}`}><Plug size={25}/></span><span className={`state-label ${state.plug ? 'state-on' : 'state-off'}`}>{state.plug ? 'ON' : 'OFF'}</span></div><div className="plugContainer"><div className="socket-visual"><span/><span/></div><div className={`plug-visual ${state.plug ? 'in' : ''}`}/></div><div className="appliance-copy"><h3>Plug Point</h3><p>Wall power outlet</p></div>
          <div className="control-row"><span className="control-caption">Switch</span><label className="switch"><input type="checkbox" checked={state.plug} disabled={!canControl || busy} onChange={e => void runRoomAction('plug', e.target.checked, '/toggle', { d: 'plug' })}/><span className="slider"/></label></div>
        </article>

        <article className={`card appliance-card fan-card ${state.fan ? 'appliance-on' : ''}`}>
          <div className="appliance-card-top"><span className={`appliance-icon ${state.fan ? 'lit' : ''}`}><Fan size={25}/></span><span className={`state-label ${state.fan ? 'state-on' : 'state-off'}`}>{state.fan ? 'ON' : 'OFF'}</span></div>
          <div className="fanHolder"><div className={`fan-visual ${state.fan ? 'spin' : ''}`} style={{ animationDuration: `${Math.max(0.3, 2.0 - state.speed * 0.017)}s` }}><i/><i/><i/><b/></div></div><div className="appliance-copy"><h3>Fan</h3><p>Ceiling fan control</p></div>
          <div className="control-row"><span className="control-caption">Switch</span><label className="switch"><input type="checkbox" checked={state.fan} disabled={!canControl || busy} onChange={e => void runRoomAction('fan', e.target.checked, '/toggle', { d: 'fan' })}/><span className="slider"/></label></div>
          <div className="speedBox"><label htmlFor="speedSlider">Speed <strong>{state.speed}%</strong></label><input id="speedSlider" type="range" min="0" max="100" value={state.speed} disabled={!canControl || busy} onChange={e => { const v = Number(e.target.value); if (mode === 'local') setLocalState(c => ({ ...c, speed: v })); else setOnlineStatus(c => c ? { ...c, raw_payload: { ...c.raw_payload, speed: v } } : c); }} onPointerUp={e => void runRoomAction('speed', Number((e.target as HTMLInputElement).value), '/speed', { v: Number((e.target as HTMLInputElement).value) })} onKeyUp={e => { if (e.key.startsWith('Arrow')) void runRoomAction('speed', Number((e.target as HTMLInputElement).value), '/speed', { v: Number((e.target as HTMLInputElement).value) }); }}/></div>
        </article>
      </div>

      <div className="cooler-row card"><div><p className="eyebrow">FAN MODE</p><h3>Mini Cooler</h3><p>Choose its operating mode.</p></div><div className="cooler-control"><div className="cooler-switch">{(['OFF', 'ON', 'AUTO'] as const).map((label, index) => <button key={label} className={state.cooler === index ? `cooler-option active pos-${index}` : 'cooler-option'} disabled={!canControl || busy} onClick={() => { if (mode === 'local') setLocalState(c => ({ ...c, cooler: index as 0 | 1 | 2 })); void runRoomAction('cooler', index, '/cooler', { v: index }); }}>{label}</button>)}</div><small>FAN: {['OFF', 'ON', 'AUTO'][state.cooler]}</small></div></div>
      {mode === 'online' && lastCommand && <div className="command-reference">Last command ID: <code>{lastCommand}</code></div>}
    </section>
  );
}
