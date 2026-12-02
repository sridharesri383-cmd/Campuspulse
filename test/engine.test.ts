import assert from 'node:assert/strict';
import { test } from 'node:test';
import { areaM2, boundaryProblem, centroid, locate, projector } from '../shared/geo';
import type { LngLat, Presence } from '../shared/types';
import { evaluate, expire } from '../server/engine';
import { blankPresence, emptyData } from '../server/store';

const fence = emptyData().fence;
const { toLngLat } = projector(centroid(fence.vertices));
// The eastern edge is the farthest-east crossing along y = 0.
let edge = 0;
while (locate(toLngLat([edge + 1, 0]), fence.vertices, 0).band === 'INSIDE') edge++;
const east = (metres: number) => toLngLat([edge + metres, 0]);

function walk() {
  let p: Presence = blankPresence('s'), t = 1_000_000;
  return (position: LngLat, seconds = 10, opts: { hasPass?: boolean; accuracy?: number; speedCheck?: boolean } = {}) => {
    t += seconds * 1000;
    const r = evaluate(p, { position, accuracyM: opts.accuracy ?? 4 }, t, fence, { hasPass: !!opts.hasPass, skipSpeedCheck: !opts.speedCheck });
    p = r.presence;
    return { ...r, t };
  };
}

test('classifies inside, grace and outside', () => {
  assert.equal(fence.graceMeters, 100);
  assert.equal(locate(centroid(fence.vertices), fence.vertices, 50).band, 'INSIDE');
  assert.equal(locate(east(75), fence.vertices, fence.graceMeters).band, 'GRACE');
  assert.equal(locate(east(30), fence.vertices, 50).band, 'GRACE');
  assert.equal(locate(east(120), fence.vertices, 50).band, 'OUTSIDE');
});
test('rejects unusable boundaries', () => {
  assert.equal(boundaryProblem(fence.vertices), null);
  assert.ok(areaM2(fence.vertices) > 10_000);
  const [a, b, c, d] = [[0, 0], [100, 100], [100, 0], [0, 100]].map((p) => toLngLat(p as [number, number]));
  assert.match(boundaryProblem([a, b, c, d])!, /cross/);
  assert.match(boundaryProblem([a, b])!, /at least 3/);
});
test('confirms an exit only after enough time and enough fixes', () => {
  const step = walk();
  assert.equal(step(centroid(fence.vertices)).presence.zone, 'INSIDE');
  assert.equal(step(east(30)).presence.zone, 'GRACE');
  assert.equal(step(east(150)).presence.zone, 'EXIT_PENDING');
  assert.equal(step(east(150), 20).presence.zone, 'EXIT_PENDING'); // 2 fixes, 20 s
  assert.equal(step(east(150), 20).presence.zone, 'EXIT_PENDING'); // 3 fixes, 40 s
  const out = step(east(150), 25);
  assert.equal(out.presence.zone, 'OUTSIDE');
  assert.deepEqual(out.alerts.map((a) => a.kind), ['BREACH']);
  assert.equal(step(east(30)).presence.zone, 'OUTSIDE', 'grace alone does not count as returning');
  assert.equal(step(centroid(fence.vertices)).events[0].type, 'ENTRY');
});
test('stepping back inside resets the exit window', () => {
  const step = walk();
  step(centroid(fence.vertices)); step(east(150)); step(east(150), 55); step(centroid(fence.vertices));
  assert.equal(step(east(150), 70).presence.zone, 'EXIT_PENDING');
});
test('an approved pass records the exit without a breach alert', () => {
  const step = walk();
  step(centroid(fence.vertices));
  const results = [0, 1, 2].map(() => step(east(150), 30, { hasPass: true }));
  assert.equal(results[2].presence.zone, 'OUTSIDE');
  assert.equal(results[2].events[0].permitted, true);
  assert.ok(!results.flatMap((r) => r.alerts).some((a) => a.kind === 'BREACH'));
});
test('ignores inaccurate fixes and implausible jumps', () => {
  const step = walk();
  step(centroid(fence.vertices));
  assert.equal(step(east(500), 10, { accuracy: 200 }).reason, 'LOW_ACCURACY');
  const jump = step(east(2000), 5, { speedCheck: true });
  assert.equal(jump.reason, 'IMPLAUSIBLE_SPEED');
  assert.equal(jump.presence.zone, 'INSIDE');
});
test('a silent device becomes location-lost, seeded records do not', () => {
  const r = walk()(centroid(fence.vertices));
  assert.equal(expire(r.presence, r.t + 60_000, fence), null);
  assert.equal(expire(r.presence, r.t + 601_000, fence)!.presence.zone, 'LOCATION_LOST');
  assert.equal(expire({ ...r.presence, live: false }, r.t + 601_000, fence), null);
});
