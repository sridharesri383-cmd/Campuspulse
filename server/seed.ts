/** Fictional demo data, loosely following the people shown in the designs. */
import { centroid, projector, type XY } from '../shared/geo';
import { DEPARTMENTS, type Alert, type GatePass, type MoveEvent, type User, type Zone } from '../shared/types';
import { config, DEMO_PASSWORD } from './config';
import { hashPassword } from './security';
import { blankPresence, type Store } from './store';

const SECTIONS = ['A', 'B', 'C', 'D'] as const;
const BRANCHES = ['CS', 'EC', 'ME', 'IS', 'CV'] as const;
const FIRST_NAMES = ['Aarav', 'Aditi', 'Anaya', 'Arjun', 'Dev', 'Diya', 'Ishaan', 'Kavya', 'Mira', 'Neel', 'Riya', 'Vihaan'];
const LAST_NAMES = ['Bhat', 'Desai', 'Iyer', 'Joshi', 'Kapoor', 'Menon', 'Nair', 'Rao', 'Shah', 'Shetty'];
const demoId = (...parts: (string | number)[]) => `demo-${parts.join('-')}`;
const dayStamp = (at: number) => new Date(at).toISOString().slice(0, 10);

function requireDemoMode() {
  if (!config.demo) throw new Error('Fictional seed data is available only in demo mode.');
}

function addAccount(store: Store, fields: Omit<User, 'passwordHash' | 'status'> & { status?: User['status'] }, passwordHash: string) {
  store.data.users.push({ status: 'ACTIVE', passwordHash, ...fields });
}

function studentCohort(index: number) {
  const departmentIndex = Math.floor(index / 320);
  const year = (Math.floor((index % 320) / 80) + 1) as 1 | 2 | 3 | 4;
  const sectionIndex = Math.floor((index % 80) / 20);
  const branch = BRANCHES[departmentIndex];
  return {
    department: DEPARTMENTS[departmentIndex],
    year,
    section: SECTIONS[sectionIndex],
    facultyId: `fac${departmentIndex * 16 + (year - 1) * 4 + sectionIndex + 1}`,
    branch,
  };
}

function studentZone(index: number): Zone {
  const position = index % 20;
  if (position < 12) return 'INSIDE';
  if (position < 14) return 'GRACE';
  if (position < 16) return 'EXIT_PENDING';
  if (position < 18) return 'OUTSIDE';
  return 'LOCATION_LOST';
}

function sampleOffset(zone: Zone, index: number): XY {
  if (zone === 'OUTSIDE') return [260 + (index % 5) * 12, 150 - (index % 7) * 15];
  if (zone === 'GRACE') return [100 + (index % 4) * 8, 10 - (index % 5) * 12];
  if (zone === 'EXIT_PENDING') return [160 + (index % 4) * 10, 25 - (index % 5) * 12];
  return [(index % 9 - 4) * 18, (index % 11 - 5) * 20];
}

function sampleName(index: number) {
  return `${FIRST_NAMES[index % FIRST_NAMES.length]} ${LAST_NAMES[Math.floor(index / FIRST_NAMES.length) % LAST_NAMES.length]}`;
}

function sampleLoginId(index: number, branch: string) {
  return index === 0 ? '1BI21CS094' : `1BI26${branch}${String(index + 1).padStart(4, '0')}`;
}

