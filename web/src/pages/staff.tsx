import { useEffect, useState } from 'react';
import { MdArrowDownward, MdArrowUpward, MdDownload, MdNotificationsActive, MdSearch } from 'react-icons/md';
import type { Alert, AuditEntry, Fence, GatePass, IssueReport, Lane, LocationReason, MoveEvent, PublicUser, StudentRow, Zone } from '../../../shared/types';
import { DEPARTMENTS, ZONE_LABEL } from '../../../shared/types';
import { ago, api, dateTime, downloadCsv, Link, time, useAction, useData, useNow } from '../lib';
import { CampusMap } from '../map';
import { Button, Card, Chips, Dialog, Empty, ErrorNote, Loading, PageHead, Person, Stat, Table, Tag, ZoneBadge } from '../ui';
import { Timeline } from './student';

type Named<T> = T & { studentName: string; usn: string };
const KIND: Record<Alert['kind'], string> = { GRACE_ZONE: 'Grace zone', EXIT_PENDING: 'Exit pending', BREACH: 'Unapproved exit', LOCATION_LOST: 'Location lost', SPOOF: 'Suspect GPS', DENIED_SCAN: 'Denied scan', FLAGGED: 'Flagged', EMERGENCY: 'Emergency' };
const LOCATION_REASON: Record<LocationReason, string> = {
  PERMISSION_DENIED: 'Permission denied or turned off', GPS_WEAK: 'Weak GPS or timeout',
  NO_INTERNET: 'No internet connection', SERVICES_OFF: 'Device location services off',
  STALE: 'App closed or no recent update', SUSPECTED_FAKE: 'Suspected fake or unreliable location',
};
const observedZone = (student: StudentRow): Zone =>
  student.presence.locationStatus && student.presence.locationStatus !== 'DETECTED' ? 'LOCATION_LOST' : student.presence.zone;

export function AlertList({ limit }: { limit?: number }) {
  const { data, error, reload } = useData<Named<Alert>[]>('/api/alerts');
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const action = useAction();
  if (!data) return <Loading error={error} />;
  const isOpen = (a: Alert) => !a.ackAt && !a.resolvedAt;
  const list = data.filter((a) => filter === 'all' || isOpen(a)).slice(0, limit);
  return (
    <div className="space-y-3">
      <Chips<'open' | 'all'> value={filter} onChange={setFilter} options={[['open', `Open (${data.filter(isOpen).length})`], ['all', 'All']]} />
      <ErrorNote>{action.error}</ErrorNote>
      {!list.length && <Empty>No open alerts.</Empty>}
      <ul className="space-y-2">{list.map((a) => (
        <li key={a.id} className={`rounded-md border-l-4 bg-tint p-4 ${a.severity === 'critical' ? 'border-status-outside' : a.severity === 'warning' ? 'border-status-grace' : 'border-brand-glow'}`}>
          <div className="flex items-center justify-between gap-2"><Tag tone={a.severity === 'critical' ? 'red' : a.severity === 'warning' ? 'amber' : 'blue'}>{KIND[a.kind]}</Tag><time className="text-xs text-muted">{dateTime(a.at)}</time></div>
          <p className="mt-1.5 text-sm"><b>{a.studentName}</b> <span className="text-xs text-muted">{a.usn}</span><br />{a.message}</p>
          <div className="mt-2 text-right">{a.resolvedAt ? <span className="text-xs text-muted">Resolved · {a.resolution}</span> : a.ackAt ? <span className="text-xs text-muted">Acknowledged by {a.ackBy}, {time(a.ackAt)}</span> : <Button disabled={action.busy} className="py-1 text-xs" onClick={() => action.run(async () => { await api(`/api/alerts/${a.id}/ack`, {}); reload(); })}>Acknowledge</Button>}</div>
        </li>
      ))}</ul>
    </div>
  );
}
export const AlertsPage = () => <><PageHead eyebrow="Alert center" title="Perimeter alerts" sub="Newest first. Acknowledging records your name in the audit log." /><Card><AlertList /></Card></>;

export function IssueInbox() {
  const { data, error, reload } = useData<(IssueReport & { studentName: string; usn: string })[]>('/api/issues');
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const action = useAction();
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead eyebrow="Student support" title="Issue inbox" sub="Review assigned student reports and leave a remark visible to the student." />
      <Card title={`Reports (${data.length})`}>
        {!data.length && <Empty>No student issues to review.</Empty>}
        <ErrorNote>{action.error}</ErrorNote>
        <ul className="space-y-3">{data.map((issue) => (
          <li key={issue.id} className="rounded-lg border border-line p-4">
            <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold">{issue.subject}</p><p className="mt-1 text-xs text-muted">{issue.studentName} · {issue.usn} · {dateTime(issue.createdAt)}</p></div><Tag tone={issue.status === 'REVIEWED' ? 'green' : 'amber'}>{issue.status}</Tag></div>
            <p className="mt-3 whitespace-pre-wrap text-sm">{issue.message}</p>
            {issue.remarks.map((remark) => <blockquote key={remark.id} className="mt-3 border-l-2 border-border-strong pl-3 text-sm"><p>{remark.message}</p><cite className="mt-1 block text-xs not-italic text-muted">{remark.authorName} · {dateTime(remark.at)}</cite></blockquote>)}
            <form className="mt-4 flex flex-col gap-2 sm:flex-row" onSubmit={(event) => action.run(async () => {
              const message = remarks[issue.id]?.trim();
              if (!message) throw new Error('Write a remark before submitting.');
              await api(`/api/issues/${issue.id}/remarks`, { message });
              setRemarks((current) => ({ ...current, [issue.id]: '' }));
              reload();
            }, event)}>
              <label className="sr-only" htmlFor={`remark-${issue.id}`}>Add a remark</label>
              <input id={`remark-${issue.id}`} className="field flex-1" required minLength={2} maxLength={1000} placeholder="Write a remark for the student" value={remarks[issue.id] ?? ''} onChange={(event) => setRemarks((current) => ({ ...current, [issue.id]: event.target.value }))} />
              <Button type="submit" disabled={action.busy}>Add remark</Button>
            </form>
          </li>
        ))}</ul>
      </Card>
    </>
  );
}

