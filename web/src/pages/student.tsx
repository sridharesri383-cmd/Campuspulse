import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { MdCheckCircle, MdEmergency, MdLocationOn, MdMyLocation, MdQrCode2, MdReportProblem, MdStopCircle, MdWifiTethering } from 'react-icons/md';
import { centroid, locate, projector } from '../../../shared/geo';
import { ZONE_LABEL, type Alert, type Fence, type GatePass, type IssueReport, type LocationReason, type LngLat, type MoveEvent, type Presence, type PublicUser } from '../../../shared/types';
import { api, dateTime, Link, time, useAction, useData, useNow } from '../lib';
import { CampusMap } from '../map';
import { Button, Card, Empty, ErrorNote, Field, Loading, PageHead, Stat, Tag, Toast, ZONE_STYLE, ZoneBadge } from '../ui';

interface Status {
  presence: Presence; proctor?: string; pass?: GatePass; events: MoveEvent[];
  attendanceSummary: { periodDays: number; daysPresent: number; entries: number; exits: number };
}
type Mode = 'off' | 'gps' | 'inside' | 'grace' | 'outside';
interface Tracker { mode: Mode; setMode(m: Mode): void; message: string; reason?: LocationReason; last?: { accuracy: number; position: LngLat; at: number; accepted: boolean } }
export const TrackerContext = createContext<Tracker>({ mode: 'off', setMode() {}, message: '' });

/** Sends a location fix every 10 s while sharing is on. Lives above the pages so tab changes don't stop it. */
export function useTracker(enabled: boolean): Tracker {
  const [mode, setMode] = useState<Mode>('off');
  const [message, setMessage] = useState('');
  const [reason, setReason] = useState<LocationReason | undefined>(undefined);
  const [last, setLast] = useState<Tracker['last']>(undefined);
  const fence = useRef<Fence>(undefined);
  const pendingFailure = useRef<LocationReason | undefined>(undefined);
  useEffect(() => {
    if (!enabled || mode === 'off') return;
    let stopped = false;
    const controller = new AbortController();
    const reportFailure = async (failureReason: LocationReason, note: string) => {
      if (stopped) return;
      setReason(failureReason);
      setMessage(note);
      setLast((previous) => previous ? { ...previous, accepted: false } : previous);
      pendingFailure.current = failureReason;
      let reported = false;
      try {
        await api('/api/location/failure', { reason: failureReason }, 'POST', controller.signal);
        reported = true;
      }
      catch { /* Keep the reason locally so the next online tick can report it. */ }
      if (!stopped && reported) pendingFailure.current = undefined;
    };
    const send = async (position: LngLat, accuracy: number, simulated: boolean) => {
      if (stopped) return;
      try {
        const r = await api('/api/location', { lng: position[0], lat: position[1], accuracy, simulated: simulated || undefined }, 'POST', controller.signal);
        const why: Record<string, string> = { LOW_ACCURACY: `GPS accuracy of ±${Math.round(accuracy)} m is too low. Move into the open.`, IMPLAUSIBLE_SPEED: 'That position jump looked implausible and was ignored.', GATE_HOLD: 'You just exited through a gate. GPS tracking resumes shortly.' };
        if (!stopped) {
          setLast({ position, accuracy, at: Date.now(), accepted: r.accepted });
          setReason(r.accepted ? undefined : r.reason === 'IMPLAUSIBLE_SPEED' || accuracy > 180 ? 'SUSPECTED_FAKE' : 'GPS_WEAK');
          setMessage(r.accepted ? `Server verified: ${ZONE_LABEL[r.zone as keyof typeof ZONE_LABEL]} at ${time(Date.now())}` : why[r.reason]);
        }
      } catch (e) {
        if (!stopped) {
          if (!navigator.onLine) await reportFailure('NO_INTERNET', 'No internet connection. Reconnect and try again.');
          else setMessage((e as Error).message);
        }
      }
    };
    const tick = async () => {
      if (mode === 'gps') {
        if (!navigator.onLine) return void reportFailure('NO_INTERNET', 'No internet connection. Reconnect and try again.');
        if (pendingFailure.current) {
          try { await api('/api/location/failure', { reason: pendingFailure.current }, 'POST', controller.signal); pendingFailure.current = undefined; }
          catch { if (!stopped) setMessage('Could not report the last location error. Check your connection.'); return; }
        }
        if (!navigator.geolocation || !window.isSecureContext)
          return void reportFailure('SERVICES_OFF', 'Location requires a secure page and device location services.');
        navigator.geolocation.getCurrentPosition(
          (p) => send([p.coords.longitude, p.coords.latitude], p.coords.accuracy, false),
          (e) => {
            const denied = e.code === 1;
            const failureReason: LocationReason = denied ? 'PERMISSION_DENIED' : e.code === 2 ? 'SERVICES_OFF' : 'GPS_WEAK';
            void reportFailure(failureReason, denied ? 'Location permission is denied. Enable it in browser or device settings, then try again.' : e.code === 2 ? 'Device location services are off or unavailable.' : 'GPS signal is weak or timed out. Move into the open and try again.')
              .finally(() => { if (denied && !stopped) setMode('off'); });
          },
          { enableHighAccuracy: true, maximumAge: 5000, timeout: 9000 });
        return;
      }
      try { fence.current = await api<Fence>('/api/fence', undefined, 'GET', controller.signal); }
      catch (error) {
        if (!stopped) setMessage((error as Error).message);
        return;
      }
      const f = fence.current, { toLngLat, toXY } = projector(centroid(f.vertices));
      const east = Math.max(...f.vertices.map((v) => toXY(v)[0]));
      let x = 0;
      if (mode !== 'inside') while (locate(toLngLat([x, 0]), f.vertices, f.graceMeters).band !== (mode === 'grace' ? 'GRACE' : 'OUTSIDE') && x < east + f.graceMeters + 200) x += 5;
      send(toLngLat([mode === 'outside' ? x + 30 : x, 0]), 4, true);
    };
    tick();
    const timer = setInterval(tick, 10_000);
    return () => { stopped = true; clearInterval(timer); controller.abort(); };
  }, [enabled, mode]);
  return { mode, setMode: (m) => { setMessage(m === 'off' ? 'Location sharing is off.' : 'Locating…'); setReason(undefined); setMode(m); }, message, reason, last };
}

