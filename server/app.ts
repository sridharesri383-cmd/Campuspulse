/** REST API + live-update socket + static files. Every route declares the roles allowed to call it. */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import Busboy from 'busboy';
import { WebSocketServer, WebSocket } from 'ws';
import { sendNotification, setVapidDetails } from 'web-push';
import { z } from 'zod';
import { boundaryProblem } from '../shared/geo';
import { DEPARTMENTS, ROLES, type Alert, type InAppNotification, type IssueReport, type LocationCase, type LocationDelivery, type LocationReason, type MoveEvent, type PublicUser, type Role, type StudentFile, type StudentRow, type StoredPushSubscription, type StudyYear, type User, type Zone } from '../shared/types';
import { config, DEMO_PASSWORD } from './config';
import { evaluate, expire, type Result } from './engine';
import { CODE_WINDOW_MS, checkGateCode, gateCode, hashPassword, sha256, signJwt, verifyJwt, verifyPassword } from './security';
import { extendDemoSample, seed } from './seed';
import { blankPresence, emptyData, hasRecords, newId, type Store } from './store';

class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
const fail = (status: number, message: string): never => { throw new HttpError(status, message); };

interface Ctx { user: User; params: Record<string, string>; query: URLSearchParams; body: unknown; files: IncomingFile[]; ip: string }
type Handler = (c: Ctx) => unknown;
interface Route { method: string; pattern: RegExp; keys: string[]; roles: Role[] | 'public'; handler: Handler; multipart?: boolean }
interface IncomingFile { field: 'photo' | 'resume'; filename?: string; mimeType: string; data: Buffer }
interface MultipartBody { fields: Record<string, string>; files: IncomingFile[] }
interface FileResponse { path: string; mimeType: string; filename: string }

const STAFF: Role[] = ['FACULTY', 'SECURITY', 'ADMIN'];
const GATE: Role[] = ['SECURITY', 'ADMIN'];
const ESCALATING_ALERTS = new Set<Alert['kind']>(['LOCATION_LOST', 'EXIT_PENDING', 'SPOOF', 'BREACH']);
const text = (min = 1, max = 120) => z.string().trim().min(min).max(max);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
const studentListQuery = z.object({
  q: z.string().trim().max(80).optional(),
  zone: z.enum(['ALL', 'ATTENTION', 'INSIDE', 'GRACE', 'EXIT_PENDING', 'OUTSIDE', 'LOCATION_LOST', 'UNKNOWN']).optional(),
  page: z.coerce.number().int().min(1).max(100_000).optional(),
  export: z.enum(['0', '1']).optional(),
});
const uploadLimits = { photo: 5 * 1024 * 1024, resume: 10 * 1024 * 1024 };
const locationReasons: LocationReason[] = ['PERMISSION_DENIED', 'GPS_WEAK', 'NO_INTERNET', 'SERVICES_OFF', 'STALE', 'SUSPECTED_FAKE'];
const locationReasonText: Record<LocationReason, string> = {
  PERMISSION_DENIED: 'location permission turned off', GPS_WEAK: 'GPS signal is weak or timed out',
  NO_INTERNET: 'no internet connection', SERVICES_OFF: 'device location services turned off',
  STALE: 'no location update received', SUSPECTED_FAKE: 'location signal looks unreliable',
};

function readMultipart(req: http.IncomingMessage): Promise<MultipartBody> {
  return new Promise((resolve, reject) => {
    let parser: ReturnType<typeof Busboy>;
    try { parser = Busboy({ headers: req.headers, limits: { fileSize: uploadLimits.resume, files: 2, fields: 30, parts: 32, fieldSize: 16_384 } }); }
    catch { reject(new HttpError(400, 'Expected a multipart form upload.')); return; }
    const fields: Record<string, string> = {}, files: IncomingFile[] = [];
    const seenFileFields = new Set<string>();
    let failure: Error | undefined;
    const failUpload = (message: string) => { failure ??= new HttpError(400, message); };
    parser.on('field', (name, value, info) => {
      if (info.valueTruncated || name in fields) failUpload('Invalid or oversized form field.');
      else fields[name] = value;
    });
    parser.on('file', (field, stream, info) => {
      if ((field !== 'photo' && field !== 'resume') || seenFileFields.has(field)) {
        failUpload('Only one photo and one resume file are allowed.');
        stream.resume();
        return;
      }
      seenFileFields.add(field);
      const max = uploadLimits[field];
      const chunks: Buffer[] = [];
      let size = 0;
      stream.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > max) failUpload(`${field === 'photo' ? 'Photo' : 'Resume'} exceeds its size limit.`);
        else chunks.push(chunk);
      });
      stream.on('limit', () => failUpload(`${field === 'photo' ? 'Photo' : 'Resume'} exceeds its size limit.`));
      stream.on('end', () => {
        if (!failure && !stream.truncated) files.push({ field, filename: info.filename, mimeType: info.mimeType.toLowerCase(), data: Buffer.concat(chunks) });
      });
    });
    parser.on('filesLimit', () => failUpload('Too many files in one request.'));
    parser.on('fieldsLimit', () => failUpload('Too many form fields.'));
    parser.on('partsLimit', () => failUpload('Too many form parts.'));
    parser.on('error', () => failUpload('Could not read the uploaded form.'));
    parser.on('close', () => failure ? reject(failure) : resolve({ fields, files }));
    req.on('error', () => failUpload('Upload was interrupted.'));
    req.pipe(parser);
  });
}