const COUNTED: [Zone, string][] = [['INSIDE', 'Safe on campus'], ['GRACE', 'Near the boundary'], ['EXIT_PENDING', 'Being verified'], ['OUTSIDE', 'Off campus'], ['LOCATION_LOST', 'No recent signal']];
export const ZoneStats = ({ students, counts }: { students: StudentRow[]; counts?: Partial<Record<Zone, number>> }) => (
  <div className="grid grid-cols-2 gap-3 md:grid-cols-5">{COUNTED.map(([z, hint]) => <Stat key={z} zone={z} label={ZONE_LABEL[z]} value={counts?.[z] ?? students.filter((s) => s.presence.zone === z).length} hint={hint} />)}</div>
);
const BreakdownBars = ({ rows }: { rows: { label: string; value: number }[] }) => {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return <ul className="space-y-3">{rows.map((row) => <li key={row.label} className="grid grid-cols-[8rem_1fr_2.5rem] items-center gap-2 text-sm" title={`${row.label}: ${row.value}`}>
    <span>{row.label}</span><span className="h-3"><span className="block h-full rounded-r bg-brand" style={{ width: `${row.value / max * 100}%` }} /></span><span className="text-right font-semibold tabular-nums">{row.value}</span>
  </li>)}</ul>;
};

type Filter = 'ALL' | 'ATTENTION' | Zone;
type StudentPage = { items: StudentRow[]; total: number; page: number; pageSize: number; pages: number };
type StudentSummary = { total: number; counts: Record<Zone, number>; reporting: number };
export function Roster({ user, onlyTable = false }: { user: PublicUser; onlyTable?: boolean }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('ALL');
  const [page, setPage] = useState(1);
  const query = `/api/students/search?q=${encodeURIComponent(q)}&zone=${filter}&page=${page}`;
  const { data, error } = useData<StudentPage>(query);
  const { data: summary } = useData<StudentSummary>('/api/students/summary');
  const { data: cohort } = useData<StudentPage>('/api/students/search?zone=ALL&page=1');
  const { data: fence } = useData<Fence>('/api/fence');
  const [selected, setSelected] = useState('');
  const [sortBy, setSortBy] = useState<'recent' | 'name'>('recent');
  const exportAction = useAction();
  const now = useNow(5000);
  if (!data || !summary || !fence || !cohort) return <Loading error={error} />;
  const attention = (s: StudentRow) => ['EXIT_PENDING', 'OUTSIDE', 'LOCATION_LOST'].includes(observedZone(s));
  const list = [...data.items].sort((a, b) => sortBy === 'name' ? a.name.localeCompare(b.name) : (b.presence.lastFixAt ?? 0) - (a.presence.lastFixAt ?? 0));
  const inside = summary.counts.INSIDE;
  const nearBoundary = summary.counts.GRACE;
  const needsAttention = summary.counts.EXIT_PENDING + summary.counts.OUTSIDE + summary.counts.LOCATION_LOST;
  const reporting = summary.reporting;
  const facultySection = user.reserveFaculty ? 'Reserve faculty' : user.section ? `Section ${user.section}` : 'Section not assigned';
  const exportRoster = () => exportAction.run(async () => {
    const exported = await api<StudentPage>(`/api/students/search?q=${encodeURIComponent(q)}&zone=${filter}&export=1`);
    downloadCsv('roster.csv', [
      ['Name', 'USN', 'Department', 'Year', 'Section', 'Status', 'Last event', 'Last fix', 'Proctor'],
      ...exported.items.map((s) => [
        s.name, s.loginId, s.department ?? '', s.yearOfStudy ?? '', s.section ?? '',
        ZONE_LABEL[s.presence.zone], s.lastEvent ? `${s.lastEvent.type}: ${s.lastEvent.note}` : '',
        s.presence.lastFixAt ? new Date(s.presence.lastFixAt).toISOString() : '', s.proctorName ?? '',
      ]),
    ]);
  });
  return (
    <>
      {!onlyTable && <PageHead eyebrow={user.role === 'FACULTY' ? 'Proctor monitoring' : 'Student lookup'} title={user.role === 'FACULTY' ? 'My students' : 'Student roster'} sub={user.role === 'FACULTY'
        ? `${user.department ?? 'Department not assigned'} · ${user.assignedYear ? `${user.assignedYear}${user.assignedYear === 1 ? 'st' : user.assignedYear === 2 ? 'nd' : user.assignedYear === 3 ? 'rd' : 'th'} year` : 'Year not assigned'} · ${facultySection} · ${data.total}/20 students · ${Math.max(0, 20 - data.total)} seats available`
        : `${data.total} students`}>
        <Button variant="secondary" disabled={exportAction.busy} onClick={exportRoster}><MdDownload aria-hidden /> Export CSV</Button>
      </PageHead>}
      {!onlyTable && <ErrorNote>{exportAction.error}</ErrorNote>}
      {!onlyTable && <div className="mb-4"><ZoneStats students={cohort.items} counts={summary.counts} /></div>}
      {!onlyTable && user.role === 'FACULTY' && <FacultyOverview students={cohort.items} total={summary.total} user={user} fence={fence} selected={selected} onSelect={setSelected} attention={attention} inside={inside} nearBoundary={nearBoundary} needsAttention={needsAttention} reporting={reporting} />}
      <div className={`grid items-start gap-4 ${selected ? 'xl:grid-cols-[1.7fr_1fr]' : ''}`}>
        <Card title="Live perimeter roster">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <label className="relative w-full sm:w-64"><span className="sr-only">Search students</span><MdSearch className="absolute left-3 top-3 text-muted" aria-hidden /><input className="field pl-9" placeholder="Name, USN or department" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></label>
            <Chips<Filter> value={filter} onChange={(value) => { setFilter(value); setPage(1); }} options={[['ALL', 'All'], ['ATTENTION', `Needs attention (${needsAttention})`], ['INSIDE', `Inside (${summary.counts.INSIDE})`], ['GRACE', `Grace (${summary.counts.GRACE})`], ['EXIT_PENDING', `Exit pending (${summary.counts.EXIT_PENDING})`], ['OUTSIDE', `Outside (${summary.counts.OUTSIDE})`], ['LOCATION_LOST', `Location lost (${summary.counts.LOCATION_LOST})`]]} />
            <button type="button" onClick={() => setSortBy(sortBy === 'recent' ? 'name' : 'recent')} aria-label={`Sort roster by ${sortBy === 'recent' ? 'name' : 'most recent signal'}`} className="min-h-11 rounded-md border border-line bg-surface-card px-3 text-sm font-semibold transition duration-fast hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow">{sortBy === 'recent' ? 'Sort: recent signal' : 'Sort: name'}</button>
          </div>
          {!list.length ? <Empty>No students match.</Empty> : (
            <Table head={['Student', 'Department', 'Year / section', 'Status', 'Last event', 'Last fix', '']}>{list.map((s) => (
              <tr key={s.id} className={selected === s.id ? 'bg-tint!' : ''}>
                <td><Person name={s.name} sub={s.loginId} /></td>
                <td>{s.department}<br /><span className="text-xs text-muted">{s.residency === 'HOSTELLER' ? `Hostel ${s.hostelBlock ?? ''}` : 'Day scholar'}</span></td>
                <td>{s.yearOfStudy ? `${s.yearOfStudy}${s.yearOfStudy === 1 ? 'st' : s.yearOfStudy === 2 ? 'nd' : s.yearOfStudy === 3 ? 'rd' : 'th'}` : '—'} · {s.section ? `Section ${s.section}` : '—'}</td>
                <td><ZoneBadge zone={observedZone(s)} />{s.presence.locationReason && <p className="mt-1 max-w-48 text-xs text-muted">Reason: {LOCATION_REASON[s.presence.locationReason]}</p>}{observedZone(s) === 'LOCATION_LOST' && s.presence.zone !== 'LOCATION_LOST' && <p className="mt-1 text-xs text-muted">Last known zone: {ZONE_LABEL[s.presence.zone]}</p>}</td>
                <td className="max-w-48 truncate" title={s.lastEvent?.note}>{s.lastEvent ? `${s.lastEvent.type} · ${dateTime(s.lastEvent.at)}` : '—'}</td>
                <td className="whitespace-nowrap">{ago(s.presence.lastFixAt, now)}</td>
                <td><Button variant="soft" className="py-1 text-xs" onClick={() => setSelected(selected === s.id ? '' : s.id)}>{selected === s.id ? 'Close' : 'Inspect'}</Button></td>
              </tr>
            ))}</Table>
          )}
          {data.pages > 1 && <div className="mt-3 flex items-center justify-between gap-3"><span className="text-sm text-muted">Page {data.page} of {data.pages} · 25 per page</span><div className="flex gap-2"><Button variant="secondary" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</Button><Button variant="secondary" disabled={page >= data.pages} onClick={() => setPage((value) => value + 1)}>Next</Button></div></div>}
        </Card>
        {selected && <Detail key={selected} id={selected} user={user} />}
      </div>
    </>
  );
}