const REASON_DETAILS: Record<LocationReason, { title: string; steps: string[] }> = {
  PERMISSION_DENIED: { title: 'Location permission is denied', steps: ['Open your browser or device Settings.', 'Choose Site settings or Privacy & security, then Location.', 'Allow location for this site and return here.'] },
  GPS_WEAK: { title: 'GPS signal is weak or timed out', steps: ['Move outdoors or near a window.', 'Keep this page open while the device gets a fix.', 'Tap Try again.'] },
  NO_INTERNET: { title: 'No internet connection', steps: ['Reconnect to Wi-Fi or mobile data.', 'Keep this page open so the fix can be verified.', 'Tap Try again.'] },
  SERVICES_OFF: { title: 'Device location services are off', steps: ['Open device Settings and turn on Location services.', 'Allow location access for your browser.', 'Return to CampusPulse and tap Try again.'] },
  STALE: { title: 'No recent location update', steps: ['Keep CampusPulse open while location is shared.', 'Check that location and internet are enabled.', 'Tap Try again to send a fresh fix.'] },
  SUSPECTED_FAKE: { title: 'Location signal looks unreliable', steps: ['Turn off mock-location or location-spoofing apps.', 'Move to an open area and enable precise location.', 'Tap Try again to send a fresh fix.'] },
};

