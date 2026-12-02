import { useState, type FormEvent } from 'react';
import { MdCancel, MdCheckCircle, MdLock, MdLockOpen, MdQrCodeScanner } from 'react-icons/md';
import type { Broadcast, Lane, MoveEvent, StudentRow, Visitor } from '../../../shared/types';
import { api, dateTime, time, useAction, useData, useNow } from '../lib';
import { Button, Card, Empty, ErrorNote, Field, Loading, PageHead, Person, Table, Tag, Toast, ZoneBadge } from '../ui';

interface ScanResult { approved: boolean; reason: string; student: StudentRow }
export function Scan() {
  const { data: lanes, error } = useData<Lane[]>('/api/lanes');
  const [laneId, setLane] = useState('L1');
  const [usn, setUsn] = useState('');
  const [code, setCode] = useState('');
  const [result, setResult] = useState<ScanResult>();
  const action = useAction();
  const now = useNow();
  if (!lanes) return <Loading error={error} />;
  const submit = (e: FormEvent) => { setResult(undefined); return action.run(async () => { setResult(await api('/api/gate/scan', { usn, code, laneId })); setCode(''); }, e); };
  return (
    <>
      <PageHead eyebrow="Gate sentry" title="Verify gate pass" sub="Enter the USN and the 6-digit code shown on the student's phone." />
      <section aria-label="Gate lane status">
        <div className="mb-2 flex items-center justify-between gap-2"><h2 className="text-lg font-semibold">Lane status</h2><Tag tone="blue">Select a lane to verify</Tag></div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{lanes.map((lane) => {
          const ready = !lane.locked && lane.openUntil <= now;
          return <button key={lane.id} type="button" aria-pressed={laneId === lane.id} onClick={() => setLane(lane.id)} className={`min-h-20 rounded-lg border p-4 text-left shadow-card transition duration-fast ${laneId === lane.id ? 'border-brand bg-tint ring-2 ring-brand-glow' : 'border-line bg-surface-card hover:border-border-strong'} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow motion-reduce:transition-none`}>
            <span className="flex items-start justify-between gap-2"><span className="font-semibold">{lane.name}</span><Tag tone={lane.locked ? 'red' : lane.openUntil > now ? 'amber' : 'green'}>{lane.locked ? 'Locked' : lane.openUntil > now ? 'Open' : 'Ready'}</Tag></span>
            <span className="mt-1 block text-xs text-muted">{lane.direction === 'IN' ? 'Entry lane' : 'Exit lane'} · {ready ? 'Available for scanning' : lane.locked ? 'Requires staff unlock' : 'Temporarily raised'}</span>
          </button>;
        })}</div>
      </section>
      <Card className="mt-4" title={<span className="flex items-center gap-2"><MdQrCodeScanner className="text-xl text-brand" aria-hidden /> Student verification</span>} action={<Tag>Live gate check</Tag>}>
        <form onSubmit={submit} className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1.2fr_auto]">
          <Field label="Lane"><select className="field" value={laneId} onChange={(e) => setLane(e.target.value)}>{lanes.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.direction === 'IN' ? 'entry' : 'exit'}){l.locked ? ' – locked' : ''}</option>)}</select></Field>
          <Field label="University Seat Number (USN)"><input className="field uppercase" required value={usn} onChange={(e) => setUsn(e.target.value)} autoComplete="off" /></Field>
          <Field label="6-digit pass code"><input className="field text-center font-mono text-2xl tracking-[.3em]" required inputMode="numeric" pattern="\d{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoComplete="off" /></Field>
          <Button type="submit" className="w-full text-base xl:min-w-36" disabled={action.busy}><MdQrCodeScanner aria-hidden /> Verify pass</Button>
          <div className="sm:col-span-2 xl:col-span-4"><ErrorNote>{action.error}</ErrorNote></div>
        </form>
      </Card>
      <div className="mt-4" aria-live="polite" aria-atomic="true">{result ? (
        <div className={`overflow-hidden rounded-lg border shadow-card ${result.approved ? 'border-status-inside' : 'border-status-outside'}`}>
          <div className={`flex flex-wrap items-center gap-4 p-5 sm:p-6 ${result.approved ? 'bg-status-inside-bg text-status-inside' : 'bg-status-outside-bg text-status-outside'}`}>{result.approved ? <MdCheckCircle className="text-5xl" aria-hidden /> : <MdCancel className="text-5xl" aria-hidden />}<div><p className="font-display text-3xl font-bold">{result.approved ? 'Approved' : 'Denied'}</p><p className="mt-1 text-sm">{result.reason}</p></div></div>
          <div className="flex flex-wrap items-center justify-between gap-4 bg-surface-card p-5"><Person name={result.student.name} sub={`${result.student.loginId} · ${result.student.department}`} /><div className="flex flex-wrap gap-2"><Tag>{result.student.residency === 'HOSTELLER' ? 'Hosteller' : 'Day scholar'}</Tag><ZoneBadge zone={result.student.presence.zone} /></div></div>
        </div>
      ) : <Empty>The verification result will appear here after the pass is checked.</Empty>}</div>
    </>
  );
}