function FacultyOverview({ students, total, user, fence, selected, onSelect, attention, inside, nearBoundary, needsAttention, reporting }: {
  students: StudentRow[];
  total: number;
  user: PublicUser;
  fence: Fence;
  selected: string;
  onSelect(id: string): void;
  attention(student: StudentRow): boolean;
  inside: number;
  nearBoundary: number;
  needsAttention: number;
  reporting: number;
}) {
  const { data: events } = useData<MoveEvent[]>('/api/events');
  const { data: alerts } = useData<Named<Alert>[]>('/api/alerts');
  const { data: config } = useData<{ demo: boolean }>('/api/config');
  const [alertsOpen, setAlertsOpen] = useState(false);
  const weekly = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - (6 - index));
    const end = date.getTime() + 86_400_000;
    const records = (events ?? []).filter((event) => event.at >= date.getTime() && event.at < end);
    return {
      label: date.toLocaleDateString('en-IN', { weekday: 'short' }),
      entries: records.filter((event) => event.type === 'ENTRY').length,
      exits: records.filter((event) => event.type === 'EXIT').length,
    };
  });
  const totals = [
    { label: 'Students on campus', value: inside, hint: `${students.length} assigned`, values: weekly.map((day) => day.entries), color: 'var(--color-brand)' },
    { label: 'Near boundary', value: nearBoundary, hint: 'Current live status', values: weekly.map((day) => day.entries), color: 'var(--color-status-grace)' },
    { label: 'Needs attention', value: needsAttention, hint: 'Exit or signal review', values: weekly.map((day) => day.exits), color: 'var(--color-status-outside)' },
    { label: 'Reporting', value: reporting, hint: `of ${students.length} assigned`, values: weekly.map((day) => day.entries + day.exits), color: 'var(--color-brand-glow)' },
  ];
  const maxWeekly = Math.max(1, ...weekly.flatMap((day) => [day.entries, day.exits]));
  const openAlerts = (alerts ?? []).filter((alert) => !alert.ackAt).length;
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3">
        <Stat label="Assigned department" value={user.department ?? '—'} hint="Your proctor cohort" />
        <Stat label="Assigned year and section" value={`${user.assignedYear ?? '—'}${user.reserveFaculty ? ' · Reserve' : user.section ? ` · ${user.section}` : ''}`} hint="Set by an administrator" />
        <Stat label="Available capacity" value={`${Math.max(0, 20 - total)}/20`} hint={`${total} assigned students`} zone={total >= 20 ? 'OUTSIDE' : total >= 15 ? 'GRACE' : 'INSIDE'} />
      </div>
      <section className="mb-4" aria-label="Faculty live monitoring">
        <div className="mb-2 flex items-center justify-between gap-2"><h2 className="text-lg font-semibold">Live monitoring</h2>{config?.demo && <Tag tone="amber">Sample data</Tag>}</div>
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{totals.map((stat) => {
          const max = Math.max(1, ...stat.values);
          const points = stat.values.map((value, index) => `${index * 100 / Math.max(1, stat.values.length - 1)},${28 - value / max * 22}`).join(' ');
          return <article key={stat.label} className="rounded-lg border border-line bg-surface-card p-4 shadow-card">
            <div className="flex items-start justify-between gap-2"><p className="text-xs font-semibold text-muted">{stat.label}</p><svg className="h-8 w-16 shrink-0" viewBox="0 0 100 32" role="img" aria-label={`${stat.label}, seven-day movement trend`}><polyline points={points} fill="none" stroke={stat.color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /></svg></div>
            <p className="mt-2 font-display text-3xl font-bold tabular-nums">{stat.value}</p><p className="mt-1 text-xs text-muted">{stat.hint}</p>
          </article>;
        })}</div>
      </section>
      <Card className="mb-4" title="My live student perimeter" action={<div className="flex items-center gap-2"><Tag tone="green">Live status</Tag><Button variant="secondary" onClick={() => setAlertsOpen(true)} aria-expanded={alertsOpen}><MdNotificationsActive aria-hidden /> Alerts <span className="rounded-full bg-status-outside-bg px-2 py-0.5 text-xs text-status-outside">{openAlerts}</span></Button></div>}>
        <div className="grid items-start gap-4 xl:grid-cols-[1.4fr_1fr]">
          <CampusMap fence={fence} selected={selected} onSelect={onSelect} />
          <div className="space-y-4">
            <div className="rounded-md border border-line bg-tint p-4">
              <div className="mb-3 flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">Weekly gate movement</h3>{config?.demo && <Tag tone="amber">Sample data</Tag>}</div>
              <div className="grid h-32 grid-cols-7 items-end gap-2" role="img" aria-label={`Weekly entries and exits: ${weekly.map((day) => `${day.label} ${day.entries} entries, ${day.exits} exits`).join('; ')}`}>
                {weekly.map((day) => <div key={day.label} className="flex h-full flex-col items-center justify-end gap-1"><div className="flex h-full items-end gap-0.5"><span title={`${day.entries} entries`} className="w-2 rounded-t bg-brand" style={{ height: `${Math.max(3, day.entries / maxWeekly * 100)}%` }} /><span title={`${day.exits} exits`} className="w-2 rounded-t bg-brand-glow" style={{ height: `${Math.max(3, day.exits / maxWeekly * 100)}%` }} /></div><span className="text-xs text-muted">{day.label}</span></div>)}
              </div>
              <div className="mt-2 flex gap-4 text-xs font-medium text-muted"><span className="flex items-center gap-1.5"><i className="size-2 rounded-sm bg-brand" />Entries</span><span className="flex items-center gap-1.5"><i className="size-2 rounded-sm bg-brand-glow" />Exits</span></div>
            </div>
            <div className="rounded-md border border-line bg-tint p-4">
              <p className="mb-2 text-sm font-semibold">Students to review</p>
              {students.filter(attention).slice(0, 4).map((student) => <button key={student.id} type="button" onClick={() => onSelect(student.id)} className="flex min-h-11 w-full items-center justify-between gap-2 border-t border-line py-2 text-left text-sm transition duration-fast hover:text-brand-hover focus-visible:outline-offset-2"><span className="font-medium">{student.name}</span><ZoneBadge zone={student.presence.zone} /></button>)}
              {!needsAttention && <p className="text-sm text-muted">No students currently need attention.</p>}
            </div>
            <p className="text-xs leading-5 text-muted">Student coordinates are never shared with staff. The map shows the campus boundary only.</p>
          </div>
        </div>
      </Card>
      {alertsOpen && <Dialog placement="right" onClose={() => setAlertsOpen(false)} title={<><span className="block text-xs font-bold text-brand">Needs attention</span><span className="mt-1 block">Alert center <span className="text-sm font-semibold text-muted">({openAlerts} open)</span></span></>}>
        <Card title={<span className="flex items-center gap-2">Perimeter alerts {config?.demo && <Tag tone="amber">Sample data</Tag>}</span>}><AlertList limit={8} /></Card>
      </Dialog>}
    </>
  );
}