export function LocationGate({ user, children }: { user: PublicUser; children: ReactNode }) {
  const tracker = useContext(TrackerContext);
  const now = useNow();
  const [consent, setConsent] = useState(!!user.locationConsentAt);
  const [error, setError] = useState('');
  const [help, setHelp] = useState(false);
  const [allowing, setAllowing] = useState(false);
  const stale = !!tracker.last?.accepted && now - tracker.last.at > 120_000;
  const detail = tracker.reason ? REASON_DETAILS[tracker.reason] : stale ? REASON_DETAILS.STALE : undefined;
  const ready = !!tracker.last?.accepted && !stale && tracker.mode !== 'off';
  const allow = async () => {
    setError(''); setAllowing(true);
    try {
      if (!consent) await api('/api/student/location-consent', {});
      setConsent(true);
      if (tracker.mode === 'gps') {
        tracker.setMode('off');
        window.setTimeout(() => tracker.setMode('gps'), 100);
      } else tracker.setMode('gps');
    } catch (cause) { setError((cause as Error).message); }
    finally { setAllowing(false); }
  };
  if (ready) return <>{children}</>;
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-canvas text-ink" role="dialog" aria-modal="true" aria-labelledby="location-required-title">
      <main className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center px-4 py-8 sm:px-7">
        <div className="rounded-2xl border border-line bg-surface-card p-5 shadow-raised sm:p-9">
          <div className="mb-5 grid size-14 place-items-center rounded-xl bg-tint text-3xl text-brand"><MdLocationOn aria-hidden /></div>
          <p className="text-sm font-bold uppercase tracking-wide text-brand">Required before continuing</p>
          <h1 id="location-required-title" className="mt-2 font-display text-3xl font-bold tracking-tight sm:text-4xl">Allow location</h1>
          <p className="mt-3 max-w-2xl leading-7 text-secondary">CampusPulse needs a fresh location fix to confirm your campus zone and enable your dashboard and gate pass. Sharing runs only while you are signed in and using the app.</p>
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <section className="rounded-lg border border-line bg-canvas p-4"><h2 className="font-semibold">Who can see it?</h2><p className="mt-1 text-sm leading-6 text-secondary">Only you can see your exact position. Proctors, security and administrators see your status, reason, update time and last known zone. Verified guardians see status and time only.</p></section>
            <section className="rounded-lg border border-line bg-canvas p-4"><h2 className="font-semibold">How long is it kept?</h2><p className="mt-1 text-sm leading-6 text-secondary">CampusPulse keeps the current fix for a short period set by your administrator. It does not collect location while you are signed out.</p></section>
          </div>
          {detail && <section className="mt-5 rounded-lg border border-status-grace bg-status-grace-bg p-4 text-status-grace" role="alert">
            <h2 className="font-semibold">{detail.title}</h2><ol className="mt-2 list-inside list-decimal space-y-1 text-sm">{detail.steps.map((step) => <li key={step}>{step}</li>)}</ol>
          </section>}
          {tracker.message && <p className="mt-4 text-sm text-secondary" role="status">{tracker.message}</p>}
          {error && <div className="mt-4"><ErrorNote>{error}</ErrorNote></div>}
          {help && <div className="mt-4 rounded-lg border border-line bg-canvas p-4 text-sm">
            <h2 className="font-semibold">Device settings help</h2>
            <p className="mt-1 text-secondary">Allow location for this site in your browser’s site permissions. On phones, also enable Location services in system Settings.</p>
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-2 font-semibold text-brand-hover">
              <li><a href="https://support.google.com/chrome/answer/142065" target="_blank" rel="noreferrer">Chrome help</a></li>
              <li><a href="https://support.apple.com/en-us/102647" target="_blank" rel="noreferrer">Apple Location Services help</a></li>
              <li><a href="https://support.google.com/android/answer/3467281" target="_blank" rel="noreferrer">Android Location help</a></li>
            </ul>
          </div>}
          <label className="mt-5 flex min-h-11 items-start gap-3 rounded-md border border-line bg-tint p-3 text-sm leading-5 text-body">
            <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} className="mt-1 size-4 shrink-0 accent-brand" />
            <span>I consent to CampusPulse processing my location while I am signed in, for campus status and gate-pass safety checks.</span>
          </label>
          <div className="mt-5 flex flex-wrap gap-3">
            <Button onClick={allow} disabled={!consent || allowing || (tracker.mode === 'gps' && !detail)}><MdMyLocation aria-hidden />{tracker.mode === 'gps' && !detail ? 'Waiting for first fix…' : allowing ? 'Opening location…' : detail ? 'Try again' : 'Allow location'}</Button>
            <Button variant="secondary" onClick={() => setHelp((open) => !open)}>{help ? 'Hide device settings help' : 'Device settings help'}</Button>
          </div>
        </div>
      </main>
    </div>
  );
}