function ensureDemoAccounts(store: Store, passwordHash: string) {
  const d = store.data;
  const upsert = (loginId: string, fields: Omit<User, 'passwordHash' | 'status'>) => {
    const user = d.users.find((candidate) => candidate.loginId === loginId || candidate.id === fields.id);
    if (user) {
      if (user.role !== fields.role) throw new Error(`Demo account ID ${loginId} conflicts with another role.`);
      if (d.users.some((candidate) => candidate !== user && candidate.loginId === loginId))
        throw new Error(`Demo login ID ${loginId} is already in use.`);
      user.loginId = loginId;
      user.passwordHash = passwordHash;
      for (const [key, value] of Object.entries(fields) as [keyof User, User[keyof User]][]) {
        if (key !== 'id' && key !== 'role' && key !== 'loginId' && user[key] === undefined)
          Object.assign(user, { [key]: value });
      }
    } else {
      addAccount(store, fields, passwordHash);
    }
  };
  upsert('ADMIN01', { id: 'admin', role: 'ADMIN', loginId: 'ADMIN01', name: 'Campus Administrator', designation: 'Campus Administrator', email: 'admin01@example.edu', phone: '+91 6XXXX 0001' });
  upsert('PARENT01', { id: 'par1', role: 'GUARDIAN', loginId: 'PARENT01', name: 'Suresh Sharma', wardId: 'stu1', email: 'parent01@example.edu', phone: '+91 5XXXX 0001' });
  for (let index = 1; index <= 5; index++) {
    const loginId = `SEC${String(index).padStart(2, '0')}`;
    upsert(loginId, {
      id: index === 1 ? 'guard' : `sec${index}`, role: 'SECURITY', loginId,
      name: `Security Officer ${String(index).padStart(2, '0')}`, designation: 'Gate Duty Officer',
      email: `${loginId.toLowerCase()}@example.edu`, phone: `+91 7XXXX ${String(index).padStart(4, '0')}`,
    });
  }
  for (let index = 1; index <= 100; index++) {
    const reserve = index > 80;
    const cohortIndex = reserve ? (index - 81) * 4 : index - 1;
    const departmentIndex = reserve ? Math.floor((index - 81) / 4) : Math.floor(cohortIndex / 16);
    const year = reserve ? ((index - 81) % 4) + 1 : (Math.floor((cohortIndex % 16) / 4) + 1);
    const section = reserve ? undefined : SECTIONS[cohortIndex % 4];
    const loginId = `FAC${String(index).padStart(3, '0')}`;
    const legacyLoginId = index < 10 ? `FAC0${index}` : undefined;
    const faculty = d.users.find((user) => user.role === 'FACULTY' && (user.loginId === loginId || user.loginId === legacyLoginId || user.id === `fac${index}`));
    if (faculty) {
      faculty.loginId = loginId;
      faculty.id = `fac${index}`;
      faculty.passwordHash = passwordHash;
      if (faculty.name === undefined) faculty.name = `Faculty Proctor ${String(index).padStart(3, '0')}`;
      if (faculty.department === undefined) faculty.department = DEPARTMENTS[departmentIndex];
      if (faculty.assignedYear === undefined) faculty.assignedYear = year as User['assignedYear'];
      if (faculty.reserveFaculty === undefined) faculty.reserveFaculty = reserve;
      if (faculty.section === undefined && !faculty.reserveFaculty) faculty.section = section;
      if (faculty.email === undefined) faculty.email = `${loginId.toLowerCase()}@example.edu`;
      if (faculty.phone === undefined) faculty.phone = `+91 8XXXX ${String(index).padStart(4, '0')}`;
      if (faculty.designation === undefined) faculty.designation = reserve ? 'Reserve Proctor' : 'Proctor';
      continue;
    }
    addAccount(store, {
      id: `fac${index}`, role: 'FACULTY', loginId, name: `Faculty Proctor ${String(index).padStart(3, '0')}`,
      department: DEPARTMENTS[departmentIndex], assignedYear: year as User['assignedYear'],
      section, reserveFaculty: reserve, designation: reserve ? 'Reserve Proctor' : 'Proctor',
      email: `${loginId.toLowerCase()}@example.edu`, phone: `+91 8XXXX ${String(index).padStart(4, '0')}`,
    }, passwordHash);
  }
}

function initialDemoProctor(store: Store, cohort: ReturnType<typeof studentCohort>) {
  const activeStudents = store.data.users.filter((user) => user.role === 'STUDENT' && user.status === 'ACTIVE' && user.academicStatus !== 'PASSED_OUT');
  const candidates = (reserve: boolean) => store.data.users.filter((faculty) =>
    faculty.role === 'FACULTY' && faculty.status === 'ACTIVE' && faculty.department === cohort.department
    && faculty.assignedYear === cohort.year
    && (reserve ? faculty.reserveFaculty === true : !faculty.reserveFaculty && faculty.section === cohort.section)
    && activeStudents.filter((student) => student.proctorId === faculty.id).length < 20)
    .sort((a, b) => activeStudents.filter((student) => student.proctorId === a.id).length
      - activeStudents.filter((student) => student.proctorId === b.id).length || a.name.localeCompare(b.name))[0];
  return candidates(false)?.id ?? candidates(true)?.id;
}

