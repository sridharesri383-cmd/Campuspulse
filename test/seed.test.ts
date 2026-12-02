process.env.DEMO_MODE = '1';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { User } from '../shared/types';

const { extendDemoSample, seed } = await import('../server/seed');
const { blankPresence, emptyData, Store } = await import('../server/store');

test('legacy demo files gain 1,600 balanced students without overwriting other accounts', () => {
  const store = new Store(null);
  const oldStudent: User = { id: 'stu1', role: 'STUDENT', status: 'ACTIVE', loginId: 'DEMO001', name: 'Fictional Student', passwordHash: 'demo' };
  const localStudent: User = { id: 'local-student', role: 'STUDENT', status: 'ACTIVE', loginId: 'LOCAL001', name: 'Local Student', passwordHash: 'demo', department: 'Civil Engineering' };
  store.data.users.push(oldStudent, localStudent);
  store.data.presence.stu1 = blankPresence('stu1');
  store.data.presence['local-student'] = blankPresence('local-student');

  extendDemoSample(store);

  const sample = store.data.users.filter((user) => user.role === 'STUDENT' && /^(?:stu\d+|sample-\d+)$/.test(user.id));
  assert.equal(sample.length, 1600);
  assert.ok(store.data.users.every((user) => (user.role as string) !== 'MENTOR'));
  assert.equal(store.data.users.filter((user) => user.role === 'FACULTY').length, 100);
  assert.equal(store.data.users.filter((user) => user.role === 'SECURITY').length, 5);
  assert.equal(store.data.users.filter((user) => user.role === 'ADMIN').length, 1);
  for (const faculty of store.data.users.filter((user) => user.role === 'FACULTY'))
    assert.equal(sample.filter((student) => student.proctorId === faculty.id).length, faculty.reserveFaculty ? 0 : 20);
  assert.ok(sample.every((student) => !!student.proctorId));
  for (const year of [1, 2, 3, 4]) assert.equal(sample.filter((student) => student.yearOfStudy === year).length, 400);
  for (const department of ['Computer Science', 'Electronics and Communication', 'Mechanical Engineering', 'Information Science', 'Civil Engineering'])
    for (const year of [1, 2, 3, 4]) {
      const cohort = sample.filter((student) => student.department === department && student.yearOfStudy === year);
      assert.equal(cohort.length, 80);
      for (const section of ['A', 'B', 'C', 'D'])
        assert.equal(cohort.filter((student) => student.section === section).length, 20);
    }
  assert.ok(sample.every((student) => store.data.users.some((faculty) => faculty.id === student.proctorId && faculty.assignedYear === student.yearOfStudy)));
  assert.ok(store.data.users.includes(localStudent));
  assert.equal(store.data.events.filter((event) => event.studentId === localStudent.id).length, 0);
  const historyDays = new Map<string, Set<string>>();
  for (const event of store.data.events) if (event.note.startsWith('DEMO DATA · Sample history:')) {
    const days = historyDays.get(event.studentId) ?? new Set<string>();
    days.add(new Date(event.at).toDateString());
    historyDays.set(event.studentId, days);
  }
  assert.equal(historyDays.size, 1600);
  assert.ok([...historyDays.values()].every((days) => days.size === 30));
  const userCount = store.data.users.length;
  const eventCount = store.data.events.length;
  extendDemoSample(store);
  assert.equal(store.data.users.length, userCount);
  assert.equal(store.data.events.length, eventCount, 'restarting demo extension must not duplicate movement history');
});

test('fresh demo seed remains fast with 1,600 students', () => {
  const store = new Store(null);
  const start = performance.now();
  seed(store);
  const elapsed = performance.now() - start;
  assert.equal(store.data.users.filter((user) => user.role === 'STUDENT').length, 1600);
  assert.ok(elapsed < 15_000, `seed took ${elapsed.toFixed(0)}ms`);
});