export function Radar({ user, demo }: { user: PublicUser; demo: boolean }) {
  const { data, error } = useData<Status>('/api/student/status');
  const { data: alerts } = useData<Alert[]>('/api/student/alerts');
  const { data: locationCases } = useData<{
    id: string; reason: LocationReason; startedAt: number; resolvedAt?: number;
    notified: { recipientName: string; channel: string; status: string; at: number; message: string }[];
  }[]>('/api/student/location-notifications');
  const { data: fence } = useData<Fence>('/api/fence');
  const t = useContext(TrackerContext);
  const now = useNow();
  if (!data || !fence) return <Loading error={error} />;
  const p = data.presence, Icon = ZONE_STYLE[p.zone].icon;
  const locationLabel = p.locationStatus !== 'DETECTED' ? 'Location Lost'
    : p.zone === 'INSIDE' ? 'Inside' : p.zone === 'GRACE' ? 'Grace Zone' : 'Outside';
  const remaining = p.zone === 'EXIT_PENDING' && p.outsideSince ? Math.max(0, fence.exitWindowSec - Math.floor((now - p.outsideSince) / 1000)) : null;
  const exitProgress = remaining === null || !fence.exitWindowSec ? 0 : Math.max(0, Math.min(1, remaining / fence.exitWindowSec));
  return (
    <>
      <PageHead eyebrow="Student radar" title={user.name} sub={`${user.loginId} · ${user.department} · ${user.yearOfStudy ? `${user.yearOfStudy}${user.yearOfStudy === 1 ? 'st' : user.yearOfStudy === 2 ? 'nd' : user.yearOfStudy === 3 ? 'rd' : 'th'} year` : 'Year not assigned'} · Section ${user.section ?? '—'} · Semester ${user.semester}`} />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Days present" value={`${data.attendanceSummary.daysPresent}/${data.attendanceSummary.periodDays}`} hint="Last 30 days · recorded entries" zone="INSIDE" />
        <Stat label="Entries recorded" value={data.attendanceSummary.entries} hint="Last 30 days" zone="INSIDE" />
        <Stat label="Exits recorded" value={data.attendanceSummary.exits} hint="Last 30 days" zone="GRACE" />
        <Stat label="Assigned proctor" value={data.proctor ?? '—'} hint="Contact your administrator if unassigned" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <div className={`overflow-hidden rounded-lg border p-5 shadow-card sm:p-6 ${ZONE_STYLE[p.zone].chip}`} role="status">
            <div className="flex items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-4">
                <span className="grid size-14 shrink-0 place-items-center rounded-md bg-surface-card/70 shadow-card"><Icon className="text-3xl" aria-hidden /></span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold">Your current status</p>
                  <p className="mt-1 font-display text-2xl font-bold leading-tight">{locationLabel}</p>
                  <p className="mt-1 text-sm">{p.lastFixAt ? `Last signal ${time(p.lastFixAt)}${p.accuracyM ? ` · ±${Math.round(p.accuracyM)} m` : ''}` : 'Waiting for your first location signal.'}</p>
                  {p.locationStatus !== 'DETECTED' && <p className="mt-1 text-sm font-medium">Reason: {p.locationReason ? REASON_DETAILS[p.locationReason].title.toLowerCase() : 'No first location fix received'}</p>}
                </div>
              </div>
              {remaining !== null && <div className="relative grid size-20 shrink-0 place-items-center" role="img" aria-label={`Exit confirmation in ${remaining} seconds`}>
                <svg className="absolute inset-0 size-full -rotate-90" viewBox="0 0 64 64" aria-hidden="true">
                  <circle cx="32" cy="32" r="27" fill="none" stroke="currentColor" strokeOpacity=".2" strokeWidth="5" />
                  <circle cx="32" cy="32" r="27" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeDasharray="169.65" strokeDashoffset={169.65 * (1 - exitProgress)} className="transition-[stroke-dashoffset] duration-fast motion-reduce:transition-none" />
                </svg>
                <span className="text-center"><b className="block text-xl tabular-nums">{remaining}</b><span className="text-xs font-semibold">seconds</span></span>
              </div>}
            </div>
            {remaining !== null && <p className="mt-4 border-t border-current/15 pt-3 text-sm font-semibold">{remaining ? 'Return inside the boundary before the timer ends to avoid a confirmed exit.' : 'The system is confirming your exit.'}</p>}
            {data.pass && <p className="mt-3 rounded-md bg-surface-card/70 px-3 py-2 text-sm font-semibold">Approved {data.pass.type.toLowerCase()} pass active until {dateTime(data.pass.to)}.</p>}
          </div>
          <Card title="Location sharing" action={<Tag tone={t.mode === 'off' ? 'gray' : 'green'}>{t.mode === 'off' ? 'Off' : t.mode === 'gps' ? 'Live GPS' : 'Simulated'}</Tag>}>
            <p className="mb-3 text-sm text-muted">Your browser sends a fix every 10 seconds while this tab is open. The server decides your campus status.</p>
            <div className="flex flex-wrap gap-2">
              {t.mode === 'gps' ? <Button variant="danger" onClick={() => t.setMode('off')}><MdStopCircle aria-hidden /> Stop sharing</Button> : <Button onClick={() => t.setMode('gps')}><MdMyLocation aria-hidden /> Share my location</Button>}
              <Link to="/app/pass" className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-tint-strong px-4 py-2 text-sm font-semibold text-brand-hover transition duration-fast hover:bg-brand-glow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow"><MdQrCode2 aria-hidden /> Show gate pass</Link>
            </div>
            {demo && <div className="mt-4 rounded-md border border-status-grace bg-status-grace-bg p-4"><p className="mb-2 text-sm font-semibold text-status-grace">Demo: simulate my position</p><div className="flex flex-wrap gap-2">{(['inside', 'grace', 'outside'] as const).map((m) => <Button key={m} variant={t.mode === m ? 'primary' : 'secondary'} aria-pressed={t.mode === m} onClick={() => t.setMode(m)}>{m[0].toUpperCase() + m.slice(1)}</Button>)}<Button variant="secondary" onClick={() => t.setMode('off')}>Stop</Button></div></div>}
            {t.message && <p className="mt-3 flex items-center gap-1.5 text-sm" role="status"><MdWifiTethering aria-hidden /> {t.message}</p>}
          </Card>
          <Card title="Gate rules">
            <ul className="space-y-2 text-sm">
              <li><b>Gate hours:</b> {fence.gateOpen} – {fence.gateClose}. Outside these hours you need an approved pass to leave.</li>
              <li><b>Curfew:</b> {fence.curfew}</li>
              <li><b>Grace zone:</b> {fence.graceMeters} m. Beyond it, an exit is confirmed after {fence.exitWindowSec} s.</li>
              <li><b>Proctor:</b> {data.proctor ?? 'Not assigned yet'}</li>
            </ul>
          </Card>
        </div>
        <Card title="Geofence radar" action={<Tag>Boundary v{fence.version}</Tag>}>
          <CampusMap fence={fence} dots={p.position ? [{ id: user.id, position: p.position, zone: p.zone, label: 'You' }] : []} />
          <p className="mt-3 text-xs text-muted">Blue: campus. Amber: {fence.graceMeters} m grace zone. The dot is your last verified position.</p>
        </Card>
      </div>
      {alerts?.length ? <Card title="Safety notifications" className="mt-4"><ul className="space-y-2">{alerts.slice(0, 5).map((alert) => <li key={alert.id} className="rounded-md bg-tint p-4 text-sm"><div className="flex items-start justify-between gap-3"><p className="font-semibold">{alert.message}</p><Tag tone={alert.resolvedAt ? 'green' : alert.severity === 'critical' ? 'red' : 'amber'}>{alert.resolvedAt ? 'Resolved' : 'Checking'}</Tag></div><p className="mt-1 text-xs text-muted">{dateTime(alert.at)}{alert.resolution ? ` · ${alert.resolution}` : ''}</p></li>)}</ul></Card> : null}
      {locationCases?.length ? <Card title="Who was notified about your location?" className="mt-4"><ul className="space-y-3">{locationCases.slice(0, 10).map((item) => <li key={item.id} className="rounded-md bg-tint p-4 text-sm">
        <p className="font-semibold">{item.resolvedAt ? 'Location restored' : 'Location not detected'} · {REASON_DETAILS[item.reason].title}</p>
        <p className="mt-1 text-xs text-muted">Started {dateTime(item.startedAt)}{item.resolvedAt ? ` · Restored ${dateTime(item.resolvedAt)}` : ''}</p>
        {item.notified.length ? <ul className="mt-2 space-y-1">{item.notified.map((notice, index) => <li key={`${notice.recipientName}-${notice.at}-${index}`}>{notice.recipientName} · {dateTime(notice.at)} · {notice.channel} · {notice.status}</li>)}</ul> : <p className="mt-2 text-xs text-muted">No one has been notified yet.</p>}
      </li>)}</ul></Card> : null}
      <Card title="Recent movement" className="mt-4"><Timeline events={data.events.slice(0, 5)} /></Card>
    </>
  );
}

