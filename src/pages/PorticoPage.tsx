import { useCallback, useEffect, useMemo, useState } from 'react';
import { Lightbulb } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { loadPorticoStatus, sendPorticoCommand, type PorticoStatus, type RelayState } from '../lib/portico';
import { RefreshButton } from '../components/RefreshButton';

const relays = [
  { id: 1, name: 'Gate Light', key: '1', kind: 'bulb' as const },
  { id: 2, name: 'Tube Light 1', key: '2', kind: 'tube' as const },
  { id: 3, name: 'Tube Light 2', key: '3', kind: 'tube' as const },
  { id: 4, name: 'Bulb', key: '4', kind: 'bulb' as const },
];

const emptyRelays: Record<string, RelayState> = {
  '1': { name: 'gate_light', state: false },
  '2': { name: 'tube_light_1', state: false },
  '3': { name: 'tube_light_2', state: false },
  '4': { name: 'bulb', state: false },
};

export function PorticoPage() {
  const [status, setStatus] = useState<PorticoStatus | null>(null);
  const [busyRelay, setBusyRelay] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lastCommand, setLastCommand] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const next = await loadPorticoStatus();
      setStatus(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load Portico status.');
    }
  }, []);

  useEffect(() => {
    void refresh();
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
    const timer = window.setInterval(() => void refresh(), 15000);
    return () => { window.clearInterval(timer); void supabase.removeChannel(channel); };
  }, [refresh]);

  const relayStates = useMemo(() => status?.relays ?? status?.raw_payload?.relays ?? emptyRelays, [status]);
  const online = status?.online === true;
  const mqttConnected = status?.mqtt_connected ?? status?.raw_payload?.mqttConnected ?? null;

  async function setRelay(relay: number, nextState: boolean) {
    setError('');
    setNotice('');
    setBusyRelay(relay);
    try {
      const commandId = await sendPorticoCommand(relay, nextState);
      setLastCommand(commandId);
      setNotice(`Command sent for ${relays[relay - 1].name}. Waiting for device update…`);
      window.setTimeout(() => void refresh(), 1800);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Command could not be sent.');
    } finally {
      setBusyRelay(null);
    }
  }

  return (
    <section className="device-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">CLOUD DEVICE CONTROL</p>
          <h2>Portico</h2>
        </div>
        <div className="heading-actions">
          <div className={`connection-chip ${online ? 'is-online' : 'is-offline'}`}><span className="status-dot" />{online ? 'ONLINE' : 'STATUS UNKNOWN'}</div>
          <RefreshButton onRefresh={refresh} title="Refresh Portico status" />
        </div>
      </div>

      {error && <div className="banner banner-error">{error}</div>}
      {notice && <div className="banner banner-info">{notice}</div>}

      <div className="appliance-grid portico-grid">
        {relays.map(item => {
          const isOn = Boolean(relayStates[item.key]?.state);
          const pending = busyRelay === item.id;
          return (
            <article className={`card appliance-card ${isOn ? 'appliance-on' : ''}`} key={item.id}>
              <div className="appliance-card-top">
                <span className={`appliance-icon ${isOn ? 'lit' : ''}`}><Lightbulb size={25}/></span>
                <span className={`state-label ${isOn ? 'state-on' : 'state-off'}`}>{isOn ? 'ON' : 'OFF'}</span>
              </div>

              {item.kind === 'tube' ? (
                <div className="tubeContainer"><div className={`tube ${isOn ? 'on' : ''}`}/></div>
              ) : (
                <div className="bulbContainer">
                  <div className={`bulb ${isOn ? 'on' : ''}`}>
                    <div className="bulb-glass"><span className="bulb-filament" /></div>
                    <div className="bulb-base" />
                  </div>
                </div>
              )}

              <div className="appliance-copy"><h3>{item.name}</h3></div>
              <div className="control-row">
                <span className="control-caption">Relay {item.id}</span>
                <label className="switch" aria-label={`${isOn ? 'Turn off' : 'Turn on'} ${item.name}`}>
                  <input type="checkbox" checked={isOn} disabled={pending || mqttConnected === false} onChange={e => void setRelay(item.id, e.target.checked)}/>
                  <span className="slider"/>
                </label>
              </div>
              {pending && <div className="pending-line">Sending command…</div>}
            </article>
          );
        })}
      </div>
      {lastCommand && <div className="command-reference">Last command ID: <code>{lastCommand}</code></div>}
    </section>
  );
}
