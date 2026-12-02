import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { MdAutorenew, MdCloudUpload, MdDelete, MdDownload, MdSearch, MdUndo } from 'react-icons/md';
import { areaM2, boundaryProblem, centroid, locate } from '../../../shared/geo';
import { DEPARTMENTS, ZONE_LABEL, type AuditEntry, type Fence, type LocationAlertSettings, type LocationDelivery, type LocationReason, type LngLat, type MoveEvent, type PublicUser, type StudentRow, type StudyYear, type Zone } from '../../../shared/types';
import { ago, api, dateTime, downloadCsv, go, Link, useAction, useData, useNow } from '../lib';
import { CampusMap } from '../map';
import { Button, Card, Chips, Dialog, Empty, ErrorNote, Field, Loading, PageHead, Person, Stat, Table, Tag, Toast, ZONE_STYLE, ZoneBadge } from '../ui';
import { ZoneStats } from './staff';

const SETTINGS = [
  ['graceMeters', 'Grace zone (m)'], ['exitWindowSec', 'Exit verification (s)'],
  ['studentRecoverySec', 'Student recovery (s)'], ['staffRecoverySec', 'Faculty recovery (s)'],
  ['minSamples', 'Fixes needed'], ['maxAccuracyM', 'GPS accuracy limit (m)'],
  ['maxSpeedKmh', 'Speed limit (km/h)'], ['lostAfterSec', 'Signal lost after (s)'],
] as const;
const facultyCapacity = (count: number): { label: string; tone: 'green' | 'amber' | 'red' } =>
  count >= 20 ? { label: 'Full', tone: 'red' } : count >= 15 ? { label: 'Filling up', tone: 'amber' } : { label: 'Available', tone: 'green' };
const LOCATION_REASON_LABEL: Record<LocationReason, string> = {
  PERMISSION_DENIED: 'Permission denied or turned off', GPS_WEAK: 'Weak GPS or timeout',
  NO_INTERNET: 'No internet', SERVICES_OFF: 'Device location services off',
  STALE: 'App closed or no recent update', SUSPECTED_FAKE: 'Suspected fake or unreliable location',
};

export function GeofenceEditor() {
  const { data: live, error, reload } = useData<Fence>('/api/fence');
  const [draft, setDraft] = useState<Fence>();
  const [origin, setOrigin] = useState<LngLat>();
  const [active, setActive] = useState(0);
  const [probe, setProbe] = useState<LngLat>();
  const [saved, setSaved] = useState('');
  const action = useAction();
  const reset = (f: Fence) => { setDraft(structuredClone(f)); setOrigin(centroid(f.vertices)); setProbe(undefined); setActive(0); };
  useEffect(() => { if (live && !draft) reset(live); }, [live, draft]);
  if (!draft || !live) return <Loading error={error} />;
  const set = (patch: Partial<Fence>) => { setDraft({ ...draft, ...patch }); setSaved(''); };
  const move = (i: number, p: LngLat) => set({ vertices: draft.vertices.map((v, j) => (j === i ? [+p[0].toFixed(7), +p[1].toFixed(7)] : v)) });
  const problem = boundaryProblem(draft.vertices);
  const dirty = JSON.stringify(draft) !== JSON.stringify(live);
  const test = probe && locate(probe, draft.vertices, draft.graceMeters);
  const publish = () => {
    if (!window.confirm('Publish these boundary changes for campus monitoring?')) return;
    return action.run(async () => {
      const { version, publishedAt, publishedBy, ...fields } = draft;
      const next = await api<Fence>('/api/fence', { ...fields, baseVersion: version }, 'PUT');
      reset(next); reload(); setSaved(`Boundary v${next.version} is live.`);
    });
  };
  return (
    <>
      <PageHead eyebrow="Admin geofence editor" title="Campus boundary" sub={`Live: v${live.version}, published by ${live.publishedBy}, ${dateTime(live.publishedAt)}`}>
        <Button variant="secondary" disabled={!dirty} onClick={() => reset(live)}><MdUndo aria-hidden /> Discard changes</Button>
        <Button disabled={!dirty || !!problem || action.busy} onClick={publish}><MdCloudUpload aria-hidden /> Publish boundary</Button>
      </PageHead>
      <div className="space-y-2"><ErrorNote>{action.error}</ErrorNote><ErrorNote>{problem ?? ''}</ErrorNote>{live.version !== draft.version && <ErrorNote>A newer boundary was published. Discard your changes to load it.</ErrorNote>}{saved && <Toast>{saved}</Toast>}</div>
      <div className="mt-3 grid items-start gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Card title="Boundary map" action={<Tag>{draft.vertices.length} points · {(areaM2(draft.vertices) / 10_000).toFixed(1)} ha</Tag>}>
          <CampusMap className="mx-auto max-w-2xl" fence={draft} origin={origin} activeVertex={active} onVertex={setActive} onMove={move}
            onInsert={(i, p) => { set({ vertices: [...draft.vertices.slice(0, i + 1), p, ...draft.vertices.slice(i + 1)] }); setActive(i + 1); }}
            onPick={setProbe} dots={probe && test ? [{ id: 'probe', position: probe, zone: test.band, label: 'Test point' }] : []} />
          <p className="mt-3 text-sm text-muted">Drag a numbered point to move it. Click a small ring to add a point. Click anywhere else to test a position.</p>
          {probe && test && <p className="mt-2 flex flex-wrap items-center gap-2 text-sm"><ZoneBadge zone={test.band} /> {probe[1].toFixed(6)}° N, {probe[0].toFixed(6)}° E · {Math.round(test.distanceM)} m from the edge</p>}
        </Card>
        <div className="space-y-4">
          <Card title="Rules">
            <div className="grid grid-cols-2 gap-3">
              {SETTINGS.map(([key, label]) => <Field key={key} label={label}><input type="number" className="field" value={draft[key]} onChange={(e) => set({ [key]: Number(e.target.value) })} /></Field>)}
              {(['gateOpen', 'gateClose', 'curfew'] as const).map((key) => <Field key={key} label={{ gateOpen: 'Gate opens', gateClose: 'Exit hours end', curfew: 'Curfew' }[key]}><input type="time" className="field" value={draft[key]} onChange={(e) => set({ [key]: e.target.value })} /></Field>)}
            </div>
          </Card>
          <Card title="Boundary points" action={<Button variant="secondary" disabled={draft.vertices.length <= 3} onClick={() => { set({ vertices: draft.vertices.filter((_, i) => i !== active) }); setActive(0); }}><MdDelete aria-hidden /> Delete point {active + 1}</Button>}>
            <div className="max-h-80 space-y-1 overflow-y-auto">{draft.vertices.map((v, i) => (
              <div key={i} className={`flex items-center gap-2 rounded-md p-1 ${i === active ? 'bg-status-grace-bg' : ''}`}><span className="w-6 text-center text-xs font-bold">{i + 1}</span>
                {[1, 0].map((axis) => <input key={axis} type="number" step="0.000001" className="field py-1.5 font-mono text-xs" aria-label={`Point ${i + 1} ${axis ? 'latitude' : 'longitude'}`} value={v[axis]} onFocus={() => setActive(i)} onChange={(e) => { const p: LngLat = [...v]; p[axis] = Number(e.target.value); set({ vertices: draft.vertices.map((x, j) => (j === i ? p : x)) }); }} />)}
              </div>
            ))}</div>
            <p className="mt-2 text-xs text-muted">Latitude, then longitude.</p>
          </Card>
        </div>
      </div>
    </>
  );
}