export function Pass({ user }: { user: PublicUser }) {
  const [code, setCode] = useState<{ code: string; until: number }>();
  const [codeError, setCodeError] = useState('');
  const now = useNow(500);
  const duration = 30_000;
  const secondsLeft = code ? Math.max(0, Math.ceil((code.until - now) / 1000)) : 0;
  const progress = code ? Math.max(0, Math.min(1, (code.until - now) / duration)) : 0;
  const load = useRef(false);
  useEffect(() => {
    if (load.current || (code && now < code.until)) return;
    load.current = true;
    api('/api/passcode').then((r) => { setCode({ code: r.code, until: Date.now() + r.expiresInMs + 200 }); setCodeError(''); })
      .catch((e) => { setCode({ code: '------', until: Date.now() + 5000 }); setCodeError(e.message); })
      .finally(() => (load.current = false));
  }, [now, code]);
  const { data: passes, error, reload } = useData<GatePass[]>('/api/passes');
  const action = useAction();
  const [submitted, setSubmitted] = useState(false);
  const local = (ms: number) => new Date(ms - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    const form = e.currentTarget, f = Object.fromEntries(new FormData(form)) as Record<string, string>;
    setSubmitted(false);
    return action.run(async () => { await api('/api/passes', { type: f.type, reason: f.reason, from: new Date(f.from).getTime(), to: new Date(f.to).getTime() }); form.reset(); reload(); setSubmitted(true); }, e);
  };
  return (
    <>
      <PageHead eyebrow="Digital pass" title="Gate pass" sub="Show this screen to the guard at the main gate." />
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="overflow-hidden rounded-lg border border-line bg-surface-card shadow-card">
          <div className="bg-navy px-5 py-3 text-sm font-semibold text-white">Campus credential</div>
          <div className="p-5 text-center">
            <p className="font-display text-lg font-bold">{user.name}</p>
            <p className="font-mono text-sm text-brand-hover">{user.loginId}</p>
            <p className="text-xs text-muted">{user.department} · {user.residency === 'HOSTELLER' ? `Hosteller, ${user.hostelBlock}` : 'Day scholar'}</p>
            <div className="relative mx-auto mt-5 grid size-56 place-items-center">
              <svg className="absolute inset-0 size-full -rotate-90" viewBox="0 0 120 120" role="img" aria-label={`Pass refreshes in ${secondsLeft} seconds`}>
                <circle cx="60" cy="60" r="52" fill="none" stroke="currentColor" strokeOpacity=".12" strokeWidth="5" />
                <circle cx="60" cy="60" r="52" fill="none" stroke="var(--color-brand)" strokeWidth="5" strokeLinecap="round" strokeDasharray="326.73" strokeDashoffset={326.73 * (1 - progress)} className="transition-[stroke-dashoffset] duration-fast motion-reduce:transition-none" />
              </svg>
              <div className="px-3">
                <p className="font-mono text-2xl font-bold tracking-[.17em]" aria-label="Current gate code">{code?.code ?? '······'}</p>
                <p className="mt-2 text-xs font-semibold text-muted">{secondsLeft}s until refresh</p>
              </div>
            </div>
            <p className="mt-2 text-xs text-muted">New code every 30 seconds. Keep this screen open; screenshots stop working.</p>
            <ErrorNote>{codeError}</ErrorNote>
          </div>
        </div>
        <Card title="Request an out-pass">
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
            <Field label="Type"><select name="type" className="field"><option value="OUTING">Outing</option><option value="LEAVE">Leave</option><option value="LAB">Late lab</option><option value="SPORTS">Sports</option></select></Field>
            <Field label="Reason"><input name="reason" className="field" required minLength={5} maxLength={300} /></Field>
            <Field label="From"><input name="from" type="datetime-local" className="field" required defaultValue={local(Date.now())} /></Field>
            <Field label="Until"><input name="to" type="datetime-local" className="field" required defaultValue={local(Date.now() + 3 * 3600_000)} /></Field>
            <div className="sm:col-span-2"><ErrorNote>{action.error}</ErrorNote></div>
            <Button type="submit" disabled={action.busy} className="sm:col-span-2">Send to proctor</Button>
          </form>
          {submitted && <div className="mt-3"><Toast>Your pass request was sent to your proctor.</Toast></div>}
          <h3 className="mb-2 mt-5 text-sm font-semibold text-muted">My requests</h3>
          {error && <ErrorNote>{error}</ErrorNote>}
          {passes?.length === 0 && <Empty>No pass requests yet.</Empty>}
          <ul className="space-y-2">{passes?.slice(0, 6).map((p) => <li key={p.id} className="flex items-start justify-between gap-2 rounded-md bg-tint p-4 text-sm"><div><p className="font-semibold">{p.reason}</p><p className="text-xs text-muted">{dateTime(p.from)} → {dateTime(p.to)}{p.decidedBy && ` · ${p.decidedBy}`}</p></div><Tag tone={p.status === 'APPROVED' ? 'green' : p.status === 'REJECTED' ? 'red' : 'amber'}>{p.status}</Tag></li>)}</ul>
        </Card>
      </div>
    </>
  );
}