function addHistory(store: Store, student: User, index: number, zone: Zone, now: number, dayStart: number, min: number, existing: Map<string, Set<string>>) {
  let added = 0;
  const addOnce = (at: number, type: MoveEvent['type'], eventZone: Zone, day: string) => {
    const key = `${student.id}:${day}`;
    const types = existing.get(key) ?? new Set<string>();
    if (types.has(type)) return;
    store.data.events.push(historyEvent(student.id, at, type, eventZone));
    types.add(type);
    existing.set(key, types);
    added++;
  };
  for (let day = 29; day >= 1; day--) {
    const base = dayStart - day * 86_400_000;
    const date = new Date(base).toDateString();
    addOnce(base + (7 * 60 + (index % 90)) * min, 'ENTRY', 'INSIDE', date);
    addOnce(base + (16 * 60 + (index % 90)) * min, 'EXIT', 'OUTSIDE', date);
  }
  const today = new Date(dayStart).toDateString();
  const entryAt = Math.min(now - min, dayStart + (7 * 60 + (index % 90)) * min);
  addOnce(entryAt, 'ENTRY', 'INSIDE', today);
  if (zone === 'OUTSIDE') addOnce(Math.max(entryAt + min, now - 30 * min), 'EXIT', 'OUTSIDE', today);
  return added;
}

/** Creates the complete fictional dataset. Call only for an empty demo store. */
export function seed(store: Store) {
  requireDemoMode();
  if (store.data.users.length) throw new Error('Demo seed expects an empty store. Use extendDemoSample for an existing demo file.');
  const d = store.data;
  d.demoData = true;
  const passwordHash = hashPassword(DEMO_PASSWORD);
  const now = Date.now(), min = 60_000;
  const { toLngLat } = projector(centroid(d.fence.vertices));
  ensureDemoAccounts(store, passwordHash);
  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);

  for (let index = 0; index < 1600; index++) {
    const { department, year, section, facultyId, branch } = studentCohort(index);
    const id = `stu${index + 1}`;
    const loginId = sampleLoginId(index, branch);
    const zone = studentZone(index);
    const ago = 2 + index % 45;
    const residency = index % 2 ? 'HOSTELLER' : 'DAY_SCHOLAR';
    const student: User = {
      id, role: 'STUDENT', status: 'ACTIVE', loginId, name: sampleName(index), passwordHash,
      department, semester: (year - 1) * 2 + (index % 2) + 1, yearOfStudy: year, section,
      academicStatus: 'ACTIVE', proctorId: facultyId, proctorAssignmentReviewed: true, residency,
      hostelBlock: residency === 'HOSTELLER' ? `Block ${String.fromCharCode(65 + index % 4)}` : undefined,
      phone: `+91 9XXXX ${String(index + 1).padStart(4, '0')}`,
      email: `${loginId.toLowerCase()}@example.edu`, bloodGroup: ['A+', 'B+', 'O+', 'AB+'][index % 4],
    };
    d.users.push(student);
    const xy = sampleOffset(zone, index);
    d.presence[id] = { ...blankPresence(id), zone, since: now - ago * min, lastFixAt: now - ago * min, position: toLngLat(xy), accuracyM: 4 + index % 5, locationStatus: zone === 'LOCATION_LOST' ? 'LOST' : 'DETECTED', locationReason: zone === 'LOCATION_LOST' ? 'STALE' : undefined };
    addHistory(store, student, index, zone, now, dayStart.getTime(), min, new Map());
    if (zone !== 'INSIDE' && zone !== 'OUTSIDE')
      d.events.push({ id: demoId('zone', id, dayStamp(now)), studentId: id, at: now - ago * min, type: 'ZONE', source: 'GPS', zone, note: 'DEMO DATA · Zone changed' });
  }
  addDemoActivity(store, now, min);
  d.events.sort((a, b) => a.at - b.at);
  d.alerts.sort((a, b) => a.at - b.at);
  store.log('system', 'DEMO_SEEDED', 'Loaded 1,600 fictional students, 100 faculty, 5 security accounts, and one admin account');
  store.flush();
}

