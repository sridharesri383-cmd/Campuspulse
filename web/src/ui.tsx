import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { MdCheckCircle, MdClose, MdDirectionsWalk, MdHelpOutline, MdInfoOutline, MdSensorsOff, MdTimer, MdWarningAmber } from 'react-icons/md';
import { ZONE_LABEL, type Zone } from '../../shared/types';

export const Card = ({ title, action, children, className = '' }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`min-w-0 rounded-lg border border-line bg-surface-card p-4 shadow-card transition-shadow duration-fast sm:p-5 ${className}`}>
    {(title || action) && <header className="mb-4 flex flex-wrap items-center justify-between gap-2"><h2 className="font-display text-lg font-semibold tracking-tight">{title}</h2>{action}</header>}
    {children}
  </section>
);
export const PageHead = ({ eyebrow, title, sub, children }: { eyebrow?: string; title: string; sub?: string; children?: ReactNode }) => (
  <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
    <div>
      {eyebrow && <p className="mb-1 text-xs font-semibold tracking-wide text-brand">{eyebrow}</p>}
      <h1 className="font-display text-2xl font-bold leading-tight tracking-tight">{title}</h1>
      {sub && <p className="mt-1 text-sm text-secondary">{sub}</p>}
    </div>
    <div className="flex flex-wrap gap-2">{children}</div>
  </div>
);