/** Horizontal bars with a direct value label on each row. */
const Bars = ({ rows }: { rows: { label: string; value: number; color: string }[] }) => {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return <ul className="space-y-3">{rows.map((r) => <li key={r.label} className="grid grid-cols-[8.5rem_1fr_2.5rem] items-center gap-2 text-sm" title={`${r.label}: ${r.value}`}><span>{r.label}</span><span className="h-3"><span className="block h-full rounded-r" style={{ width: `${(r.value / max) * 100}%`, background: r.color }} /></span><span className="text-right font-semibold">{r.value}</span></li>)}</ul>;
};

export function Analytics() {
  const students = useData<{
    total: number; counts: Record<Zone, number>; reporting: number;
    departmentCounts?: Record<string, number>; insideByDepartment?: Record<string, number>;
  }>('/api/students/summary');
  const { data: events, error } = useData<MoveEvent[]>('/api/events');
  const { data: config } = useData<{ demo: boolean }>('/api/config');
  const hourly = useMemo(() => {
    const today = new Date().toDateString();
    const hours = Array.from({ length: 24 }, (_, h) => ({ h, ENTRY: 0, EXIT: 0 }));
    for (const e of events ?? []) if (e.type !== 'ZONE' && new Date(e.at).toDateString() === today) hours[new Date(e.at).getHours()][e.type]++;
    return hours;
  }, [events]);
  if (!students.data || !events) return <Loading error={error || students.error} />;
  const summary = students.data, max = Math.max(1, ...hourly.flatMap((h) => [h.ENTRY, h.EXIT]));
  const inside = summary.counts.INSIDE;
  const used = hourly.filter((h) => h.ENTRY || h.EXIT);
  return (
    <>
      <PageHead eyebrow="Analytics and reports" title="Campus movement" sub="Calculated from the records in this system.">{config?.demo && <Tag tone="amber">Sample data</Tag>}</PageHead>
      <section aria-label="Students by current zone">
        <div className="mb-2 flex items-center justify-between gap-2"><h2 className="text-lg font-semibold">Current perimeter distribution</h2>{config?.demo && <Tag tone="amber">Sample data</Tag>}</div>
        <ZoneStats students={[]} counts={summary.counts} />
      </section>
      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
        <Card title={<span className="flex flex-wrap items-center gap-2">Entries and exits today, by hour {config?.demo && <Tag tone="amber">Sample data</Tag>}</span>} className="lg:col-span-2" action={<div className="flex gap-3 text-xs"><span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-brand" />Entries</span><span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-brand-glow" />Exits</span></div>}>
          {!used.length ? <Empty>No entries or exits recorded today.</Empty> : <>
            <div className="flex h-48 items-end gap-0.5 border-b border-line" role="img" aria-label="Hourly entries and exits. The same figures are in the table below.">{hourly.map((h) => (
              <div key={h.h} className="flex h-full flex-1 items-end justify-center gap-0.5" title={`${String(h.h).padStart(2, '0')}:00 – ${h.ENTRY} entries, ${h.EXIT} exits`}>
                {(['ENTRY', 'EXIT'] as const).map((k) => <span key={k} className="w-full max-w-3 rounded-t" style={{ height: `${(h[k] / max) * 100}%`, background: k === 'ENTRY' ? 'var(--color-brand)' : 'var(--color-brand-glow)' }} />)}
              </div>
            ))}</div>
            <div className="flex text-xs text-muted">{hourly.map((h) => <span key={h.h} className="flex-1 text-center">{h.h % 3 === 0 ? String(h.h).padStart(2, '0') : ''}</span>)}</div>
            <details className="mt-3 text-sm"><summary className="min-h-11 rounded-md font-semibold text-brand-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow">Show table (peak {max} per hour)</summary><div className="mt-3"><Table head={['Hour', 'Entries', 'Exits']}>{used.map((h) => <tr key={h.h}><td>{String(h.h).padStart(2, '0')}:00</td><td>{h.ENTRY}</td><td>{h.EXIT}</td></tr>)}</Table></div></details>
          </>}
        </Card>
        <Card title={<span className="flex flex-wrap items-center gap-2">Students by status {config?.demo && <Tag tone="amber">Sample data</Tag>}</span>}><Bars rows={(['INSIDE', 'GRACE', 'EXIT_PENDING', 'OUTSIDE', 'LOCATION_LOST', 'UNKNOWN'] as Zone[]).map((z) => ({ label: ZONE_LABEL[z], value: summary.counts[z], color: ZONE_STYLE[z].color }))} /></Card>
        <Card title={<span className="flex flex-wrap items-center gap-2">Students inside, by department {config?.demo && <Tag tone="amber">Sample data</Tag>}</span>}><Bars rows={DEPARTMENTS.map((dep) => ({ label: dep, value: summary.insideByDepartment?.[dep] ?? 0, color: 'var(--color-brand)' }))} /></Card>
        <div className="grid grid-cols-2 gap-3 lg:col-span-2"><Stat label="Occupancy" value={`${summary.total ? Math.round((inside / summary.total) * 100) : 0}%`} hint={`${inside} of ${summary.total} inside`} /><Stat zone="OUTSIDE" label="Unapproved exits today" value={events.filter((e) => e.type === 'EXIT' && e.permitted === false && new Date(e.at).toDateString() === new Date().toDateString()).length} hint="Confirmed by geofence" /></div>
      </div>
    </>
  );
}