export const Timeline = ({ events }: { events: MoveEvent[] }) => events.length === 0 ? <Empty>No movement recorded yet.</Empty> : (
  <ol className="space-y-3 border-l-2 border-line pl-5">{events.map((e) => (
    <li key={e.id} className="relative"><span className="absolute -left-[27px] top-1.5 size-3 rounded-full ring-4 ring-surface-card" style={{ background: ZONE_STYLE[e.zone].color }} />
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-semibold">{e.note}</p><time className="text-xs text-muted">{dateTime(e.at)}</time></div>
      <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted"><ZoneBadge zone={e.zone} /><span>{e.source === 'GATE' ? e.gate : 'GPS geofence'}</span></p>
    </li>
  ))}</ol>
);
export function MyHistory() {
  const { data, error } = useData<Status>('/api/student/status');
  return <><PageHead eyebrow="Movement history" title="My timeline" sub="Your 60 most recent entries, exits and zone changes." />{data ? <Card><Timeline events={data.events} /></Card> : <Loading error={error} />}</>;
}

export function StudentProfile({ user, demo }: { user: PublicUser; demo: boolean }) {
  const [email, setEmail] = useState(user.email ?? '');
  const [phone, setPhone] = useState(demo ? '' : user.phone ?? '');
  const [saved, setSaved] = useState(false);
  const [guardianCode, setGuardianCode] = useState('');
  const { data: status } = useData<{ proctor?: string }>('/api/student/status');
  const { data: profile, error: profileError } = useData<PublicUser>('/api/me');
  const initialized = useRef(false);
  const previousDemo = useRef(demo);
  const action = useAction();
  const inviteAction = useAction();
  useEffect(() => {
    if (!profile) return;
    if (!initialized.current) {
      initialized.current = true;
      setEmail(profile.email ?? '');
      setPhone(demo ? '' : profile.phone ?? '');
    } else if (demo && !previousDemo.current) {
      setPhone('');
    }
    previousDemo.current = demo;
  }, [demo, profile]);
  const submit = (event: FormEvent<HTMLFormElement>) => action.run(async () => {
    await api('/api/student/profile', { email, phone: phone.trim() }, 'PUT');
    setSaved(true);
  }, event);
  return <>
    <PageHead eyebrow="Student account" title="Profile settings" sub="Your campus identity and cohort placement are managed by the administrator." />
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Campus profile">
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div><dt className="text-muted">Name</dt><dd className="font-semibold">{user.name}</dd></div>
          <div><dt className="text-muted">USN</dt><dd className="font-semibold">{user.loginId}</dd></div>
          <div><dt className="text-muted">Department</dt><dd className="font-semibold">{user.department ?? '—'}</dd></div>
          <div><dt className="text-muted">Year / section</dt><dd className="font-semibold">{user.yearOfStudy ?? '—'} · {user.section ?? '—'}</dd></div>
          <div><dt className="text-muted">Assigned proctor</dt><dd className="font-semibold">{status?.proctor ?? 'Not assigned'}</dd></div>
          <div><dt className="text-muted">Account</dt><dd className="font-semibold">{user.status}</dd></div>
        </dl>
      </Card>
      <Card title="Contact details">
        <form className="space-y-3" onSubmit={submit}>
          <Field label="Email"><input className="field" type="email" autoComplete="email" required maxLength={120} value={email} onChange={(event) => { setEmail(event.target.value); setSaved(false); }} /></Field>
          <Field label="Phone (optional)"><input className="field" type="tel" autoComplete="tel" minLength={8} maxLength={20} value={phone} placeholder={demo ? 'Masked in demo; enter a new value to update' : 'Phone number'} onChange={(event) => { setPhone(event.target.value); setSaved(false); }} /></Field>
          <ErrorNote>{profileError}</ErrorNote>
          <ErrorNote>{action.error}</ErrorNote>
          <Button type="submit" disabled={action.busy}>{action.busy ? 'Saving…' : 'Save contact details'}</Button>
          {saved && <Toast>Contact details updated.</Toast>}
        </form>
      </Card>
      <Card title="Verified guardian access" className="lg:col-span-2">
        <p className="mb-3 text-sm text-muted">Only guardians who verify with your one-time invite code can receive location alerts or view your status. Share the code with the guardian whose account was created by campus administration.</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={inviteAction.busy} onClick={() => inviteAction.run(async () => { const result = await api<{ code: string }>('/api/student/guardian-invite', {}); setGuardianCode(result.code); })}>{inviteAction.busy ? 'Generating…' : 'Generate invite code'}</Button>
          {guardianCode && <code className="rounded-md border border-line bg-canvas px-4 py-3 font-mono text-lg font-bold tracking-widest">{guardianCode}</code>}
        </div>
        <ErrorNote>{inviteAction.error}</ErrorNote>
        {guardianCode && <p className="mt-2 text-xs text-muted">This code expires in 24 hours and can be used once. Give it directly to your guardian; it is not sent by CampusPulse.</p>}
      </Card>
    </div>
  </>;
}

