/** File-backed store. db/schema.sql is the matching PostgreSQL layout for a later switch. */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Alert, AuditEntry, Broadcast, Fence, GatePass, GuardianInvite, InAppNotification, IssueReport, Lane, LocationAlertSettings, LocationCase, LngLat, MoveEvent, Presence, StudentFile, StoredPushSubscription, StudyYear, User, Visitor } from '../shared/types';
import { sha256 } from './security';

export interface Data {
  users: User[]; presence: Record<string, Presence>; events: MoveEvent[]; alerts: Alert[];
  passes: GatePass[]; lanes: Lane[]; visitors: Visitor[]; broadcasts: Broadcast[]; audit: AuditEntry[]; fence: Fence;
  issues: IssueReport[]; notifications: InAppNotification[];
  locationSettings: LocationAlertSettings; locationCases: LocationCase[]; guardianInvites: Record<string, GuardianInvite>;
  demoData: boolean;
  facultyAssignmentsConfirmed: boolean;
  studentFiles: Record<string, Partial<Record<'photo' | 'resume', StudentFile>>>;
  pushSubscriptions: Record<string, StoredPushSubscription[]>;
}
// Starting boundary: the 10 points from the "Geofence & Boundary Editor" design.
export const DEFAULT_VERTICES: LngLat[] = [
  [76.8513151, 15.1675538], [76.8514597, 15.1684177], [76.8507805, 15.1687262], [76.850229, 15.1688317], [76.8499979, 15.1681409],
  [76.8498158, 15.1674047], [76.8497243, 15.166562], [76.8501318, 15.1658958], [76.8510513, 15.1658665], [76.8512358, 15.1667058],
];
export function emptyData(): Data {
  return {
    users: [], presence: {}, events: [], alerts: [], passes: [], visitors: [], broadcasts: [], audit: [],
    issues: [], notifications: [], studentFiles: {}, pushSubscriptions: {}, demoData: false, facultyAssignmentsConfirmed: true,
    locationSettings: { warnAfterMin: 2, escalateAfterMin: 10, reminderEveryMin: 30, retentionDays: 7, alertReasons: ['PERMISSION_DENIED', 'GPS_WEAK', 'NO_INTERNET', 'SERVICES_OFF', 'STALE', 'SUSPECTED_FAKE'] },
    locationCases: [], guardianInvites: {},
    lanes: [
      { id: 'L1', name: 'Lane 01 · Turnstile A', direction: 'IN', kind: 'TURNSTILE', locked: false, openUntil: 0 },
      { id: 'L2', name: 'Lane 02 · Turnstile B', direction: 'IN', kind: 'TURNSTILE', locked: false, openUntil: 0 },
      { id: 'L3', name: 'Lane 03 · Turnstile C', direction: 'OUT', kind: 'TURNSTILE', locked: false, openUntil: 0 },
      { id: 'L4', name: 'Lane 04 · Two-wheeler boom', direction: 'OUT', kind: 'BOOM', locked: false, openUntil: 0 },
    ],
    fence: {
      version: 1, vertices: DEFAULT_VERTICES, graceMeters: 100, exitWindowSec: 60,
      studentRecoverySec: 180, staffRecoverySec: 300, minSamples: 3, maxAccuracyM: 45,
      maxSpeedKmh: 40, lostAfterSec: 600, gateOpen: '06:00', gateClose: '20:30', curfew: '21:30',
      publishedBy: 'system', publishedAt: Date.now(),
    },
  };
}

export function hasRecords(data: Data) {
  return data.users.length > 0 || Object.keys(data.presence).length > 0 || data.events.length > 0
    || data.alerts.length > 0 || data.passes.length > 0 || data.visitors.length > 0
    || data.broadcasts.length > 0 || data.audit.length > 0 || data.issues.length > 0
    || data.notifications.length > 0 || Object.keys(data.studentFiles).length > 0
    || Object.keys(data.pushSubscriptions).length > 0;
}

export const newId = () => randomUUID();
export const blankPresence = (studentId: string): Presence =>
  ({ studentId, zone: 'UNKNOWN', since: Date.now(), lastFixAt: null, outsideSamples: 0, live: false, locationStatus: 'NOT_DETECTED' });

const auditHash = (e: Omit<AuditEntry, 'hash'>) => sha256(JSON.stringify([e.seq, e.at, e.actor, e.action, e.detail, e.prevHash]));