export function Gates() {
  const { data: lanes, error, reload } = useData<Lane[]>('/api/lanes');
  const { data: events } = useData<(MoveEvent & { studentName: string; usn: string })[]>('/api/events');
  const action = useAction();
  const now = useNow();
  if (!lanes) return <Loading error={error} />;
  const act = (id: string, a: string) => {
    const lane = lanes.find((item) => item.id === id);
    const message = a === 'raise' ? `Raise ${lane?.name} for 8 seconds?` : `${a === 'lock' ? 'Lock' : 'Unlock'} ${lane?.name}?`;
    if (!window.confirm(message)) return;
    return action.run(async () => { await api(`/api/lanes/${id}`, { action: a }); reload(); });
  };
  return (
    <>
      <PageHead eyebrow="Main gate" title="Lane and barrier controls" sub="These controls record lane state. Connecting physical turnstiles needs a hardware integration." />
      <ErrorNote>{action.error}</ErrorNote>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{lanes.map((l) => (
        <Card key={l.id} title={l.name}>
          <div className="mb-4 flex gap-2"><Tag>{l.direction === 'IN' ? 'Inbound' : 'Outbound'}</Tag><Tag tone={l.locked ? 'red' : l.openUntil > now ? 'amber' : 'green'}>{l.locked ? 'Locked' : l.openUntil > now ? 'Open now' : 'Ready'}</Tag></div>
          <div className="flex flex-wrap gap-2">
            <Button variant={l.locked ? 'success' : 'secondary'} disabled={action.busy} onClick={() => act(l.id, l.locked ? 'unlock' : 'lock')}>{l.locked ? <><MdLockOpen aria-hidden /> Unlock</> : <><MdLock aria-hidden /> Lock</>}</Button>
            <Button disabled={action.busy || l.locked} onClick={() => act(l.id, 'raise')}>Raise 8 s</Button>
          </div>
        </Card>
      ))}</div>
      <Card title="Live passage feed" className="mt-4">
        <Table head={['Student', 'Direction', 'Lane', 'Time']}>{events?.filter((e) => e.source === 'GATE').slice(0, 10).map((e) => <tr key={e.id}><td><Person name={e.studentName} sub={e.usn} /></td><td><Tag tone={e.type === 'ENTRY' ? 'green' : 'amber'}>{e.type}</Tag></td><td>{e.gate}</td><td>{dateTime(e.at)}</td></tr>)}</Table>
      </Card>
    </>
  );
}

export function Incidents() {
  const { data, error, reload } = useData<Visitor[]>('/api/visitors');
  const { data: broadcasts } = useData<Broadcast[]>('/api/broadcasts');
  const action = useAction(), send = useAction();
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState(false);
  return (
    <>
      <PageHead eyebrow="Incidents and gate desk" title="Visitors and broadcasts" />
      <div className="grid items-start gap-4 lg:grid-cols-[1.5fr_1fr]">
        <Card title="Visitor and vehicle log">
          <form className="mb-4 grid gap-2 sm:grid-cols-[1fr_1fr_1.4fr_auto]" onSubmit={(e) => { const form = e.currentTarget as HTMLFormElement, v = Object.fromEntries(new FormData(form)); return action.run(async () => { await api('/api/visitors', v); form.reset(); reload(); }, e); }}>
            <input name="name" className="field" placeholder="Visitor name" aria-label="Visitor name" required minLength={2} />
            <input name="vehicle" className="field" placeholder="Vehicle no. (optional)" aria-label="Vehicle number" />
            <input name="purpose" className="field" placeholder="Purpose" aria-label="Purpose" required minLength={3} />
            <Button type="submit" disabled={action.busy}>Log in</Button>
          </form>
          <ErrorNote>{action.error}</ErrorNote>
          {!data ? <Loading error={error} /> : !data.length ? <Empty>No visitors logged.</Empty> : <Table head={['Visitor', 'Purpose', 'In', 'Out']}>{data.map((v) => <tr key={v.id}><td><b>{v.name}</b><br /><span className="text-xs text-muted">{v.vehicle || 'On foot'}</span></td><td>{v.purpose}</td><td>{dateTime(v.inAt)}</td><td>{v.outAt ? time(v.outAt) : <Button variant="soft" onClick={() => action.run(async () => { await api(`/api/visitors/${v.id}/depart`, {}); reload(); })}>Log departure</Button>}</td></tr>)}</Table>}
        </Card>
        <Card title="Emergency broadcast">
          <p className="mb-3 text-sm text-muted">Shown at once to everyone who is signed in. It does not send SMS or push notifications.</p>
          <form className="space-y-3" onSubmit={(e) => { setSent(false); if (!confirm('Send this broadcast to everyone signed in?')) return e.preventDefault(); return send.run(async () => { await api('/api/broadcast', { message }); setMessage(''); setSent(true); }, e); }}>
            <textarea className="field" rows={3} required minLength={5} maxLength={280} aria-label="Broadcast message" value={message} onChange={(e) => setMessage(e.target.value)} />
            <ErrorNote>{send.error}</ErrorNote>
            <Button type="submit" variant="danger" className="w-full" disabled={send.busy}>Send broadcast</Button>
            {sent && <Toast>Broadcast sent to everyone currently signed in.</Toast>}
          </form>
          <ul className="mt-4 space-y-2">{broadcasts?.map((b) => <li key={b.id} className="rounded-md bg-tint p-4 text-sm">{b.message}<p className="text-xs text-muted">{b.by} · {dateTime(b.at)}</p></li>)}</ul>
        </Card>
      </div>
    </>
  );
}