function Detail({ id, user }: { id: string; user: PublicUser }) {
  const { data, error } = useData<{ student: StudentRow; events: MoveEvent[]; passes: GatePass[] }>(`/api/students/${id}`);
  const [note, setNote] = useState('');
  const action = useAction();
  if (!data) return <Loading error={error} />;
  const s = data.student;
  return (
    <Card title={s.name} action={<ZoneBadge zone={s.presence.zone} />}>
      <dl className="mb-3 grid grid-cols-2 gap-2 text-sm">
        <div><dt className="text-muted">USN</dt><dd className="font-semibold">{s.loginId}</dd></div>
        <div><dt className="text-muted">Account</dt><dd className="font-semibold">{s.status} · {s.academicStatus ?? 'ACTIVE'}</dd></div>
        <div><dt className="text-muted">Department</dt><dd className="font-semibold">{s.department ?? '—'}</dd></div>
        <div><dt className="text-muted">Year / section</dt><dd className="font-semibold">{s.yearOfStudy ?? '—'} · {s.section ?? '—'}</dd></div>
        <div><dt className="text-muted">Faculty proctor</dt><dd className="font-semibold">{s.proctorName ?? 'Unassigned'}</dd></div>
        {s.email && <div><dt className="text-muted">Email</dt><dd className="break-all font-semibold">{s.email}</dd></div>}
        {s.phone && <div><dt className="text-muted">Phone</dt><dd className="font-semibold">{user.role === 'SECURITY' ? s.phone : <a className="text-brand-hover underline" href={`tel:${s.phone}`}>{s.phone}</a>}</dd></div>}
      </dl>
      <Empty>Exact student coordinates are not available in staff views.</Empty>
      {(user.role === 'SECURITY' || user.role === 'ADMIN') && (
        <form className="mt-3 flex gap-2" onSubmit={(e) => action.run(async () => { await api('/api/gate/flag', { studentId: s.id, note }); setNote(''); }, e)}>
          <input className="field" placeholder="Reason to flag" aria-label="Reason to flag" required minLength={3} value={note} onChange={(e) => setNote(e.target.value)} /><Button type="submit" variant="danger" disabled={action.busy}>Flag</Button>
        </form>
      )}
      <ErrorNote>{action.error}</ErrorNote>
      <h3 className="mb-3 mt-5 text-sm font-semibold text-muted">Movement trail</h3>
      <Timeline events={data.events.slice(0, 8)} />
      <h3 className="mb-3 mt-5 text-sm font-semibold text-muted">Recent pass history</h3>
      {!data.passes.length ? <Empty>No gate passes.</Empty> : <ul className="space-y-2">{data.passes.slice(0, 8).map((pass) => <li key={pass.id} className="flex items-start justify-between gap-2 rounded-md bg-tint p-3 text-sm">
        <span><b>{pass.type}</b> · {pass.reason}<br /><span className="text-xs text-muted">{dateTime(pass.from)} → {dateTime(pass.to)}</span></span>
        <Tag tone={pass.status === 'APPROVED' ? 'green' : pass.status === 'REJECTED' ? 'red' : 'amber'}>{pass.status}</Tag>
      </li>)}</ul>}
    </Card>
  );
}