type AccountStudentPage = { items: StudentRow[]; total: number; page: number; pageSize: number; pages: number };

export function Accounts() {
  const [accountQuery, setAccountQuery] = useState('');
  const [accountPage, setAccountPage] = useState(1);
  const [studentQuery, setStudentQuery] = useState('');
  const [studentPage, setStudentPage] = useState(1);
  const [wardId, setWardId] = useState('');
  const { data: users, error, reload } = useData<{ items: PublicUser[]; total: number; page: number; pageSize: number; pages: number }>(
    `/api/users?status=PENDING&q=${encodeURIComponent(accountQuery)}&page=${accountPage}`,
  );
  const { data: securityUsers, error: securityError, reload: reloadSecurity } = useData<{ items: PublicUser[]; total: number; page: number; pageSize: number; pages: number }>(
    '/api/users?role=SECURITY&page=1',
  );
  const studentSearch = useData<AccountStudentPage>(
    `/api/students/search?zone=ALL&q=${encodeURIComponent(studentQuery)}&page=${studentPage}`,
  );
  const action = useAction();
  const [created, setCreated] = useState('');
  const [newRole, setNewRole] = useState<'SECURITY' | 'GUARDIAN'>('SECURITY');
  if (!users) return <Loading error={error} />;
  const pending = users.items;
  const students = studentSearch.data?.items ?? [];
  const update = (id: string, body: object) => action.run(async () => { await api(`/api/users/${id}`, body); reload(); reloadSecurity(); });
  const create = (e: FormEvent<HTMLFormElement>) => { const form = e.currentTarget, v = Object.fromEntries(new FormData(form)); setCreated(''); return action.run(async () => { await api('/api/accounts', { ...v, role: newRole }); form.reset(); setCreated(`Account ${String(v.loginId).toUpperCase()} created.`); reload(); }, e); };
  return (
    <>
      <PageHead eyebrow="Staff and student management" title="Accounts" sub="Check identity against campus records before you approve a registration." />
      <ErrorNote>{action.error}</ErrorNote>
      <div className="space-y-4">
        <Card title={`Waiting for approval (${users.total})`}>
          <label className="mb-3 block max-w-sm"><span className="sr-only">Search pending accounts</span><input className="field" placeholder="Search name or login ID" value={accountQuery} onChange={(event) => { setAccountQuery(event.target.value); setAccountPage(1); }} /></label>
          {!pending.length ? <Empty>No pending registrations.</Empty> : <Table head={['Applicant', 'Role', 'Contact', 'Faculty year', 'Decision']}>{pending.map((u) => <tr key={u.id}><td><Person name={u.name} sub={u.loginId} /></td><td><Tag>{u.role}</Tag><br /><span className="text-xs text-muted">{u.department} {u.designation}</span></td><td>{u.email}<br />{u.phone}</td><td>{u.role === 'FACULTY' ? <select className="field min-w-32" aria-label={`Assign year to ${u.name}`} value={u.assignedYear ?? ''} disabled={action.busy} onChange={(event) => update(u.id, { assignedYear: event.target.value ? Number(event.target.value) : null })}><option value="">Choose year</option>{([1, 2, 3, 4] as StudyYear[]).map((value) => <option key={value} value={value}>{YEAR_LABEL[value]} year</option>)}</select> : '—'}</td><td><div className="flex flex-wrap gap-2"><Button variant="success" disabled={action.busy || (u.role === 'FACULTY' && !u.assignedYear)} onClick={() => { if (window.confirm(`Approve ${u.name}'s registration?`)) update(u.id, { approve: true }); }}>Approve</Button><Button variant="secondary" disabled={action.busy} onClick={() => { if (window.confirm(`Reject ${u.name}'s registration?`)) update(u.id, { approve: false }); }}>Reject</Button></div></td></tr>)}</Table>}
          {users.pages > 1 && <div className="mt-3 flex items-center justify-between gap-3"><span className="text-sm text-muted">Page {users.page} of {users.pages} · 25 per page</span><div className="flex gap-2"><Button variant="secondary" disabled={accountPage <= 1} onClick={() => setAccountPage((value) => value - 1)}>Previous</Button><Button variant="secondary" disabled={accountPage >= users.pages} onClick={() => setAccountPage((value) => value + 1)}>Next</Button></div></div>}
        </Card>
        <Card title="Proctor assignment"><p className="text-sm text-muted">Year-wise student assignment is managed from the Proctors page. Only active students and faculty are eligible.</p></Card>
        <Card title={`Security accounts (${securityUsers?.total ?? '…'})`}>
          <p className="mb-3 text-sm text-muted">Enable or disable gate access. Disabling also invalidates existing sessions and records an audit event.</p>
          {securityError && <ErrorNote>{securityError}</ErrorNote>}
          {!securityUsers ? <Loading error={securityError} /> : !securityUsers.items.length ? <Empty>No security accounts.</Empty> : <Table head={['Security officer', 'Account status', 'Action']}>
            {securityUsers.items.map((account) => <tr key={account.id}>
              <td><Person name={account.name} sub={account.loginId} /></td>
              <td><Tag tone={account.status === 'ACTIVE' ? 'green' : 'amber'}>{account.status}</Tag></td>
              <td><Button
                variant={account.status === 'ACTIVE' ? 'danger' : 'success'}
                disabled={action.busy || (account.status !== 'ACTIVE' && account.status !== 'DISABLED')}
                onClick={() => update(account.id, { enabled: account.status !== 'ACTIVE' })}
              >{account.status === 'ACTIVE' ? 'Disable account' : account.status === 'DISABLED' ? 'Enable account' : 'Unavailable'}</Button></td>
            </tr>)}
          </Table>}
        </Card>
        <Card title="Create a security or guardian account">
          {newRole === 'GUARDIAN' && <p className="mb-3 text-sm text-muted">Guardian access stays locked until the guardian enters a one-time invite code generated by the linked student. Add an email or phone for location escalation messages.</p>}
          <form onSubmit={create} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Account type"><select className="field" value={newRole} onChange={(e) => setNewRole(e.target.value === 'GUARDIAN' ? 'GUARDIAN' : 'SECURITY')}><option value="SECURITY">Security staff</option><option value="GUARDIAN">Guardian</option></select></Field>
            <Field label="Full name"><input name="name" className="field" required minLength={2} /></Field>
            <Field label="Login ID"><input name="loginId" className="field" required minLength={4} /></Field>
            <Field label="Temporary password"><input name="password" type="password" className="field" required minLength={10} autoComplete="new-password" /></Field>
            {newRole === 'GUARDIAN' && <>
              <Field label="Guardian email (optional)"><input name="email" type="email" className="field" autoComplete="email" /></Field>
              <Field label="Guardian phone (optional)"><input name="phone" type="tel" className="field" autoComplete="tel" /></Field>
              <Field label="Search linked student"><input className="field" placeholder="Name, USN or department" value={studentQuery} onChange={(event) => { setStudentQuery(event.target.value); setStudentPage(1); setWardId(''); }} /></Field>
              <Field label="Linked student"><select name="wardId" className="field" required value={wardId} onChange={(event) => setWardId(event.target.value)}><option value="">Choose a student</option>{students.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.loginId})</option>)}</select></Field>
              {studentSearch.error && <ErrorNote>{studentSearch.error}</ErrorNote>}
              {studentSearch.data && studentSearch.data.pages > 1 && <div className="flex items-center gap-2 text-sm text-muted"><Button type="button" variant="secondary" disabled={studentPage <= 1} onClick={() => setStudentPage((value) => value - 1)}>Previous</Button><span>Page {studentSearch.data.page} of {studentSearch.data.pages} · 25 per page</span><Button type="button" variant="secondary" disabled={studentPage >= studentSearch.data.pages} onClick={() => setStudentPage((value) => value + 1)}>Next</Button></div>}
            </>}
            <Button type="submit" disabled={action.busy} className="sm:col-span-2 lg:col-span-3">Create account</Button>
          </form>
          {created && <div className="mt-3"><Toast>{created}</Toast></div>}
        </Card>
      </div>
    </>
  );
}

