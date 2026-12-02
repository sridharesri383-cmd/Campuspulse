/**
 * Campus-scale geometry (a local flat projection, accurate to well under a metre over a few km).
 * Fills the role of Turf.js booleanPointInPolygon / pointToLineDistance / area / kinks.
 */
import type { LngLat, Zone } from './types';

export type XY = [number, number];
const R = 6_371_008.8;
const rad = Math.PI / 180;

export function projector(origin: LngLat) {
  const k = Math.cos(origin[1] * rad);
  return {
    toXY: ([lng, lat]: LngLat): XY => [(lng - origin[0]) * rad * R * k, (lat - origin[1]) * rad * R],
    toLngLat: ([x, y]: XY): LngLat => [origin[0] + x / (rad * R * k), origin[1] + y / (rad * R)],
  };
}
export const centroid = (v: LngLat[]): LngLat => [
  v.reduce((s, p) => s + p[0], 0) / v.length, v.reduce((s, p) => s + p[1], 0) / v.length,
];
export const distanceM = (a: LngLat, b: LngLat) => Math.hypot(...projector(a).toXY(b));

function inRing([x, y]: XY, ring: XY[]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function segmentDistance([px, py]: XY, [ax, ay]: XY, [bx, by]: XY) {
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
/** Where a point sits relative to the boundary. distanceM is the distance to the nearest edge. */
export function locate(point: LngLat, vertices: LngLat[], graceMeters: number) {
  const { toXY } = projector(centroid(vertices));
  const p = toXY(point), ring = vertices.map(toXY);
  const inside = inRing(p, ring);
  const distance = Math.min(...ring.map((a, i) => segmentDistance(p, a, ring[(i + 1) % ring.length])));
  const band: Extract<Zone, 'INSIDE' | 'GRACE' | 'OUTSIDE'> = inside ? 'INSIDE' : distance <= graceMeters ? 'GRACE' : 'OUTSIDE';
  return { band, distanceM: distance };
}
export function areaM2(vertices: LngLat[]) {
  const ring = vertices.map(projector(centroid(vertices)).toXY);
  return Math.abs(ring.reduce((s, [x, y], i) => {
    const [nx, ny] = ring[(i + 1) % ring.length];
    return s + x * ny - nx * y;
  }, 0)) / 2;
}
function cross(o: XY, a: XY, b: XY) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
function intersects(a: XY, b: XY, c: XY, d: XY) {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  return d1 * d2 < 0 && d3 * d4 < 0;
}
/** Returns a human-readable problem, or null when the boundary is usable. */
export function boundaryProblem(vertices: LngLat[]): string | null {
  if (vertices.length < 3) return 'A boundary needs at least 3 points.';
  if (vertices.length > 200) return 'A boundary can have at most 200 points.';
  const ring = vertices.map(projector(centroid(vertices)).toXY), n = ring.length;
  for (let i = 0; i < n; i++) {
    if (Math.hypot(ring[i][0] - ring[(i + 1) % n][0], ring[i][1] - ring[(i + 1) % n][1]) < 1)
      return `Points ${i + 1} and ${((i + 1) % n) + 1} are less than 1 m apart.`;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (intersects(ring[i], ring[i + 1], ring[j], ring[(j + 1) % n])) return `Edges ${i + 1} and ${j + 1} cross each other.`;
    }
  }
  const area = areaM2(vertices);
  if (area < 500) return 'The enclosed area is too small.';
  if (area > 25_000_000) return 'The enclosed area is larger than 25 km².';
  return null;
}
