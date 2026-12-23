import { useCallback, useEffect, useMemo, useState } from 'react';
import { Fan, Lightbulb, Plug, Power } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { initialRoomState, loadRoomStatus, refreshRoomStatus, sendRoomCommand, type RoomOnlineStatus, type RoomState, type RoomTarget } from '../lib/room';
import { RefreshButton } from '../components/RefreshButton';

export function RoomPage() {
  const [status, setStatus] = useState<RoomOnlineStatus | null>(null);
  const [lastCommand, setLastCommand] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      setError('');
      const next = await refreshRoomStatus();
      setStatus(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not refresh Room status.');
    }
  }, []);

  useEffect(() => {
    void loadRoomStatus().then(row => {
      if (row) setStatus({ ...row, online: false });
    }).catch(() => {});
    void refresh();
    const channel = supabase
      .channel('gwen-room-status')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'device_status', filter: 'device_id=eq.room' }, payload => {
        setStatus(payload.new as RoomOnlineStatus);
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
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [refresh]);

  const state: RoomState = useMemo(() => {
    const raw = status?.raw_payload;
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
  }, [status]);

  const isOnline = status?.online === true;
  const canControl = isOnline;

  async function runRoomAction(target: RoomTarget, value: boolean | number) {
    if (busy || !canControl) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const commandId = await sendRoomCommand(target, value);
      setLastCommand(commandId);
      setNotice(`Command sent for ${target}. Waiting for device update…`);
      window.setTimeout(() => void refresh(), 1500);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Room command failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="device-page room-device-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">CLOUD DEVICE CONTROL</p>
          <h2>Ashraq's Room</h2>
        </div>
        <div className="heading-actions">
          <div className={`connection-chip ${isOnline ? 'is-online' : 'is-offline'}`}><span className="status-dot" />{isOnline ? 'ONLINE' : 'OFFLINE'}</div>
          <RefreshButton onRefresh={refresh} title="Refresh room state" />
        </div>
      </div>

      {error && <div className="banner banner-error">{error}</div>}
      {notice && <div className="banner banner-info">{notice}</div>}

      <div className={`appliance-grid room-grid ${!isOnline ? 'is-device-offline' : ''}`}>
        <article className={`card appliance-card main-power-card ${state.main ? 'appliance-on' : ''}`}>
          <div className="main-switch-layout">
            <div><p className="eyebrow">MASTER CONTROL</p><h3>Master Switch</h3></div>
            <div className={`mcbBox ${state.main ? 'mcb-active' : ''}`}><div className={`mcbLever ${state.main ? 'on' : ''}`}><Power size={20}/></div></div>
          </div>
          <div className="control-row"><span className="control-caption">{state.main ? 'Power ON' : 'Power OFF'}</span><label className="switch"><input type="checkbox" checked={state.main} disabled={!canControl || busy} onChange={e => void runRoomAction('main', e.target.checked)}/><span className="slider"/></label></div>
        </article>

        <article className={`card appliance-card ${state.tube ? 'appliance-on' : ''}`}>
          <div className="appliance-card-top"><span className={`appliance-icon ${state.tube ? 'lit' : ''}`}><Lightbulb size={25}/></span><span className={`state-label ${state.tube ? 'state-on' : 'state-off'}`}>{state.tube ? 'ON' : 'OFF'}</span></div>
          <div className="tubeContainer"><div className={`tube ${state.tube ? 'on' : ''}`}/></div>
          <div className="appliance-copy"><h3>Tube Light</h3></div>
          <div className="control-row"><span className="control-caption">Switch</span><label className="switch"><input type="checkbox" checked={state.tube} disabled={!canControl || busy} onChange={e => void runRoomAction('tube', e.target.checked)}/><span className="slider"/></label></div>
        </article>

        <article className={`card appliance-card ${state.plug ? 'appliance-on' : ''}`}>
          <div className="appliance-card-top"><span className={`appliance-icon ${state.plug ? 'lit' : ''}`}><Plug size={25}/></span><span className={`state-label ${state.plug ? 'state-on' : 'state-off'}`}>{state.plug ? 'ON' : 'OFF'}</span></div>
          <div className="plugContainer"><div className="socket-visual"><span/><span/></div><div className={`plug-visual ${state.plug ? 'in' : ''}`}/></div>
          <div className="appliance-copy"><h3>Plug Point</h3></div>
          <div className="control-row"><span className="control-caption">Switch</span><label className="switch"><input type="checkbox" checked={state.plug} disabled={!canControl || busy} onChange={e => void runRoomAction('plug', e.target.checked)}/><span className="slider"/></label></div>
        </article>

        <article className={`card appliance-card fan-card ${state.fan ? 'appliance-on' : ''}`}>
          <div className="appliance-card-top"><span className={`appliance-icon ${state.fan ? 'lit' : ''}`}><Fan size={25}/></span><span className={`state-label ${state.fan ? 'state-on' : 'state-off'}`}>{state.fan ? 'ON' : 'OFF'}</span></div>
          <div className="fanHolder"><div className={`fan-visual ${state.fan ? 'spin' : ''}`} style={{ animationDuration: `${Math.max(0.3, 2.0 - state.speed * 0.017)}s` }}><i/><i/><i/><b/></div></div>
          <div className="appliance-copy"><h3>Fan</h3></div>
          <div className="control-row"><span className="control-caption">Switch</span><label className="switch"><input type="checkbox" checked={state.fan} disabled={!canControl || busy} onChange={e => void runRoomAction('fan', e.target.checked)}/><span className="slider"/></label></div>
          <div className="speedBox"><label htmlFor="speedSlider">Speed <strong>{state.speed}%</strong></label><input id="speedSlider" type="range" min="0" max="100" value={state.speed} disabled={!canControl || busy} onChange={e => { const v = Number(e.target.value); setStatus(c => c ? { ...c, raw_payload: { ...c.raw_payload, speed: v } } : c); }} onPointerUp={e => void runRoomAction('speed', Number((e.target as HTMLInputElement).value))} onKeyUp={e => { if (e.key.startsWith('Arrow')) void runRoomAction('speed', Number((e.target as HTMLInputElement).value)); }}/></div>
        </article>
      </div>

      <div className={`cooler-row card ${!isOnline ? 'is-device-offline' : ''}`}>
        <div><h3>Mini Cooler</h3><p>Choose its operating mode.</p></div>
        <div className="cooler-control">
          <div className="cooler-switch">{(['OFF', 'ON', 'AUTO'] as const).map((label, index) => <button key={label} className={state.cooler === index ? `cooler-option active pos-${index}` : 'cooler-option'} disabled={!canControl || busy} onClick={() => void runRoomAction('cooler', index)}>{label}</button>)}</div>
        </div>
      </div>
      {lastCommand && <div className="command-reference">Last command ID: <code>{lastCommand}</code></div>}
    </section>
  );
}
