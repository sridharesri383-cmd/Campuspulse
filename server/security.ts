import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Role } from '../shared/types';

const b64 = (v: Buffer | string) => Buffer.from(v).toString('base64url');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${b64(salt)}.${b64(scryptSync(password, salt, 32))}`;
}
export function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split('.');
  return same(b64(scryptSync(password, Buffer.from(salt, 'base64url'), 32)), hash);
}

export interface Claims { sub: string; role: Role; exp: number; authVersion?: number }
const header = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
const mac = (data: string, secret: string) => createHmac('sha256', secret).update(data).digest('base64url');

export function signJwt(claims: Omit<Claims, 'exp'>, secret: string, ttlSec: number) {
  const body = `${header}.${b64(JSON.stringify({ ...claims, exp: Math.floor(Date.now() / 1000) + ttlSec }))}`;
  return `${body}.${mac(body, secret)}`;
}
export function verifyJwt(token: string, secret: string): Claims | null {
  const [h, p, s, extra] = token.split('.');
  // Only our exact HS256 header is accepted, which rules out algorithm-swapping tokens.
  if (h !== header || !p || !s || extra !== undefined || !same(s, mac(`${h}.${p}`, secret))) return null;
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString()) as Claims;
  return claims.exp > Date.now() / 1000 ? claims : null;
}

/** Rotating 6-digit gate code, valid for one 30-second window (plus one window of slack). */
export const CODE_WINDOW_MS = 30_000;
export function gateCode(studentId: string, secret: string, now: number, offset = 0) {
  const window = Math.floor(now / CODE_WINDOW_MS) + offset;
  const n = createHmac('sha256', secret).update(`gate:${studentId}:${window}`).digest().readUInt32BE(0);
  return String(n % 1_000_000).padStart(6, '0');
}
export const checkGateCode = (code: string, studentId: string, secret: string, now: number) =>
  [0, -1].some((o) => same(code, gateCode(studentId, secret, now, o)));

export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