type ProctorData = {
  faculty: (PublicUser & { studentCount: number })[];
  facultyAssignmentsConfirmed: boolean;
  years: { year: StudyYear; studentCount: number; unassignedCount: number; extraFacultyNeeded: number }[];
  passedOutCount: number;
  audit: AuditEntry[];
};
type ProctorRoster = { items: (PublicUser & { proctorName?: string })[]; total: number; page: number; pageSize: number; pages: number };
type AutoPlan = { assignments: { studentId: string; facultyId: string; studentName: string; department?: string; facultyName: string }[]; unassignedStudentIds: string[] };
type PromotionPreview = { counts: Record<string, number>; passedOutCount: number; facultyAssignmentsConfirmed: boolean };
type AssignmentFilter = 'ALL' | 'UNASSIGNED' | 'ASSIGNED';
const YEAR_LABEL: Record<StudyYear, string> = { 1: '1st', 2: '2nd', 3: '3rd', 4: '4th' };

export function Proctors() {
  const { data, error, reload } = useData<ProctorData>('/api/proctors');
  const [year, setYear] = useState<StudyYear>(1);
  const [query, setQuery] = useState('');
  const [department, setDepartment] = useState('ALL');
  const [section, setSection] = useState('ALL');
  const [facultyId, setFacultyId] = useState('ALL');
  const [filter, setFilter] = useState<AssignmentFilter>('ALL');
  const [page, setPage] = useState(1);
  const [passedPage, setPassedPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkFaculty, setBulkFaculty] = useState('');
  const [preview, setPreview] = useState<AutoPlan>();
  const [promotion, setPromotion] = useState<PromotionPreview>();
  const [historyStudentId, setHistoryStudentId] = useState('');
  const action = useAction();
  const rosterUrl = `/api/proctors/roster?year=${year}&department=${encodeURIComponent(department)}&section=${section}&facultyId=${encodeURIComponent(facultyId)}&assignment=${filter}&q=${encodeURIComponent(query)}&page=${page}`;
  const { data: roster, error: rosterError } = useData<ProctorRoster>(rosterUrl);
  const passedUrl = `/api/proctors/roster?assignment=PASSED_OUT&q=${encodeURIComponent(query)}&page=${passedPage}`;
  const { data: passedOut } = useData<ProctorRoster>(passedUrl);
  if (!data) return <Loading error={error} />;
  const yearInfo = data.years.find((item) => item.year === year)!;
  const allFaculty = data.faculty.filter((member) => member.assignedYear === year);
  const faculty = allFaculty.filter((member) => member.status === 'ACTIVE');
  const list = roster?.items ?? [];
  const passedOutRows = passedOut?.items ?? [];
  const updateOne = (studentId: string, facultyId: string) => action.run(async () => {
    await api(`/api/users/${studentId}`, { proctorId: facultyId });
    reload();
  });
  const exportRoster = () => action.run(async () => {
    const exported = await api<ProctorRoster>(`${rosterUrl}&export=1`);
    downloadCsv(`proctors-year-${year}.csv`, [
      ['Year', 'Student', 'Login ID', 'Department', 'Section', 'Faculty proctor'],
      ...exported.items.map((student) => [year, student.name, student.loginId, student.department ?? '', student.section ?? '', student.proctorName ?? 'Unassigned']),
    ]);
  });
  const assignSelected = () => action.run(async () => {
    if (!selected.length) return;
    await api('/api/proctors/assignments', {
      assignments: selected.map((studentId) => ({ studentId, facultyId: bulkFaculty === 'REMOVE' ? null : bulkFaculty })),
    });
    setSelected([]);
    reload();
  });
  const autoAssign = () => action.run(async () => {
    setPreview(await api<AutoPlan>('/api/proctors/auto-preview', {}));
  });
  const confirmAutoAssign = () => action.run(async () => {
    if (!preview?.assignments.length) return;
    await api('/api/proctors/assignments', { assignments: preview.assignments });
    setPreview(undefined);
    reload();
  });
  const setFacultyYear = (facultyId: string, value: string) => action.run(async () => {
    await api(`/api/users/${facultyId}`, { assignedYear: value ? Number(value) : null });
    reload();
  });
  const setFacultySection = (facultyId: string, value: string) => action.run(async () => {
    await api(`/api/users/${facultyId}`, { facultySection: value });
    reload();
  });
  const confirmFaculty = () => action.run(async () => {
    if (!window.confirm('Confirm the faculty year assignments? Student assignments will then be available.')) return;
    await api('/api/proctors/confirm-faculty', {});
    reload();
  });
  const openPromotion = () => action.run(async () => {
    setPromotion(await api<PromotionPreview>('/api/academic-year/promote-preview', {}));
  });
  const confirmPromotion = () => action.run(async () => {
    if (!promotion) return;
    await api('/api/academic-year/promote', { counts: promotion.counts, confirm: true });
    setPromotion(undefined);
    setSelected([]);
    reload();
  });
  const toggleStudent = (studentId: string) => setSelected((current) => current.includes(studentId)
    ? current.filter((id) => id !== studentId) : [...current, studentId]);
  const allVisibleSelected = list.length > 0 && list.every((student) => selected.includes(student.id));
  const toggleVisible = () => setSelected((current) => allVisibleSelected
    ? current.filter((id) => !list.some((student) => student.id === id))
    : [...new Set([...current, ...list.map((student) => student.id)])]);
  return (
    <>
      <PageHead eyebrow="Year-wise faculty management" title="Proctors" sub="Each faculty member can be assigned to one year and supervise up to 20 students.">
        <Button variant="secondary" disabled={action.busy} onClick={exportRoster}><MdDownload aria-hidden /> Export CSV</Button>
        <Button variant="secondary" disabled={action.busy} onClick={openPromotion}>Promote academic year</Button>
      </PageHead>
      <ErrorNote>{action.error}</ErrorNote>
      <ErrorNote>{rosterError}</ErrorNote>
      {!data.facultyAssignmentsConfirmed && <div className="mb-4 space-y-3">
        <Toast tone="warning">Faculty year assignments need admin confirmation. Review each faculty member below, then confirm before assigning students.</Toast>
        <Button disabled={action.busy} onClick={confirmFaculty}>Confirm faculty year assignments</Button>
      </div>}
      <div className="mb-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
        {data.years.map((item) => <button key={item.year} type="button" onClick={() => { setYear(item.year); setPage(1); setSelected([]); setBulkFaculty(''); }} aria-pressed={year === item.year} className={`rounded-lg border border-line bg-surface-card p-4 text-left shadow-card ${year === item.year ? 'outline-2 outline-brand' : ''}`}>
          <span className="text-sm font-semibold">{YEAR_LABEL[item.year]} year</span>
          <span className="mt-1 block text-2xl font-bold tabular-nums">{item.unassignedCount} <span className="text-sm font-medium text-muted">unassigned</span></span>
          <span className="mt-1 block text-xs text-muted">{item.extraFacultyNeeded} extra faculty needed · {item.studentCount} students</span>
        </button>)}
      </div>
      <div role="tablist" aria-label="Student year" className="mb-4 flex flex-wrap gap-2">
        {([1, 2, 3, 4] as StudyYear[]).map((item) => <button key={item} type="button" role="tab" aria-selected={year === item} onClick={() => { setYear(item); setPage(1); setSelected([]); setBulkFaculty(''); }} className={`min-h-11 rounded-full border px-5 text-sm font-semibold ${year === item ? 'border-brand bg-brand text-white' : 'border-border-medium bg-surface-card text-secondary hover:bg-tint'}`}>{YEAR_LABEL[item]} year</button>)}
      </div>
      <Card className="mb-4" title={`${YEAR_LABEL[year]} year faculty`} action={<Tag>{faculty.length} faculty</Tag>}>
        {!allFaculty.length ? <Empty>No faculty member is assigned to this year.</Empty> : <Table head={['Faculty', 'Department', 'Year', 'Section / assignment', 'Students', 'Account']}>{allFaculty.map((member) => <tr key={member.id}>
          <td><Person name={member.name} sub={member.loginId} /></td><td>{member.department ?? '—'}</td>
          <td><select className="field max-w-40" aria-label={`Year assigned to ${member.name}`} value={member.assignedYear ?? ''} onChange={(event) => setFacultyYear(member.id, event.target.value)}>
            <option value="">Unassigned</option>{([1, 2, 3, 4] as StudyYear[]).map((value) => <option key={value} value={value}>{YEAR_LABEL[value]} year</option>)}
          </select></td><td><select className="field min-w-36" aria-label={`Section assigned to ${member.name}`} value={member.reserveFaculty ? 'RESERVE' : member.section ?? ''} onChange={(event) => setFacultySection(member.id, event.target.value)}>
            <option value="">Select section</option>{['A', 'B', 'C', 'D'].map((value) => <option key={value}>{value}</option>)}<option value="RESERVE">Reserve</option>
          </select></td><td className="font-semibold tabular-nums">{member.studentCount}/20 <Tag tone={facultyCapacity(member.studentCount).tone}>{facultyCapacity(member.studentCount).label}</Tag></td><td><Tag tone={member.status === 'ACTIVE' ? 'green' : 'amber'}>{member.status}</Tag></td>
        </tr>)}</Table>}
        <details className="mt-3">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-brand-hover">Manage faculty year assignments</summary>
          <Table head={['Faculty', 'Department', 'Year', 'Section / assignment', 'Students', 'Account']}>{data.faculty.map((member) => <tr key={member.id}>
            <td><Person name={member.name} sub={member.loginId} /></td><td>{member.department ?? '—'}</td>
            <td><select className="field max-w-40" aria-label={`Year assigned to ${member.name}`} value={member.assignedYear ?? ''} onChange={(event) => setFacultyYear(member.id, event.target.value)}>
              <option value="">Unassigned</option>{([1, 2, 3, 4] as StudyYear[]).map((value) => <option key={value} value={value}>{YEAR_LABEL[value]} year</option>)}
            </select></td><td><select className="field min-w-36" aria-label={`Section assigned to ${member.name}`} value={member.reserveFaculty ? 'RESERVE' : member.section ?? ''} onChange={(event) => setFacultySection(member.id, event.target.value)}>
              <option value="">Select section</option>{['A', 'B', 'C', 'D'].map((value) => <option key={value}>{value}</option>)}<option value="RESERVE">Reserve</option>
            </select></td><td>{member.studentCount}/20 <Tag tone={facultyCapacity(member.studentCount).tone}>{facultyCapacity(member.studentCount).label}</Tag></td><td>{member.status}</td>
          </tr>)}</Table>
        </details>
      </Card>
      <Card className="mb-4" title={`${YEAR_LABEL[year]} year students`} action={<Button variant="secondary" disabled={action.busy || !data.facultyAssignmentsConfirmed} onClick={autoAssign}><MdAutorenew aria-hidden /> Auto-assign</Button>}>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <label className="relative w-full sm:w-64"><span className="sr-only">Search students or proctors</span><MdSearch className="absolute left-3 top-3 text-muted" aria-hidden /><input className="field pl-9" placeholder="Search name, ID, department" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); setPassedPage(1); setSelected([]); }} /></label>
          <label className="sr-only" htmlFor="proctor-department">Filter by department</label><select id="proctor-department" className="field sm:w-56" value={department} onChange={(event) => { setDepartment(event.target.value); setPage(1); setSelected([]); }}><option value="ALL">All departments</option>{DEPARTMENTS.map((item) => <option key={item}>{item}</option>)}</select>
          <label className="sr-only" htmlFor="proctor-section">Filter by section</label><select id="proctor-section" className="field sm:w-40" value={section} onChange={(event) => { setSection(event.target.value); setPage(1); setSelected([]); }}><option value="ALL">All sections</option>{['A', 'B', 'C', 'D'].map((value) => <option key={value}>{value}</option>)}</select>
          <label className="sr-only" htmlFor="proctor-faculty">Filter by faculty</label><select id="proctor-faculty" className="field sm:w-56" value={facultyId} onChange={(event) => { setFacultyId(event.target.value); setPage(1); setSelected([]); }}><option value="ALL">All faculty</option>{faculty.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}</select>
          <Chips<AssignmentFilter> value={filter} onChange={(value) => { setFilter(value); setPage(1); setSelected([]); }} options={[['ALL', 'All'], ['UNASSIGNED', 'Unassigned'], ['ASSIGNED', 'Assigned']]} />
        </div>
        {selected.length > 0 && <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md bg-tint p-3">
          <span className="text-sm font-semibold">{selected.length} selected</span>
          <select className="field max-w-64" aria-label="Bulk assign selected students" value={bulkFaculty} onChange={(event) => setBulkFaculty(event.target.value)}>
            <option value="">Choose faculty</option><option value="REMOVE">Remove assignment</option>{faculty.map((member) => <option key={member.id} value={member.id} disabled={member.studentCount >= 20}>{member.name} ({member.studentCount}/20)</option>)}
          </select>
          <Button disabled={action.busy || !bulkFaculty || !data.facultyAssignmentsConfirmed} onClick={assignSelected}>Apply to selected</Button>
          <Button variant="secondary" onClick={() => setSelected([])}>Clear</Button>
        </div>}
        {!list.length ? <Empty>No students match this year and filter.</Empty> : <Table head={['', 'Student', 'Department / section', 'Proctor (max 20)']}>
          <tr className="bg-tint"><td><input type="checkbox" aria-label="Select all visible students" checked={allVisibleSelected} onChange={toggleVisible} /></td><td colSpan={3} className="text-xs font-semibold">{roster?.total ?? 0} matching · {yearInfo.unassignedCount} unassigned</td></tr>
          {list.map((student) => <tr key={student.id}>
            <td><input type="checkbox" aria-label={`Select ${student.name}`} checked={selected.includes(student.id)} onChange={() => toggleStudent(student.id)} /></td>
            <td><Person name={student.name} sub={student.loginId} /></td><td>{student.department ?? '—'} · Section {student.section ?? '—'}</td>
            <td><select className="field min-w-48" aria-label={`Proctor for ${student.name}`} value={student.proctorId ?? ''} disabled={!data.facultyAssignmentsConfirmed || action.busy} onChange={(event) => updateOne(student.id, event.target.value)}>
              <option value="">Unassigned</option>{faculty.map((member) => <option key={member.id} value={member.id} disabled={member.studentCount >= 20 && student.proctorId !== member.id}>{member.name} ({member.studentCount}/20)</option>)}
            </select></td>
          </tr>)}
        </Table>}
        {roster && roster.pages > 1 && <div className="mt-3 flex items-center justify-between gap-3"><span className="text-sm text-muted">Page {roster.page} of {roster.pages} · 25 per page</span><div className="flex gap-2"><Button variant="secondary" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</Button><Button variant="secondary" disabled={page >= roster.pages} onClick={() => setPage((value) => value + 1)}>Next</Button></div></div>}
      </Card>
      <Card title="Recent proctor and academic-year audit events">
        {!data.audit.length ? <Empty>No proctor management events yet.</Empty> : <Table head={['Time', 'Admin', 'Action', 'Details']}>{data.audit.slice(0, 20).map((entry) => <tr key={entry.seq}><td className="whitespace-nowrap">{dateTime(entry.at)}</td><td>{entry.actor}</td><td><Tag tone="gray">{entry.action.replace(/_/g, ' ')}</Tag></td><td>{entry.detail}</td></tr>)}</Table>}
      </Card>
      <Card className="mt-4" title={`Passed-out students (${data.passedOutCount})`} >
        {!passedOutRows.length ? <Empty>No passed-out students match the current search.</Empty> : <Table head={['Student', 'Department', 'Last year', 'History']}>{passedOutRows.map((student) => <tr key={student.id}>
          <td><Person name={student.name} sub={student.loginId} /></td><td>{student.department ?? '—'}</td><td>4th year</td>
          <td><Button variant="secondary" onClick={() => setHistoryStudentId(student.id)}>View movement history</Button></td>
        </tr>)}</Table>}
        {passedOut && passedOut.pages > 1 && <div className="mt-3 flex items-center justify-between gap-3"><span className="text-sm text-muted">Page {passedOut.page} of {passedOut.pages} · 25 per page</span><div className="flex gap-2"><Button variant="secondary" disabled={passedPage <= 1} onClick={() => setPassedPage((value) => value - 1)}>Previous</Button><Button variant="secondary" disabled={passedPage >= passedOut.pages} onClick={() => setPassedPage((value) => value + 1)}>Next</Button></div></div>}
      </Card>
      {historyStudentId && <PassedOutMovementHistory id={historyStudentId} onClose={() => setHistoryStudentId('')} />}
      {preview && <Dialog title="Auto-assignment preview" onClose={() => setPreview(undefined)} footer={<div className="flex flex-wrap justify-end gap-2"><Button variant="secondary" onClick={() => setPreview(undefined)}>Cancel</Button><Button disabled={!preview.assignments.length || action.busy} onClick={confirmAutoAssign}>Confirm {preview.assignments.length} assignments</Button></div>}>
        <p className="mb-3 text-sm">Students are matched by year, department preference, and available capacity. Nothing changes until confirmed.</p>
        <p className="mb-3 text-sm font-semibold">{preview.assignments.length} students will be assigned · {preview.unassignedStudentIds.length} remain unassigned for lack of capacity.</p>
        <ul className="max-h-72 space-y-2 overflow-auto text-sm">{preview.assignments.slice(0, 80).map((assignment) => {
          return <li key={assignment.studentId} className="flex justify-between gap-3 border-b border-line pb-2"><span>{assignment.studentName} <span className="text-muted">{assignment.department}</span></span><span>{assignment.facultyName}</span></li>;
        })}</ul>
        {preview.assignments.length > 80 && <p className="mt-2 text-xs text-muted">Showing the first 80 proposed assignments.</p>}
      </Dialog>}
      {promotion && <Dialog title="Promote students to the next academic year?" onClose={() => setPromotion(undefined)} footer={<div className="flex flex-wrap justify-end gap-2"><Button variant="secondary" onClick={() => setPromotion(undefined)}>Cancel</Button><Button variant="danger" disabled={action.busy} onClick={confirmPromotion}>Confirm year promotion</Button></div>}>
        <p className="mb-3 text-sm">This advances each active student by one year, marks 4th-year students as passed out, preserves their movement history, clears student proctor assignments, and requires faculty year assignments to be confirmed again.</p>
        <Table head={['Current year', 'Students']}>{([1, 2, 3, 4] as StudyYear[]).map((value) => <tr key={value}><td>{YEAR_LABEL[value]} year → {value === 4 ? 'Passed out' : `${YEAR_LABEL[(value + 1) as StudyYear]} year`}</td><td>{promotion.counts[String(value)] ?? 0}</td></tr>)}</Table>
        <p className="mt-3 text-sm font-semibold">Students marked passed out: {promotion.passedOutCount}</p>
      </Dialog>}
    </>
  );
}