const variants = {
  primary: 'bg-brand text-white shadow-primary hover:bg-brand-hover active:bg-brand-hover',
  secondary: 'border border-border-medium bg-surface-card text-ink hover:bg-tint active:bg-tint-strong',
  soft: 'bg-tint-strong text-brand-hover hover:bg-brand-glow active:bg-tint-strong',
  danger: 'bg-status-outside text-white hover:brightness-95 active:brightness-90',
  success: 'bg-status-inside text-white hover:brightness-95 active:brightness-90',
};
export const Button = ({ variant = 'primary', className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof variants }) => (
  <button type="button" {...p} className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md px-4 py-2 text-sm font-semibold transition duration-fast ease-standard focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow disabled:pointer-events-none disabled:opacity-55 ${variants[variant]} ${className}`} />
);

export const ZONE_STYLE: Record<Zone, { chip: string; color: string; icon: typeof MdTimer }> = {
  INSIDE: { chip: 'bg-status-inside-bg text-status-inside border-status-inside', color: 'var(--color-status-inside)', icon: MdCheckCircle },
  GRACE: { chip: 'bg-status-grace-bg text-status-grace border-status-grace', color: 'var(--color-status-grace)', icon: MdTimer },
  EXIT_PENDING: { chip: 'bg-status-pending-bg text-status-pending border-status-pending', color: 'var(--color-status-pending)', icon: MdDirectionsWalk },
  OUTSIDE: { chip: 'bg-status-outside-bg text-status-outside border-status-outside', color: 'var(--color-status-outside)', icon: MdWarningAmber },
  LOCATION_LOST: { chip: 'bg-status-lost-bg text-status-lost border-status-lost', color: 'var(--color-status-lost)', icon: MdSensorsOff },
  UNKNOWN: { chip: 'bg-surface-card text-muted border-border-medium', color: 'var(--color-subtle)', icon: MdHelpOutline },
};
export const ZoneBadge = ({ zone }: { zone: Zone }) => {
  const { chip, icon: Icon } = ZONE_STYLE[zone];
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-3 py-1 text-xs font-semibold ${chip}`}><Icon aria-hidden />{ZONE_LABEL[zone]}</span>;
};
export const Tag = ({ tone = 'blue', children }: { tone?: 'blue' | 'green' | 'amber' | 'red' | 'gray'; children: ReactNode }) => (
  <span className={`inline-block whitespace-nowrap rounded-full border border-transparent px-3 py-1 text-xs font-semibold ${{ blue: 'bg-tint-strong text-brand-hover', green: 'bg-status-inside-bg text-status-inside', amber: 'bg-status-grace-bg text-status-grace', red: 'bg-status-outside-bg text-status-outside', gray: 'bg-status-lost-bg text-status-lost' }[tone]}`}>{children}</span>
);
export const Stat = ({ label, value, hint, zone }: { label: string; value: ReactNode; hint?: string; zone?: Zone }) => (
  <div className="rounded-lg border border-line border-t-4 bg-surface-card p-4 shadow-card" style={{ borderTopColor: zone ? ZONE_STYLE[zone].color : 'var(--color-brand)' }}>
    <p className="text-xs font-semibold text-muted">{label}</p>
    <p className="mt-1 font-display text-2xl font-bold tracking-tight tabular-nums">{value}</p>
    {hint && <p className="text-sm text-muted">{hint}</p>}
  </div>
);
export const Table = ({ head, children }: { head: string[]; children: ReactNode }) => (
  <div className="-mx-4 overflow-x-auto sm:-mx-5">
    <table className="w-full min-w-xl text-left text-sm">
      <thead className="bg-tint text-xs font-semibold text-muted"><tr>{head.map((h) => <th key={h} scope="col" className="px-4 py-3 font-semibold sm:px-5">{h}</th>)}</tr></thead>
      <tbody className="divide-y divide-line [&_td]:px-4 [&_td]:py-3 [&_td]:align-middle sm:[&_td]:px-5 [&_tr:hover]:bg-tint">{children}</tbody>
    </table>
  </div>
);
export const Person = ({ name, sub }: { name: string; sub?: string }) => (
  <div className="flex items-center gap-2.5">
    <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-tint-strong text-xs font-bold text-brand-hover">{name.replace(/^(Dr\.|Prof\.|Officer)\s+/, '').split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>
    <div className="min-w-0"><p className="font-semibold leading-tight text-body">{name}</p>{sub && <p className="font-mono text-xs text-muted">{sub}</p>}</div>
  </div>
);
export const Empty = ({ children }: { children: ReactNode }) => <p className="rounded-md bg-tint px-4 py-6 text-center text-sm text-secondary">{children}</p>;
export const ErrorNote = ({ children }: { children?: string }) => children ? <p role="alert" className="rounded-md border border-status-outside bg-status-outside-bg px-4 py-3 text-sm font-medium text-status-outside">{children}</p> : null;
export const Toast = ({ tone = 'success', children }: { tone?: 'success' | 'info' | 'warning'; children: ReactNode }) => {
  const Icon = tone === 'success' ? MdCheckCircle : tone === 'warning' ? MdWarningAmber : MdInfoOutline;
  const styles = { success: 'border-status-inside bg-status-inside-bg text-status-inside', info: 'border-brand bg-tint text-brand-hover', warning: 'border-status-grace bg-status-grace-bg text-status-grace' };
  return <div role="status" className={`flex items-start gap-2.5 rounded-md border px-4 py-3 text-sm ${styles[tone]}`}><Icon className="mt-0.5 shrink-0 text-lg" aria-hidden /><div>{children}</div></div>;
};
export const Dialog = ({ title, children, footer, onClose, placement = 'center' }: { title: ReactNode; children: ReactNode; footer?: ReactNode; onClose(): void; placement?: 'center' | 'right' }) => {
  const panel = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();
  onCloseRef.current = onClose;
  useEffect(() => {
    closeButton.current?.focus();
    const handleKeys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { onCloseRef.current(); return; }
      if (event.key !== 'Tab') return;
      const focusable = panel.current?.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])');
      if (!focusable?.length) { event.preventDefault(); return; }
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', handleKeys);
    return () => window.removeEventListener('keydown', handleKeys);
  }, []);
  return (
    <div className={`fixed inset-0 z-50 flex ${placement === 'right' ? 'justify-end' : 'items-center justify-center p-4'}`}>
      <button type="button" aria-label="Dismiss dialog backdrop" className="absolute inset-0 cursor-default bg-navy/45 backdrop-blur-sm" onClick={onClose} />
      <section ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} className={`relative flex bg-canvas shadow-raised ${placement === 'right' ? 'h-full w-full max-w-md flex-col border-l border-line' : 'max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-lg border border-line'}`}>
        <header className="flex items-center justify-between gap-3 border-b border-line bg-surface-card px-5 py-4"><h2 id={titleId} className="font-display text-lg font-bold text-ink">{title}</h2><button ref={closeButton} type="button" aria-label="Close dialog" onClick={onClose} className="grid size-11 shrink-0 place-items-center rounded-md text-muted transition duration-fast hover:bg-tint hover:text-ink focus-visible:outline-2 focus-visible:outline-brand-glow"><MdClose className="text-xl" aria-hidden /></button></header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
        {footer && <div className="border-t border-line bg-surface-card p-4">{footer}</div>}
      </section>
    </div>
  );
};
export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label className="block text-sm font-semibold text-body">{label}<span className="mt-1.5 block font-normal">{children}</span>{hint && <span className="mt-1 block text-xs font-normal text-muted">{hint}</span>}</label>
);
export const Chips = <T extends string>({ options, value, onChange }: { options: [T, string][]; value: T; onChange(v: T): void }) => (
  <div className="flex flex-wrap gap-2">{options.map(([v, label]) => (
    <button type="button" key={v} aria-pressed={v === value} onClick={() => onChange(v)} className={`min-h-11 rounded-full border px-4 py-2 text-sm font-semibold transition duration-fast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow ${v === value ? 'border-brand bg-brand text-white hover:bg-brand-hover active:bg-brand-hover' : 'border-border-medium bg-surface-card text-secondary hover:bg-tint active:bg-tint-strong'}`}>{label}</button>
  ))}</div>
);
export const Loading = ({ error }: { error?: string }) => error ? <ErrorNote>{error}</ErrorNote> : (
  <div role="status" aria-busy="true" className="space-y-4 p-1">
    <span className="sr-only">Loading…</span>
    <div aria-hidden className="animate-pulse space-y-4 motion-reduce:animate-none">
      <div className="h-7 w-48 rounded-md bg-border-medium" />
      <div className="h-4 w-72 max-w-full rounded-md bg-border-medium" />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((item) => <div key={item} className="h-24 rounded-lg border border-line bg-surface-card" />)}</div>
      <div className="h-64 rounded-lg border border-line bg-surface-card" />
    </div>
  </div>
);