export function Diagnostics() {
  const t = useContext(TrackerContext);
  const [permission, setPermission] = useState('checking');
  useEffect(() => { navigator.permissions?.query({ name: 'geolocation' }).then((p) => { setPermission(p.state); p.onchange = () => setPermission(p.state); }).catch(() => setPermission('unknown')); }, []);
  const checks: [string, boolean, string][] = [
    ['Secure page', window.isSecureContext, window.isSecureContext ? 'Location can be requested' : 'Open over https or localhost'],
    ['Browser location support', 'geolocation' in navigator, 'geolocation' in navigator ? 'Available' : 'Not available'],
    ['Location permission', permission === 'granted', permission === 'prompt' ? 'You will be asked when sharing starts' : permission],
    ['Network', navigator.onLine, navigator.onLine ? 'Online' : 'Offline'],
    ['Last fix accuracy', !!t.last && t.last.accuracy <= 45, t.last ? `±${Math.round(t.last.accuracy)} m` : 'Start sharing to measure'],
  ];
  return (
    <>
      <PageHead eyebrow="Diagnostics" title="Device check" />
      <Card><ul className="divide-y divide-line">{checks.map(([name, ok, note]) => <li key={name} className="flex items-center justify-between gap-3 py-3"><div><p className="text-sm font-semibold">{name}</p><p className="text-xs text-muted">{note}</p></div>{ok ? <Tag tone="green"><MdCheckCircle className="inline" aria-hidden /> OK</Tag> : <Tag tone="amber">Check</Tag>}</li>)}</ul></Card>
    </>
  );
}

