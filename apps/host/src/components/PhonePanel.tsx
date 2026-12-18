import { useEffect, useState } from 'react';
import { Btn, ErrorNotice } from './ui';
import { CopyBtn } from './CopyBtn';
import { localeTag, tr } from '../lib/i18n';
import { refreshPhoneCode, revokePhoneDevice, startPhonePairing, stopPhonePairing, useStore } from '../lib/store';

/** Settings > Phone: pair the Android app by QR or by address and 6-digit code. */
export function PhonePanel() {
  const phone = useStore(s => s.phone);
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!phone?.active || !phone.expiresAt) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [phone?.active, phone?.expiresAt]);

  async function run(key: string, action: () => Promise<unknown>) {
    setError('');
    setPending(key);
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setPending(''); }
  }

  const active = !!phone?.active;
  const live = active && !!phone?.code && !!phone?.expiresAt && phone.expiresAt > now && !!phone?.qrSvg;
  const remaining = phone?.expiresAt ? Math.max(0, Math.ceil((phone.expiresAt - now) / 1000)) : 0;
  const countdown = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;
  const qrSrc = phone?.qrSvg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(phone.qrSvg)}` : '';
  const devices = phone?.devices ?? [];

  function formatDate(iso: string) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    try { return date.toLocaleDateString(localeTag(), { year: 'numeric', month: 'short', day: 'numeric' }); }
    catch { return iso; }
  }

  return (
    <div className="stack">
      <section className="ns-card">
        <div className="row row--between" style={{ gap: 12, flexWrap: 'wrap' }}>
          <span className="api-status" data-active={active}>
            <span className="api-status__dot" />
            {tr(active ? 'Pairing is on' : 'Pairing is off')}
          </span>
          <div className="row">
            {active
              ? <Btn variant="secondary" disabled={!!pending} onClick={() => void run('stop', stopPhonePairing)}>{tr('Stop pairing')}</Btn>
              : <Btn variant="primary" icon="phone" disabled={!phone || !!pending} onClick={() => void run('start', startPhonePairing)}>{tr('Start pairing')}</Btn>}
          </div>
        </div>
        <p className="small muted" style={{ marginTop: 12 }}>{tr('Pair this computer with the Android app. The phone can use your loaded model, read and write your chats here, and see the engine, models, skills, tasks, workspaces and monitor from this computer. Keep pairing on while you use the phone.')}</p>
        <p className="xs muted">{tr('Both devices must be on the same Wi-Fi network.')}</p>
        {error ? <ErrorNotice message={error} /> : null}
      </section>

      {live && phone ? (
        <section className="ns-card">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
            <img src={qrSrc} width={240} height={240} alt={tr('Pairing QR code')} style={{ width: 240, height: 240, imageRendering: 'pixelated', borderRadius: 10, background: '#fff', flex: '0 0 auto', alignSelf: 'center' }} />
            <div className="stack" style={{ flex: '1 1 280px', minWidth: 240 }}>
              <h3 className="h4">{tr('Scan this QR code with the Android app')}</h3>
              <p className="small muted">{tr('Or enter the desktop address and the 6-digit code in the Android app')}</p>
              <div>
                <div className="xs muted">{tr('Desktop address')}</div>
                <div className="row">
                  <code style={{ overflowWrap: 'anywhere' }}>{phone.url}</code>
                  <CopyBtn text={phone.url ?? ''} label={tr('Desktop address')} title="Copy desktop address" />
                </div>
              </div>
              <div>
                <div className="xs muted">{tr('Pairing code')}</div>
                <div style={{ fontSize: 32, fontWeight: 700, letterSpacing: 5, lineHeight: 1.2 }}>{phone.code}</div>
              </div>
              <p className="xs muted">{tr('The code works once and expires in 5 minutes.')} · {tr('Expires in {0}', [countdown])}</p>
              <div className="row">
                <Btn size="sm" icon="refresh" disabled={!!pending} onClick={() => void run('code', refreshPhoneCode)}>{tr('New code')}</Btn>
              </div>
            </div>
          </div>
        </section>
      ) : active ? (
        <section className="ns-card">
          <p className="small" role="status">{tr('The code expired or was used. Make a new code to pair another phone.')}</p>
          <div className="row" style={{ marginTop: 10 }}>
            <Btn size="sm" icon="refresh" disabled={!!pending} onClick={() => void run('code', refreshPhoneCode)}>{tr('New code')}</Btn>
          </div>
        </section>
      ) : null}

      <section className="ns-card">
        <div className="section-toolbar"><h3 className="h4">{tr('Connected devices')}</h3></div>
        {devices.length === 0
          ? <p className="small muted">{tr('No phones are paired yet.')}</p>
          : <div className="stack">
              {devices.map(device => (
                <div key={device.id} className="row row--between" style={{ gap: 12, padding: '8px 0' }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>{device.name}</div>
                    <div className="xs muted">{tr('Paired {0}', [formatDate(device.createdAt)])}</div>
                  </div>
                  <Btn size="sm" variant="ghost" disabled={!!pending} aria-label={tr('Revoke {0}', [device.name])} onClick={() => void run(device.id, () => revokePhoneDevice(device.id))}>{tr('Revoke')}</Btn>
                </div>
              ))}
            </div>}
      </section>
    </div>
  );
}
