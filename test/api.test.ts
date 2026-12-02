process.env.DEMO_MODE = '1';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { DEPARTMENTS, type User } from '../shared/types';
import WebSocket from 'ws';

const testUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campuspulse-test-'));
process.env.UPLOAD_DIR = testUploadDir;
const { createApp } = await import('../server/app');
const { config, DEMO_PASSWORD } = await import('../server/config');
const { gateCode, signJwt } = await import('../server/security');
const { seed } = await import('../server/seed');
const { blankPresence, Store } = await import('../server/store');

const store = new Store(null);
seed(store);
// 12:00 IST, inside gate hours.
let clock = Date.parse('2026-11-28T12:00:00+05:30');
const app = createApp(store, { now: () => clock });
let base = '';
after(() => { app.close(); fs.rmSync(testUploadDir, { recursive: true, force: true }); });

async function call(path: string, token?: string, body?: unknown, method = body ? 'POST' : 'GET') {
  const r = await fetch(base + path, { method, body: body ? JSON.stringify(body) : undefined, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: r.status, body: await r.json() as any };
}
async function upload(fields: Record<string, string>, files: Record<string, { bytes: Uint8Array; type: string; name: string }> = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  for (const [key, file] of Object.entries(files)) {
    const bytes = new ArrayBuffer(file.bytes.byteLength);
    new Uint8Array(bytes).set(file.bytes);
    form.append(key, new Blob([bytes], { type: file.type }), file.name);
  }
  const response = await fetch(base + '/api/auth/register', { method: 'POST', body: form });
  return { status: response.status, body: await response.json() as any };
}
const login = async (loginId: string, role: string) => (await call('/api/auth/login', undefined, { loginId, role, password: DEMO_PASSWORD })).body.token as string;
let student: string, faculty: string, guard: string, admin: string, parent: string;
before(async () => {
  await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  [student, faculty, guard, admin, parent] = await Promise.all([
    login('1BI21CS094', 'STUDENT'), login('FAC001', 'FACULTY'),
    login('SEC01', 'SECURITY'), login('ADMIN01', 'ADMIN'), login('PARENT01', 'GUARDIAN'),
  ]);
});

test('requires a valid token', async () => {
  assert.equal((await call('/api/students')).status, 401);
  assert.equal((await call('/api/students', admin.slice(0, -3) + 'abc')).status, 401);
  const forged = signJwt({ sub: 'stu1', role: 'ADMIN' }, config.secret, 60);
  assert.equal((await call('/api/audit', forged)).status, 401, 'role must match the account');
  assert.equal((await call('/api/students', signJwt({ sub: 'admin', role: 'ADMIN' }, config.secret, -1))).status, 401);
});
test('demo mode provides 1,600 fictional students and all requested demo accounts', async () => {
  const students = store.data.users.filter((u) => u.role === 'STUDENT' && u.status === 'ACTIVE');
  assert.equal(students.length, 1600);
  assert.equal(store.data.fence.graceMeters, 100);
  const faculty = store.data.users.filter((u) => u.role === 'FACULTY');
  assert.equal(faculty.length, 100);
  assert.equal(new Set(faculty.map((u) => u.loginId)).size, 100);
  assert.deepEqual(faculty.map((u) => u.loginId).sort(), Array.from({ length: 100 }, (_, i) => `FAC${String(i + 1).padStart(3, '0')}`));
  for (const department of DEPARTMENTS) {
    assert.equal(faculty.filter((member) => member.department === department).length, 20);
    for (const year of [1, 2, 3, 4]) assert.equal(faculty.filter((member) => member.department === department && member.assignedYear === year).length, 5);
  }
  assert.equal(store.data.users.filter((u) => u.role === 'SECURITY').length, 5);
  assert.equal(store.data.users.filter((u) => u.role === 'ADMIN').length, 1);
  assert.equal(new Set(students.map((u) => u.loginId)).size, 1600);
  assert.deepEqual(new Set(students.map((u) => u.department)), new Set(['Computer Science', 'Electronics and Communication', 'Mechanical Engineering', 'Information Science', 'Civil Engineering']));
  assert.ok(students.every((u) => u.yearOfStudy && u.section && ['A', 'B', 'C', 'D'].includes(u.section)));
  assert.ok(students.every((u) => u.email?.endsWith('@example.edu') && u.phone?.includes('X')));
  for (const zone of ['INSIDE', 'GRACE', 'EXIT_PENDING', 'OUTSIDE', 'LOCATION_LOST'])
    assert.ok(students.some((user) => store.data.presence[user.id]?.zone === zone), `${zone} demo state is represented`);
  const historyDays = new Map<string, Set<string>>();
  for (const event of store.data.events) if (event.note.startsWith('DEMO DATA · Sample history:')) {
    const days = historyDays.get(event.studentId) ?? new Set<string>();
    days.add(new Date(event.at).toDateString());
    historyDays.set(event.studentId, days);
  }
  assert.equal(historyDays.size, 1600);
  assert.ok([...historyDays.values()].every((days) => days.size === 30));
  assert.ok(store.data.events.every((event) => !event.note.includes('Sample history:') || event.note.startsWith('DEMO DATA ·')));
  assert.ok(store.data.passes.some((pass) => pass.status === 'APPROVED'));
  assert.ok(store.data.passes.some((pass) => pass.status === 'REJECTED'));
  assert.ok(store.data.passes.some((pass) => pass.status === 'PENDING'));
  assert.ok(store.data.alerts.some((alert) => alert.kind === 'EMERGENCY' && alert.message.startsWith('Demo')));
  const configResponse = await call('/api/config');
  assert.ok(configResponse.body.demoAccounts.every(([role]: [string, string]) => role !== 'MENTOR'));
  assert.ok(configResponse.body.demoAccountSamples.some(([role, ids]: [string, string]) => role === 'SECURITY' && ids.includes('SEC05')));
  assert.equal((await call('/api/auth/login', undefined, { loginId: 'MEN01', role: 'MENTOR', password: DEMO_PASSWORD })).status, 400);
  assert.equal(configResponse.body.sampleStats.students, 1600);
  assert.equal(configResponse.body.sampleStats.weekly.length, 7);
  assert.equal(configResponse.body.sampleStats.hourly.length, 24);
  assert.equal(configResponse.body.sampleStats.hourly.reduce((total: number, hour: any) => total + hour.entries, 0), configResponse.body.sampleStats.entriesToday);
  assert.equal(configResponse.body.sampleStats.hourly.reduce((total: number, hour: any) => total + hour.exits, 0), configResponse.body.sampleStats.exitsToday);
});
test('demo management reports server-side totals and generation is safe to repeat', async () => {
  const summary = await call('/api/demo/summary', admin);
  assert.deepEqual(summary.body.counts, { students: 1600, faculty: 100, security: 5, admins: 1 });
  assert.equal(summary.body.unassignedStudents, 0);
  assert.deepEqual(summary.body.departments.map((item: any) => item.students), [320, 320, 320, 320, 320]);
  assert.deepEqual(summary.body.years.map((item: any) => item.students), [400, 400, 400, 400]);
  assert.deepEqual(summary.body.sections.map((item: any) => item.students), [400, 400, 400, 400]);
  assert.ok(summary.body.faculty.every((item: any) => item.studentCount <= 20 && item.availableCapacity >= 0));
  assert.equal((await call('/api/demo/summary', faculty)).status, 403);
  assert.equal((await call('/api/demo/summary')).status, 401);

  const source = store.data.users.find((user) => user.id === 'stu1')!;
  const previousFaculty = source.proctorId;
  const previousReview = source.proctorAssignmentReviewed;
  const previousEvents = store.data.events.length;
  source.proctorId = 'fac2';
  source.proctorAssignmentReviewed = true;
  const generated = await call('/api/demo/generate', admin, {});
  assert.equal(generated.status, 200);
  assert.equal(source.proctorId, 'fac2', 'generation must preserve a manual faculty reassignment');
  assert.equal(store.data.events.length, previousEvents, 'generation must not duplicate movement history');
  source.proctorId = previousFaculty;
  source.proctorAssignmentReviewed = previousReview;

  const marker = store.data.demoData;
  store.data.demoData = false;
  const refused = await call('/api/demo/reset', admin, {});
  assert.equal(refused.status, 409);
  assert.equal(store.data.users.filter((user) => user.role === 'STUDENT').length, 1600);
  store.data.demoData = marker;
});
test('wrong password and wrong role fail the same way', async () => {
  const a = await call('/api/auth/login', undefined, { loginId: 'FAC001', role: 'FACULTY', password: 'nope' });
  const b = await call('/api/auth/login', undefined, { loginId: 'FAC001', role: 'ADMIN', password: DEMO_PASSWORD });
  assert.deepEqual([a.status, b.status, a.body.error], [401, 401, b.body.error]);
});
test('never returns password hashes', async () => {
  for (const url of ['/api/users', '/api/students']) assert.doesNotMatch(JSON.stringify((await call(url, admin)).body), /passwordHash/);
  const accountPage = await call('/api/users?status=ACTIVE&role=STUDENT&page=1', admin);
  assert.equal(accountPage.body.total, 1600);
  assert.equal(accountPage.body.items.length, 25);
  assert.doesNotMatch(JSON.stringify(accountPage.body), /authVersion/);
});
test('enforces roles', async () => {
  for (const [url, token] of [['/api/students', student], ['/api/students', parent], ['/api/audit', guard], ['/api/users', faculty], ['/api/proctors', faculty], ['/api/lanes', faculty], ['/api/guardian', student]])
    assert.equal((await call(url, token)).status, 403, url);
  assert.equal((await call('/api/proctors/assignments', faculty, { assignments: [] })).status, 403);
  assert.equal((await call('/api/fence', guard, { ...store.data.fence, baseVersion: 1 }, 'PUT')).status, 403);
});
test('faculty only see their own students', async () => {
  const mine = (await call('/api/students', faculty)).body.items;
  assert.ok(mine.length && mine.every((s: any) => s.proctorId === 'fac1'));
  assert.equal(mine.length, 20);
  assert.equal((await call('/api/students/stu21', faculty)).status, 404);
  assert.ok((await call('/api/alerts', faculty)).body.every((a: any) => mine.some((s: any) => s.id === a.studentId)));
  const other = store.data.alerts.find((a) => a.studentId === 'stu21')!;
  assert.equal((await call(`/api/alerts/${other.id}/ack`, faculty, {})).status, 404);
});
test('staff search is scoped and paginated server-side; admin filters by cohort and proctor', async () => {
  const generalPage = await call('/api/students?zone=ALL&page=3', admin);
  assert.equal(generalPage.body.total, 1600);
  assert.equal(generalPage.body.items.length, 25);
  const generalExport = await call('/api/students?zone=ALL&export=1', admin);
  assert.equal(generalExport.body.items.length, 1600);
  const staffPage = await call('/api/students/search?zone=ALL&page=3', guard);
  assert.equal(staffPage.body.total, 1600);
  assert.equal(staffPage.body.items.length, 25);
  assert.equal(staffPage.body.pageSize, 25);
  const facultyPage = await call('/api/students/search?zone=ALL&page=1', faculty);
  assert.equal(facultyPage.body.total, 20);
  assert.ok(facultyPage.body.items.every((item: any) => item.proctorId === 'fac1'));
  assert.equal((await call('/api/students/search?q=No%20Such%20Student', faculty)).body.total, 0);
  const filtered = await call('/api/proctors/roster?year=1&department=Computer%20Science&section=A&facultyId=fac1&page=1', admin);
  assert.equal(filtered.body.total, 20);
  assert.ok(filtered.body.items.every((item: any) => item.yearOfStudy === 1 && item.department === 'Computer Science' && item.section === 'A' && item.proctorId === 'fac1'));
  assert.equal((await call('/api/proctors/roster?year=1&department=Computer%20Science&section=A&assignment=ASSIGNED&page=1', faculty)).status, 403);
  assert.equal((await call('/api/proctors/roster?year=1&section=ALL&page=1', admin)).body.total, 400);
  const exported = await call('/api/proctors/roster?year=1&department=Computer%20Science&export=1', admin);
  assert.equal(exported.body.total, 80);
  assert.equal(exported.body.items.length, 80);
});
test('all five demo security accounts can access gate verification', async () => {
  for (let index = 1; index <= 5; index++) {
    const token = await login(`SEC${String(index).padStart(2, '0')}`, 'SECURITY');
    const target = store.data.users.find((user) => user.id === `stu${20 + index}`)!;
    const response = await call('/api/gate/scan', token, { usn: target.loginId, code: gateCode(target.id, config.secret, clock), laneId: 'L1' });
    assert.equal(response.status, 200);
    assert.equal(response.body.approved, true);
  }
});
test('security accounts can be disabled, re-enabled and see only their own activity', async () => {
  const security = store.data.users.find((user) => user.loginId === 'SEC05')!;
  const otherSecurity = store.data.users.find((user) => user.loginId === 'SEC04')!;
  const oldToken = await login(security.loginId, 'SECURITY');
  store.log(security.name, 'SCAN_TEST', 'Own account activity');
  store.log(otherSecurity.name, 'SCAN_TEST', 'Other account activity');
  const ownActivity = await call('/api/security/activity', oldToken);
  assert.equal(ownActivity.status, 200);
  assert.ok(ownActivity.body.some((entry: any) => entry.detail === 'Own account activity'));
  assert.ok(!ownActivity.body.some((entry: any) => entry.detail === 'Other account activity'));
  assert.equal((await call(`/api/users/${security.id}`, admin, { enabled: false })).status, 200);
  assert.equal((await call('/api/security/activity', oldToken)).status, 401);
  assert.equal((await call('/api/auth/login', undefined, { loginId: security.loginId, role: 'SECURITY', password: DEMO_PASSWORD })).status, 403);
  assert.equal((await call(`/api/users/${security.id}`, admin, { enabled: true })).status, 200);
  const freshToken = await login(security.loginId, 'SECURITY');
  assert.equal((await call('/api/security/activity', freshToken)).status, 200);
  assert.equal((await call('/api/security/activity', oldToken)).status, 401);
  assert.ok(store.data.audit.some((entry) => entry.action === 'SECURITY_ACCOUNT_DISABLED' && entry.detail === security.loginId));
  assert.ok(store.data.audit.some((entry) => entry.action === 'SECURITY_ACCOUNT_ENABLED' && entry.detail === security.loginId));
});
test('students can update only their own contact profile and receive attendance and pass history', async () => {
  const own = store.data.users.find((user) => user.id === 'stu1')!;
  const originalEmail = own.email;
  const originalPhone = own.phone;
  const other = store.data.users.find((user) => user.id === 'stu2')!;
  const otherEmail = other.email;
  const pass = store.data.passes.find((item) => item.studentId === own.id)!;
  try {
    const updated = await call('/api/student/profile', student, { email: 'updated@example.edu', phone: '' }, 'PUT');
    assert.equal(updated.status, 200);
    assert.equal(own.email, 'updated@example.edu');
    assert.equal(own.phone, undefined);
    assert.equal(other.email, otherEmail);
    assert.equal((await call('/api/student/profile', faculty, { email: 'wrong@example.edu' }, 'PUT')).status, 403);
    const status = await call('/api/student/status', student);
    assert.equal(status.status, 200);
    assert.equal(status.body.attendanceSummary.periodDays, 30);
    assert.ok(status.body.attendanceSummary.daysPresent >= 0 && status.body.attendanceSummary.daysPresent <= 30);
    const details = await call(`/api/students/${own.id}`, admin);
    assert.ok(details.body.passes.some((item: any) => item.id === pass.id));
  } finally {
    own.email = originalEmail;
    own.phone = originalPhone;
  }
});
test('approval assigns matching proctors first, then reserves, and serializes capacity', async () => {
  const source = store.data.users.find((user) => user.id === 'stu20')!;
  const originalProctorId = source.proctorId;
  const originalAlerts = [...store.data.alerts];
  const originalNotifications = [...store.data.notifications];
  const originalEvents = [...store.data.events];
  const passwordHash = store.data.users.find((user) => user.loginId === '1BI21CS094')!.passwordHash;
  const createPending = (id: string, loginId: string, yearOfStudy = 1) => {
    const user: User = { id, role: 'STUDENT', status: 'PENDING', loginId, name: `Approval ${id}`, passwordHash, department: 'Computer Science', yearOfStudy, semester: (yearOfStudy - 1) * 2 + 1, section: 'A', academicStatus: 'ACTIVE' };
    store.data.users.push(user);
    store.data.presence[id] = blankPresence(id);
    return user;
  };
  const testStudents = [
    createPending('approval-regular', 'AUTOREG001'),
    createPending('approval-reserve', 'AUTORES001'),
    ...Array.from({ length: 21 }, (_, index) => createPending(`approval-cap-${index}`, `AUTOCAP${String(index).padStart(3, '0')}`, 2)),
  ];
  const alternate = {
    id: 'faculty-auto-alt', role: 'FACULTY' as const, status: 'ACTIVE' as 'ACTIVE' | 'REJECTED', loginId: 'FACALT001',
    name: 'Temporary Section Faculty', passwordHash, department: 'Computer Science', assignedYear: 1 as const, section: 'A',
  };
  store.data.users.push(alternate);
  source.proctorId = undefined;
  try {
    assert.equal((await call(`/api/users/${testStudents[0].id}`, admin, { approve: true })).status, 200);
    assert.equal(testStudents[0].proctorId, alternate.id, 'select the least-loaded matching section faculty');
    assert.equal((await call('/api/auth/login', undefined, { loginId: testStudents[0].loginId, role: 'STUDENT', password: DEMO_PASSWORD })).status, 200);
    const assigned = testStudents[0].proctorId;
    await call('/api/auth/login', undefined, { loginId: testStudents[0].loginId, role: 'STUDENT', password: DEMO_PASSWORD });
    assert.equal(testStudents[0].proctorId, assigned, 'login must not change a saved assignment');

    source.proctorId = originalProctorId;
    alternate.status = 'REJECTED';
    assert.equal((await call(`/api/users/${testStudents[1].id}`, admin, { approve: true })).status, 200);
    assert.equal(testStudents[1].proctorId, 'fac81', 'a full section proctor falls back to the department/year reserve');

    const responses = await Promise.all(testStudents.slice(2).map((user) => call(`/api/users/${user.id}`, admin, { approve: true })));
    assert.ok(responses.every((response) => response.status === 200));
    const reserveCount = store.data.users.filter((user) => user.role === 'STUDENT' && user.proctorId === 'fac82').length;
    assert.equal(reserveCount, 20);
    assert.equal(testStudents.slice(2).filter((user) => user.proctorId === 'fac82').length, 20);
    const unassigned = testStudents.slice(2).find((user) => !user.proctorId)!;
    assert.ok(unassigned);
    assert.ok(store.data.alerts.some((alert) => alert.studentId === unassigned.id && alert.kind === 'FLAGGED'));
    assert.ok(store.data.notifications.some((notification) => notification.title === 'Student needs a proctor'));
  } finally {
    source.proctorId = originalProctorId;
    store.data.users = store.data.users.filter((user) => !testStudents.some((student) => student.id === user.id) && user.id !== alternate.id);
    for (const student of testStudents) delete store.data.presence[student.id];
    store.data.alerts = originalAlerts;
    store.data.notifications = originalNotifications;
    store.data.events = originalEvents;
  }
});
test('proctor assignments are capped at 20 students', async () => {
  assert.equal(store.data.users.filter((u) => u.proctorId === 'fac1').length, 20);
  assert.equal((await call('/api/users/stu21', admin, { proctorId: 'fac1' })).status, 409);
});
test('proctor management enforces faculty year and bulk capacity without partial writes', async () => {
  const cohorts = store.data.users.filter((u) => u.role === 'STUDENT' && u.status === 'ACTIVE' && u.yearOfStudy === 1);
  assert.equal(cohorts.length, 400);
  assert.equal((await call('/api/users/stu1', admin, { proctorId: 'fac5' })).status, 409);
  assert.equal((await call('/api/users/fac1', admin, { assignedYear: 2 })).status, 409);
  const overCapacity = cohorts.filter((s) => s.proctorId !== 'fac2').slice(0, 11);
  const assignments = overCapacity.map((s) => ({ studentId: s.id, facultyId: 'fac2' }));
  assert.equal((await call('/api/proctors/assignments', admin, { assignments })).status, 409);
  assert.ok(overCapacity.every((s) => store.data.users.find((u) => u.id === s.id)?.proctorId !== 'fac2'));
  assert.equal((await call('/api/users/stu1', admin, { proctorId: '' })).status, 200);
  const plan = (await call('/api/proctors/auto-preview', admin, {})).body;
  const proposed = plan.assignments.find((item: any) => item.studentId === 'stu1');
  assert.ok(proposed && store.data.users.find((u) => u.id === proposed.facultyId)?.assignedYear === 1);
  assert.equal((await call('/api/proctors/assignments', admin, { assignments: [proposed] })).status, 200);
  assert.equal(store.data.users.find((user) => user.id === 'stu1')?.proctorAssignmentReviewed, true);
  assert.ok(store.data.audit.some((entry) => entry.action === 'PROCTOR_ASSIGNED' && entry.detail.includes('1BI21CS094')));
  assert.equal((await call('/api/users/stu1', admin, { proctorId: 'fac1' })).status, 200);
  const summary = (await call('/api/proctors', admin)).body;
  assert.deepEqual(summary.years.map((item: any) => item.studentCount), [400, 400, 400, 400]);
  const roster = await call('/api/proctors/roster?year=1&page=1', admin);
  assert.equal(roster.body.items.length, 25);
  assert.equal(roster.body.total, 400);
  assert.ok(roster.body.items.every((s: any) => summary.faculty.some((f: any) => f.id === s.proctorId && f.assignedYear === s.yearOfStudy)));
});
test('simultaneous bulk assignment requests cannot exceed the 20-student limit', async () => {
  const cohort = store.data.users.filter((u) => u.role === 'STUDENT' && u.status === 'ACTIVE' && u.yearOfStudy === 1);
  const faculty = store.data.users.find((u) => u.id === 'fac7')!;
  const originalYear = faculty.assignedYear;
  const affected = store.data.users.filter((u) => u.role === 'STUDENT' && (u.proctorId === faculty.id || cohort.slice(0, 21).some((student) => student.id === u.id)));
  const sourceAssignments = new Map(affected.map((s) => [s.id, s.proctorId]));
  try {
    for (const student of store.data.users) if (student.role === 'STUDENT' && student.proctorId === faculty.id) student.proctorId = undefined;
    faculty.assignedYear = 1;
    const ids = [...sourceAssignments.keys()];
    const [first, second] = await Promise.all([
      call('/api/proctors/assignments', admin, { assignments: ids.slice(0, 10).map((studentId) => ({ studentId, facultyId: faculty.id })) }),
      call('/api/proctors/assignments', admin, { assignments: ids.slice(10).map((studentId) => ({ studentId, facultyId: faculty.id })) }),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [200, 409], JSON.stringify([first.body, second.body]));
    const assignedCount = store.data.users.filter((u) => u.role === 'STUDENT' && u.proctorId === faculty.id).length;
    assert.ok(assignedCount > 0 && assignedCount <= 20);
  } finally {
    for (const [id, proctorId] of sourceAssignments) store.data.users.find((u) => u.id === id)!.proctorId = proctorId;
    faculty.assignedYear = originalYear;
  }
});
test('staff never receive student coordinates', async () => {
  assert.doesNotMatch(JSON.stringify((await call('/api/guardian', parent)).body), /position|76\.85/);
  const rows = (await call('/api/students', guard)).body.items;
  const rahul = rows.find((s: any) => s.id === 'stu1');
  assert.equal(rahul.presence.position, undefined);
  assert.equal(rows.some((s: any) => 'position' in s.presence), false);
  assert.match(rahul.phone, /^•+ \d{4}$/);
});
test('location consent, failure reasons, escalation, recovery, guardian verification and role privacy', async () => {
  const initialClock = clock, wasDemo = config.demo;
  const source = store.data.users.find((user) => user.id === 'stu1')!;
  const unassigned = store.data.users.find((user) => user.id === 'stu2')!;
  const staleStudent = store.data.users.find((user) => user.id === 'stu3')!;
  const parentUser = store.data.users.find((user) => user.loginId === 'PARENT01')!;
  const snapshots = {
    presence: { ...store.data.presence }, alerts: [...store.data.alerts], events: [...store.data.events],
    cases: [...store.data.locationCases], invites: { ...store.data.guardianInvites }, notifications: [...store.data.notifications],
    audit: [...store.data.audit], settings: structuredClone(store.data.locationSettings),
    sourceProctor: source.proctorId, sourceConsent: source.locationConsentAt, parentWard: parentUser.wardId,
    parentVerified: parentUser.guardianVerified, otherProctor: unassigned.proctorId, otherConsent: unassigned.locationConsentAt,
    staleConsent: staleStudent.locationConsentAt, stalePresence: { ...store.data.presence[staleStudent.id] },
  };
  try {
    config.demo = false;
    source.proctorId = 'fac1'; source.locationConsentAt = clock;
    parentUser.wardId = source.id; parentUser.guardianVerified = false;
    unassigned.proctorId = undefined; unassigned.locationConsentAt = clock;
    store.data.presence[source.id] = { ...store.data.presence[source.id], position: undefined, lastFixAt: null, locationStatus: 'NOT_DETECTED', locationReason: undefined };
    store.data.locationSettings = { warnAfterMin: 2, escalateAfterMin: 10, reminderEveryMin: 30, retentionDays: 7, alertReasons: ['PERMISSION_DENIED', 'GPS_WEAK', 'NO_INTERNET', 'SERVICES_OFF', 'STALE', 'SUSPECTED_FAKE'] };
    const oldAlertIds = new Set(store.data.alerts.map((item) => item.id));

    assert.equal((await call('/api/student/status', student)).status, 200);
    assert.equal((await call('/api/fence', student)).status, 403, 'dashboard APIs require a first verified location');
    assert.equal((await call('/api/passcode', student)).status, 403, 'gate code is blocked without a current fix');
    assert.equal((await call('/api/passes', student)).status, 403, 'pass list is blocked without a current fix');
    assert.equal((await call('/api/gate/scan', guard, { usn: source.loginId, code: gateCode(source.id, config.secret, clock), laneId: 'L1' })).body.approved, false);
    assert.equal((await call('/api/student/location-consent', student, {})).status, 200);
    const invite = await call('/api/student/guardian-invite', student, {});
    assert.equal(invite.status, 200);
    assert.equal((await call('/api/guardian/verify', parent, { code: invite.body.code })).status, 200);
    assert.equal((await call('/api/guardian/verify', parent, { code: invite.body.code })).status, 403, 'invite can only be used once');
    const guardianView = await call('/api/guardian', parent);
    assert.equal(guardianView.status, 200);
    assert.deepEqual(Object.keys(guardianView.body).sort(), ['lastFixAt', 'locationReason', 'locationStatus', 'since', 'student']);
    assert.deepEqual(Object.keys(guardianView.body.student), ['name']);
    assert.doesNotMatch(JSON.stringify(guardianView.body), /position|76\\.85|passes|events/);

    store.data.presence[source.id] = {
      ...store.data.presence[source.id], position: [76.8505, 15.1673], lastFixAt: clock - 10_000,
      accuracyM: 5, zone: 'INSIDE', live: true,
    };
    await call('/api/location/failure', student, { reason: 'PERMISSION_DENIED' });
    assert.equal(store.data.presence[source.id].locationReason, 'PERMISSION_DENIED');
    const oneFailure = store.data.locationCases.find((item) => item.studentId === source.id)!;
    assert.equal(oneFailure.deliveries.length, 0, 'a single failure does not alert');
    await call('/api/location', student, { lng: 76.8505, lat: 15.1673, accuracy: 80 });
    assert.equal(store.data.presence[source.id].locationReason, 'GPS_WEAK');
    await call('/api/location', student, { lng: 76.8505, lat: 16, accuracy: 5 });
    assert.equal(store.data.presence[source.id].locationReason, 'SUSPECTED_FAKE');
    assert.equal(store.data.alerts.filter((item) => !oldAlertIds.has(item.id) && item.studentId === source.id && item.kind === 'LOCATION_LOST').length, 0);

    clock += 120_000;
    app.sweep();
    assert.equal(oneFailure.studentWarnedAt, clock);
    const locationAlert = store.data.alerts.find((item) => !oldAlertIds.has(item.id) && item.studentId === source.id && item.kind === 'LOCATION_LOST')!;
    assert.ok(locationAlert, 'warning creates one location alert');
    const initialDeliveryCount = oneFailure.deliveries.length;
    app.sweep();
    assert.equal(store.data.alerts.filter((item) => !oldAlertIds.has(item.id) && item.studentId === source.id && item.kind === 'LOCATION_LOST').length, 1);
    assert.equal(oneFailure.deliveries.length, initialDeliveryCount, 'same unresolved case does not repeat warnings');
    assert.equal((await call('/api/student/location-notifications', student)).body[0].notified[0].recipientName, source.name);

    clock += 8 * 60_000;
    app.sweep();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.ok(oneFailure.escalatedAt);
    assert.ok(oneFailure.notifiedUserIds.includes('fac1'));
    assert.ok(oneFailure.notifiedUserIds.includes(parentUser.id));
    assert.ok(oneFailure.deliveries.some((item) => item.recipientId === parentUser.id && item.status === 'Not sent'), 'unconfigured email/SMS must not claim delivery');
    assert.equal((await call('/api/students/stu1', admin)).body.student.presence.position, undefined);
    assert.equal((await call('/api/students/stu1', faculty)).body.student.presence.position, undefined);
    assert.equal((await call('/api/location-settings', student)).status, 403);
    assert.equal((await call('/api/location-cases', faculty)).status, 403);

    const adminSettings = await call('/api/location-settings', admin);
    assert.deepEqual([adminSettings.body.warnAfterMin, adminSettings.body.escalateAfterMin], [2, 10]);
    const configured = await call('/api/location-settings', admin, { ...adminSettings.body, warnAfterMin: 1, escalateAfterMin: 4 }, 'PUT');
    assert.deepEqual([configured.body.warnAfterMin, configured.body.escalateAfterMin], [1, 4]);
    assert.ok(store.data.audit.some((entry) => entry.action === 'LOCATION_SETTINGS_UPDATED'));

    const otherCase = await call('/api/location/failure', await login(unassigned.loginId, 'STUDENT'), { reason: 'NO_INTERNET' });
    assert.equal(otherCase.status, 200);
    const unresolved = store.data.locationCases.find((item) => item.studentId === unassigned.id)!;
    assert.equal(unresolved.reason, 'NO_INTERNET');
    clock += 4 * 60_000;
    app.sweep();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.ok(unresolved.notifiedUserIds.includes('admin'), 'unassigned student escalates to admin');
    assert.ok(store.data.audit.some((entry) => entry.action === 'LOCATION_NO_VERIFIED_GUARDIAN' && entry.detail.includes(unassigned.loginId)));
    assert.ok((await call('/api/location-cases', admin)).body.some((item: any) => item.student === unassigned.name && item.reason === 'NO_INTERNET'));

    staleStudent.locationConsentAt = clock;
    store.data.presence[staleStudent.id] = { ...snapshots.stalePresence, live: true, locationStatus: 'DETECTED', lastFixAt: clock - 60_000 };
    app.sweep();
    assert.equal(store.data.presence[staleStudent.id].locationReason, 'STALE', 'closed or silent app is detected from stale fixes');

    const beforeReminder = oneFailure.deliveries.length;
    clock += 30 * 60_000;
    app.sweep();
    await new Promise<void>((resolve) => setImmediate(resolve));
    const afterReminder = oneFailure.deliveries.length;
    assert.ok(afterReminder > beforeReminder, 'reminder is permitted at the configured interval');
    app.sweep();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(oneFailure.deliveries.length, afterReminder, 'repeated sweeps cannot exceed the reminder interval');
    assert.equal(store.data.alerts.filter((item) => !oldAlertIds.has(item.id) && item.studentId === source.id && item.kind === 'LOCATION_LOST').length, 1);

    const restored = await call('/api/location', student, { lng: 76.8505, lat: 15.1673, accuracy: 5 });
    assert.equal(restored.body.accepted, true);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.ok(oneFailure.resolvedAt);
    assert.ok(oneFailure.deliveries.some((item) => item.message.includes('location has been restored')));
    assert.ok(store.data.audit.some((entry) => entry.action === 'LOCATION_RESTORED'));
  } finally {
    config.demo = wasDemo;
    clock = initialClock;
    store.data.presence = snapshots.presence;
    store.data.alerts = snapshots.alerts;
    store.data.events = snapshots.events;
    store.data.locationCases = snapshots.cases;
    store.data.guardianInvites = snapshots.invites;
    store.data.notifications = snapshots.notifications;
    store.data.audit = snapshots.audit;
    store.data.locationSettings = snapshots.settings;
    source.proctorId = snapshots.sourceProctor; source.locationConsentAt = snapshots.sourceConsent;
    parentUser.wardId = snapshots.parentWard; parentUser.guardianVerified = snapshots.parentVerified;
    unassigned.proctorId = snapshots.otherProctor; unassigned.locationConsentAt = snapshots.otherConsent;
    staleStudent.locationConsentAt = snapshots.staleConsent;
  }
});
test('location is judged by the server and simulation is labelled', async () => {
  const sampleHistoryCount = store.data.events.filter((event) => event.note.startsWith('DEMO DATA · Sample history:')).length;
  const r = await call('/api/location', student, { lng: 76.8505, lat: 15.1673, accuracy: 5, simulated: true, zone: 'OUTSIDE' });
  assert.equal(r.body.zone, 'INSIDE');
  assert.equal(store.data.events.filter((event) => event.note.startsWith('DEMO DATA · Sample history:')).length, sampleHistoryCount, 'pruning live events must preserve the demo history');
  assert.equal((await call('/api/location', student, { lng: 'x', lat: 1, accuracy: 1 })).status, 400);
});
test('gate scan: valid code once, then rejected; wrong and expired codes rejected', async () => {
  const code = gateCode('stu1', config.secret, clock);
  const scan = (c: string, laneId = 'L3') => call('/api/gate/scan', guard, { usn: '1BI21CS094', code: c, laneId });
  assert.equal((await scan(code)).body.approved, true);
  assert.equal(store.data.presence.stu1.zone, 'OUTSIDE');
  assert.equal((await scan(code)).body.reason, 'Code was already used');
  assert.equal((await scan(code === '000000' ? '000001' : '000000')).body.approved, false);
  clock += 120_000;
  assert.equal((await scan(code, 'L1')).body.reason, 'Code is wrong or expired');
});
test('exit after gate hours needs an approved pass', async () => {
  clock = Date.parse('2026-11-28T22:00:00+05:30');
  const scan = () => call('/api/gate/scan', guard, { usn: '1BI21CS094', code: gateCode('stu1', config.secret, clock), laneId: 'L3' });
  assert.match((await scan()).body.reason, /pass is required/);
  assert.equal((await call('/api/passes', student, { type: 'LAB', reason: 'Late lab session', from: clock - 1000, to: clock + 3_600_000 })).status, 200);
  const pass = store.data.passes.at(-1)!;
  assert.equal((await call(`/api/passes/${pass.id}`, student, { approve: true })).status, 403);
  assert.equal((await call(`/api/passes/${pass.id}`, faculty, { approve: true })).status, 200);
  clock += 30_000;
  assert.equal((await scan()).body.approved, true);
});
test('locked lanes deny entry', async () => {
  await call('/api/lanes/L1', guard, { action: 'lock' });
  const r = await call('/api/gate/scan', guard, { usn: '1BI21CS094', code: gateCode('stu1', config.secret, clock), laneId: 'L1' });
  assert.equal(r.body.reason, 'Lane is locked');
});
test('registration waits for approval, requires location consent and cannot create privileged roles', async () => {
  const form = { role: 'STUDENT', name: 'Test Person', loginId: '1BI24CS001', password: 'a-long-password', department: 'Computer Science', email: 't@example.edu', phone: '9000000000', semester: 1, yearOfStudy: 1, section: 'A', bloodGroup: 'O+', residency: 'DAY_SCHOLAR', locationConsent: 'true', status: 'ACTIVE' };
  assert.equal((await call('/api/auth/register', undefined, { ...form, role: 'ADMIN' })).status, 400);
  assert.equal((await call('/api/auth/register', undefined, { ...form, section: 'E', loginId: '1BI24CS099' })).status, 400);
  assert.equal((await call('/api/auth/register', undefined, { ...form, locationConsent: 'false', loginId: '1BI24CS098' })).status, 400);
  assert.equal((await call('/api/auth/register', undefined, form)).status, 200);
  const attempt = () => call('/api/auth/login', undefined, { loginId: form.loginId, role: 'STUDENT', password: form.password });
  assert.equal((await attempt()).status, 403);
  const user = store.data.users.find((u) => u.loginId === form.loginId)!;
  await call(`/api/users/${user.id}`, admin, { approve: true });
  assert.equal((await attempt()).status, 200);
});
test('faculty must receive an admin-assigned year before account approval', async () => {
  const form = { role: 'FACULTY', name: 'New Faculty', loginId: 'FACNEW', password: 'a-long-password', department: 'Computer Science', email: 'faculty@example.edu', phone: '9000000003', designation: 'Lecturer' };
  assert.equal((await call('/api/auth/register', undefined, form)).status, 200);
  const user = store.data.users.find((u) => u.loginId === form.loginId)!;
  assert.equal((await call(`/api/users/${user.id}`, admin, { approve: true })).status, 409);
  assert.equal(user.status, 'PENDING');
  assert.equal((await call(`/api/users/${user.id}`, admin, { assignedYear: 2, facultySection: 'RESERVE' })).status, 200);
  assert.equal((await call(`/api/users/${user.id}`, admin, { approve: true })).status, 200);
  assert.equal(user.assignedYear, 2);
});
test('student registration safely stores optional photo and resume uploads', async () => {
  const form = { role: 'STUDENT', name: 'Upload Student', loginId: '1BI24CS002', password: 'another-long-password', department: 'Computer Science', email: 'upload@example.edu', phone: '9000000001', semester: '1', yearOfStudy: '1', section: 'B', bloodGroup: 'A+', residency: 'DAY_SCHOLAR', locationConsent: 'true' };
  const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  const pdf = new TextEncoder().encode('%PDF-1.7\n');
  const result = await upload(form, {
    photo: { bytes: png, type: 'image/png', name: '../../unsafe.png' },
    resume: { bytes: pdf, type: 'application/pdf', name: 'resume.pdf' },
  });
  assert.equal(result.status, 200);
  const user = store.data.users.find((u) => u.loginId === form.loginId)!;
  assert.equal(store.data.studentFiles[user.id].photo?.mimeType, 'image/png');
  assert.equal(store.data.studentFiles[user.id].resume?.mimeType, 'application/pdf');
  assert.doesNotMatch(JSON.stringify(store.data.studentFiles[user.id]), /unsafe/);
  assert.equal((await call(`/api/users/${user.id}`, admin, { approve: true })).status, 200);
  const signedIn = await call('/api/auth/login', undefined, { loginId: form.loginId, role: 'STUDENT', password: form.password });
  assert.equal(signedIn.status, 200);
  const token = signedIn.body.token as string;
  const response = await fetch(base + '/api/student/files/photo', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), png);
  assert.equal((await call('/api/student/files/photo', faculty)).status, 403);
});
test('rejects invalid and oversized student file uploads', async () => {
  const form = { role: 'STUDENT', name: 'Invalid Upload', loginId: '1BI24CS003', password: 'another-long-password', department: 'Computer Science', email: 'invalid@example.edu', phone: '9000000002', semester: '1', yearOfStudy: '1', section: 'A', bloodGroup: 'B+', residency: 'DAY_SCHOLAR', locationConsent: 'true' };
  const invalid = await upload(form, { photo: { bytes: new TextEncoder().encode('not a picture'), type: 'image/png', name: 'x.png' } });
  assert.equal(invalid.status, 400);
  const oversized = await upload({ ...form, loginId: '1BI24CS004' }, {
    photo: { bytes: new Uint8Array(5 * 1024 * 1024 + 1), type: 'image/jpeg', name: 'large.jpg' },
  });
  assert.equal(oversized.status, 400);
});
test('student issues are scoped to assigned staff and support remarks', async () => {
  const report = await call('/api/student/issues', student, { subject: 'Access card problem', message: 'My card does not open the library door.' });
  assert.equal(report.status, 200);
  const issueId = report.body.id;
  assert.ok((await call('/api/issues', faculty)).body.some((item: any) => item.id === issueId));
  assert.equal((await call(`/api/issues/${issueId}/remarks`, faculty, { message: 'We will check the card reader.' })).status, 200);
  const ownIssue = (await call('/api/student/issues', student)).body.find((item: any) => item.id === issueId);
  assert.equal(ownIssue.status, 'REVIEWED');
  assert.equal(ownIssue.remarks[0].message, 'We will check the card reader.');
  assert.equal((await call(`/api/issues/${issueId}/remarks`, student, { message: 'not allowed' })).status, 403);
});
test('emergency creates immediate staff alerts and in-app notification status is explicit', async () => {
  const before = store.data.alerts.length;
  assert.equal((await call('/api/student/emergency', student, { message: 'Need assistance at the library.' })).status, 200);
  const emergency = store.data.alerts.slice(before).find((alert) => alert.kind === 'EMERGENCY');
  assert.ok(emergency);
  assert.equal(emergency.escalationStage, 'SECURITY');
  assert.ok((await call('/api/alerts', faculty)).body.some((alert: any) => alert.id === emergency.id));
  assert.ok((await call('/api/alerts', guard)).body.some((alert: any) => alert.id === emergency.id));
  const notification = (await call('/api/notifications', student)).body.find((item: any) => item.kind === 'EMERGENCY');
  assert.equal(notification.pushStatus, 'NOT_CONFIGURED');
  assert.equal((await call('/api/push/config')).body.configured, false);
  assert.equal((await call('/api/push/subscriptions', student, {})).status, 503);
});
test('only admins create security and guardian accounts', async () => {
  const account = { role: 'SECURITY', name: 'New Guard', loginId: 'SEC09', password: 'a-long-password' };
  assert.equal((await call('/api/accounts', guard, account)).status, 403);
  assert.equal((await call('/api/accounts', admin, { ...account, role: 'ADMIN' })).status, 400);
  assert.equal((await call('/api/accounts', admin, account)).status, 200);
  assert.equal((await call('/api/auth/login', undefined, { loginId: 'SEC09', role: 'SECURITY', password: account.password })).status, 200);
});
test('boundary publishing validates shape and detects stale edits', async () => {
  const { version, publishedAt, publishedBy, ...f } = store.data.fence;
  const bow = [[76.85, 15.166], [76.852, 15.168], [76.852, 15.166], [76.85, 15.168]];
  assert.equal((await call('/api/fence', admin, { ...f, vertices: bow, baseVersion: version }, 'PUT')).status, 400);
  const updated = await call('/api/fence', admin, {
    ...f, graceMeters: 100, studentRecoverySec: 240, staffRecoverySec: 600, baseVersion: version,
  }, 'PUT');
  assert.equal(updated.body.version, version + 1);
  assert.equal(updated.body.studentRecoverySec, 240);
  assert.equal(updated.body.staffRecoverySec, 600);
  assert.equal((await call('/api/fence', admin, { ...f, baseVersion: version }, 'PUT')).status, 409);
});
test('audit chain detects tampering', async () => {
  assert.equal((await call('/api/audit', admin)).body.intact, true);
  store.data.audit[1].detail = 'edited';
  assert.equal((await call('/api/audit', admin)).body.intact, false);
});
test('live socket rejects bad tokens and delivers broadcasts', async () => {
  const url = base.replace('http', 'ws') + '/ws';
  const bad = new WebSocket(url);
  const closed = new Promise((r) => bad.on('close', r));
  bad.on('open', () => bad.send(JSON.stringify({ type: 'auth', token: 'x.y.z' })));
  assert.equal(await closed, 4001);
  const ok = new WebSocket(url);
  const message = new Promise<any>((resolve) => ok.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m.type === 'broadcast') resolve(m); if (m.type === 'ready') call('/api/broadcast', guard, { message: 'Fire drill at noon' }); }));
  ok.on('open', () => ok.send(JSON.stringify({ type: 'auth', token: student })));
  assert.equal((await message).message, 'Fire drill at noon');
  ok.close();
});
test('repeated bad logins are throttled', async () => {
  let status = 0;
  for (let i = 0; i < 10; i++) status = (await call('/api/auth/login', undefined, { loginId: 'FAC002', role: 'FACULTY', password: 'bad' })).status;
  assert.equal(status, 429);
});
test('academic-year promotion preserves history and requires faculty confirmation', async () => {
  const beforeEvents = store.data.events.length;
  const archivedHistoryCount = store.data.events.filter((event) => event.studentId === 'stu1201').length;
  const preview = (await call('/api/academic-year/promote-preview', admin, {})).body;
  assert.equal(preview.passedOutCount, 400);
  const staleCounts = { ...preview.counts, 1: preview.counts['1'] + 1 };
  assert.equal((await call('/api/academic-year/promote', admin, { counts: staleCounts, confirm: true })).status, 409);
  assert.equal(store.data.events.length, beforeEvents);
  const promoted = await call('/api/academic-year/promote', admin, { counts: preview.counts, confirm: true });
  assert.equal(promoted.status, 200);
  assert.equal(promoted.body.passedOut, 400);
  assert.equal(store.data.events.length, beforeEvents);
  assert.equal(store.data.users.filter((u) => u.role === 'STUDENT' && u.academicStatus === 'PASSED_OUT').length, 400);
  assert.equal((await call('/api/students', admin)).body.items.some((s: any) => s.academicStatus === 'PASSED_OUT'), false);
  const archived = await call('/api/students/stu1201', admin);
  assert.equal(archived.status, 200);
  assert.equal(archived.body.student.academicStatus, 'PASSED_OUT');
  assert.equal(archived.body.events.length, archivedHistoryCount);
  assert.equal((await call('/api/proctors/assignments', admin, { assignments: [{ studentId: 'stu1', facultyId: 'fac1' }] })).status, 409);
  assert.equal((await call('/api/proctors/confirm-faculty', admin, {})).body.confirmed, true);
});
test('demo reset rebuilds only the isolated demo store and keeps the demo admin session usable', async () => {
  const isolated = new Store(null);
  seed(isolated);
  const isolatedApp = createApp(isolated);
  try {
    await new Promise<void>((resolve, reject) => {
      isolatedApp.server.once('error', reject);
      isolatedApp.server.listen(0, '127.0.0.1', resolve);
    });
    const address = isolatedApp.server.address() as AddressInfo;
    const url = `http://127.0.0.1:${address.port}`;
    const loginResponse = await fetch(`${url}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginId: 'ADMIN01', role: 'ADMIN', password: DEMO_PASSWORD }),
    });
    const loginBody = await loginResponse.json() as { token: string };
    const resetResponse = await fetch(`${url}/api/demo/reset`, {
      method: 'POST', headers: { Authorization: `Bearer ${loginBody.token}`, 'Content-Type': 'application/json' }, body: '{}',
    });
    assert.equal(resetResponse.status, 200);
    assert.equal(isolated.data.users.filter((user) => user.role === 'STUDENT').length, 1600);
    assert.equal(isolated.data.users.filter((user) => user.role === 'FACULTY').length, 100);
    const stillSignedIn = await fetch(`${url}/api/demo/summary`, { headers: { Authorization: `Bearer ${loginBody.token}` } });
    assert.equal(stillSignedIn.status, 200);
  } finally {
    isolatedApp.close();
  }
});