export class Store {
  data: Data;
  private timer?: NodeJS.Timeout;
  constructor(private file: string | null) {
    const defaults = emptyData();
    if (!file || !fs.existsSync(file)) {
      this.data = defaults;
      return;
    }
    const loaded = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<Data>;
    const oldFence = loaded.fence;
    let removedMentorData = false;
    const removedMentorIds = new Set<string>();
    const users: User[] = [];
    for (const user of loaded.users ?? defaults.users) {
      if ((user.role as string) === 'MENTOR') {
        removedMentorIds.add(user.id);
        removedMentorData = true;
        continue;
      }
      if ('mentorId' in user) {
        delete (user as User & { mentorId?: string }).mentorId;
        removedMentorData = true;
      }
      users.push(user);
    }
    const alerts = (loaded.alerts ?? defaults.alerts).map((alert) => {
      if ((alert.escalationStage as string) === 'PROCTOR_MENTOR') {
        const student = users.find((user) => user.id === alert.studentId);
        const facultyAssigned = student?.proctorId && users.some((user) =>
          user.id === student.proctorId && user.role === 'FACULTY' && user.status === 'ACTIVE');
        alert.escalationStage = facultyAssigned ? 'FACULTY' : 'SECURITY';
        if (!facultyAssigned) alert.escalateAt = undefined;
        removedMentorData = true;
      }
      return alert;
    });
    const notifications = (loaded.notifications ?? defaults.notifications).filter((notification) => !removedMentorIds.has(notification.userId));
    if (notifications.length !== (loaded.notifications ?? defaults.notifications).length) removedMentorData = true;
    const pushSubscriptions = { ...(loaded.pushSubscriptions ?? defaults.pushSubscriptions) };
    for (const id of removedMentorIds) {
      if (id in pushSubscriptions) {
        delete pushSubscriptions[id];
        removedMentorData = true;
      }
    }
    this.data = {
      ...defaults,
      ...loaded,
      users,
      alerts,
      issues: loaded.issues ?? defaults.issues,
      notifications,
      locationSettings: { ...defaults.locationSettings, ...loaded.locationSettings },
      locationCases: loaded.locationCases ?? defaults.locationCases,
      guardianInvites: loaded.guardianInvites ?? defaults.guardianInvites,
      studentFiles: loaded.studentFiles ?? defaults.studentFiles,
      pushSubscriptions,
      facultyAssignmentsConfirmed: loaded.facultyAssignmentsConfirmed ?? defaults.facultyAssignmentsConfirmed,
      fence: { ...defaults.fence, ...oldFence },
    };
    let migratedLocationState = false;
    for (const presence of Object.values(this.data.presence)) {
      if (presence.locationStatus) continue;
      presence.locationStatus = 'NOT_DETECTED';
      if (presence.lastFixAt) presence.locationReason = 'STALE';
      migratedLocationState = true;
    }
    let migratedProctors = false;
    let migratedDepartments = false;
    for (const student of users) {
      if (student.department === 'Electronics') {
        student.department = 'Electronics and Communication';
        migratedDepartments = true;
      } else if (student.department === 'Mechanical') {
        student.department = 'Mechanical Engineering';
        migratedDepartments = true;
      } else if (student.department === 'Civil') {
        student.department = 'Civil Engineering';
        migratedDepartments = true;
      }
      if (student.role !== 'STUDENT') continue;
      if (![1, 2, 3, 4].includes(student.yearOfStudy as number)) {
        student.yearOfStudy = student.semester ? Math.max(1, Math.min(4, Math.ceil(student.semester / 2))) : 1;
        migratedProctors = true;
      }
      if (!student.academicStatus) {
        student.academicStatus = 'ACTIVE';
        migratedProctors = true;
      }
    }
    for (const faculty of users) {
      if (faculty.role !== 'FACULTY' || [1, 2, 3, 4].includes(faculty.assignedYear as number)) continue;
      const byYear = new Map<number, number>();
      for (const student of users) if (student.role === 'STUDENT' && student.proctorId === faculty.id)
        byYear.set(student.yearOfStudy ?? 1, (byYear.get(student.yearOfStudy ?? 1) ?? 0) + 1);
      faculty.assignedYear = ([...byYear].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 1) as StudyYear;
      migratedProctors = true;
    }
    for (const student of users) {
      if (student.role !== 'STUDENT' || !student.proctorId) continue;
      const faculty = users.find((candidate) => candidate.id === student.proctorId);
      if (faculty?.role !== 'FACULTY' || faculty.assignedYear !== student.yearOfStudy || student.academicStatus === 'PASSED_OUT') {
        student.proctorId = undefined;
        migratedProctors = true;
      }
    }
    if (oldFence?.graceMeters === 50 && oldFence.version === 1 && oldFence.publishedBy === 'system')
      this.data.fence.graceMeters = 100;
    if (oldFence?.studentRecoverySec === undefined) this.data.fence.studentRecoverySec = defaults.fence.studentRecoverySec;
    if (oldFence?.staffRecoverySec === undefined) this.data.fence.staffRecoverySec = defaults.fence.staffRecoverySec;
    if (removedMentorData || migratedProctors || migratedDepartments || migratedLocationState || loaded.facultyAssignmentsConfirmed === undefined || oldFence?.graceMeters === 50 || oldFence?.studentRecoverySec === undefined || oldFence?.staffRecoverySec === undefined)
      this.save();
  }
  save() {
    if (!this.file || this.timer) return;
    this.timer = setTimeout(() => this.flush(), 200);
  }
  flush() {
    clearTimeout(this.timer); this.timer = undefined;
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data), { mode: 0o600 });
    fs.renameSync(`${this.file}.tmp`, this.file);
  }
  /** Append-only log; each entry hashes the one before it, so edits are detectable. */
  log(actor: string, action: string, detail: string) {
    const last = this.data.audit.at(-1);
    const entry = { seq: (last?.seq ?? 0) + 1, at: Date.now(), actor, action, detail, prevHash: last?.hash ?? 'genesis' };
    this.data.audit.push({ ...entry, hash: auditHash(entry) });
    this.save();
  }
  auditIntact() {
    return this.data.audit.every((e, i, all) => e.hash === auditHash(e) && e.prevHash === (i ? all[i - 1].hash : 'genesis'));
  }
}