function addDemoActivity(store: Store, now: number, min: number) {
  const d = store.data;
  const alert = (studentId: string, kind: Alert['kind'], severity: Alert['severity'], message: string, ago: number) =>
    d.alerts.push({ id: demoId('alert', studentId, kind), studentId, kind, severity, message, at: now - ago * min,
      escalationStage: kind === 'EXIT_PENDING' ? 'FACULTY' : 'SECURITY' });
  alert('stu5', 'LOCATION_LOST', 'critical', 'No location fix near the south boundary.', 2);
  alert('stu9', 'BREACH', 'critical', 'Confirmed outside campus without an approved pass.', 41);
  alert('stu6', 'EXIT_PENDING', 'warning', '60 m outside. Verifying for 60 s.', 1);
  alert('stu2', 'GRACE_ZONE', 'info', 'In the grace zone near the east edge.', 1);
  alert('stu21', 'GRACE_ZONE', 'info', 'Sample alert for another section.', 1);
  alert('stu11', 'EMERGENCY', 'critical', 'Demo emergency test event near the library.', 12);
  for (let index = 0; index < 1600; index++) {
    const status: GatePass['status'] = index % 3 === 0 ? 'APPROVED' : index % 3 === 1 ? 'REJECTED' : 'PENDING';
    d.passes.push({
      id: demoId('pass', index + 1), studentId: `stu${index + 1}`, type: ['LEAVE', 'LAB', 'OUTING', 'SPORTS'][index % 4] as GatePass['type'],
      reason: ['Medical appointment', 'Late lab session', 'Family visit', 'Sports event'][index % 4],
      from: now - (index % 180 + 30) * min, to: now + (index % 180 + 30) * min, status,
      createdAt: now - (index % 720 + 5) * min, decidedBy: status === 'PENDING' ? undefined : 'Faculty Proctor 001',
    });
  }
  d.notifications.push(
    { id: demoId('notification', 'faculty-alert'), userId: 'fac1', kind: 'ALERT', title: 'DEMO DATA · Student safety alert', message: 'A sample student needs a location check.', at: now - 2 * min, pushStatus: 'NOT_CONFIGURED' },
    { id: demoId('notification', 'security-emergency'), userId: 'guard', kind: 'EMERGENCY', title: 'DEMO DATA · Emergency test', message: 'Sample emergency event for dashboard testing.', at: now - 12 * min, pushStatus: 'NOT_CONFIGURED' },
    { id: demoId('notification', 'student-emergency'), userId: 'stu11', kind: 'EMERGENCY', title: 'DEMO DATA · Test alert recorded', message: 'This is a fictional emergency workflow event.', at: now - 12 * min, pushStatus: 'NOT_CONFIGURED' },
  );
  d.visitors.push({ id: demoId('visitor', 1), name: 'Courier delivery', vehicle: 'KA-34-X-0000', purpose: 'Admin block delivery', inAt: now - 25 * min, loggedBy: 'Security Officer 01' });
}

function historyEvent(studentId: string, at: number, type: MoveEvent['type'], zone: Zone): MoveEvent {
  return {
    id: demoId('movement', studentId, dayStamp(at), type.toLowerCase()), studentId, at, type, source: 'GATE', zone,
    gate: 'Lane 01 · Turnstile A', permitted: true,
    note: type === 'ENTRY' ? 'DEMO DATA · Sample history: entry verified' : 'DEMO DATA · Sample history: exit verified',
  };
}

