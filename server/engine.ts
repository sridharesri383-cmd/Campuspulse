/** Server-side geofence state machine. Pure: no I/O, so it is easy to test. */
import { distanceM, locate } from '../shared/geo';
import type { Alert, Fence, LngLat, MoveEvent, Presence, Zone } from '../shared/types';

export interface Fix { position: LngLat; accuracyM: number }
export type NewEvent = Omit<MoveEvent, 'id' | 'studentId' | 'at'>;
export type NewAlert = Pick<Alert, 'kind' | 'severity' | 'message'>;
export interface Result {
  accepted: boolean; reason?: 'LOW_ACCURACY' | 'IMPLAUSIBLE_SPEED' | 'GATE_HOLD';
  presence: Presence; events: NewEvent[]; alerts: NewAlert[]; distanceM?: number;
}

export function evaluate(
  prev: Presence, fix: Fix, now: number, fence: Fence, opts: { hasPass: boolean; skipSpeedCheck?: boolean },
): Result {
  const rejected = (reason: Result['reason'], alerts: NewAlert[] = []): Result =>
    ({ accepted: false, reason, presence: prev, events: [], alerts });

  if (fix.accuracyM > fence.maxAccuracyM) return rejected('LOW_ACCURACY');

  if (!opts.skipSpeedCheck && prev.position && prev.lastFixAt) {
    const moved = distanceM(prev.position, fix.position) - fix.accuracyM - (prev.accuracyM ?? 0);
    const seconds = Math.max(1, (now - prev.lastFixAt) / 1000);
    if (moved > 0 && (moved / seconds) * 3.6 > fence.maxSpeedKmh)
      return rejected('IMPLAUSIBLE_SPEED', [{
        kind: 'SPOOF', severity: 'warning',
        message: `Position jumped ${Math.round(moved)} m in ${Math.round(seconds)} s. Fix ignored.`,
      }]);
  }

  const { band, distanceM: edge } = locate(fix.position, fence.vertices, fence.graceMeters);
  if (band === 'INSIDE' && prev.holdUntil && now < prev.holdUntil) return rejected('GATE_HOLD');

  const next: Presence = { ...prev, position: fix.position, accuracyM: fix.accuracyM, lastFixAt: now, live: true };
  const events: NewEvent[] = [], alerts: NewAlert[] = [];
  let zone: Zone;

  if (band === 'INSIDE') {
    zone = 'INSIDE';
    next.outsideSince = undefined; next.outsideSamples = 0; next.holdUntil = undefined;
  } else if (prev.zone === 'OUTSIDE') {
    zone = 'OUTSIDE'; // stays outside until a fix lands inside the boundary
  } else if (band === 'GRACE') {
    zone = 'GRACE';
    next.outsideSince = undefined; next.outsideSamples = 0;
  } else {
    // A gap in signal breaks "continuously outside", so the window starts again.
    const continuing = prev.zone === 'EXIT_PENDING' && prev.outsideSince !== undefined;
    next.outsideSince = continuing ? prev.outsideSince : now;
    next.outsideSamples = continuing ? prev.outsideSamples + 1 : 1;
    const confirmed = next.outsideSamples >= fence.minSamples && now - next.outsideSince! >= fence.exitWindowSec * 1000;
    zone = confirmed ? 'OUTSIDE' : 'EXIT_PENDING';
  }

  if (zone !== prev.zone) {
    next.zone = zone; next.since = now;
    const base = { source: 'GPS' as const, zone };
    if (zone === 'INSIDE') {
      events.push({ ...base, type: prev.zone === 'OUTSIDE' ? 'ENTRY' : 'ZONE', note: prev.zone === 'OUTSIDE' ? 'Returned to campus' : 'Inside the boundary' });
    } else if (zone === 'GRACE') {
      events.push({ ...base, type: 'ZONE', note: `In the ${fence.graceMeters} m grace zone` });
      alerts.push({ kind: 'GRACE_ZONE', severity: 'info', message: `${Math.round(edge)} m outside the boundary (grace zone).` });
    } else if (zone === 'EXIT_PENDING') {
      events.push({ ...base, type: 'ZONE', note: 'Beyond the grace zone, verifying exit' });
      alerts.push({ kind: 'EXIT_PENDING', severity: 'warning', message: `${Math.round(edge)} m outside. Verifying for ${fence.exitWindowSec} s.` });
    } else {
      events.push({ ...base, type: 'EXIT', permitted: opts.hasPass, note: opts.hasPass ? 'Left campus on an approved pass' : 'Left campus without an approved pass' });
      if (!opts.hasPass) alerts.push({ kind: 'BREACH', severity: 'critical', message: 'Confirmed outside campus without an approved pass.' });
    }
  }
  return { accepted: true, presence: next, events, alerts, distanceM: edge };
}

/** Marks a student LOCATION_LOST when a live device has gone quiet. Returns null when nothing changes. */
export function expire(prev: Presence, now: number, fence: Fence): Result | null {
  if (!prev.live || !prev.lastFixAt || !['INSIDE', 'GRACE', 'EXIT_PENDING'].includes(prev.zone)) return null;
  if (now - prev.lastFixAt < fence.lostAfterSec * 1000) return null;
  return {
    accepted: true,
    presence: { ...prev, zone: 'LOCATION_LOST', since: now, outsideSince: undefined, outsideSamples: 0 },
    events: [{ type: 'ZONE', source: 'GPS', zone: 'LOCATION_LOST', note: 'Signal lost' }],
    alerts: [{ kind: 'LOCATION_LOST', severity: 'critical', message: `No location fix for ${Math.round((now - prev.lastFixAt) / 60000)} min.` }],
  };
}