export function StudentSupport() {
  const { data: issues, error, reload } = useData<IssueReport[]>('/api/student/issues');
  const issueAction = useAction(), emergencyAction = useAction();
  const [submitted, setSubmitted] = useState(false), [emergencyRecorded, setEmergencyRecorded] = useState(false);
  const [subject, setSubject] = useState(''), [message, setMessage] = useState(''), [emergencyNote, setEmergencyNote] = useState('');
  const report = (event: FormEvent<HTMLFormElement>) => issueAction.run(async () => {
    await api('/api/student/issues', { subject, message });
    setSubject(''); setMessage(''); setSubmitted(true); reload();
  }, event);
  const emergency = (event: FormEvent<HTMLFormElement>) => emergencyAction.run(async () => {
    await api('/api/student/emergency', { message: emergencyNote });
    setEmergencyNote(''); setEmergencyRecorded(true); reload();
  }, event);
  return (
    <>
      <PageHead eyebrow="Student support" title="Help and issues" sub="Report a non-urgent issue or alert campus responders if you need immediate help." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={<span className="flex items-center gap-2"><MdReportProblem aria-hidden /> Report an issue</span>}>
          <form onSubmit={report} className="space-y-3">
            <Field label="Subject"><input className="field" required minLength={3} maxLength={100} value={subject} onChange={(event) => setSubject(event.target.value)} /></Field>
            <Field label="Details"><textarea className="field min-h-28" required minLength={10} maxLength={2000} value={message} onChange={(event) => setMessage(event.target.value)} /></Field>
            <ErrorNote>{issueAction.error}</ErrorNote>
            <Button type="submit" disabled={issueAction.busy}>{issueAction.busy ? 'Submitting…' : 'Submit issue'}</Button>
          </form>
          {submitted && <p className="mt-3 text-sm font-medium text-status-inside" role="status">Issue recorded; CampusPulse created an in-app notification for assigned staff or Security/Admin.</p>}
        </Card>
        <Card title={<span className="flex items-center gap-2 text-status-outside"><MdEmergency aria-hidden /> Emergency help</span>}>
          <p className="mb-3 text-sm text-muted">This creates an immediate in-app alert for your assigned Faculty Proctor and Security/Admin. It does not place a phone call or send SMS/email.</p>
          <form onSubmit={emergency} className="space-y-3">
            <Field label="Optional details"><textarea className="field min-h-24" maxLength={200} value={emergencyNote} onChange={(event) => setEmergencyNote(event.target.value)} placeholder="Briefly describe the help you need" /></Field>
            <ErrorNote>{emergencyAction.error}</ErrorNote>
            <Button type="submit" variant="danger" disabled={emergencyAction.busy}><MdEmergency aria-hidden /> {emergencyAction.busy ? 'Recording…' : 'Request emergency help'}</Button>
          </form>
          {emergencyRecorded && <p className="mt-3 text-sm font-medium text-status-inside" role="status">Emergency alert recorded in CampusPulse for the response team.</p>}
        </Card>
      </div>
      <Card title="My reports" className="mt-4">
        {error && <ErrorNote>{error}</ErrorNote>}
        {!issues?.length && <Empty>No issues reported yet.</Empty>}
        <ul className="space-y-3">{issues?.map((issue) => (
          <li key={issue.id} className="rounded-lg border border-line p-4">
            <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-semibold">{issue.subject}</h3><p className="mt-1 whitespace-pre-wrap text-sm text-muted">{issue.message}</p></div><Tag tone={issue.status === 'REVIEWED' ? 'green' : 'amber'}>{issue.status}</Tag></div>
            <p className="mt-2 text-xs text-muted">{dateTime(issue.createdAt)}</p>
            {issue.remarks.map((remark) => <blockquote key={remark.id} className="mt-3 border-l-2 border-border-strong pl-3 text-sm"><p>{remark.message}</p><cite className="mt-1 block text-xs not-italic text-muted">{remark.authorName} · {dateTime(remark.at)}</cite></blockquote>)}
          </li>
        ))}</ul>
      </Card>
    </>
  );
}