export function Overview({ user }: { user: PublicUser }) {
  const students = useData<{
    total: number; counts: Record<Zone, number>; reporting: number;
    departmentCounts?: Record<string, number>; insideByDepartment?: Record<string, number>;
    yearCounts?: Record<string, number>; sectionCounts?: Record<string, number>; unassignedCount?: number;
    facultyCount?: number; securityCount?: number; adminCount?: number;
  }>('/api/students/summary');
  const { data: fence } = useData<Fence>('/api/fence');
  const { data: events } = useData<Named<MoveEvent>[]>('/api/events');
  const { data: alerts } = useData<Named<Alert>[]>('/api/alerts');
  const { data: lanes } = useData<Lane[]>('/api/lanes');
  const { data: config } = useData<{ demo: boolean; sampleStats?: { entriesToday: number; exitsToday: number; inside: number; students: number; alertResponseMinutes: number; hourly: { hour: number; entries: number; exits: number }[]; weekly: { label: string; entries: number; exits: number }[] } }>('/api/config');
  const [query, setQuery] = useState('');
  const [oldestFirst, setOldestFirst] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const isAdmin = user.role === 'ADMIN';
  if (!students.data || !fence) return <Loading error={students.error} />;
  const dayKey = new Date().toDateString();
  const dayEvents = (events ?? []).filter((event) => new Date(event.at).toDateString() === dayKey);
  const sampleStats = config?.sampleStats;
  const inside = sampleStats?.inside ?? students.data.counts.INSIDE;
  const entries = sampleStats?.entriesToday ?? dayEvents.filter((event) => event.type === 'ENTRY').length;
  const exits = sampleStats?.exitsToday ?? dayEvents.filter((event) => event.type === 'EXIT').length;
  const alertList = alerts ?? [];
  const openAlerts = alertList.filter((alert) => !alert.ackAt).length;
  const respondedAlerts = alertList.filter((alert) => alert.ackAt);
  const responseMinutes = sampleStats?.alertResponseMinutes ?? (respondedAlerts.length
    ? Math.round(respondedAlerts.reduce((sum, alert) => sum + (alert.ackAt! - alert.at), 0) / respondedAlerts.length / 60_000)
    : 0);
  const sortedEvents = [...(events ?? [])]
    .filter((event) => `${event.studentName} ${event.usn} ${event.gate ?? ''} ${event.type}`.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => oldestFirst ? a.at - b.at : b.at - a.at)
    .slice(0, 8);
  const trends = sampleStats?.weekly.map((day) => day.entries + day.exits) ?? [2, 4, 3, 5, 4, 6, 5];
  const maxTrend = Math.max(1, ...trends);
  return (
    <>
      <PageHead eyebrow={isAdmin ? 'Admin operations' : 'Security overview'} title={isAdmin ? 'Campus operations' : 'Campus perimeter overview'} sub={`Live geofence status for ${students.data.total} students`}>
        {config?.demo && <Tag tone="amber">Sample data</Tag>}
        <Button variant="secondary" onClick={() => setAlertsOpen(true)} aria-expanded={alertsOpen}><MdNotificationsActive aria-hidden /> Alerts <span className="rounded-full bg-status-outside-bg px-2 py-1 text-xs font-semibold text-status-outside">{openAlerts}</span></Button>
        <Link to="/app/roster" className="inline-flex min-h-11 items-center rounded-md bg-brand px-4 text-sm font-semibold text-white transition duration-fast hover:bg-brand-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow">Open roster</Link>
      </PageHead>

      {isAdmin && <section className="mb-4 grid grid-cols-2 gap-3 xl:grid-cols-5" aria-label="Account totals">
        {[
          ['Total students', config?.sampleStats?.students ?? students.data.total],
          ['Faculty', students.data.facultyCount ?? 0],
          ['Security', students.data.securityCount ?? 0],
          ['Administrators', students.data.adminCount ?? 0],
          ['Unassigned students', students.data.unassignedCount ?? 0],
        ].map(([label, value]) => <article key={label} className="rounded-lg border border-line bg-surface-card p-4 shadow-card">
          <p className="text-xs font-semibold text-muted">{label}</p><p className="mt-2 text-2xl font-bold tabular-nums">{value}</p>
        </article>)}
      </section>}

      {isAdmin && <div className="mb-4 space-y-4">
        <section aria-label="Students by current zone"><ZoneStats students={[]} counts={students.data.counts} /></section>
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Students by department"><BreakdownBars rows={DEPARTMENTS.map((department) => ({ label: department, value: students.data?.departmentCounts?.[department] ?? 0 }))} /></Card>
          <Card title="Students by academic year"><BreakdownBars rows={([1, 2, 3, 4] as const).map((year) => ({ label: `${year}${year === 1 ? 'st' : year === 2 ? 'nd' : year === 3 ? 'rd' : 'th'} year`, value: students.data?.yearCounts?.[String(year)] ?? 0 }))} /></Card>
          <Card title="Students by section"><BreakdownBars rows={['A', 'B', 'C', 'D'].map((section) => ({ label: `Section ${section}`, value: students.data?.sectionCounts?.[section] ?? 0 }))} /></Card>
        </div>
      </div>}

      <section aria-label="Campus operations indicators">
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {[
            { label: 'Students on campus', value: inside, hint: `of ${sampleStats?.students ?? students.data.total} monitored`, tone: 'text-status-inside', trend: trends },
            { label: 'Gate entries today', value: entries, hint: 'Verified at campus gates', tone: 'text-brand-hover', trend: sampleStats?.weekly.map((day) => day.entries) ?? trends },
            { label: 'Gate exits today', value: exits, hint: 'Recorded movement', tone: 'text-brand-link', trend: sampleStats?.weekly.map((day) => day.exits) ?? trends },
            { label: 'Alert response', value: responseMinutes ? `${responseMinutes} min` : '—', hint: `${openAlerts} alerts need attention`, tone: 'text-status-grace', trend: trends.slice().reverse() },
          ].map((stat) => {
            const chartPoints = stat.trend.map((value, index) => `${index * 100 / Math.max(1, stat.trend.length - 1)},${26 - value / Math.max(1, ...stat.trend) * 20}`).join(' ');
            return <article key={stat.label} className="rounded-lg border border-line bg-surface-card p-4 shadow-card sm:p-5">
              <div className="flex items-start justify-between gap-2"><p className="text-xs font-semibold text-muted">{stat.label}</p><svg className="h-8 w-20 shrink-0 overflow-visible" viewBox="0 0 100 32" role="img" aria-label={`${stat.label} trend`}><polyline points={chartPoints} fill="none" stroke="var(--color-brand)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /><circle cx={chartPoints.split(' ').at(-1)?.split(',')[0]} cy={chartPoints.split(' ').at(-1)?.split(',')[1]} r="3" fill="var(--color-brand-glow)" /></svg></div>
              <p className={`mt-2 font-display text-2xl font-bold tracking-tight tabular-nums ${stat.tone}`}>{stat.value}</p><p className="mt-1 text-sm text-muted">{stat.hint}</p>
            </article>;
          })}
        </div>
        {config?.demo && <p className="mt-2 text-right text-xs font-medium text-status-grace">Sample data · KPIs and trends calculated from fictional demo records.</p>}
      </section>

      <div className="mt-5 grid items-start gap-4 xl:grid-cols-[1.55fr_.75fr]">
        <Card title={<span className="flex items-center gap-2">Live perimeter map {config?.demo && <Tag tone="amber">Sample data</Tag>}</span>} action={<Tag>Boundary v{fence.version}</Tag>} className="p-3 sm:p-5">
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(190px,.7fr)]">
            <CampusMap className="mx-auto max-w-none" fence={fence} />
            <div className="space-y-4">
              <div className="rounded-md border border-line bg-tint p-4">
                <h3 className="text-sm font-semibold text-ink">Lane status</h3>
                <div className="mt-3 space-y-2">{(lanes ?? []).map((lane) => <div key={lane.id} className="flex items-center justify-between gap-2 rounded-md bg-surface-card px-3 py-3"><div><p className="text-sm font-semibold text-body">{lane.name.split('·')[0].trim()}</p><p className="mt-1 text-xs text-muted">{lane.direction === 'IN' ? 'Entry' : 'Exit'} lane</p></div><span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${lane.locked ? 'text-status-outside' : 'text-status-inside'}`}><i className={`size-2 rounded-full ${lane.locked ? 'bg-status-outside' : 'bg-status-inside'}`} />{lane.locked ? 'Locked' : 'Ready'}</span></div>)}</div>
              </div>
              <div className="rounded-md border border-line bg-tint p-4">
                <p className="text-xs font-semibold text-brand-hover">Selected student</p>
                <p className="mt-2 text-sm leading-5 text-secondary">Student status is summarized without loading the full roster. Open the roster to search and inspect individual records.</p>
              </div>
            </div>
          </div>
        </Card>
        <div className="space-y-4">
          {sampleStats?.hourly && <Card title={<span className="flex items-center gap-2">Gate movements by hour <Tag tone="amber">Sample data</Tag></span>}>
            <div className="grid h-32 grid-cols-[repeat(24,minmax(0,1fr))] items-end gap-0.5" role="img" aria-label={`Hourly gate movements: ${sampleStats.hourly.map((hour) => `${hour.hour}:00 ${hour.entries} entries, ${hour.exits} exits`).join('; ')}`}>
              {sampleStats.hourly.map((hour) => { const max = Math.max(1, ...sampleStats.hourly.flatMap((item) => [item.entries, item.exits])); return <div key={hour.hour} className="flex h-full flex-col items-center justify-end gap-1"><div className="flex h-full w-full items-end justify-center gap-px"><span className="w-1/2 rounded-t bg-brand" style={{ height: `${Math.max(2, hour.entries / max * 100)}%` }} title={`${hour.entries} entries at ${hour.hour}:00`} /><span className="w-1/2 rounded-t bg-brand-glow" style={{ height: `${Math.max(2, hour.exits / max * 100)}%` }} title={`${hour.exits} exits at ${hour.hour}:00`} /></div><span className="h-3 text-xs text-muted">{hour.hour % 6 === 0 ? String(hour.hour).padStart(2, '0') : ''}</span></div>; })}
            </div>
            <div className="mt-2 flex flex-wrap gap-4 text-sm font-medium text-secondary"><span className="flex items-center gap-1.5"><i className="size-2 rounded-sm bg-brand" />Entries</span><span className="flex items-center gap-1.5"><i className="size-2 rounded-sm bg-brand-glow" />Exits</span></div>
          </Card>}
          <Card title={<span className="flex items-center gap-2">Movement this week {config?.demo && <Tag tone="amber">Sample data</Tag>}</span>}>
            {sampleStats?.weekly ? <div className="grid h-36 grid-cols-7 items-end gap-2" role="img" aria-label={`Weekly entries and exits: ${sampleStats.weekly.map((day) => `${day.label} ${day.entries} entries, ${day.exits} exits`).join('; ')}`}>
              {sampleStats.weekly.map((day) => { const max = Math.max(1, ...sampleStats.weekly.flatMap((item) => [item.entries, item.exits])); return <div key={day.label} className="flex h-full flex-col items-center justify-end gap-1"><div className="flex h-full w-full items-end justify-center gap-0.5"><span title={`${day.entries} entries`} className="w-2.5 rounded-t bg-brand" style={{ height: `${Math.max(3, day.entries / max * 100)}%` }} /><span title={`${day.exits} exits`} className="w-2.5 rounded-t bg-brand-glow" style={{ height: `${Math.max(3, day.exits / max * 100)}%` }} /></div><span className="text-xs text-muted">{day.label}</span></div>; })}
            </div> : <div className="flex h-36 items-end gap-2" aria-label="Recent movement trend">{trends.map((value, index) => <span key={index} className="flex-1 rounded-t bg-brand-glow" style={{ height: `${value / maxTrend * 95}%` }} />)}</div>}
            <div className="mt-3 flex flex-wrap gap-4 border-t border-line pt-3 text-sm font-medium text-secondary"><span className="flex items-center gap-1.5"><i className="size-2 rounded-sm bg-brand" />Entries</span><span className="flex items-center gap-1.5"><i className="size-2 rounded-sm bg-brand-glow" />Exits</span></div>
          </Card>
          <Card title="Boundary and access" action={<Tag tone="green">Active</Tag>}>
            <div className="space-y-3 text-sm"><div className="flex justify-between gap-3"><span className="text-muted">Grace zone</span><span className="font-semibold">{fence.graceMeters} m</span></div><div className="flex justify-between gap-3"><span className="text-muted">Exit verification</span><span className="font-semibold">{fence.exitWindowSec} sec</span></div><div className="flex justify-between gap-3"><span className="text-muted">Active students</span><span className="font-semibold">{students.data.total}</span></div></div>
            <Link to="/app/geofence" className="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-md border border-line text-sm font-semibold text-body transition duration-fast hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow">Review geofence settings</Link>
          </Card>
        </div>
      </div>

      <div className="mt-4">
        <Card title={<span className="flex items-center gap-2">Recent movement {config?.demo && <Tag tone="amber">Sample data</Tag>}</span>} action={<Link to="/app/history" className="text-sm font-semibold text-brand">View all</Link>}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><label className="relative w-full sm:max-w-sm"><span className="sr-only">Search movement records</span><MdSearch className="absolute left-3 top-3 text-muted" aria-hidden /><input className="field min-h-11 rounded-md pl-9" placeholder="Search student, ID or gate" value={query} onChange={(e) => setQuery(e.target.value)} /></label><button type="button" className="inline-flex min-h-11 items-center gap-1 rounded-md border border-line px-3 text-sm font-semibold text-body transition duration-fast hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow" onClick={() => setOldestFirst(!oldestFirst)}>{oldestFirst ? <MdArrowUpward aria-hidden /> : <MdArrowDownward aria-hidden />} {oldestFirst ? 'Oldest first' : 'Newest first'}</button></div>
          {!sortedEvents.length ? <Empty>No movement records match this search.</Empty> : <Table head={['Student', 'Event', 'Checkpoint', 'Time', 'Status']}>{sortedEvents.map((e) => (
            <tr key={e.id}><td><Person name={e.studentName} sub={e.usn} /></td><td><Tag tone={e.type === 'ENTRY' ? 'green' : e.type === 'EXIT' ? 'amber' : 'gray'}>{e.type}</Tag></td><td>{e.gate?.split('·')[0] ?? 'GPS'}</td><td className="whitespace-nowrap">{dateTime(e.at)}</td><td><ZoneBadge zone={e.zone} /></td></tr>
          ))}</Table>}
        </Card>
      </div>

      {alertsOpen && <Dialog placement="right" onClose={() => setAlertsOpen(false)} title={<><span className="block text-xs font-bold text-brand">Needs attention</span><span className="mt-1 block">Alert center <span className="text-sm font-semibold text-muted">({openAlerts} open)</span></span></>}>
        <Card title={<span className="flex items-center gap-2">Perimeter alerts {config?.demo && <Tag tone="amber">Sample data</Tag>}</span>}><AlertList /></Card>
      </Dialog>}
    </>
  );
}

function SecurityActivity() {
  const { data, error } = useData<AuditEntry[]>('/api/security/activity');
  if (!data) return <Loading error={error} />;
  return <Card className="mb-4" title={`My security activity (${data.length})`}>
    {!data.length ? <Empty>No gate or security actions recorded for this account.</Empty> : <Table head={['Time', 'Action', 'Details']}>
      {data.map((entry) => <tr key={entry.seq}><td className="whitespace-nowrap">{dateTime(entry.at)}</td><td><Tag tone="gray">{entry.action.replace(/_/g, ' ')}</Tag></td><td>{entry.detail}</td></tr>)}
    </Table>}
  </Card>;
}

export function History({ user }: { user: PublicUser }) {
  const { data, error } = useData<Named<MoveEvent>[]>('/api/events');
  const [q, setQ] = useState('');
  const [type, setType] = useState<'ALL' | MoveEvent['type']>('ALL');
  if (!data) return <Loading error={error} />;
  const list = data.filter((e) => (type === 'ALL' || e.type === type) && `${e.studentName} ${e.usn} ${e.gate ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      {user.role === 'SECURITY' && <SecurityActivity />}
      <PageHead eyebrow="Movement audit" title="Movement history" sub="Latest 500 events you are allowed to see."><Button variant="secondary" onClick={() => downloadCsv('movements.csv', [['Time', 'Student', 'USN', 'Type', 'Status', 'Source', 'Checkpoint', 'Note'], ...list.map((e) => [new Date(e.at).toISOString(), e.studentName, e.usn, e.type, ZONE_LABEL[e.zone], e.source, e.gate ?? '', e.note])])}><MdDownload aria-hidden /> Export CSV</Button></PageHead>
      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-3"><input className="field sm:w-72" placeholder="Search name, USN or gate" aria-label="Search movements" value={q} onChange={(e) => setQ(e.target.value)} /><Chips<'ALL' | MoveEvent['type']> value={type} onChange={setType} options={[['ALL', 'All'], ['ENTRY', 'Entries'], ['EXIT', 'Exits'], ['ZONE', 'Zone changes']]} /></div>
        {!list.length ? <Empty>No events match.</Empty> : <Table head={['Student', 'Event', 'Details', 'Source', 'Time', 'Status']}>{list.slice(0, 100).map((e) => <tr key={e.id}><td><Person name={e.studentName} sub={e.usn} /></td><td><Tag tone={e.type === 'ENTRY' ? 'green' : e.type === 'EXIT' ? 'amber' : 'gray'}>{e.type}</Tag></td><td>{e.note}</td><td>{e.gate ?? 'GPS geofence'}</td><td className="whitespace-nowrap">{dateTime(e.at)}</td><td><ZoneBadge zone={e.zone} /></td></tr>)}</Table>}
      </Card>
    </>
  );
}

export function PassApprovals() {
  const { data, error, reload } = useData<Named<GatePass>[]>('/api/passes');
  const action = useAction();
  if (!data) return <Loading error={error} />;
  const sorted = [...data].sort((a, b) => Number(b.status === 'PENDING') - Number(a.status === 'PENDING'));
  return (
    <>
      <PageHead eyebrow="Leave approvals" title="Gate pass requests" />
      <Card><ErrorNote>{action.error}</ErrorNote>{!sorted.length ? <Empty>No pass requests.</Empty> : <Table head={['Student', 'Request', 'Window', 'Status']}>{sorted.map((p) => (
        <tr key={p.id}><td><Person name={p.studentName} sub={p.usn} /></td><td><b>{p.type}</b><br /><span className="text-muted">{p.reason}</span></td><td className="whitespace-nowrap">{dateTime(p.from)}<br />{dateTime(p.to)}</td>
          <td>{p.status === 'PENDING' ? <div className="flex gap-2">{[true, false].map((ok) => <Button key={String(ok)} variant={ok ? 'success' : 'secondary'} disabled={action.busy} onClick={() => action.run(async () => { await api(`/api/passes/${p.id}`, { approve: ok }); reload(); })}>{ok ? 'Approve' : 'Reject'}</Button>)}</div> : <><Tag tone={p.status === 'APPROVED' ? 'green' : 'red'}>{p.status}</Tag><p className="mt-1 text-xs text-muted">{p.decidedBy}</p></>}</td></tr>
      ))}</Table>}</Card>
    </>
  );
}