/** Adds or upgrades the fictional demo roster without replacing unrelated demo activity. */
export function extendDemoSample(store: Store) {
  requireDemoMode();
  const d = store.data;
  const wasDemoData = d.demoData;
  d.demoData = true;
  const isSampleStudent = (u: User) => u.role === 'STUDENT' && /^(?:stu\d+|sample-\d+)$/.test(u.id);
  let students = d.users.filter(isSampleStudent).sort((a, b) => Number(a.id.match(/\d+$/)?.[0] ?? 0) - Number(b.id.match(/\d+$/)?.[0] ?? 0));
  if (students.length > 1600) throw new Error('Demo data contains more than 1,600 sample students. Run "npm run demo:reset".');
  const passwordHash = hashPassword(DEMO_PASSWORD);
  const existingLogins = new Set(d.users.filter((user) => !isSampleStudent(user)).map((user) => user.loginId));
  ensureDemoAccounts(store, passwordHash);
  students = d.users.filter(isSampleStudent).sort((a, b) => Number(a.id.match(/\d+$/)?.[0] ?? 0) - Number(b.id.match(/\d+$/)?.[0] ?? 0));
  let changed = !wasDemoData;
  students.forEach((student, index) => {
    if (student.proctorId || student.proctorAssignmentReviewed) return;
    student.proctorId = initialDemoProctor(store, studentCohort(index));
    student.proctorAssignmentReviewed = true;
    changed = true;
  });
  for (let index = 0; students.length < 1600; index++) {
    const id = `stu${index + 1}`;
    if (d.users.some((user) => user.id === id)) continue;
    const cohort = studentCohort(students.length);
    let loginId = sampleLoginId(students.length, cohort.branch);
    if (existingLogins.has(loginId)) loginId = `DEMO${String(students.length + 1).padStart(4, '0')}`;
    const student: User = {
      id, role: 'STUDENT', status: 'ACTIVE', loginId, name: sampleName(students.length), passwordHash,
      department: cohort.department, yearOfStudy: cohort.year, section: cohort.section, semester: (cohort.year - 1) * 2 + 1,
      academicStatus: 'ACTIVE', proctorId: initialDemoProctor(store, cohort), proctorAssignmentReviewed: true,
      residency: students.length % 2 ? 'HOSTELLER' : 'DAY_SCHOLAR',
      phone: `+91 9XXXX ${String(students.length + 1).padStart(4, '0')}`, email: `${loginId.toLowerCase()}@example.edu`,
    };
    d.users.push(student);
    students.push(student);
    changed = true;
  }

  const now = Date.now(), min = 60_000;
  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  const { toLngLat } = projector(centroid(d.fence.vertices));
  const history = new Map<string, Set<string>>();
  const todayEvents = new Map<string, Set<string>>();
  for (const event of d.events) {
    if (event.note.startsWith('DEMO DATA · Sample history:')) {
      const key = `${event.studentId}:${new Date(event.at).toDateString()}`;
      const types = history.get(key) ?? new Set<string>();
      types.add(event.type);
      history.set(key, types);
    }
    if (new Date(event.at).toDateString() === dayStart.toDateString()) {
      const types = todayEvents.get(event.studentId) ?? new Set<string>();
      types.add(event.type);
      todayEvents.set(event.studentId, types);
    }
  }
  const usedLogins = new Set(d.users.filter((user) => !isSampleStudent(user)).map((user) => user.loginId));
  students.forEach((student, index) => {
    const cohort = studentCohort(index);
    const loginId = sampleLoginId(index, cohort.branch);
    if (usedLogins.has(loginId)) throw new Error(`Demo login ID ${loginId} conflicts with a non-demo account. Run "npm run demo:reset".`);
    usedLogins.add(loginId);
    const zone = studentZone(index);
    const fields: Partial<User> = {
      status: 'ACTIVE', loginId, name: sampleName(index), passwordHash, department: cohort.department,
      yearOfStudy: cohort.year, section: cohort.section, semester: (cohort.year - 1) * 2 + (index % 2) + 1,
      academicStatus: 'ACTIVE',
      residency: index % 2 ? 'HOSTELLER' : 'DAY_SCHOLAR',
      hostelBlock: index % 2 ? `Block ${String.fromCharCode(65 + index % 4)}` : undefined,
      phone: `+91 9XXXX ${String(index + 1).padStart(4, '0')}`, email: `${loginId.toLowerCase()}@example.edu`,
      bloodGroup: ['A+', 'B+', 'O+', 'AB+'][index % 4],
    };
    for (const [key, value] of Object.entries(fields) as [keyof User, User[keyof User]][]) {
      const required = key === 'loginId' || key === 'passwordHash';
      if (required || student[key] === undefined) {
        if (student[key] !== value) changed = true;
        Object.assign(student, { [key]: value });
      }
    }
    if (!student.proctorId && !student.proctorAssignmentReviewed) {
      student.proctorId = initialDemoProctor(store, cohort);
      student.proctorAssignmentReviewed = true;
      changed = true;
    }
    const ago = 2 + index % 45;
    const xy = sampleOffset(zone, index);
    const presence = d.presence[student.id] ?? blankPresence(student.id);
    if (!d.presence[student.id]) {
      d.presence[student.id] = { ...presence, zone, since: now - ago * min, lastFixAt: now - ago * min, position: toLngLat(xy), accuracyM: 4 + index % 5, locationStatus: zone === 'LOCATION_LOST' ? 'LOST' : 'DETECTED', locationReason: zone === 'LOCATION_LOST' ? 'STALE' : undefined };
      changed = true;
    }
    if (addHistory(store, student, index, zone, now, dayStart.getTime(), min, history)) changed = true;
    if (zone !== 'INSIDE' && zone !== 'OUTSIDE' && !todayEvents.get(student.id)?.has('ZONE')) {
      d.events.push({ id: demoId('zone', student.id, dayStamp(now)), studentId: student.id, at: now - ago * min, type: 'ZONE', source: 'GPS', zone, note: 'DEMO DATA · Zone changed' });
      changed = true;
    }
    if (zone === 'OUTSIDE' && !todayEvents.get(student.id)?.has('EXIT')) {
      d.events.push(historyEvent(student.id, now - 30 * min, 'EXIT', 'OUTSIDE'));
      changed = true;
    }
  });
  if (!d.users.some((user) => user.role === 'GUARDIAN' && user.loginId === 'PARENT01')) {
    addAccount(store, { id: 'par1', role: 'GUARDIAN', loginId: 'PARENT01', name: 'Suresh Sharma', wardId: 'stu1', phone: '+91 5XXXX 0001' }, passwordHash);
    changed = true;
  }
  if (!changed) return;
  d.events.sort((a, b) => a.at - b.at);
  store.log('system', 'DEMO_SAMPLE_EXTENDED', 'Ensured 1,600 fictional students and 30-day movement history');
  store.flush();
}