test('store migration changes only the untouched default grace zone and adds recovery defaults', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'campuspulse-migration-'));
  try {
    const legacy = emptyData();
    legacy.fence.graceMeters = 50;
    delete (legacy.fence as Partial<typeof legacy.fence>).studentRecoverySec;
    delete (legacy.fence as Partial<typeof legacy.fence>).staffRecoverySec;
    const legacyPath = path.join(dir, 'legacy.json');
    fs.writeFileSync(legacyPath, JSON.stringify(legacy));
    const migrated = new Store(legacyPath);
    assert.equal(migrated.data.fence.graceMeters, 100);
    assert.equal(migrated.data.fence.studentRecoverySec, 180);
    assert.equal(migrated.data.fence.staffRecoverySec, 300);
    migrated.flush();

    const custom = emptyData();
    custom.fence.graceMeters = 50;
    custom.fence.version = 2;
    custom.fence.publishedBy = 'Admin';
    const customPath = path.join(dir, 'custom.json');
    fs.writeFileSync(customPath, JSON.stringify(custom));
    assert.equal(new Store(customPath).data.fence.graceMeters, 50);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('store migration adds student years and aligns existing proctors to their dominant year', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'campuspulse-year-migration-'));
  try {
    const data = {
      ...emptyData(),
      users: [
        { id: 'faculty', role: 'FACULTY', status: 'ACTIVE', loginId: 'FAC01', name: 'Faculty', passwordHash: 'hash' },
        { id: 'student-two-a', role: 'STUDENT', status: 'ACTIVE', loginId: 'STU01', name: 'Year Two A', passwordHash: 'hash', semester: 3, proctorId: 'faculty' },
        { id: 'student-two-b', role: 'STUDENT', status: 'ACTIVE', loginId: 'STU02', name: 'Year Two B', passwordHash: 'hash', semester: 4, proctorId: 'faculty' },
        { id: 'student-one', role: 'STUDENT', status: 'ACTIVE', loginId: 'STU03', name: 'Year One', passwordHash: 'hash', semester: 1, department: 'Civil' },
      ],
    };
    const file = path.join(dir, 'legacy.json');
    fs.writeFileSync(file, JSON.stringify(data));
    const migrated = new Store(file);
    const faculty = migrated.data.users.find((user) => user.id === 'faculty')!;
    const twoA = migrated.data.users.find((user) => user.id === 'student-two-a')!;
    const twoB = migrated.data.users.find((user) => user.id === 'student-two-b')!;
    const one = migrated.data.users.find((user) => user.id === 'student-one')!;
    assert.equal(faculty.assignedYear, 2);
    assert.equal(twoA.yearOfStudy, 2);
    assert.equal(twoA.proctorId, faculty.id);
    assert.equal(twoB.proctorId, faculty.id);
    assert.equal(one.yearOfStudy, 1);
    assert.equal(one.academicStatus, 'ACTIVE');
    assert.equal(one.department, 'Civil Engineering');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('store migration removes legacy mentor accounts and routes pending mentor-stage alerts through faculty', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'campuspulse-mentor-migration-'));
  try {
    const data = {
      ...emptyData(),
      users: [
        { id: 'faculty-old', role: 'FACULTY', status: 'ACTIVE', loginId: 'FAC01', name: 'Faculty', passwordHash: 'hash' },
        { id: 'mentor-old', role: 'MENTOR', status: 'ACTIVE', loginId: 'MEN01', name: 'Mentor', passwordHash: 'hash' },
        { id: 'student-old', role: 'STUDENT', status: 'ACTIVE', loginId: 'STU01', name: 'Student', passwordHash: 'hash', proctorId: 'faculty-old', mentorId: 'mentor-old' },
        { id: 'student-unassigned', role: 'STUDENT', status: 'ACTIVE', loginId: 'STU02', name: 'Unassigned Student', passwordHash: 'hash', mentorId: 'mentor-old' },
      ],
      alerts: [
        { id: 'alert-old', studentId: 'student-old', kind: 'LOCATION_LOST', severity: 'critical', message: 'No signal', at: Date.now(), escalationStage: 'PROCTOR_MENTOR', escalateAt: Date.now() + 1000 },
        { id: 'alert-unassigned', studentId: 'student-unassigned', kind: 'LOCATION_LOST', severity: 'critical', message: 'No signal', at: Date.now(), escalationStage: 'PROCTOR_MENTOR', escalateAt: Date.now() + 1000 },
      ],
      notifications: [{ id: 'notification-old', userId: 'mentor-old', kind: 'ALERT', title: 'Old alert', message: 'Legacy', at: Date.now(), pushStatus: 'NO_SUBSCRIPTION' }],
      pushSubscriptions: { 'mentor-old': [{ endpoint: 'https://push.example.test/old', keys: { p256dh: 'public', auth: 'secret' } }] },
    };
    const file = path.join(dir, 'legacy.json');
    fs.writeFileSync(file, JSON.stringify(data));
    const migrated = new Store(file);
    assert.ok(migrated.data.users.every((user) => (user.role as string) !== 'MENTOR'));
    const student = migrated.data.users.find((user) => user.id === 'student-old')!;
    assert.equal(student.proctorId, 'faculty-old');
    assert.equal('mentorId' in student, false);
    assert.equal(migrated.data.alerts[0].escalationStage, 'FACULTY');
    assert.equal(migrated.data.alerts[1].escalationStage, 'SECURITY');
    assert.equal(migrated.data.alerts[1].escalateAt, undefined);
    assert.equal(migrated.data.notifications.length, 0);
    assert.equal('mentor-old' in migrated.data.pushSubscriptions, false);
    migrated.flush();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