function PassedOutMovementHistory({ id, onClose }: { id: string; onClose(): void }) {
  const { data, error } = useData<{ student: StudentRow; events: MoveEvent[] }>(`/api/students/${id}`);
  return <Dialog title="Passed-out student movement history" onClose={onClose}>
    {!data ? <Loading error={error} /> : <>
      <p className="mb-3 text-sm"><b>{data.student.name}</b> · {data.student.loginId} · {data.student.department} · Passed out</p>
      {!data.events.length ? <Empty>No movement records.</Empty> : <Table head={['Time', 'Event', 'Details', 'Source']}>{data.events.map((event) => <tr key={event.id}>
        <td className="whitespace-nowrap">{dateTime(event.at)}</td><td><Tag tone={event.type === 'ENTRY' ? 'green' : event.type === 'EXIT' ? 'amber' : 'gray'}>{event.type}</Tag></td><td>{event.note}</td><td>{event.gate ?? event.source}</td>
      </tr>)}</Table>}
    </>}
  </Dialog>;
}

export function Audit() {
  const { data, error } = useData<{ intact: boolean; entries: AuditEntry[] }>('/api/audit');
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead eyebrow="Audit logs" title="Tamper-evident event log" sub="Each entry includes the SHA-256 hash of the one before it."><Tag tone={data.intact ? 'green' : 'red'}>{data.intact ? 'Chain verified' : 'Chain broken'}</Tag></PageHead>
      <Card><Table head={['#', 'Time', 'Actor', 'Action', 'Details', 'Hash']}>{data.entries.map((e) => <tr key={e.seq}><td>{e.seq}</td><td className="whitespace-nowrap">{dateTime(e.at)}</td><td>{e.actor}</td><td><Tag tone="gray">{e.action.replace(/_/g, ' ')}</Tag></td><td>{e.detail}</td><td><code className="text-xs" title={e.hash}>{e.hash.slice(0, 10)}…</code></td></tr>)}</Table></Card>
    </>
  );
}