function hasExpectedSignature(file: IncomingFile) {
  const b = file.data;
  if (file.field === 'resume')
    return file.mimeType === 'application/pdf' && b.length >= 5 && b.subarray(0, 5).toString() === '%PDF-';
  return (file.mimeType === 'image/jpeg' && b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)
    || (file.mimeType === 'image/png' && b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
    || (file.mimeType === 'image/webp' && b.length >= 12 && b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP');
}

const publicUser = ({ passwordHash, proctorAssignmentReviewed: _reviewed, authVersion: _authVersion, ...u }: User): PublicUser => ({
  ...u,
  phone: config.demo && u.phone ? `•••••• ${u.phone.slice(-4)}` : u.phone,
});
const maskPhone = (p?: string) => p && `•••••• ${p.slice(-4)}`;
export const campusClock = (now: number) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: config.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
const campusDateParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: config.timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
});
const campusDateKey = (at: number) => {
  const parts = Object.fromEntries(campusDateParts.formatToParts(at).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
export const withinHours = (time: string, open: string, close: string) => time >= open && time <= close;

export function createApp(store: Store, options: { webDir?: string; now?: () => number } = {}) {
  const now = options.now ?? Date.now;
  if (config.pushConfigured)
    setVapidDetails(config.vapidSubject!, config.vapidPublicKey!, config.vapidPrivateKey!);
  const d = () => store.data;
  const routes: Route[] = [];
  const route = (method: string, url: string, roles: Route['roles'], handler: Handler, multipart = false) => {
    const keys: string[] = [];
    const pattern = new RegExp(`^${url.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)'))}$`);
    routes.push({ method, pattern, keys, roles, handler, multipart });
  };

  // ---------- live updates ----------
  const sockets = new Map<WebSocket, string>();
  /** Sends only "something changed" hints; clients re-fetch over REST, where access rules apply. */
  function notify(studentId?: string, extra: object = { type: 'changed' }) {
    for (const [socket, userId] of sockets) {
      const u = d().users.find((x) => x.id === userId);
      if (!u || socket.readyState !== WebSocket.OPEN) continue;
      const student = studentId ? find(studentId) : undefined;
      const relevant = !studentId || u.role === 'ADMIN' || u.role === 'SECURITY' || u.id === studentId || u.wardId === studentId
        || (u.role === 'FACULTY' && student?.proctorId === u.id);
      if (relevant) socket.send(JSON.stringify(extra));
    }
  }

  // ---------- helpers ----------
  const find = (id: string) => d().users.find((u) => u.id === id);
  const students = (viewer: User) => d().users.filter((u) =>
    u.role === 'STUDENT' && u.status === 'ACTIVE' && u.academicStatus !== 'PASSED_OUT'
    && (viewer.role === 'FACULTY' ? u.proctorId === viewer.id : true));
  const activeFaculty = () => d().users.filter((u) => u.role === 'FACULTY' && u.status === 'ACTIVE');
  const yearCounts = () => Object.fromEntries([1, 2, 3, 4].map((year) => [
    year, d().users.filter((u) => u.role === 'STUDENT' && u.status === 'ACTIVE' && u.academicStatus !== 'PASSED_OUT' && u.yearOfStudy === year).length,
  ])) as Record<StudyYear, number>;
  const setProctor = (student: User, facultyId: string | undefined) => {
    if (facultyId && !d().facultyAssignmentsConfirmed) fail(409, 'Confirm faculty year assignments before assigning students.');
    if (facultyId) {
      const faculty = find(facultyId) ?? fail(400, 'Choose an active faculty member for an active student.');
      if (student.role !== 'STUDENT' || student.status !== 'ACTIVE' || student.academicStatus === 'PASSED_OUT' || faculty.role !== 'FACULTY' || faculty.status !== 'ACTIVE')
        fail(400, 'Choose an active faculty member for an active student.');
      if (faculty.assignedYear !== student.yearOfStudy) fail(409, 'Faculty and student must be assigned to the same year.');
      if (d().users.filter((u) => u.role === 'STUDENT' && u.status === 'ACTIVE' && u.academicStatus !== 'PASSED_OUT' && u.proctorId === facultyId && u.id !== student.id).length >= 20)
        fail(409, 'A proctor can be assigned at most 20 students.');
    }
    student.proctorId = facultyId;
    student.proctorAssignmentReviewed = true;
  };
  const assignApprovedStudent = (student: User, actor: User) => {
    if (student.role !== 'STUDENT' || student.proctorId) return;
    const activeStudents = d().users.filter((user) =>
      user.role === 'STUDENT' && user.status === 'ACTIVE' && user.academicStatus !== 'PASSED_OUT');
    const candidates = (matchingSection: boolean) => activeFaculty().filter((faculty) =>
      faculty.assignedYear === student.yearOfStudy
      && faculty.department === student.department
      && (!matchingSection || (!faculty.reserveFaculty && faculty.section === student.section))
      && activeStudents.filter((candidate) => candidate.proctorId === faculty.id).length < 20)
      .sort((a, b) => activeStudents.filter((candidate) => candidate.proctorId === a.id).length
        - activeStudents.filter((candidate) => candidate.proctorId === b.id).length || a.name.localeCompare(b.name));
    const selected = d().facultyAssignmentsConfirmed ? candidates(true)[0] ?? candidates(false)[0] : undefined;
    if (selected) {
      student.proctorId = selected.id;
      student.proctorAssignmentReviewed = true;
      store.log(actor.name, 'PROCTOR_AUTO_ASSIGNED', `${student.loginId} -> ${selected.loginId}`);
    } else {
      student.proctorAssignmentReviewed = true;
      const message = `No available ${student.department ?? 'department'} proctor for year ${student.yearOfStudy ?? '—'}, section ${student.section ?? '—'}.`;
      addAlert(student.id, { kind: 'FLAGGED', severity: 'warning', message });
      store.log(actor.name, 'PROCTOR_AUTO_ASSIGNMENT_UNAVAILABLE', student.loginId);
      for (const admin of d().users.filter((user) => user.role === 'ADMIN' && user.status === 'ACTIVE'))
        addNotification(admin.id, 'ALERT', 'Student needs a proctor', `${student.name} (${student.loginId}) is unassigned. ${message}`);
    }
  };
  function visibleStudent(viewer: User, id: string) {
    const s = students(viewer).find((x) => x.id === id) ?? fail(404, 'Student not found.');
    return s as User;
  }
  const activePass = (studentId: string) =>
    d().passes.find((p) => p.studentId === studentId && p.status === 'APPROVED' && p.from <= now() && p.to >= now());
  function row(s: User, viewer: User): StudentRow {
    const { holdUntil, ...presence } = d().presence[s.id] ?? blankPresence(s.id);
    delete presence.position;
    const u = publicUser(s);
    if (viewer.role === 'SECURITY') { u.phone = maskPhone(u.phone); delete u.email; }
    return {
      ...u, presence,
      proctorName: s.proctorId ? find(s.proctorId)?.name : undefined,
    };
  }
  const withName = <T extends { studentId: string }>(x: T) => {
    const s = find(x.studentId);
    return { ...x, studentName: s?.name ?? 'Unknown', usn: s?.loginId ?? '' };
  };
  function studentPage(viewer: User, query: URLSearchParams) {
    const params = studentListQuery.parse(Object.fromEntries(query.entries()));
    const q = params.q?.toLocaleLowerCase() ?? '';
    const matching = students(viewer).filter((student) => {
      const current = d().presence[student.id];
      const zone = current?.locationStatus && current.locationStatus !== 'DETECTED' ? 'LOCATION_LOST' : current?.zone ?? 'UNKNOWN';
      const zoneMatch = !params.zone || params.zone === 'ALL'
        || (params.zone === 'ATTENTION' ? ['EXIT_PENDING', 'OUTSIDE', 'LOCATION_LOST'].includes(zone) : zone === params.zone);
      return zoneMatch && (!q || `${student.name} ${student.loginId} ${student.department ?? ''} ${student.proctorId ? find(student.proctorId)?.name ?? '' : ''}`.toLocaleLowerCase().includes(q));
    }).sort((a, b) => a.name.localeCompare(b.name));
    const page = params.page ?? 1;
    const pageSize = params.export === '1' ? Math.max(matching.length, 1) : 25;
    const pageItems = params.export === '1' ? matching : matching.slice((page - 1) * pageSize, page * pageSize);
    const pageIds = new Set(pageItems.map((student) => student.id));
    const latestEvents = new Map<string, MoveEvent>();
    for (const event of d().events) {
      if (pageIds.has(event.studentId) && (!latestEvents.has(event.studentId) || latestEvents.get(event.studentId)!.at < event.at))
        latestEvents.set(event.studentId, event);
    }
    return {
      items: pageItems.map((student) => ({
        ...row(student, viewer),
        lastEvent: latestEvents.has(student.id)
          ? (({ at, type, note }) => ({ at, type, note }))(latestEvents.get(student.id)!)
          : undefined,
      })),
      total: matching.length, page, pageSize,
      pages: params.export === '1' ? 1 : Math.ceil(matching.length / pageSize),
    };
  }
  const demoSummary = () => {
    const activeStudents = d().users.filter((user) => user.role === 'STUDENT' && user.status === 'ACTIVE' && user.academicStatus !== 'PASSED_OUT');
    const faculty = d().users.filter((user) => user.role === 'FACULTY');
    const countForFaculty = (facultyId: string) => activeStudents.filter((student) => student.proctorId === facultyId).length;
    return {
      counts: {
        students: d().users.filter((user) => user.role === 'STUDENT').length,
        faculty: faculty.length,
        security: d().users.filter((user) => user.role === 'SECURITY').length,
        admins: d().users.filter((user) => user.role === 'ADMIN').length,
      },
      unassignedStudents: activeStudents.filter((student) => !student.proctorId).length,
      departments: DEPARTMENTS.map((department) => ({
        department, students: activeStudents.filter((student) => student.department === department).length,
      })),
      years: ([1, 2, 3, 4] as StudyYear[]).map((year) => ({
        year, students: activeStudents.filter((student) => student.yearOfStudy === year).length,
      })),
      sections: ['A', 'B', 'C', 'D'].map((section) => ({
        section, students: activeStudents.filter((student) => student.section === section).length,
      })),
      faculty: faculty.map((member) => ({
        id: member.id, loginId: member.loginId, name: member.name, department: member.department,
        assignedYear: member.assignedYear, section: member.section, reserveFaculty: member.reserveFaculty,
        status: member.status, studentCount: countForFaculty(member.id), availableCapacity: Math.max(0, 20 - countForFaculty(member.id)),
      })),
    };
  };
  const scoped = <T extends { studentId: string }>(viewer: User, list: T[]) => {
    const ids = new Set(students(viewer).map((s) => s.id));
    return list.filter((x) => ids.has(x.studentId));
  };
  function addNotification(userId: string, kind: InAppNotification['kind'], title: string, message: string) {
    const subscriptions = d().pushSubscriptions[userId] ?? [];
    const notification: InAppNotification = {
      id: newId(), userId, kind, title, message, at: now(),
      pushStatus: !config.pushConfigured ? 'NOT_CONFIGURED' : subscriptions.length ? 'PENDING' : 'NO_SUBSCRIPTION',
    };
    d().notifications.push(notification);
    if (d().notifications.length > 5000) d().notifications = d().notifications.slice(-5000);
    store.save();
    notify(userId, { type: 'notifications' });
    if (!config.pushConfigured || !subscriptions.length) return notification;
    void (async () => {
      try {
        const payload = JSON.stringify({ title, body: message, url: '/app/notifications' });
        const results = await Promise.allSettled(subscriptions.map((subscription) =>
          Promise.resolve().then(() => sendNotification(subscription, payload))));
        const expired = new Set<string>();
        let delivered = false;
        for (let i = 0; i < results.length; i++) {
          const result = results[i];
          if (result.status === 'fulfilled') delivered = true;
          else {
            const error = result.reason as { statusCode?: number };
            if (error.statusCode === 404 || error.statusCode === 410) expired.add(subscriptions[i].endpoint);
          }
        }
        if (expired.size)
          d().pushSubscriptions[userId] = subscriptions.filter((subscription) => !expired.has(subscription.endpoint));
        notification.pushStatus = delivered ? 'SENT' : 'FAILED';
        store.save();
        notify(userId, { type: 'notifications' });
      } catch (error) {
        notification.pushStatus = 'FAILED';
        store.save();
        notify(userId, { type: 'notifications' });
        console.error('Push notification delivery failed:', error);
      }
    })();
    return notification;
  }
  const activeLocationCase = (studentId: string) =>
    d().locationCases.find((item) => item.studentId === studentId && !item.resolvedAt);
  function recordLocationDelivery(item: LocationCase, delivery: LocationDelivery) {
    item.deliveries.push(delivery);
    store.log('system', 'LOCATION_MESSAGE_DELIVERY', `${item.studentId} ${delivery.recipientName} ${delivery.channel} ${delivery.status}: ${delivery.message}`);
    store.save();
  }
  async function sendGuardianLocationMessage(item: LocationCase, guardian: User, message: string) {
    let delivery: LocationDelivery;
    try {
      if (guardian.email && config.resendApiKey && config.locationAlertFromEmail) {
        const response = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${config.resendApiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: config.locationAlertFromEmail, to: [guardian.email], subject: 'CampusPulse location update', text: message }),
        });
        if (!response.ok) throw new Error(`Resend returned HTTP ${response.status}`);
        delivery = { recipientId: guardian.id, recipientName: guardian.name, channel: 'EMAIL', status: 'Sent', at: now(), message };
      } else if (guardian.phone && config.twilioAccountSid && config.twilioAuthToken && config.twilioFromNumber) {
        const credentials = Buffer.from(`${config.twilioAccountSid}:${config.twilioAuthToken}`).toString('base64');
        const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.twilioAccountSid)}/Messages.json`, {
          method: 'POST',
          headers: { Authorization: `Basic ${credentials}`, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ From: config.twilioFromNumber, To: guardian.phone, Body: message }),
        });
        if (!response.ok) throw new Error(`Twilio returned HTTP ${response.status}`);
        delivery = { recipientId: guardian.id, recipientName: guardian.name, channel: 'SMS', status: 'Sent', at: now(), message };
      } else {
        const channel = guardian.email ? 'EMAIL' : 'SMS';
        delivery = { recipientId: guardian.id, recipientName: guardian.name, channel, status: 'Not sent', at: now(), message };
      }
    } catch (error) {
      console.error('Guardian location message delivery failed:', error);
      delivery = { recipientId: guardian.id, recipientName: guardian.name, channel: guardian.email ? 'EMAIL' : 'SMS', status: 'Failed', at: now(), message };
    }
    recordLocationDelivery(item, delivery);
  }
  function markLocationFailure(studentId: string, reason: LocationReason) {
    const presence = d().presence[studentId] ?? blankPresence(studentId);
    presence.locationStatus = presence.lastFixAt && now() - presence.lastFixAt >= d().fence.lostAfterSec * 1000 ? 'LOST' : 'NOT_DETECTED';
    presence.locationReason = reason;
    if (presence.lastFixAt && now() - presence.lastFixAt >= d().fence.lostAfterSec * 1000)
      presence.zone = 'LOCATION_LOST';
    d().presence[studentId] = presence;
    const item = activeLocationCase(studentId);
    if (item) { item.reason = reason; item.updatedAt = now(); }
    else d().locationCases.push({
      id: newId(), studentId, reason, startedAt: now(), updatedAt: now(), notifiedUserIds: [], deliveries: [],
    });
    store.save();
    notify(studentId);
  }
  async function restoreLocation(studentId: string) {
    const item = activeLocationCase(studentId);
    if (!item) return;
    item.resolvedAt = now();
    const student = find(studentId);
    const message = `${student?.name ?? 'Student'}'s location has been restored.`;
    for (const recipientId of item.notifiedUserIds) {
      const recipient = find(recipientId);
      if (!recipient || recipient.status !== 'ACTIVE') continue;
      if (recipient.role === 'GUARDIAN') await sendGuardianLocationMessage(item, recipient, message);
      else {
        const notification = addNotification(recipientId, 'ALERT', 'Location restored', message);
        recordLocationDelivery(item, {
          recipientId, recipientName: recipient.name, channel: 'PUSH',
          status: notification.pushStatus === 'SENT' ? 'Sent' : 'Not sent', at: now(), message,
        });
      }
    }
    store.log('system', 'LOCATION_RESTORED', `${student?.loginId ?? studentId}; notified ${item.notifiedUserIds.length} recipient(s)`);
    store.save();
    notify(studentId);
  }
  function beginLocationEscalation(item: LocationCase, student: User) {
    if (item.studentWarnedAt || !d().locationSettings.alertReasons.includes(item.reason)) return;
    item.studentWarnedAt = now();
    const message = `Your location has not been detected. Reason: ${locationReasonText[item.reason]}. Tap to fix it.`;
    const notification = addNotification(student.id, 'ALERT', 'Location not detected', message);
    const alert: Alert = {
      id: newId(), studentId: student.id, kind: 'LOCATION_LOST', severity: 'warning',
      message, at: now(), escalationStage: 'STUDENT',
    };
    d().alerts.push(alert);
    item.notifiedUserIds.push(student.id);
    recordLocationDelivery(item, {
      recipientId: student.id, recipientName: student.name, channel: 'PUSH',
      status: notification.pushStatus === 'SENT' ? 'Sent' : 'Not sent', at: now(), message,
    });
    store.log('system', 'LOCATION_WARNING_SENT', `${student.loginId}: ${locationReasonText[item.reason]}`);
    store.save();
    notify(student.id);
  }
  async function escalateLocationCase(item: LocationCase, student: User) {
    if (item.escalatedAt || !d().locationSettings.alertReasons.includes(item.reason)) return;
    item.escalatedAt = now();
    const assigned = student.proctorId ? find(student.proctorId) : undefined;
    const staffRecipients = assigned?.status === 'ACTIVE' ? [assigned] : d().users.filter((user) => user.role === 'ADMIN' && user.status === 'ACTIVE');
    const guardians = d().users.filter((user) => user.role === 'GUARDIAN' && user.status === 'ACTIVE'
      && user.guardianVerified === true && user.wardId === student.id);
    const message = `${student.name}'s location has not been detected since ${campusClock(item.startedAt)}. Reason: ${locationReasonText[item.reason]}.`;
    if (!guardians.length) store.log('system', 'LOCATION_NO_VERIFIED_GUARDIAN', `${student.loginId}; no verified guardian is linked`);
    for (const recipient of staffRecipients) {
      const notification = addNotification(recipient.id, 'ALERT', 'Student location not detected', message);
      item.notifiedUserIds.push(recipient.id);
      recordLocationDelivery(item, {
        recipientId: recipient.id, recipientName: recipient.name, channel: 'PUSH',
        status: notification.pushStatus === 'SENT' ? 'Sent' : 'Not sent', at: now(), message,
      });
    }
    for (const guardian of guardians) {
      item.notifiedUserIds.push(guardian.id);
      await sendGuardianLocationMessage(item, guardian, message);
    }
    store.log('system', assigned?.status === 'ACTIVE' ? 'LOCATION_ESCALATED_TO_PROCTOR' : 'LOCATION_ESCALATED_TO_ADMIN', `${student.loginId}; ${guardians.length} verified guardian(s)`);
    store.save();
    notify(student.id);
  }
  async function remindLocationRecipients(item: LocationCase, student: User) {
    item.lastReminderAt = now();
    const message = `${student.name}'s location is still not detected. Reason: ${locationReasonText[item.reason]}.`;
    for (const recipientId of item.notifiedUserIds) {
      const recipient = find(recipientId);
      if (!recipient || recipient.status !== 'ACTIVE') continue;
      if (recipient.role === 'GUARDIAN') await sendGuardianLocationMessage(item, recipient, message);
      else {
        const notification = addNotification(recipientId, 'ALERT', 'Location still not detected', message);
        recordLocationDelivery(item, {
          recipientId, recipientName: recipient.name, channel: 'PUSH',
          status: notification.pushStatus === 'SENT' ? 'Sent' : 'Not sent', at: now(), message,
        });
      }
    }
    store.log('system', 'LOCATION_REMINDER_SENT', `${student.loginId}; ${item.notifiedUserIds.length} recipient(s)`);
    store.save();
  }
  function persistStudentFiles(studentId: string, files: IncomingFile[]) {
    if (!files.length) return;
    fs.mkdirSync(config.uploadDir, { recursive: true });
    const current = d().studentFiles[studentId] ?? {};
    const updates: Partial<Record<'photo' | 'resume', StudentFile>> = {};
    const created: string[] = [];
    try {
      for (const file of files) {
        if (!file.data.length || !hasExpectedSignature(file)) fail(400, `The ${file.field} file type is invalid.`);
        const extension = file.field === 'resume' ? 'pdf'
          : file.mimeType === 'image/jpeg' ? 'jpg' : file.mimeType === 'image/png' ? 'png' : 'webp';
        const filename = `${studentId}-${file.field}-${newId()}.${extension}`;
        fs.writeFileSync(path.join(config.uploadDir, filename), file.data, { flag: 'wx', mode: 0o600 });
        created.push(filename);
        updates[file.field] = { filename, mimeType: file.mimeType, size: file.data.length, uploadedAt: now() };
      }
    } catch (error) {
      for (const filename of created) fs.rmSync(path.join(config.uploadDir, filename), { force: true });
      throw error;
    }
    d().studentFiles[studentId] = { ...current, ...updates };
  }
  function uploadedFile(studentId: string, kind: string): FileResponse {
    const fileKind: 'photo' | 'resume' = kind === 'photo' ? 'photo' : kind === 'resume' ? 'resume' : fail(404, 'File not found.');
    const file = d().studentFiles[studentId]?.[fileKind];
    if (!file) fail(404, 'File not found.');
    const root = path.resolve(config.uploadDir);
    const filePath = path.resolve(root, file!.filename);
    if (path.dirname(filePath) !== root) fail(500, 'Stored file path is invalid.');
    if (!fs.existsSync(filePath)) fail(404, 'File is not available.');
    return { path: filePath, mimeType: file!.mimeType, filename: kind === 'photo' ? `photo.${path.extname(file!.filename).slice(1)}` : 'resume.pdf' };
  }
  function addAlert(studentId: string, a: Pick<Alert, 'kind' | 'severity' | 'message'>) {
    // Repeated spoof or denied-scan alerts are collapsed while one is still open.
    if (d().alerts.some((x) => x.studentId === studentId && x.kind === a.kind && !x.ackAt && now() - x.at < 60_000)) return;
    const staged = ESCALATING_ALERTS.has(a.kind);
    d().alerts.push({
      id: newId(), studentId, at: now(), ...a,
      escalationStage: staged ? 'STUDENT' : 'SECURITY',
      escalateAt: staged ? now() + d().fence.studentRecoverySec * 1000 : undefined,
    });
    const student = find(studentId);
    if (student) addNotification(studentId, a.kind === 'EMERGENCY' ? 'EMERGENCY' : 'ALERT', a.kind === 'EMERGENCY' ? 'Emergency alert' : 'Campus safety alert', a.message);
  }
  function apply(studentId: string, r: Result) {
    if (r.accepted) {
      for (const alert of d().alerts) {
        if (alert.studentId !== studentId || alert.resolvedAt || alert.ackAt) continue;
        const resolved = (alert.kind === 'LOCATION_LOST' && r.presence.zone !== 'LOCATION_LOST')
          || (alert.kind === 'EXIT_PENDING' && r.presence.zone !== 'EXIT_PENDING')
          || (alert.kind === 'SPOOF' && r.presence.zone === 'INSIDE')
          || (alert.kind === 'BREACH' && r.presence.zone === 'INSIDE');
        if (resolved) {
          alert.resolvedAt = now();
          alert.resolution = `Verified presence: ${r.presence.zone}`;
          alert.escalateAt = undefined;
        }
      }
    }
    d().presence[studentId] = r.presence;
    for (const e of r.events) d().events.push({ id: newId(), studentId, at: now(), ...e });
    for (const a of r.alerts) if (a.kind !== 'LOCATION_LOST' && a.kind !== 'SPOOF') addAlert(studentId, a);
    if (d().events.length > 5000) {
      const sampleHistory = d().events.filter((event) => event.note.startsWith('DEMO DATA · Sample history:'));
      const liveHistory = d().events.filter((event) => !event.note.startsWith('DEMO DATA · Sample history:')).slice(-5000);
      d().events = [...sampleHistory, ...liveHistory].sort((a, b) => a.at - b.at);
    }
    store.save();
    if (r.events.length || r.alerts.length || r.accepted) notify(studentId);
  }

  let migratedAlerts = false;
  for (const alert of d().alerts) {
    if (alert.escalationStage) continue;
    alert.escalationStage = ESCALATING_ALERTS.has(alert.kind) && !alert.ackAt && !alert.resolvedAt
      ? 'STUDENT' : 'SECURITY';
    alert.escalateAt = alert.escalationStage === 'STUDENT'
      ? now() + d().fence.studentRecoverySec * 1000 : undefined;
    migratedAlerts = true;
  }
  if (migratedAlerts) store.save();

  // ---------- rate limiting ----------
  const attempts = new Map<string, { n: number; reset: number }>();
  function throttle(key: string, limit: number, windowMs: number) {
    const a = attempts.get(key);
    if (!a || a.reset < now()) { attempts.set(key, { n: 1, reset: now() + windowMs }); return; }
    if (++a.n > limit) fail(429, 'Too many attempts. Wait a few minutes and try again.');
  }

  // ---------- public ----------
  const dummyHash = hashPassword(newId());
  route('GET', '/api/config', 'public', () => ({
    demo: config.demo,
    demoPassword: config.demo ? DEMO_PASSWORD : undefined,
    demoAccounts: config.demo ? [['STUDENT', '1BI21CS094'], ['FACULTY', 'FAC001'], ['SECURITY', 'SEC01'], ['ADMIN', 'ADMIN01'], ['GUARDIAN', 'PARENT01']] : [],
    demoAccountSamples: config.demo ? [
      ['STUDENT', '1BI21CS094 · 1BI26CS0002 · 1BI26CS0003'],
      ['FACULTY', 'FAC001–FAC100 (80 section, 20 reserve)'],
      ['SECURITY', 'SEC01 · SEC02 · SEC03 · SEC04 · SEC05'],
      ['ADMIN', 'ADMIN01'],
      ['GUARDIAN', 'PARENT01'],
    ] : [],
    departments: DEPARTMENTS,
    sampleStats: config.demo ? (() => {
      const activeStudents = d().users.filter((u) => u.role === 'STUDENT' && u.status === 'ACTIVE');
      const midnight = new Date(now());
      midnight.setHours(0, 0, 0, 0);
      const today = d().events.filter((e) => e.at >= midnight.getTime());
      const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, entries: 0, exits: 0 }));
      for (const event of today) {
        const bucket = hourly[new Date(event.at).getHours()];
        if (event.type === 'ENTRY') bucket.entries++;
        if (event.type === 'EXIT') bucket.exits++;
      }
      const weekly = Array.from({ length: 7 }, (_, index) => {
        const start = new Date(now());
        start.setHours(0, 0, 0, 0);
        start.setDate(start.getDate() - (6 - index));
        const end = start.getTime() + 86_400_000;
        const events = d().events.filter((e) => e.at >= start.getTime() && e.at < end);
        return { label: start.toLocaleDateString('en-IN', { weekday: 'short' }), entries: events.filter((e) => e.type === 'ENTRY').length, exits: events.filter((e) => e.type === 'EXIT').length };
      });
      const responseTimes = d().alerts.filter((a) => a.ackAt !== undefined).map((a) => a.ackAt! - a.at);
      return {
        students: activeStudents.length,
        inside: activeStudents.filter((s) => d().presence[s.id]?.zone === 'INSIDE').length,
        entriesToday: today.filter((e) => e.type === 'ENTRY').length,
        exitsToday: today.filter((e) => e.type === 'EXIT').length,
        alertResponseMinutes: responseTimes.length ? Math.round(responseTimes.reduce((sum, duration) => sum + duration, 0) / responseTimes.length / 60_000) : 0,
        hourly,
        weekly,
      };
    })() : undefined,
  }));
  route('GET', '/api/demo/summary', ['ADMIN'], () => {
    if (!config.demo) fail(404, 'Demo management is available only in demo mode.');
    return demoSummary();
  });
  route('POST', '/api/demo/generate', ['ADMIN'], () => {
    if (!config.demo) fail(404, 'Demo management is available only in demo mode.');
    if (hasRecords(d()) && !d().demoData) fail(409, 'Choose a clean demo database before generating fictional data.');
    if (d().users.length) extendDemoSample(store);
    else seed(store);
    notify();
    return demoSummary();
  });
  route('POST', '/api/demo/reset', ['ADMIN'], ({ user }) => {
    if (!config.demo) fail(404, 'Demo management is available only in demo mode.');
    if (hasRecords(d()) && !d().demoData) fail(409, 'Refusing to reset unmarked records. Use a dedicated demo database.');
    store.data = emptyData();
    seed(store);
    store.log(user.name, 'DEMO_DATA_RESET', 'Regenerated the isolated demo dataset');
    store.flush();
    notify();
    return demoSummary();
  });
  route('POST', '/api/auth/login', 'public', ({ body, ip }) => {
    const b = z.object({ loginId: text(), password: z.string().min(1).max(200), role: z.enum(ROLES) }).parse(body);
    const id = b.loginId.toUpperCase();
    throttle(`login:${ip}:${id}`, 8, 5 * 60_000);
    const u = d().users.find((x) => x.loginId === id && x.role === b.role);
    // Always run one password check so response time does not reveal which IDs exist.
    const ok = verifyPassword(b.password, u?.passwordHash ?? dummyHash);
    if (!u || !ok) return fail(401, 'Wrong ID, password or role.');
    if (u.status !== 'ACTIVE') return fail(403, u.status === 'PENDING' ? 'Your account is waiting for admin approval.' : u.status === 'DISABLED' ? 'This account is disabled. Contact your campus administrator.' : 'This account was not approved.');
    attempts.delete(`login:${ip}:${id}`);
    store.log(u.name, 'LOGIN', u.role);
    return { token: signJwt({ sub: u.id, role: u.role, authVersion: u.authVersion ?? 0 }, config.secret, config.tokenTtlSec), user: publicUser(u) };
  });
  route('POST', '/api/auth/register', 'public', ({ body, ip, files }) => {
    throttle(`register:${ip}`, 10, 60 * 60_000);
    const base = { name: text(2, 80), loginId: text(4, 30).regex(/^[A-Za-z0-9/-]+$/, 'Letters, numbers, - and / only'), password: z.string().min(10, 'Use at least 10 characters').max(200), department: z.enum(DEPARTMENTS as [string, ...string[]]), email: z.string().email().max(120), phone: text(8, 20) };
    const b = z.discriminatedUnion('role', [
      z.object({
        role: z.literal('STUDENT'), ...base, locationConsent: z.literal('true'), semester: z.coerce.number().int().min(1).max(8),
        yearOfStudy: z.coerce.number().int().min(1).max(4), section: z.enum(['A', 'B', 'C', 'D']),
        bloodGroup: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']),
        residency: z.enum(['HOSTELLER', 'DAY_SCHOLAR']), hostelBlock: text(1, 20).optional(),
      }),
      z.object({ role: z.literal('FACULTY'), ...base, designation: text(2, 60) }),
    ]).parse(body);
    const { password, ...fields } = b;
    const loginId = fields.loginId.toUpperCase();
    if (d().users.some((u) => u.loginId === loginId)) fail(409, 'That ID is already registered.');
    if (b.role === 'FACULTY' && files.length) fail(400, 'Photo and resume uploads are only available for student accounts.');
    const user: User = { ...fields, ...(fields.role === 'STUDENT' ? { academicStatus: 'ACTIVE' as const, locationConsentAt: now() } : {}), loginId, id: newId(), status: 'PENDING', passwordHash: hashPassword(password) };
    if (user.role === 'STUDENT') persistStudentFiles(user.id, files);
    d().users.push(user);
    if (user.role === 'STUDENT') d().presence[user.id] = blankPresence(user.id);
    store.log(user.name, 'REGISTERED', `${user.role} ${loginId}`);
    store.save();
    notify();
    return { message: 'Registration received. An administrator must approve it before you can sign in.' };
  }, true);

  route('GET', '/api/push/config', 'public', () => ({
    configured: config.pushConfigured,
    publicKey: config.pushConfigured ? config.vapidPublicKey : undefined,
  }));
  route('GET', '/api/notifications', [...ROLES], ({ user }) =>
    d().notifications.filter((notification) => notification.userId === user.id).slice(-100).reverse());
  route('POST', '/api/notifications/:id/read', [...ROLES], ({ user, params }) => {
    const notification = d().notifications.find((item) => item.id === params.id && item.userId === user.id)
      ?? fail(404, 'Notification not found.');
    if (!notification!.readAt) notification!.readAt = now();
    store.save();
    return notification;
  });
  route('POST', '/api/push/subscriptions', [...ROLES], ({ user, body }) => {
    if (!config.pushConfigured) fail(503, 'Push notifications are not configured on this server.');
    const subscriptionSchema = z.object({
      endpoint: z.string().url().refine((value) => new URL(value).protocol === 'https:', 'Push endpoint must use HTTPS.'),
      expirationTime: z.number().nullable().optional(),
      keys: z.object({ p256dh: text(20, 200), auth: text(10, 100) }),
    });
    const subscription = subscriptionSchema.parse(body) as StoredPushSubscription;
    const existing = d().pushSubscriptions[user.id] ?? [];
    d().pushSubscriptions[user.id] = [
      ...existing.filter((item) => item.endpoint !== subscription.endpoint),
      subscription,
    ].slice(-10);
    store.save();
    return { ok: true };
  });
  route('DELETE', '/api/push/subscriptions', [...ROLES], ({ user, body }) => {
    const { endpoint } = z.object({ endpoint: z.string().url() }).parse(body);
    d().pushSubscriptions[user.id] = (d().pushSubscriptions[user.id] ?? []).filter((item) => item.endpoint !== endpoint);
    store.save();
    return { ok: true };
  });

  // ---------- shared ----------
  route('GET', '/api/me', [...ROLES], ({ user }) => publicUser(user));
  route('GET', '/api/fence', [...ROLES], () => d().fence);
  route('GET', '/api/broadcasts', [...ROLES], () => d().broadcasts.slice(-5).reverse());

  // ---------- student ----------
  route('GET', '/api/student/status', ['STUDENT'], ({ user }) => {
    const events = d().events.filter((event) => event.studentId === user.id);
    const recent = events.filter((event) => event.at >= now() - 30 * 86_400_000);
    const entryEvents = recent.filter((event) => event.type === 'ENTRY');
    return {
      presence: d().presence[user.id] ?? blankPresence(user.id),
      proctor: user.proctorId ? find(user.proctorId)?.name : undefined,
      pass: activePass(user.id),
      events: events.slice(-60).reverse(),
      attendanceSummary: {
        periodDays: 30,
        daysPresent: new Set(entryEvents.map((event) => campusDateKey(event.at))).size,
        entries: entryEvents.length,
        exits: recent.filter((event) => event.type === 'EXIT').length,
      },
    };
  });
  route('POST', '/api/student/location-consent', ['STUDENT'], ({ user }) => {
    if (!user.locationConsentAt) {
      user.locationConsentAt = now();
      store.log(user.name, 'LOCATION_CONSENT_GRANTED', user.loginId);
    }
    store.save();
    return { consented: true };
  });
  route('PUT', '/api/student/profile', ['STUDENT'], ({ user, body }) => {
    const b = z.object({
      email: z.string().trim().email().max(120),
      phone: z.string().trim().max(20).optional().refine((value) => !value || value.length >= 8, 'Use at least 8 characters for a phone number.'),
    }).parse(body);
    user.email = b.email;
    if (b.phone !== undefined) user.phone = b.phone || undefined;
    store.log(user.name, 'STUDENT_PROFILE_UPDATED', `${user.loginId} contact details updated`);
    store.save();
    return publicUser(user);
  });
  route('GET', '/api/student/alerts', ['STUDENT'], ({ user }) =>
    d().alerts.filter((a) => a.studentId === user.id).slice(-50).reverse());
  route('GET', '/api/student/files/:kind', ['STUDENT'], ({ user, params }) => uploadedFile(user.id, params.kind));
  route('GET', '/api/student/issues', ['STUDENT'], ({ user }) =>
    d().issues.filter((issue) => issue.studentId === user.id).slice(-50).reverse());
  route('POST', '/api/student/issues', ['STUDENT'], ({ user, body }) => {
    throttle(`issue:${user.id}`, 10, 60 * 60_000);
    const b = z.object({ subject: text(3, 100), message: text(10, 2000) }).parse(body);
    const issue: IssueReport = { id: newId(), studentId: user.id, ...b, createdAt: now(), status: 'OPEN', remarks: [] };
    d().issues.push(issue);
    store.log(user.name, 'ISSUE_REPORTED', b.subject);
    const assigned = user.proctorId && find(user.proctorId)?.status === 'ACTIVE' ? [user.proctorId] : [];
    const recipients = assigned.length ? [...new Set(assigned)] : d().users.filter((u) => ['SECURITY', 'ADMIN'].includes(u.role) && u.status === 'ACTIVE').map((u) => u.id);
    for (const recipient of recipients) addNotification(recipient, 'ISSUE', 'Student issue reported', `${user.name}: ${b.subject}`);
    store.save();
    notify(user.id);
    return issue;
  });
  route('POST', '/api/student/emergency', ['STUDENT'], ({ user, body }) => {
    throttle(`emergency:${user.id}`, 5, 60_000);
    const { message } = z.object({ message: z.string().trim().max(200).optional() }).parse(body);
    const detail = message || 'Student requested immediate assistance.';
    addAlert(user.id, { kind: 'EMERGENCY', severity: 'critical', message: detail });
    const assigned = user.proctorId && find(user.proctorId)?.status === 'ACTIVE' ? [user.proctorId] : [];
    const security = d().users.filter((u) => ['SECURITY', 'ADMIN'].includes(u.role) && u.status === 'ACTIVE').map((u) => u.id);
    for (const recipient of new Set([...assigned, ...security]))
      addNotification(recipient, 'EMERGENCY', 'Student emergency', `${user.name}: ${detail}`);
    store.log(user.name, 'EMERGENCY_REPORTED', detail);
    store.save();
    notify(user.id);
    return { ok: true };
  });
  route('POST', '/api/location', ['STUDENT'], ({ user, body }) => {
    throttle(`loc:${user.id}`, 120, 60_000);
    const b = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().min(0).max(100_000), simulated: z.boolean().optional() }).parse(body);
    if (b.simulated && !config.demo) fail(403, 'Simulated locations are only allowed in demo mode.');
    const result = evaluate(d().presence[user.id] ?? blankPresence(user.id), { position: [b.lng, b.lat], accuracyM: b.accuracy }, now(), d().fence,
      { hasPass: !!activePass(user.id), skipSpeedCheck: b.simulated });
    if (result.accepted) {
      result.presence.locationStatus = 'DETECTED';
      result.presence.locationReason = undefined;
      result.presence.live = true;
    }
    apply(user.id, result);
    if (!result.accepted && result.reason !== 'GATE_HOLD')
      markLocationFailure(user.id, result.reason === 'IMPLAUSIBLE_SPEED' ? 'SUSPECTED_FAKE' : 'GPS_WEAK');
    if (result.accepted) void restoreLocation(user.id);
    return { accepted: result.accepted, reason: result.reason, zone: result.presence.zone, distanceM: result.distanceM };
  });
  route('POST', '/api/location/failure', ['STUDENT'], ({ user, body }) => {
    const { reason } = z.object({ reason: z.enum(locationReasons) }).parse(body);
    markLocationFailure(user.id, reason);
    store.log(user.name, 'LOCATION_READING_FAILED', locationReasonText[reason]);
    return { ok: true, reason };
  });
  route('GET', '/api/student/location-notifications', ['STUDENT'], ({ user }) =>
    d().locationCases.filter((item) => item.studentId === user.id).slice(-50).reverse().map((item) => ({
      id: item.id, reason: item.reason, startedAt: item.startedAt, resolvedAt: item.resolvedAt,
      notified: item.deliveries.map(({ recipientId: _recipientId, ...delivery }) => delivery),
    })));
  route('POST', '/api/student/guardian-invite', ['STUDENT'], ({ user }) => {
    const code = newId().replace(/-/g, '').slice(0, 10).toUpperCase();
    const codeHash = sha256(code);
    d().guardianInvites[codeHash] = { studentId: user.id, codeHash, expiresAt: now() + 24 * 60 * 60_000 };
    store.log(user.name, 'GUARDIAN_INVITE_CREATED', `${user.loginId}; expires in 24 hours`);
    store.save();
    return { code, expiresAt: d().guardianInvites[codeHash].expiresAt };
  });
  route('POST', '/api/guardian/verify', ['GUARDIAN'], ({ user, body }) => {
    const { code } = z.object({ code: text(8, 20) }).parse(body);
    if (!user.wardId) return fail(403, 'That invite code is invalid, expired or already used.');
    const codeHash = sha256(code.trim().toUpperCase());
    const invite = d().guardianInvites[codeHash];
    if (!invite || invite.studentId !== user.wardId || invite.usedAt || invite.expiresAt < now())
      fail(403, 'That invite code is invalid, expired or already used.');
    invite.usedAt = now();
    user.guardianVerified = true;
    store.log(user.name, 'GUARDIAN_VERIFIED', `linked to ${find(invite.studentId)?.loginId ?? invite.studentId}`);
    store.save();
    notify(invite.studentId);
    return { verified: true };
  });
  route('GET', '/api/passcode', ['STUDENT'], ({ user }) => {
    if (!config.demo) {
      const presence = d().presence[user.id];
      if (presence?.locationStatus !== 'DETECTED' || !presence.lastFixAt || now() - presence.lastFixAt > 120_000)
        fail(403, 'Gate pass access requires a current detected location. Turn on location and try again.');
    }
    return { usn: user.loginId, code: gateCode(user.id, config.secret, now()), expiresInMs: CODE_WINDOW_MS - (now() % CODE_WINDOW_MS) };
  });

  // ---------- gate passes ----------
  route('GET', '/api/passes', ['STUDENT', 'FACULTY', 'ADMIN'], ({ user }) =>
    (user.role === 'STUDENT' ? d().passes.filter((p) => p.studentId === user.id) : scoped(user, d().passes)).slice(-100).reverse().map(withName));
  route('POST', '/api/passes', ['STUDENT'], ({ user, body }) => {
    const presence = d().presence[user.id];
    if (!config.demo && (presence?.locationStatus !== 'DETECTED' || !presence.lastFixAt || now() - presence.lastFixAt > 120_000))
      fail(403, 'Gate pass access requires a current detected location. Turn on location and try again.');
    const b = z.object({ type: z.enum(['OUTING', 'LEAVE', 'LAB', 'SPORTS']), reason: text(5, 300), from: z.number().int(), to: z.number().int() }).parse(body);
    if (b.to <= b.from || b.to <= now()) fail(400, 'The end time must be after the start time and in the future.');
    if (b.to - b.from > 14 * 86_400_000) fail(400, 'A pass can cover at most 14 days.');
    if (d().passes.filter((p) => p.studentId === user.id && p.status === 'PENDING').length >= 3) fail(409, 'You already have 3 requests waiting.');
    d().passes.push({ id: newId(), studentId: user.id, status: 'PENDING', createdAt: now(), ...b });
    store.log(user.name, 'PASS_REQUESTED', `${b.type}: ${b.reason}`);
    const proctor = user.proctorId ? find(user.proctorId) : undefined;
    if (proctor?.status === 'ACTIVE') addNotification(proctor.id, 'PASS', 'Pass request', `${user.name} requested a ${b.type.toLowerCase()} pass.`);
    notify(user.id);
    return { ok: true };
  });
  route('POST', '/api/passes/:id', ['FACULTY', 'ADMIN'], ({ user, params, body }) => {
    const b = z.object({ approve: z.boolean() }).parse(body);
    const pass = scoped(user, d().passes).find((p) => p.id === params.id) ?? fail(404, 'Pass not found.');
    if (pass!.status !== 'PENDING') fail(409, 'This request was already decided.');
    pass!.status = b.approve ? 'APPROVED' : 'REJECTED';
    pass!.decidedBy = user.name;
    store.log(user.name, `PASS_${pass!.status}`, find(pass!.studentId)?.loginId ?? '');
    addNotification(pass!.studentId, 'PASS', `Pass ${pass!.status.toLowerCase()}`, `${user.name} ${b.approve ? 'approved' : 'rejected'} your ${pass!.type.toLowerCase()} request.`);
    notify(pass!.studentId);
    return pass;
  });

  // ---------- staff ----------
  route('GET', '/api/students', STAFF, ({ user, query }) => studentPage(user, query));
  route('GET', '/api/students/search', STAFF, ({ user, query }) => studentPage(user, query));
  route('GET', '/api/students/summary', STAFF, ({ user }) => {
    const scopedStudents = students(user);
    const counts = { INSIDE: 0, GRACE: 0, EXIT_PENDING: 0, OUTSIDE: 0, LOCATION_LOST: 0, UNKNOWN: 0 };
    const departmentCounts: Record<string, number> = Object.fromEntries(DEPARTMENTS.map((department) => [department, 0]));
    const insideByDepartment: Record<string, number> = Object.fromEntries(DEPARTMENTS.map((department) => [department, 0]));
    const yearCounts: Record<string, number> = Object.fromEntries([1, 2, 3, 4].map((year) => [year, 0]));
    const sectionCounts: Record<string, number> = Object.fromEntries(['A', 'B', 'C', 'D'].map((section) => [section, 0]));
    const observedZone = (student: User): Zone => {
      const presence = d().presence[student.id];
      return presence?.locationStatus && presence.locationStatus !== 'DETECTED' ? 'LOCATION_LOST' : presence?.zone ?? 'UNKNOWN';
    };
    for (const student of scopedStudents) counts[observedZone(student)]++;
    for (const student of scopedStudents) {
      if (student.yearOfStudy && String(student.yearOfStudy) in yearCounts) yearCounts[student.yearOfStudy]++;
      if (student.section && student.section in sectionCounts) sectionCounts[student.section]++;
      if (student.department && student.department in departmentCounts) {
        departmentCounts[student.department]++;
        if (observedZone(student) === 'INSIDE') insideByDepartment[student.department]++;
      }
    }
    return {
      total: scopedStudents.length, counts,
      reporting: scopedStudents.filter((student) => d().presence[student.id]?.lastFixAt !== null).length,
      departmentCounts, insideByDepartment,
      ...(user.role === 'ADMIN' ? {
        unassignedCount: scopedStudents.filter((student) => !student.proctorId).length,
        yearCounts, sectionCounts,
        facultyCount: d().users.filter((account) => account.role === 'FACULTY').length,
        securityCount: d().users.filter((account) => account.role === 'SECURITY').length,
        adminCount: d().users.filter((account) => account.role === 'ADMIN').length,
      } : {}),
    };
  });
  route('GET', '/api/students/:id', ['FACULTY', 'SECURITY', 'ADMIN'], ({ user, params }) => {
    const s = user.role === 'ADMIN'
      ? d().users.find((candidate) => candidate.id === params.id && candidate.role === 'STUDENT' && candidate.status === 'ACTIVE') ?? fail(404, 'Student not found.')
      : visibleStudent(user, params.id);
    return {
      student: row(s, user),
      events: d().events.filter((e) => e.studentId === s.id).slice(-100).reverse(),
      passes: d().passes.filter((pass) => pass.studentId === s.id).slice(-100).reverse(),
    };
  });
  route('GET', '/api/events', ['FACULTY', 'SECURITY', 'ADMIN'], ({ user }) => (user.role === 'ADMIN'
    ? d().events.filter((event) => d().users.some((student) => student.id === event.studentId && student.role === 'STUDENT' && student.status === 'ACTIVE'))
    : scoped(user, d().events)).slice(-500).reverse().map(withName));
  route('GET', '/api/issues', STAFF, ({ user }) => scoped(user, d().issues).slice(-100).reverse().map(withName));
  route('POST', '/api/issues/:id/remarks', STAFF, ({ user, params, body }) => {
    const { message } = z.object({ message: text(2, 1000) }).parse(body);
    const issue = scoped(user, d().issues).find((item) => item.id === params.id) ?? fail(404, 'Issue not found.');
    issue!.remarks.push({ id: newId(), authorId: user.id, authorName: user.name, role: user.role, message, at: now() });
    issue!.status = 'REVIEWED';
    store.log(user.name, 'ISSUE_REMARKED', `${find(issue!.studentId)?.loginId ?? issue!.studentId}: ${message}`);
    addNotification(issue!.studentId, 'ISSUE', 'Your issue received a response', message);
    store.save();
    notify(issue!.studentId);
    return issue;
  });
  const alertVisibleTo = (alert: Alert, user: User) => {
    if (alert.escalationStage === 'STUDENT') return false;
    if (alert.escalationStage === 'FACULTY')
      return user.role === 'FACULTY';
    return true;
  };
  route('GET', '/api/alerts', STAFF, ({ user }) =>
    scoped(user, d().alerts.filter((a) => alertVisibleTo(a, user))).slice(-100).reverse().map(withName));
  route('GET', '/api/security/activity', ['SECURITY'], ({ user }) =>
    d().audit.filter((entry) => entry.actor === user.name
      && /^(SCAN_|LANE_|VISITOR_|BROADCAST|STUDENT_FLAGGED)/.test(entry.action)).slice(-100).reverse());
  route('POST', '/api/alerts/:id/ack', STAFF, ({ user, params }) => {
    const a = scoped(user, d().alerts.filter((x) => alertVisibleTo(x, user))).find((x) => x.id === params.id) ?? fail(404, 'Alert not found.');
    if (!a!.ackAt) { a!.ackAt = now(); a!.ackBy = user.name; store.log(user.name, 'ALERT_ACKNOWLEDGED', `${a!.kind} ${find(a!.studentId)?.loginId}`); notify(a!.studentId); }
    return a;
  });

  // ---------- gate ----------
  const usedCodes = new Set<string>();
  route('GET', '/api/lanes', GATE, () => d().lanes);
  route('POST', '/api/lanes/:id', GATE, ({ user, params, body }) => {
    const { action } = z.object({ action: z.enum(['lock', 'unlock', 'raise']) }).parse(body);
    const lane = d().lanes.find((l) => l.id === params.id) ?? fail(404, 'Lane not found.');
    if (action === 'raise') { if (lane!.locked) fail(409, 'Unlock the lane first.'); lane!.openUntil = now() + 8000; }
    else { lane!.locked = action === 'lock'; lane!.openUntil = 0; }
    store.log(user.name, `LANE_${action.toUpperCase()}`, lane!.name);
    notify();
    return lane;
  });
  route('POST', '/api/gate/scan', GATE, ({ user, body }) => {
    throttle(`scan:${user.id}`, 60, 60_000);
    const b = z.object({ usn: text(), code: z.string().regex(/^\d{6}$/, 'The code has 6 digits'), laneId: text() }).parse(body);
    const lane = d().lanes.find((l) => l.id === b.laneId) ?? fail(404, 'Lane not found.');
    const s = students(user).find((x) => x.loginId === b.usn.toUpperCase()) ?? fail(404, 'No active student with that USN.');
    // Limits guessing of one student's code.
    throttle(`code:${s!.id}`, 10, 60_000);
    const deny = (reason: string) => {
      addAlert(s!.id, { kind: 'DENIED_SCAN', severity: 'warning', message: `${reason} (${lane!.name})` });
      store.log(user.name, 'SCAN_DENIED', `${s!.loginId}: ${reason}`);
      notify(s!.id);
      return { approved: false, reason, student: row(s!, user) };
    };
    if (lane!.locked) return deny('Lane is locked');
    const presence = d().presence[s!.id];
    if (!config.demo && (presence?.locationStatus !== 'DETECTED' || !presence.lastFixAt || now() - presence.lastFixAt > 120_000))
      return deny('Student location is not detected or has been lost');
    if (!checkGateCode(b.code, s!.id, config.secret, now())) return deny('Code is wrong or expired');
    const key = `${s!.id}:${b.code}`;
    if (usedCodes.has(key)) return deny('Code was already used');
    const pass = activePass(s!.id), time = campusClock(now()), f = d().fence;
    if (lane!.direction === 'OUT' && !pass && !withinHours(time, f.gateOpen, f.gateClose)) return deny(`Exit hours are ${f.gateOpen}–${f.gateClose}; a pass is required`);
    usedCodes.add(key);
    setTimeout(() => usedCodes.delete(key), CODE_WINDOW_MS * 3).unref();
    const entry = lane!.direction === 'IN';
    const late = entry && !pass && !withinHours(time, f.gateOpen, f.curfew);
    const zone: Zone = entry ? 'INSIDE' : 'OUTSIDE';
    const prev = d().presence[s!.id] ?? blankPresence(s!.id);
    // A gate scan proves a crossing, not that the phone is reporting, so GPS tracking state restarts.
    apply(s!.id, {
      accepted: true, alerts: late ? [{ kind: 'FLAGGED', severity: 'warning', message: `Late entry at ${time}.` }] : [],
      presence: { ...prev, zone, since: now(), live: false, outsideSince: undefined, outsideSamples: 0, holdUntil: entry ? undefined : now() + 180_000 },
      events: [{ type: entry ? 'ENTRY' : 'EXIT', source: 'GATE', zone, gate: lane!.name, permitted: !late, note: late ? 'Late entry verified at gate' : `${entry ? 'Entry' : 'Exit'} verified at gate` }],
    });
    lane!.openUntil = now() + 5000;
    store.log(user.name, 'SCAN_APPROVED', `${s!.loginId} ${entry ? 'IN' : 'OUT'} ${lane!.name}`);
    return { approved: true, reason: late ? 'Late entry recorded' : `${entry ? 'Entry' : 'Exit'} approved`, student: row(s!, user) };
  });
  route('POST', '/api/gate/flag', GATE, ({ user, body }) => {
    const b = z.object({ studentId: text(), note: text(3, 200) }).parse(body);
    const s = visibleStudent(user, b.studentId);
    addAlert(s.id, { kind: 'FLAGGED', severity: 'warning', message: b.note });
    store.log(user.name, 'STUDENT_FLAGGED', `${s.loginId}: ${b.note}`);
    notify(s.id);
    return { ok: true };
  });
  route('GET', '/api/visitors', GATE, () => d().visitors.slice(-50).reverse());
  route('POST', '/api/visitors', GATE, ({ user, body }) => {
    const b = z.object({ name: text(2, 80), vehicle: z.string().trim().max(20), purpose: text(3, 200) }).parse(body);
    d().visitors.push({ id: newId(), ...b, inAt: now(), loggedBy: user.name });
    store.log(user.name, 'VISITOR_IN', b.name); notify();
    return { ok: true };
  });
  route('POST', '/api/visitors/:id/depart', GATE, ({ user, params }) => {
    const v = d().visitors.find((x) => x.id === params.id) ?? fail(404, 'Visitor not found.');
    if (!v!.outAt) { v!.outAt = now(); store.log(user.name, 'VISITOR_OUT', v!.name); notify(); }
    return v;
  });
  route('POST', '/api/broadcast', GATE, ({ user, body }) => {
    const { message } = z.object({ message: text(5, 280) }).parse(body);
    d().broadcasts.push({ id: newId(), message, at: now(), by: user.name });
    store.log(user.name, 'BROADCAST', message);
    for (const recipient of d().users.filter((u) => u.status === 'ACTIVE'))
      addNotification(recipient.id, 'BROADCAST', 'Campus announcement', message);
    notify(undefined, { type: 'broadcast', message, by: user.name });
    return { ok: true };
  });

  // ---------- admin ----------
  route('PUT', '/api/fence', ['ADMIN'], ({ user, body }) => {
    const b = z.object({
      baseVersion: z.number().int(),
      vertices: z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])).max(200),
      graceMeters: z.number().min(0).max(500), exitWindowSec: z.number().int().min(0).max(600),
      studentRecoverySec: z.number().int().min(60).max(86_400), staffRecoverySec: z.number().int().min(60).max(86_400),
      minSamples: z.number().int().min(1).max(20),
      maxAccuracyM: z.number().min(5).max(500), maxSpeedKmh: z.number().min(5).max(300), lostAfterSec: z.number().int().min(60).max(86_400),
      gateOpen: clock, gateClose: clock, curfew: clock,
    }).parse(body);
    const { baseVersion, ...fields } = b;
    if (baseVersion !== d().fence.version) fail(409, 'Someone else published a newer boundary. Reload and try again.');
    const problem = boundaryProblem(fields.vertices);
    if (problem) fail(400, problem);
    d().fence = { ...fields, version: baseVersion + 1, publishedBy: user.name, publishedAt: now() };
    store.log(user.name, 'GEOFENCE_PUBLISHED', `v${d().fence.version}, ${fields.vertices.length} points, ${fields.graceMeters} m grace; recovery ${fields.studentRecoverySec}/${fields.staffRecoverySec} s`);
    notify();
    return d().fence;
  });
  route('GET', '/api/location-settings', ['ADMIN'], () => d().locationSettings);
  route('PUT', '/api/location-settings', ['ADMIN'], ({ user, body }) => {
    const settings = z.object({
      warnAfterMin: z.number().int().min(1).max(60),
      escalateAfterMin: z.number().int().min(2).max(240),
      reminderEveryMin: z.number().int().min(30).max(1440),
      retentionDays: z.number().int().min(1).max(30),
      alertReasons: z.array(z.enum(locationReasons)).max(locationReasons.length),
    }).refine((value) => value.escalateAfterMin > value.warnAfterMin, 'Escalation time must be after the warning time.').parse(body);
    d().locationSettings = { ...settings, alertReasons: [...new Set(settings.alertReasons)] };
    store.log(user.name, 'LOCATION_SETTINGS_UPDATED', JSON.stringify(d().locationSettings));
    store.save();
    return d().locationSettings;
  });
  route('GET', '/api/location-cases', ['ADMIN'], () => d().locationCases.filter((item) => !item.resolvedAt).map((item) => {
    const student = find(item.studentId);
    return {
      id: item.id, student: student?.name ?? 'Unknown', loginId: student?.loginId ?? '',
      reason: item.reason, startedAt: item.startedAt, durationMs: now() - item.startedAt,
      notified: item.deliveries.map(({ recipientId: _recipientId, ...delivery }) => delivery),
    };
  }).sort((a, b) => a.startedAt - b.startedAt));
  route('GET', '/api/audit', ['ADMIN'], () => ({ intact: store.auditIntact(), entries: d().audit.slice(-200).reverse() }));
  route('GET', '/api/users', ['ADMIN'], ({ query }) => {
    const params = z.object({
      q: z.string().trim().max(80).optional(),
      role: z.enum(ROLES).optional(),
      status: z.enum(['ACTIVE', 'PENDING', 'REJECTED', 'DISABLED']).optional(),
      page: z.coerce.number().int().min(1).max(100_000).optional(),
    }).parse(Object.fromEntries(query.entries()));
    const q = params.q?.toLocaleLowerCase() ?? '';
    const matching = d().users.filter((user) =>
      (!params.role || user.role === params.role) && (!params.status || user.status === params.status)
      && (!q || `${user.name} ${user.loginId} ${user.department ?? ''} ${user.email ?? ''}`.toLocaleLowerCase().includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name));
    const page = params.page ?? 1, pageSize = 25;
    return { items: matching.slice((page - 1) * pageSize, page * pageSize).map(publicUser), total: matching.length, page, pageSize, pages: Math.ceil(matching.length / pageSize) };
  });
  route('GET', '/api/proctors', ['ADMIN'], () => {
    const activeStudents = d().users.filter((u) => u.role === 'STUDENT' && u.status === 'ACTIVE' && u.academicStatus !== 'PASSED_OUT');
    const counts = new Map<string, number>();
    for (const student of activeStudents) if (student.proctorId) counts.set(student.proctorId, (counts.get(student.proctorId) ?? 0) + 1);
    const faculty = d().users.filter((u) => u.role === 'FACULTY' && u.status !== 'REJECTED').map((f) => ({
      ...publicUser(f), studentCount: counts.get(f.id) ?? 0,
    }));
    const years = yearCounts();
    return {
      faculty,
      facultyAssignmentsConfirmed: d().facultyAssignmentsConfirmed,
      years: [1, 2, 3, 4].map((year) => {
        const cohort = activeStudents.filter((s) => s.yearOfStudy === year);
        const unassigned = cohort.filter((s) => !s.proctorId).length;
        const freeSeats = faculty.filter((f) => f.status === 'ACTIVE' && f.assignedYear === year).reduce((sum, f) => sum + Math.max(0, 20 - f.studentCount), 0);
        return { year, studentCount: years[year as StudyYear], unassignedCount: unassigned, extraFacultyNeeded: Math.ceil(Math.max(0, unassigned - freeSeats) / 20) };
      }),
      passedOutCount: d().users.filter((u) => u.role === 'STUDENT' && u.academicStatus === 'PASSED_OUT').length,
      audit: d().audit.slice(-50).reverse(),
    };
  });
  route('GET', '/api/proctors/roster', ['ADMIN'], ({ query }) => {
    const params = z.object({
      q: z.string().trim().max(80).optional(),
      year: z.coerce.number().int().min(1).max(4).optional(),
      department: z.string().max(80).optional(),
      section: z.enum(['ALL', 'A', 'B', 'C', 'D']).optional(),
      facultyId: z.string().max(100).optional(),
      assignment: z.enum(['ALL', 'ASSIGNED', 'UNASSIGNED', 'PASSED_OUT']).optional(),
      page: z.coerce.number().int().min(1).max(100_000).optional(),
      export: z.enum(['0', '1']).optional(),
    }).parse(Object.fromEntries(query.entries()));
    if (params.department && params.department !== 'ALL' && !DEPARTMENTS.includes(params.department))
      fail(400, 'Choose a valid department.');
    const q = params.q?.toLocaleLowerCase() ?? '';
    const passedOut = params.assignment === 'PASSED_OUT';
    const matching = d().users.filter((student) => {
      if (student.role !== 'STUDENT' || student.status !== 'ACTIVE') return false;
      if (passedOut ? student.academicStatus !== 'PASSED_OUT' : student.academicStatus === 'PASSED_OUT') return false;
      if (!passedOut && params.year && student.yearOfStudy !== params.year) return false;
      if (params.department && params.department !== 'ALL' && student.department !== params.department) return false;
      if (params.section && params.section !== 'ALL' && student.section !== params.section) return false;
      if (params.facultyId && params.facultyId !== 'ALL' && student.proctorId !== params.facultyId) return false;
      if (params.assignment === 'ASSIGNED' && !student.proctorId || params.assignment === 'UNASSIGNED' && student.proctorId) return false;
      const facultyName = student.proctorId ? find(student.proctorId)?.name ?? '' : '';
      return !q || `${student.name} ${student.loginId} ${student.department ?? ''} ${student.section ?? ''} ${facultyName}`.toLocaleLowerCase().includes(q);
    }).sort((a, b) => a.name.localeCompare(b.name));
    const page = params.page ?? 1;
    const pageSize = params.export === '1' ? Math.max(matching.length, 1) : 25;
    const pageItems = params.export === '1' ? matching : matching.slice((page - 1) * pageSize, page * pageSize);
    const items = pageItems.map((student) => ({
      ...publicUser(student), proctorName: student.proctorId ? find(student.proctorId)?.name : undefined,
    }));
    return { items, total: matching.length, page, pageSize, pages: params.export === '1' ? 1 : Math.ceil(matching.length / pageSize) };
  });
  route('POST', '/api/proctors/assignments', ['ADMIN'], ({ user, body }) => {
    const { assignments } = z.object({
      assignments: z.array(z.object({ studentId: text(), facultyId: z.string().nullable() })).min(1).max(5000),
    }).parse(body);
    if (new Set(assignments.map((item) => item.studentId)).size !== assignments.length)
      fail(400, 'A student can appear only once in a bulk assignment.');
    const updateByStudent = new Map<string, string | undefined>();
    for (const assignment of assignments) {
      const student = find(assignment.studentId) ?? fail(404, 'An active student in this assignment was not found.');
      if (student.role !== 'STUDENT' || student.status !== 'ACTIVE' || student.academicStatus === 'PASSED_OUT')
        fail(404, 'An active student in this assignment was not found.');
      if (assignment.facultyId === null) {
        updateByStudent.set(student.id, undefined);
        continue;
      }
      if (!d().facultyAssignmentsConfirmed) fail(409, 'Confirm faculty year assignments before assigning students.');
      const faculty = find(assignment.facultyId) ?? fail(400, 'Choose an active faculty member.');
      if (faculty.role !== 'FACULTY' || faculty.status !== 'ACTIVE') fail(400, 'Choose an active faculty member.');
      if (faculty.assignedYear !== student.yearOfStudy) fail(409, `${faculty.name} is not assigned to the student's year.`);
      updateByStudent.set(student.id, faculty.id);
    }
    const counts = new Map<string, number>();
    for (const student of d().users.filter((u) => u.role === 'STUDENT' && u.status === 'ACTIVE' && u.academicStatus !== 'PASSED_OUT')) {
      const facultyId = updateByStudent.has(student.id) ? updateByStudent.get(student.id) : student.proctorId;
      if (facultyId) counts.set(facultyId, (counts.get(facultyId) ?? 0) + 1);
    }
    if ([...counts.values()].some((count) => count > 20)) fail(409, 'A proctor can be assigned at most 20 students.');
    let changed = 0;
    for (const [studentId, facultyId] of updateByStudent) {
      const student = find(studentId)!;
      if (student.proctorId !== facultyId) {
        changed++;
        store.log(user.name, facultyId ? 'PROCTOR_ASSIGNED' : 'PROCTOR_REMOVED',
          `${student.loginId}${facultyId ? ` -> ${find(facultyId)?.loginId ?? facultyId}` : ''}`);
      }
      student.proctorId = facultyId;
      student.proctorAssignmentReviewed = true;
    }
    store.log(user.name, 'PROCTOR_BULK_ASSIGNMENT', `${changed} student assignments updated`);
    store.save();
    notify();
    return { updated: changed };
  });
  route('POST', '/api/proctors/auto-preview', ['ADMIN'], () => {
    if (!d().facultyAssignmentsConfirmed) fail(409, 'Confirm faculty year assignments before auto-assigning students.');
    const faculty = activeFaculty();
    const projected = new Map(faculty.map((f) => [f.id, d().users.filter((s) => s.role === 'STUDENT' && s.status === 'ACTIVE' && s.academicStatus !== 'PASSED_OUT' && s.proctorId === f.id).length]));
    const pending = d().users.filter((s) => s.role === 'STUDENT' && s.status === 'ACTIVE' && s.academicStatus !== 'PASSED_OUT' && !s.proctorId)
      .sort((a, b) => (a.yearOfStudy ?? 1) - (b.yearOfStudy ?? 1) || (a.department ?? '').localeCompare(b.department ?? '') || a.name.localeCompare(b.name));
    const assignments: { studentId: string; facultyId: string; studentName: string; department?: string; facultyName: string }[] = [];
    for (const student of pending) {
      const free = (candidate: User) => (projected.get(candidate.id) ?? 0) < 20;
      const regular = faculty.filter((f) => f.assignedYear === student.yearOfStudy && f.department === student.department
        && !f.reserveFaculty && f.section === student.section && free(f));
      const alternatives = faculty.filter((f) => f.assignedYear === student.yearOfStudy && f.department === student.department && free(f));
      const selected = [...(regular.length ? regular : alternatives)].sort((a, b) =>
        (projected.get(a.id) ?? 0) - (projected.get(b.id) ?? 0) || a.name.localeCompare(b.name))[0];
      if (!selected) continue;
      assignments.push({ studentId: student.id, facultyId: selected.id, studentName: student.name, department: student.department, facultyName: selected.name });
      projected.set(selected.id, (projected.get(selected.id) ?? 0) + 1);
    }
    return { assignments, unassignedStudentIds: pending.filter((s) => !assignments.some((a) => a.studentId === s.id)).map((s) => s.id) };
  });
  route('POST', '/api/proctors/confirm-faculty', ['ADMIN'], ({ user }) => {
    if (activeFaculty().some((faculty) => !faculty.assignedYear)) fail(409, 'Assign every active faculty member to a year first.');
    if (activeFaculty().some((faculty) => !faculty.reserveFaculty && !['A', 'B', 'C', 'D'].includes(faculty.section ?? '')))
      fail(409, 'Assign every active faculty member to a section or mark them as reserve.');
    d().facultyAssignmentsConfirmed = true;
    store.log(user.name, 'FACULTY_YEAR_ASSIGNMENTS_CONFIRMED', `${activeFaculty().length} faculty members`);
    store.save();
    notify();
    return { confirmed: true };
  });
  route('POST', '/api/academic-year/promote-preview', ['ADMIN'], () => ({
    counts: yearCounts(),
    facultyAssignmentsConfirmed: d().facultyAssignmentsConfirmed,
    passedOutCount: d().users.filter((u) => u.role === 'STUDENT' && u.status === 'ACTIVE' && u.academicStatus !== 'PASSED_OUT' && u.yearOfStudy === 4).length,
  }));
  route('POST', '/api/academic-year/promote', ['ADMIN'], ({ user, body }) => {
    const { counts, confirm } = z.object({
      counts: z.record(z.string(), z.number().int().nonnegative()),
      confirm: z.literal(true),
    }).parse(body);
    const current = yearCounts();
    if ([1, 2, 3, 4].some((year) => counts[String(year)] !== current[year as StudyYear]))
      fail(409, 'The student roster changed after preview. Review the promotion again.');
    const active = d().users.filter((u) => u.role === 'STUDENT' && u.status === 'ACTIVE' && u.academicStatus !== 'PASSED_OUT');
    for (const student of active) {
      if (student.yearOfStudy === 4) {
        student.academicStatus = 'PASSED_OUT';
        student.proctorId = undefined;
        student.proctorAssignmentReviewed = true;
      } else {
        student.yearOfStudy = ((student.yearOfStudy ?? 1) + 1) as StudyYear;
        student.proctorId = undefined;
        student.proctorAssignmentReviewed = true;
      }
    }
    d().facultyAssignmentsConfirmed = false;
    store.log(user.name, 'ACADEMIC_YEAR_PROMOTED', `${active.length} students advanced; year 4 marked passed out; faculty assignments require confirmation`);
    store.save();
    notify();
    return { promoted: active.length, passedOut: current[4] };
  });
  route('POST', '/api/users/:id', ['ADMIN'], ({ user, params, body }) => {
    const b = z.object({
      approve: z.boolean().optional(), proctorId: z.string().optional(), wardId: z.string().optional(),
      assignedYear: z.coerce.number().int().min(1).max(4).nullable().optional(),
      facultySection: z.enum(['A', 'B', 'C', 'D', 'RESERVE']).optional(),
      enabled: z.boolean().optional(),
    }).parse(body);
    const u = find(params.id) ?? fail(404, 'User not found.');
    if (b.approve !== undefined) {
      if (u!.status !== 'PENDING') fail(409, 'Already decided.');
      if (b.approve && u!.role === 'FACULTY' && !u!.assignedYear)
        fail(409, 'Assign this faculty member to a year before approving the account.');
      u!.status = b.approve ? 'ACTIVE' : 'REJECTED';
      store.log(user.name, b.approve ? 'ACCOUNT_APPROVED' : 'ACCOUNT_REJECTED', u!.loginId);
      if (b.approve && u!.role === 'STUDENT') assignApprovedStudent(u!, user);
    }
    if (b.proctorId !== undefined) {
      setProctor(u!, b.proctorId || undefined);
      store.log(user.name, b.proctorId ? 'PROCTOR_ASSIGNED' : 'PROCTOR_REMOVED', `${u!.loginId}${b.proctorId ? ` -> ${b.proctorId}` : ''}`);
    }
    if (b.assignedYear !== undefined) {
      if (u!.role !== 'FACULTY') fail(400, 'Only faculty members can be assigned to a year.');
      const year = (b.assignedYear ?? undefined) as StudyYear | undefined;
      if (d().users.some((student) => student.role === 'STUDENT' && student.proctorId === u!.id && student.academicStatus !== 'PASSED_OUT' && student.yearOfStudy !== year))
        fail(409, 'Transfer or unassign this faculty member’s students before changing their year.');
      u!.assignedYear = year;
      store.log(user.name, 'FACULTY_YEAR_ASSIGNED', `${u!.loginId} -> ${year ?? 'unassigned'}`);
    }
    if (b.facultySection !== undefined) {
      if (u!.role !== 'FACULTY') fail(400, 'Only faculty members can be assigned a section.');
      u!.reserveFaculty = b.facultySection === 'RESERVE';
      u!.section = b.facultySection === 'RESERVE' ? undefined : b.facultySection;
      store.log(user.name, 'FACULTY_SECTION_ASSIGNED', `${u!.loginId} -> ${b.facultySection}`);
    }
    if (b.enabled !== undefined) {
      if (u!.role !== 'SECURITY') fail(400, 'Only security accounts can be enabled or disabled here.');
      if (u!.status !== 'ACTIVE' && u!.status !== 'DISABLED') fail(409, 'Only an existing security account can be toggled.');
      const nextStatus = b.enabled ? 'ACTIVE' : 'DISABLED';
      if (u!.status !== nextStatus) {
        u!.status = nextStatus;
        u!.authVersion = (u!.authVersion ?? 0) + 1;
        store.log(user.name, b.enabled ? 'SECURITY_ACCOUNT_ENABLED' : 'SECURITY_ACCOUNT_DISABLED', u!.loginId);
        if (!b.enabled) {
          for (const [socket, userId] of sockets) if (userId === u!.id) socket.close(4001, 'Account disabled');
        }
      }
    }
    store.save();
    notify();
    return publicUser(u!);
  });
  // Security and guardian accounts cannot self-register; an administrator creates them.
  route('POST', '/api/accounts', ['ADMIN'], ({ user, body }) => {
    const base = { name: text(2, 80), loginId: text(4, 30), password: z.string().min(10, 'Use at least 10 characters').max(200) };
    const b = z.discriminatedUnion('role', [
      z.object({ role: z.literal('SECURITY'), ...base }),
      z.object({
        role: z.literal('GUARDIAN'), ...base, wardId: text(),
        email: z.string().email().max(120).optional(), phone: text(8, 20).optional(),
      }).refine((value) => !!value.email || !!value.phone, 'A guardian needs an email address or phone number for alert messages.'),
    ]).parse(body);
    if (b.role === 'GUARDIAN' && find(b.wardId)?.role !== 'STUDENT') fail(400, 'Choose a student.');
    const { password, ...fields } = b;
    const loginId = b.loginId.toUpperCase();
    if (d().users.some((u) => u.loginId === loginId)) fail(409, 'That ID is already registered.');
    d().users.push({ ...fields, ...(b.role === 'GUARDIAN' ? { guardianVerified: false } : {}), loginId, id: newId(), status: 'ACTIVE', passwordHash: hashPassword(password) });
    store.log(user.name, 'ACCOUNT_CREATED', `${b.role} ${loginId}`); notify();
    return { ok: true };
  });

  // ---------- guardian: zones and gate events only, never coordinates ----------
  route('GET', '/api/guardian', ['GUARDIAN'], ({ user }) => {
    const s = find(user.wardId ?? '') ?? fail(404, 'No student is linked to this account.');
    if (!user.guardianVerified) fail(403, 'Verify your guardian invite code before viewing student information.');
    const p = d().presence[s!.id] ?? blankPresence(s!.id);
    return {
      student: { name: s!.name },
      since: p.since, lastFixAt: p.lastFixAt, locationStatus: p.locationStatus ?? 'NOT_DETECTED',
      locationReason: p.locationReason ?? null,
    };
  });

  // ---------- HTTP plumbing ----------
  const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
  const SECURITY_HEADERS = {
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'",
  };
  function readBody(req: http.IncomingMessage) {
    return new Promise<unknown>((resolve, reject) => {
      let size = 0; const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => { size += c.length; if (size > 64_000) { reject(new HttpError(413, 'Request is too large.')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch { reject(new HttpError(400, 'Invalid JSON.')); } });
      req.on('error', reject);
    });
  }
  function authenticate(token: string) {
    const claims = verifyJwt(token, config.secret);
    const u = claims && find(claims.sub);
    return u && u.status === 'ACTIVE' && u.role === claims!.role
      && (u.authVersion ?? 0) === (claims!.authVersion ?? 0) ? u : null;
  }
  const server = http.createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      if (body && typeof body === 'object' && 'path' in body && 'mimeType' in body && 'filename' in body) {
        const file = body as FileResponse;
        res.writeHead(status, {
          ...SECURITY_HEADERS, 'Content-Type': file.mimeType, 'Content-Disposition': `${file.mimeType === 'application/pdf' ? 'attachment' : 'inline'}; filename="${file.filename}"`,
          'Cache-Control': 'no-store', 'Content-Length': String(fs.statSync(file.path).size),
        });
        fs.createReadStream(file.path).on('error', (error) => {
          console.error('Could not stream student file:', error);
          if (!res.headersSent) send(500, { error: 'Could not read the file.' });
          else res.destroy(error);
        }).pipe(res);
        return;
      }
      res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (!url.pathname.startsWith('/api/')) {
        const root = options.webDir;
        if (!root || req.method !== 'GET') return send(404, { error: 'Not found.' });
        let file = path.join(root, path.normalize(url.pathname));
        if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) file = path.join(root, 'index.html');
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
        return void fs.createReadStream(file).pipe(res);
      }
      for (const r of routes) {
        const m = r.method === req.method && url.pathname.match(r.pattern);
        if (!m) continue;
        let user = undefined as unknown as User;
        if (r.roles !== 'public') {
          user = authenticate((req.headers.authorization ?? '').replace(/^Bearer /, '')) ?? fail(401, 'Please sign in again.')!;
          if (!r.roles.includes(user.role)) fail(403, 'Your role does not allow this.');
          if (user.role === 'STUDENT' && !config.demo) {
            const allowedBeforeLocation = new Set([
              'GET /api/me', 'GET /api/student/status', 'GET /api/student/location-notifications',
              'POST /api/student/location-consent', 'POST /api/location', 'POST /api/location/failure',
              'POST /api/student/guardian-invite',
            ]);
            const requestKey = `${req.method} ${url.pathname}`;
            const allowedWithoutConsent = new Set([
              'GET /api/me', 'GET /api/student/status', 'GET /api/student/location-notifications',
              'POST /api/student/location-consent',
            ]);
            if (!user.locationConsentAt && !allowedWithoutConsent.has(requestKey))
              fail(403, 'Review and accept location sharing before continuing.');
            if (!allowedBeforeLocation.has(requestKey)) {
              const presence = d().presence[user.id];
              if (presence?.locationStatus !== 'DETECTED' || !presence.lastFixAt || now() - presence.lastFixAt > 120_000)
                fail(403, 'A current location fix is required before using CampusPulse. Allow location and try again.');
            }
          }
        }
        let body: unknown = {}, files: IncomingFile[] = [];
        if (req.method !== 'GET') {
          const contentType = req.headers['content-type'] ?? '';
          if (r.multipart && contentType.toLowerCase().startsWith('multipart/form-data')) {
            const multipart = await readMultipart(req);
            body = multipart.fields;
            files = multipart.files;
          } else body = await readBody(req);
        }
        const params = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]]));
        return send(200, await r.handler({ user, params, query: url.searchParams, body, files, ip: req.socket.remoteAddress ?? '' }));
      }
      send(404, { error: 'Not found.' });
    } catch (e) {
      if (e instanceof z.ZodError) return send(400, { error: e.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ') });
      if (e instanceof HttpError) return send(e.status, { error: e.message });
      console.error(e);
      send(500, { error: 'Something went wrong on the server.' });
    }
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
  wss.on('connection', (socket) => {
    const timeout = setTimeout(() => socket.close(4001), 5000);
    socket.on('message', (raw) => {
      let msg: { type?: string; token?: string };
      try { msg = JSON.parse(String(raw)); } catch { return socket.close(4000); }
      const u = msg?.type === 'auth' ? authenticate(String(msg.token)) : null;
      if (!u) return socket.close(4001);
      clearTimeout(timeout);
      sockets.set(socket, u.id);
      socket.send(JSON.stringify({ type: 'ready' }));
    });
    socket.on('close', () => { clearTimeout(timeout); sockets.delete(socket); });
  });

  function sweep() {
    for (const p of Object.values(d().presence)) {
      const r = expire(p, now(), d().fence);
      if (r) apply(p.studentId, r);
      if (p.lastFixAt && p.locationStatus === 'DETECTED' && now() - p.lastFixAt > 45_000)
        markLocationFailure(p.studentId, 'STALE');
      const current = d().presence[p.studentId];
      if (current?.lastFixAt && now() - current.lastFixAt >= d().fence.lostAfterSec * 1000) {
        current.zone = 'LOCATION_LOST';
        current.locationStatus = 'LOST';
      }
      const item = activeLocationCase(p.studentId), student = find(p.studentId);
      if (!item || !student || student.status !== 'ACTIVE') continue;
      if (!item.studentWarnedAt && now() - item.startedAt >= d().locationSettings.warnAfterMin * 60_000)
        beginLocationEscalation(item, student);
      if (!item.escalatedAt && item.studentWarnedAt && now() - item.startedAt >= d().locationSettings.escalateAfterMin * 60_000)
        void escalateLocationCase(item, student);
      else if (item.escalatedAt && d().locationSettings.alertReasons.includes(item.reason)
        && now() - (item.lastReminderAt ?? item.escalatedAt) >= d().locationSettings.reminderEveryMin * 60_000)
        void remindLocationRecipients(item, student);
    }
    for (const alert of d().alerts) {
      if (!alert.escalateAt || alert.escalateAt > now() || alert.resolvedAt || alert.ackAt) continue;
      if (alert.escalationStage === 'STUDENT') {
        const student = find(alert.studentId);
        const assigned = !!student?.proctorId && find(student.proctorId)?.status === 'ACTIVE';
        if (assigned) {
          alert.escalationStage = 'FACULTY';
          alert.escalateAt = now() + d().fence.staffRecoverySec * 1000;
          store.log('system', 'ALERT_ESCALATED_TO_FACULTY', `${alert.kind} ${student?.loginId ?? alert.studentId}`);
          addNotification(student!.proctorId!, 'ALERT', 'Student safety escalation', `${student?.name ?? 'A student'}: ${alert.message}`);
        } else {
          alert.escalationStage = 'SECURITY';
          alert.escalateAt = undefined;
          store.log('system', 'ALERT_ESCALATED_TO_SECURITY_NO_ASSIGNEE', `${alert.kind} ${student?.loginId ?? alert.studentId}`);
          for (const recipient of d().users.filter((u) => ['SECURITY', 'ADMIN'].includes(u.role) && u.status === 'ACTIVE'))
            addNotification(recipient.id, 'ALERT', 'Student safety escalation', `${student?.name ?? 'A student'}: ${alert.message}`);
        }
        notify(alert.studentId);
      } else if (alert.escalationStage === 'FACULTY') {
        alert.escalationStage = 'SECURITY';
        alert.escalateAt = undefined;
        store.log('system', 'ALERT_ESCALATED_TO_SECURITY', `${alert.kind} ${find(alert.studentId)?.loginId ?? alert.studentId}`);
        const student = find(alert.studentId);
        for (const recipient of d().users.filter((u) => ['SECURITY', 'ADMIN'].includes(u.role) && u.status === 'ACTIVE'))
          addNotification(recipient.id, 'ALERT', 'Unresolved student safety alert', `${student?.name ?? 'A student'}: ${alert.message}`);
        notify(alert.studentId);
      }
    }
    if (!config.demo) {
      const retention = d().locationSettings.retentionDays * 86_400_000;
      for (const presence of Object.values(d().presence)) {
        if (presence.lastFixAt && now() - presence.lastFixAt > retention) {
          presence.position = undefined;
          presence.accuracyM = undefined;
        }
      }
      d().events = d().events.filter((event) => event.source !== 'GPS' || now() - event.at <= retention);
      d().locationCases = d().locationCases.filter((item) => !item.resolvedAt || now() - item.resolvedAt <= retention);
    }
    for (const [k, v] of attempts) if (v.reset < now()) attempts.delete(k);
  }
  return { server, sweep, close: () => { wss.clients.forEach((c) => c.terminate()); wss.close(); server.close(); } };
}
