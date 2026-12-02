export const ROLES = ['STUDENT', 'FACULTY', 'SECURITY', 'ADMIN', 'GUARDIAN'] as const;
export type Role = (typeof ROLES)[number];
export type StudyYear = 1 | 2 | 3 | 4;
export type Zone = 'INSIDE' | 'GRACE' | 'EXIT_PENDING' | 'OUTSIDE' | 'LOCATION_LOST' | 'UNKNOWN';
export type LocationReason = 'PERMISSION_DENIED' | 'GPS_WEAK' | 'NO_INTERNET' | 'SERVICES_OFF' | 'STALE' | 'SUSPECTED_FAKE';
export type LocationStatus = 'DETECTED' | 'NOT_DETECTED' | 'LOST';
/** GeoJSON order: [longitude, latitude] */
export type LngLat = [number, number];

export interface User {
  id: string; role: Role; loginId: string; name: string; passwordHash: string;
  status: 'ACTIVE' | 'PENDING' | 'REJECTED' | 'DISABLED';
  authVersion?: number;
  department?: string; semester?: number; yearOfStudy?: number; section?: string; bloodGroup?: string;
  academicStatus?: 'ACTIVE' | 'PASSED_OUT';
  guardianVerified?: boolean;
  locationConsentAt?: number;
  assignedYear?: StudyYear;
  reserveFaculty?: boolean;
  proctorAssignmentReviewed?: boolean;
  residency?: 'HOSTELLER' | 'DAY_SCHOLAR'; hostelBlock?: string;
  designation?: string; email?: string; phone?: string; proctorId?: string; wardId?: string;
}
export interface LocationAlertSettings {
  warnAfterMin: number; escalateAfterMin: number; reminderEveryMin: number; retentionDays: number;
  alertReasons: LocationReason[];
}
export interface LocationDelivery {
  recipientId?: string; recipientName: string; channel: 'PUSH' | 'SMS' | 'EMAIL';
  status: 'Sent' | 'Delivered' | 'Failed' | 'Not sent'; at: number; message: string;
}
export interface LocationCase {
  id: string; studentId: string; reason: LocationReason; startedAt: number; updatedAt: number;
  studentWarnedAt?: number; escalatedAt?: number; lastReminderAt?: number; resolvedAt?: number;
  notifiedUserIds: string[]; deliveries: LocationDelivery[];
}
export interface GuardianInvite { studentId: string; codeHash: string; expiresAt: number; usedAt?: number }
export type PublicUser = Omit<User, 'passwordHash' | 'proctorAssignmentReviewed' | 'authVersion'>;

export interface Fence {
  version: number; vertices: LngLat[]; graceMeters: number; exitWindowSec: number;
  studentRecoverySec: number; staffRecoverySec: number; minSamples: number;
  maxAccuracyM: number; maxSpeedKmh: number; lostAfterSec: number;
  gateOpen: string; gateClose: string; curfew: string;
  publishedBy: string; publishedAt: number;
}
export interface Presence {
  studentId: string; zone: Zone; since: number; lastFixAt: number | null;
  position?: LngLat; accuracyM?: number; outsideSince?: number; outsideSamples: number;
  /** After a gate exit, GPS "inside" fixes are ignored until this time. */
  holdUntil?: number;
  /** True once a device has reported; only live students can become LOCATION_LOST. */
  live: boolean;
  locationStatus?: LocationStatus;
  locationReason?: LocationReason;
}
export interface MoveEvent {
  id: string; studentId: string; at: number; type: 'ENTRY' | 'EXIT' | 'ZONE';
  source: 'GPS' | 'GATE'; zone: Zone; gate?: string; permitted?: boolean; note: string;
}
export type AlertKind = 'GRACE_ZONE' | 'EXIT_PENDING' | 'BREACH' | 'LOCATION_LOST' | 'SPOOF' | 'DENIED_SCAN' | 'FLAGGED' | 'EMERGENCY';
export interface Alert {
  id: string; studentId: string; kind: AlertKind; severity: 'info' | 'warning' | 'critical';
  message: string; at: number; ackBy?: string; ackAt?: number;
  escalationStage?: 'STUDENT' | 'FACULTY' | 'SECURITY';
  escalateAt?: number; resolvedAt?: number; resolution?: string;
}
export interface GatePass {
  id: string; studentId: string; type: 'OUTING' | 'LEAVE' | 'LAB' | 'SPORTS'; reason: string;
  from: number; to: number; status: 'PENDING' | 'APPROVED' | 'REJECTED'; createdAt: number; decidedBy?: string;
}
export interface Lane { id: string; name: string; direction: 'IN' | 'OUT'; kind: 'TURNSTILE' | 'BOOM'; locked: boolean; openUntil: number }
export interface Visitor { id: string; name: string; vehicle: string; purpose: string; inAt: number; outAt?: number; loggedBy: string }
export interface Broadcast { id: string; message: string; at: number; by: string }
export interface AuditEntry { seq: number; at: number; actor: string; action: string; detail: string; prevHash: string; hash: string }
export interface IssueRemark { id: string; authorId: string; authorName: string; role: Role; message: string; at: number }
export interface IssueReport {
  id: string; studentId: string; subject: string; message: string; createdAt: number;
  status: 'OPEN' | 'REVIEWED'; attachedPassId?: string; attachedEventId?: string; remarks: IssueRemark[];
}
export interface InAppNotification {
  id: string; userId: string; kind: 'ALERT' | 'PASS' | 'ISSUE' | 'EMERGENCY' | 'BROADCAST';
  title: string; message: string; at: number; readAt?: number; pushStatus?: 'NOT_CONFIGURED' | 'NO_SUBSCRIPTION' | 'PENDING' | 'SENT' | 'FAILED';
}
export interface StudentFile {
  filename: string; mimeType: string; size: number; uploadedAt: number;
}
export interface StoredPushSubscription {
  endpoint: string; expirationTime?: number | null; keys: { p256dh: string; auth: string };
}

export type StudentRow = PublicUser & {
  presence: Omit<Presence, 'holdUntil' | 'position'>;
  proctorName?: string;
  lastEvent?: Pick<MoveEvent, 'at' | 'type' | 'note'>;
};
export const DEPARTMENTS = ['Computer Science', 'Electronics and Communication', 'Mechanical Engineering', 'Information Science', 'Civil Engineering'];
export const ZONE_LABEL: Record<Zone, string> = {
  INSIDE: 'Inside', GRACE: 'Grace zone', EXIT_PENDING: 'Exit pending', OUTSIDE: 'Outside',
  LOCATION_LOST: 'Location lost', UNKNOWN: 'No data',
};