type DemoSummary = {
  counts: { students: number; faculty: number; security: number; admins: number };
  unassignedStudents: number;
  departments: { department: string; students: number }[];
  years: { year: StudyYear; students: number }[];
  sections: { section: string; students: number }[];
  faculty: (PublicUser & { studentCount: number; availableCapacity: number })[];
};

export function DemoDataManagement() {
  const { data, error, reload } = useData<DemoSummary>('/api/demo/summary');
  const action = useAction();
  const generate = () => action.run(async () => {
    await api('/api/demo/generate', {});
    reload();
  });
  const reset = () => {
    if (!window.confirm('Reset and regenerate all demo records, logins, and activity? Only the isolated demo database will be changed; production data is separate.')) return;
    return action.run(async () => {
      await api('/api/demo/reset', {});
      reload();
    });
  };
  const exportFaculty = () => {
    if (!data) return;
    downloadCsv('demo-faculty.csv', [
      ['Faculty ID', 'Name', 'Department', 'Year', 'Section', 'Account status', 'Students', 'Available capacity'],
      ...data.faculty.map((member) => [
        member.loginId, member.name, member.department ?? '', member.assignedYear ?? '',
        member.reserveFaculty ? 'Reserve' : member.section ?? '', member.status,
        `${member.studentCount}/20`, member.availableCapacity,
      ]),
    ]);
  };
  if (!data) return <Loading error={error} />;
  return <>
    <PageHead eyebrow="Demo workspace" title="Demo data management" sub="Generate or reset the isolated fictional dataset and review its allocations.">
      <Button variant="secondary" disabled={action.busy} onClick={generate}><MdAutorenew aria-hidden /> Generate demo data</Button>
      <Button variant="secondary" disabled={action.busy} onClick={reset}><MdUndo aria-hidden /> Reset demo data</Button>
    </PageHead>
    <ErrorNote>{action.error || error}</ErrorNote>
    <Toast tone="warning">Demo data only · Reset replaces the dedicated demo database and regenerates its sample history. Production data is stored separately.</Toast>
    <div className="my-4 grid grid-cols-2 gap-3 xl:grid-cols-5">
      {[
        ['Students', data.counts.students], ['Faculty', data.counts.faculty], ['Security', data.counts.security],
        ['Admins', data.counts.admins], ['Unassigned students', data.unassignedStudents],
      ].map(([label, value]) => <Card key={label} className="p-4"><p className="text-sm font-semibold text-muted">{label}</p><p className="mt-1 text-2xl font-bold tabular-nums">{value}</p></Card>)}
    </div>
    <div className="mb-4 grid gap-4 lg:grid-cols-3">
      <Card title="Students by department"><Table head={['Department', 'Students']}>{data.departments.map((item) => <tr key={item.department}><td>{item.department}</td><td className="font-semibold tabular-nums">{item.students}</td></tr>)}</Table></Card>
      <Card title="Students by academic year"><Table head={['Year', 'Students']}>{data.years.map((item) => <tr key={item.year}><td>{YEAR_LABEL[item.year]} year</td><td className="font-semibold tabular-nums">{item.students}</td></tr>)}</Table></Card>
      <Card title="Students by section"><Table head={['Section', 'Students']}>{data.sections.map((item) => <tr key={item.section}><td>Section {item.section}</td><td className="font-semibold tabular-nums">{item.students}</td></tr>)}</Table></Card>
    </div>
    <Card title="Faculty capacity" action={<div className="flex flex-wrap gap-2"><Button variant="secondary" onClick={exportFaculty}><MdDownload aria-hidden /> Export faculty CSV</Button><Button variant="secondary" onClick={() => go('/app/proctors')}>Manage assignments</Button></div>}>
      {!data.faculty.length ? <Empty>No faculty records.</Empty> : <Table head={['Faculty', 'Department', 'Year / section', 'Account', 'Students', 'Open seats']}>
        {data.faculty.map((member) => <tr key={member.id}>
          <td><Person name={member.name} sub={member.loginId} /></td>
          <td>{member.department ?? '—'}</td>
          <td>{member.assignedYear ? `${YEAR_LABEL[member.assignedYear]} year` : 'Unassigned'} · {member.reserveFaculty ? 'Reserve' : `Section ${member.section ?? '—'}`}</td>
          <td><Tag tone={member.status === 'ACTIVE' ? 'green' : 'amber'}>{member.status}</Tag></td>
          <td className="font-semibold tabular-nums">{member.studentCount}/20 <Tag tone={facultyCapacity(member.studentCount).tone}>{facultyCapacity(member.studentCount).label}</Tag></td>
          <td className="tabular-nums">{member.availableCapacity}</td>
        </tr>)}
      </Table>}
      <p className="mt-3 text-xs text-muted">Department, year, section and student CSV filters are available on <Link to="/app/proctors" className="font-semibold text-brand-hover underline">Proctors</Link>.</p>
    </Card>
  </>;
}

