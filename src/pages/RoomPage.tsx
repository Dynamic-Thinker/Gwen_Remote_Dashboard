import { useCallback, useEffect, useRef, useState } from 'react';
import { Fan, Lightbulb, Plug, Power, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { getRoomBaseUrl, getRoomStatus, initialRoomState, postRoomCommand, type RoomState } from '../lib/localRoom';

export function RoomPage() {
  const [state, setState] = useState<RoomState>(initialRoomState);
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const pollTimer = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    try {
      const next = await getRoomStatus();
      setState(next);
      setConnected(true);
      setLastUpdated(new Date());
      setError('');
      return true;
    } catch (e) {
      setConnected(false);
      setState(current => ({ ...current, connected: false }));
      setError(e instanceof Error ? e.message : 'Room ESP is unreachable.');
      return false;
    }
  }, []);

  const connect = async () => {
    setConnecting(true);
    setError('');
    const ok = await refresh();
    setConnecting(false);
    if (ok && pollTimer.current === null) {
      pollTimer.current = window.setInterval(() => void refresh(), 4000);
    }
  };

  useEffect(() => () => {
    if (pollTimer.current !== null) window.clearInterval(pollTimer.current);
  }, []);

  async function command(path: '/toggle' | '/speed' | '/cooler', body: Record<string, string | number>) {
    if (busy || !connected) return;
    setBusy(true);
    setError('');
    try {
      await postRoomCommand(path, body);
      window.setTimeout(() => void refresh(), 350);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Room command failed.');
      setConnected(false);
    } finally {
      setBusy(false);
    }
  }

  const statusText = connected ? 'CONNECTED' : 'NOT CONNECTED';

  return (
    <section className="device-page room-device-page">
      <div className="page-heading">
        <div><p className="eyebrow">LOCAL DEVICE CONTROL</p><h2>Ashraq's Room</h2><p className="page-description">Room appliances through the Room ESP local API.</p></div>
        <div className={`connection-chip ${connected ? 'is-online' : 'is-offline'}`}><span className="status-dot" />{statusText}</div>
      </div>

      <div className="local-connect-panel">
        <div className="local-connect-info"><span className="metric-icon"><Wifi size={18}/></span><div><strong>Home network connection</strong><small>{getRoomBaseUrl()} · Direct LAN access</small></div></div>
        <button className="primary-button connect-button" onClick={() => void connect()} disabled={connecting}>{connecting ? 'Connecting…' : connected ? 'Reconnect' : 'Connect to room'}</button>
      </div>
      <p className="permission-hint">Connect while your phone is on your home Wi-Fi. Your browser may ask permission to access devices on the local network.</p>

      {error && <div className="banner banner-error"><WifiOff size={16}/><span>{error} Check that you are on your home Wi-Fi and that the Room ESP is powered on.</span></div>}

      <div className="section-title-row"><div><h3>Room appliances</h3><p>{connected ? `Last update ${lastUpdated?.toLocaleTimeString() ?? 'just now'}` : 'Connect to the room ESP to load live states.'}</p></div><button className="icon-button" onClick={() => void refresh()} disabled={!connected} title="Refresh room state"><RefreshCw size={17}/></button></div>

      <div className="appliance-grid room-grid">
        <article className={`card appliance-card main-power-card ${state.main ? 'appliance-on' : ''}`}>
          <div className="main-switch-layout"><div><p className="eyebrow">MASTER CONTROL</p><h3>Master Switch</h3><p className="appliance-desc">Control the room's main appliances together.</p></div><div className={`mcbBox ${state.main ? 'mcb-active' : ''}`}><div className={`mcbLever ${state.main ? 'on' : ''}`}><Power size={20}/></div></div></div>
          <div className="control-row"><span className="control-caption">{state.main ? 'Power ON' : 'Power OFF'}</span><label className="switch"><input type="checkbox" checked={state.main} disabled={!connected || busy} onChange={() => void command('/toggle', { d: 'main' })}/><span className="slider"/></label></div>
        </article>

        <article className={`card appliance-card ${state.tube ? 'appliance-on' : ''}`}>
          <div className="appliance-card-top"><span className={`appliance-icon ${state.tube ? 'lit' : ''}`}><Lightbulb size={25}/></span><span className={`state-label ${state.tube ? 'state-on' : 'state-off'}`}>{state.tube ? 'ON' : 'OFF'}</span></div>
          <div className="tubeContainer"><div className={`tube ${state.tube ? 'on' : ''}`}/></div><div className="appliance-copy"><h3>Tube Light</h3><p>Ceiling lighting</p></div>
          <div className="control-row"><span className="control-caption">Switch</span><label className="switch"><input type="checkbox" checked={state.tube} disabled={!connected || busy} onChange={() => void command('/toggle', { d: 'tube' })}/><span className="slider"/></label></div>
        </article>

        <article className={`card appliance-card ${state.plug ? 'appliance-on' : ''}`}>
          <div className="appliance-card-top"><span className={`appliance-icon ${state.plug ? 'lit' : ''}`}><Plug size={25}/></span><span className={`state-label ${state.plug ? 'state-on' : 'state-off'}`}>{state.plug ? 'ON' : 'OFF'}</span></div><div className="plugContainer"><div className="socket-visual"><span/><span/></div><div className={`plug-visual ${state.plug ? 'in' : ''}`}/></div><div className="appliance-copy"><h3>Plug Point</h3><p>Wall power outlet</p></div>
          <div className="control-row"><span className="control-caption">Switch</span><label className="switch"><input type="checkbox" checked={state.plug} disabled={!connected || busy} onChange={() => void command('/toggle', { d: 'plug' })}/><span className="slider"/></label></div>
        </article>

        <article className={`card appliance-card fan-card ${state.fan ? 'appliance-on' : ''}`}>
          <div className="appliance-card-top"><span className={`appliance-icon ${state.fan ? 'lit' : ''}`}><Fan size={25}/></span><span className={`state-label ${state.fan ? 'state-on' : 'state-off'}`}>{state.fan ? 'ON' : 'OFF'}</span></div>
          <div className="fanHolder"><div className={`fan-visual ${state.fan ? 'spin' : ''}`} style={{ animationDuration: `${Math.max(0.3, 2.0 - state.speed * 0.017)}s` }}><i/><i/><i/><b/></div></div><div className="appliance-copy"><h3>Fan</h3><p>Ceiling fan control</p></div>
          <div className="control-row"><span className="control-caption">Switch</span><label className="switch"><input type="checkbox" checked={state.fan} disabled={!connected || busy} onChange={() => void command('/toggle', { d: 'fan' })}/><span className="slider"/></label></div>
          <div className="speedBox"><label htmlFor="speedSlider">Speed <strong>{state.speed}%</strong></label><input id="speedSlider" type="range" min="0" max="100" value={state.speed} disabled={!connected || busy} onChange={e => setState(current => ({ ...current, speed: Number(e.target.value) }))} onPointerUp={e => void command('/speed', { v: Number((e.target as HTMLInputElement).value) })} onKeyUp={e => { if (e.key.startsWith('Arrow')) void command('/speed', { v: Number((e.target as HTMLInputElement).value) }); }}/></div>
        </article>
      </div>

      <div className="cooler-row card"><div><p className="eyebrow">FAN MODE</p><h3>Mini Cooler</h3><p>Choose its operating mode.</p></div><div className="cooler-control"><div className="cooler-switch">{(['OFF', 'ON', 'AUTO'] as const).map((label, index) => <button key={label} className={state.cooler === index ? `cooler-option active pos-${index}` : 'cooler-option'} disabled={!connected || busy} onClick={() => { setState(current => ({ ...current, cooler: index as 0 | 1 | 2 })); void command('/cooler', { v: index }); }}>{label}</button>)}</div><small>FAN: {['OFF', 'ON', 'AUTO'][state.cooler]}</small></div></div>
    </section>
  );
}
