import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import type { PublicUser } from '../../shared/types';

// ---------- session (storage can be unavailable in private windows) ----------
export const session = {
  get(): string | null { try { return sessionStorage.getItem('cp-token') ?? localStorage.getItem('cp-token'); } catch { return null; } },
  set(token: string, remember: boolean) { try { (remember ? localStorage : sessionStorage).setItem('cp-token', token); } catch { /* memory only */ } },
  clear() { try { sessionStorage.removeItem('cp-token'); localStorage.removeItem('cp-token'); } catch { /* ignore */ } },
};
let token = session.get();
export const setToken = (t: string | null, remember = false) => { token = t; if (t) session.set(t, remember); else session.clear(); };
export const getToken = () => token;

export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }
export async function api<T = any>(url: string, body?: unknown, method = body === undefined ? 'GET' : 'POST', signal?: AbortSignal): Promise<T> {
  const formData = body instanceof FormData;
  const res = await fetch(url, {
    method, body: body === undefined ? undefined : formData ? body : JSON.stringify(body),
    headers: { ...(!formData ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    signal,
  }).catch(() => { throw new ApiError(0, 'Cannot reach the server. Check your connection.'); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token) window.dispatchEvent(new Event('cp-signout'));
    throw new ApiError(res.status, data.error ?? 'Request failed.');
  }
  return data;
}

// ---------- router ----------
export function go(path: string) { history.pushState({}, '', path); window.dispatchEvent(new PopStateEvent('popstate')); window.scrollTo(0, 0); }
export function usePath() {
  const [path, set] = useState(location.pathname);
  useEffect(() => { const f = () => set(location.pathname); window.addEventListener('popstate', f); return () => window.removeEventListener('popstate', f); }, []);
  return path;
}
export function Link({ to, className, children, ...rest }: { to: string; className?: string; children: ReactNode; 'aria-current'?: 'page' }) {
  const click = (e: MouseEvent) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(to); };
  return <a href={to} onClick={click} className={className} {...rest}>{children}</a>;
}

// ---------- live updates ----------
export interface Live { version: number; connected: boolean; broadcast: { message: string; by: string } | null; dismiss(): void }
export const LiveContext = createContext<Live>({ version: 0, connected: false, broadcast: null, dismiss() {} });
export function useLiveSocket(user: PublicUser): Live {
  const [version, setVersion] = useState(0);
  const [connected, setConnected] = useState(false);
  const [broadcast, setBroadcast] = useState<Live['broadcast']>(null);
  useEffect(() => {
    let socket: WebSocket, retry: number, stopped = false;
    const open = () => {
      socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      socket.onopen = () => socket.send(JSON.stringify({ type: 'auth', token: getToken() }));
      socket.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.type === 'broadcast') setBroadcast(m);
        if (m.type === 'ready') setConnected(true);
        setVersion((v) => v + 1);
      };
      socket.onclose = () => { setConnected(false); if (!stopped) retry = window.setTimeout(open, 3000); };
    };
    open();
    return () => { stopped = true; clearTimeout(retry); socket.close(); };
  }, [user.id]);
  return { version, connected, broadcast, dismiss: () => setBroadcast(null) };
}

/** Loads a resource and reloads it when the server reports a change (and every 30 s as a fallback). */
export function useData<T>(url: string) {
  const { version } = useContext(LiveContext);
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const request = useRef(0);
  const reload = useCallback(() => {
    const id = ++request.current;
    api<T>(url).then((d) => { if (id === request.current) { setData(d); setError(''); } })
      .catch((e) => { if (id === request.current) setError(e.message); });
  }, [url]);
  useEffect(() => { const t = setTimeout(reload, 80); return () => clearTimeout(t); }, [reload, version]);
  useEffect(() => { const t = setInterval(reload, 30_000); return () => clearInterval(t); }, [reload]);
  return { data, error, reload };
}

/** Wraps a form submit or button action with busy and error state. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = useCallback(async (fn: () => Promise<unknown>, e?: FormEvent) => {
    e?.preventDefault(); setBusy(true); setError('');
    try { await fn(); return true; } catch (err) { setError((err as Error).message); return false; } finally { setBusy(false); }
  }, []);
  return { busy, error, run };
}

export function useNow(ms = 1000) {
  const [now, set] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => set(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

export const time = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
export const dateTime = (t: number) => new Date(t).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
export function ago(t: number | null, now = Date.now()) {
  if (!t) return 'never';
  const s = Math.max(0, Math.round((now - t) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m ago` : dateTime(t);
}
export function downloadCsv(name: string, rows: (string | number)[][]) {
  // A leading =, +, - or @ would run as a formula in spreadsheet apps.
  const cell = (v: string | number) => { const s = String(v); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