interface LocationCaseView {
  id: string; student: string; loginId: string; reason: LocationReason; startedAt: number; durationMs: number;
  notified: Omit<LocationDelivery, 'recipientId'>[];
}
export function LocationMonitoring() {
  const settingsData = useData<LocationAlertSettings>('/api/location-settings');
  const casesData = useData<LocationCaseView[]>('/api/location-cases');
  const [draft, setDraft] = useState<LocationAlertSettings>();
  const [saved, setSaved] = useState(false);
  const action = useAction();
  const now = useNow(30_000);
  useEffect(() => { if (settingsData.data && !draft) setDraft(structuredClone(settingsData.data)); }, [settingsData.data, draft]);
  if (!draft) return <Loading error={settingsData.error} />;
  const update = (patch: Partial<LocationAlertSettings>) => { setDraft({ ...draft, ...patch }); setSaved(false); };
  const save = (event: FormEvent) => action.run(async () => {
    const next = await api<LocationAlertSettings>('/api/location-settings', draft, 'PUT');
    setDraft(next); setSaved(true);
  }, event);
  return <>
    <PageHead eyebrow="Admin location controls" title="Location monitoring" sub="Configure response timing, notification triggers and retention." />
    <Card title="Escalation and retention">
      <form className="space-y-4" onSubmit={save}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {([
            ['warnAfterMin', 'Student warning after (minutes)', 1, 60],
            ['escalateAfterMin', 'Proctor / guardian escalation after (minutes)', 2, 240],
            ['reminderEveryMin', 'Repeat reminder interval (minutes)', 30, 1440],
            ['retentionDays', 'Location retention (days)', 1, 30],
          ] as const).map(([key, label, min, max]) => <Field key={key} label={label}><input type="number" min={min} max={max} className="field" value={draft[key]} onChange={(event) => update({ [key]: Number(event.target.value) })} /></Field>)}
        </div>
        <fieldset><legend className="mb-2 text-sm font-semibold">Reasons that trigger alerts</legend><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {(Object.keys(LOCATION_REASON_LABEL) as LocationReason[]).map((reason) => <label key={reason} className="flex min-h-11 items-center gap-2 rounded-md border border-line bg-canvas px-3 text-sm"><input type="checkbox" checked={draft.alertReasons.includes(reason)} onChange={(event) => update({ alertReasons: event.target.checked ? [...draft.alertReasons, reason] : draft.alertReasons.filter((item) => item !== reason) })} />{LOCATION_REASON_LABEL[reason]}</label>)}
        </div></fieldset>
        <ErrorNote>{action.error}</ErrorNote>
        <div className="flex flex-wrap items-center gap-3"><Button type="submit" disabled={action.busy}>{action.busy ? 'Saving…' : 'Save location settings'}</Button>{saved && <Toast>Location settings saved and audited.</Toast>}</div>
      </form>
    </Card>
    <Card title={`Location not detected (${casesData.data?.length ?? '…'})`} className="mt-4">
      {casesData.error && <ErrorNote>{casesData.error}</ErrorNote>}
      {!casesData.data ? <Loading error={casesData.error} /> : !casesData.data.length ? <Empty>No unresolved location cases.</Empty> : <Table head={['Student', 'Reason', 'Duration', 'Who was notified', 'Delivery status']}>
        {casesData.data.map((item) => <tr key={item.id}>
          <td><Person name={item.student} sub={item.loginId} /></td>
          <td>{LOCATION_REASON_LABEL[item.reason]}</td>
          <td>{ago(item.startedAt, now)}</td>
          <td>{item.notified.length ? item.notified.map((delivery, index) => <p key={`${delivery.recipientName}-${index}`} className="text-sm">{delivery.recipientName} · {dateTime(delivery.at)}</p>) : 'No notifications yet'}</td>
          <td>{item.notified.length ? item.notified.map((delivery, index) => <p key={`${delivery.channel}-${index}`} className="text-sm">{delivery.channel}: <Tag tone={delivery.status === 'Sent' || delivery.status === 'Delivered' ? 'green' : delivery.status === 'Failed' ? 'red' : 'amber'}>{delivery.status}</Tag></p>) : '—'}</td>
        </tr>)}
      </Table>}
    </Card>
  </>;
}
