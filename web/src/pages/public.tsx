import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { MdAdminPanelSettings, MdArrowForward, MdBadge, MdCheckCircle, MdFamilyRestroom, MdFingerprint, MdLocationOn, MdNotificationsActive, MdQrCodeScanner, MdSchool, MdShield, MdVerifiedUser } from 'react-icons/md';
import type { PublicUser, Role } from '../../../shared/types';
import { api, go, Link, useAction, useData } from '../lib';
import { Button, ErrorNote, Field, Toast } from '../ui';

interface SampleStats {
  students: number;
  inside: number;
  entriesToday: number;
  exitsToday: number;
  alertResponseMinutes: number;
  hourly: { hour: number; entries: number; exits: number }[];
  weekly: { label: string; entries: number; exits: number }[];
}
interface PublicConfig { demo: boolean; demoPassword?: string; demoAccounts: [Role, string][]; demoAccountSamples?: [Role, string][]; departments: string[]; sampleStats?: SampleStats }

const ROLE_TABS: { role: Role; label: string; sub: string; icon: typeof MdSchool; id: string }[] = [
  { role: 'STUDENT', label: 'Student', sub: 'Digital pass', icon: MdSchool, id: 'University Seat Number (USN)' },
  { role: 'FACULTY', label: 'Faculty', sub: 'Proctor hub', icon: MdBadge, id: 'Faculty ID' },
  { role: 'SECURITY', label: 'Security', sub: 'Gate scanner', icon: MdShield, id: 'Security staff ID' },
  { role: 'ADMIN', label: 'Admin', sub: 'Geofence', icon: MdAdminPanelSettings, id: 'Administrator ID' },
  { role: 'GUARDIAN', label: 'Guardian', sub: 'Ward status', icon: MdFamilyRestroom, id: 'Guardian ID' },
];

function TopBar({ children }: { children?: ReactNode }) {
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-surface-card/95 backdrop-blur">
      <div className="mx-auto flex min-h-16 max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
        <Link to="/" className="flex items-center gap-2 rounded-md sm:gap-3">
          <span className="grid size-11 place-items-center rounded-md bg-navy shadow-card"><img src="/logo-mark.png" alt="" className="h-7 brightness-0 invert" /></span>
          <span className="font-display text-base font-bold tracking-tight text-ink sm:text-lg">Campus<span className="text-brand">Pulse</span></span>
        </Link>
        <div className="flex items-center gap-1.5 sm:gap-3">{children}</div>
      </div>
    </header>
  );
}

function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(value); return; }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / 700);
      setShown(Math.round(value * (1 - (1 - progress) ** 3)));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{shown.toLocaleString('en-IN')}</>;
}

const featureRoles = [
  { role: 'STUDENT' as Role, icon: MdSchool, title: 'For students', heading: 'Your campus status, at a glance.', body: 'See your live campus status, show a rotating gate pass, and review a clear movement timeline.' },
  { role: 'FACULTY' as Role, icon: MdBadge, title: 'For faculty', heading: 'Stay close to the people in your care.', body: 'Monitor assigned students, respond to location alerts, and review pass requests with context.' },
  { role: 'SECURITY' as Role, icon: MdShield, title: 'For security', heading: 'A calmer, faster gate workflow.', body: 'Verify rotating student passes, see lane status, and keep a reliable record of every decision.' },
  { role: 'ADMIN' as Role, icon: MdAdminPanelSettings, title: 'For administrators', heading: 'One clear view of campus operations.', body: 'Bring the perimeter map, gate activity, alerts, and account controls into one workspace.' },
  { role: 'GUARDIAN' as Role, icon: MdFamilyRestroom, title: 'For guardians', heading: 'Reassurance without unnecessary detail.', body: 'Check a linked student’s campus status and gate events without exposing exact coordinates.' },
];

export function Landing() {
  const { data: cfg } = useData<PublicConfig>('/api/config');
  const [selected, setSelected] = useState<Role>('STUDENT');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const feature = featureRoles.find((item) => item.role === selected)!;
  const FeatureIcon = feature.icon;
  const stats = cfg?.sampleStats;
  const statRows = stats ? [
    ['Students monitored', stats.students, MdSchool],
    ['On campus now', stats.inside, MdLocationOn],
    ['Gate entries today', stats.entriesToday, MdQrCodeScanner],
    ['Average alert response', stats.alertResponseMinutes, MdNotificationsActive],
  ] as const : [];

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <TopBar>
        <Link to="/login" className="hidden min-h-11 items-center rounded-md px-4 text-sm font-semibold text-secondary transition duration-fast hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow sm:inline-flex">Sign in</Link>
        <Link to="/register" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-brand px-3 text-sm font-semibold text-white shadow-primary transition duration-fast hover:bg-brand-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow sm:px-4">Get started <MdArrowForward className="text-lg" aria-hidden /></Link>
      </TopBar>

      <main>
        <section className="relative isolate overflow-hidden bg-navy text-white">
          <div className="absolute inset-0 -z-10 opacity-60" aria-hidden>
            <div className="absolute -right-36 -top-40 size-[520px] rounded-full bg-brand/20 blur-3xl" />
            <div className="absolute -bottom-52 left-1/4 size-[480px] rounded-full bg-brand-glow/10 blur-3xl" />
            <div className="absolute inset-0 bg-[radial-gradient(var(--color-brand-glow)_0.7px,transparent_0.7px)] [background-size:28px_28px] opacity-20" />
          </div>
          <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 py-14 sm:px-6 sm:py-20 lg:grid-cols-[1.05fr_.95fr] lg:px-8 lg:py-24">
            <div className="max-w-2xl">
              <span className="inline-flex items-center gap-2 rounded-full border border-brand-glow/40 bg-white/5 px-3 py-2 text-xs font-semibold tracking-wide text-brand-glow"><i className="size-2 rounded-full bg-status-inside" /> Campus safety, made clear</span>
              <h1 className="mt-6 font-display text-display leading-tight font-bold tracking-tight sm:text-hero">A safer campus.<br /><span className="text-brand-glow">A clearer picture.</span></h1>
              <p className="mt-5 max-w-xl text-base leading-7 text-white/80">One calm command center for campus boundaries, verified gate movement, and the people who keep students safe.</p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link to="/login" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-md bg-brand px-5 text-sm font-semibold text-white shadow-primary transition duration-fast hover:bg-brand-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow">Open your portal <MdArrowForward aria-hidden /></Link>
                <a href="#how-it-works" className="inline-flex min-h-12 items-center rounded-md px-5 text-sm font-semibold text-white/80 transition duration-fast hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow">See how it works</a>
              </div>
              <div className="mt-8 flex flex-wrap gap-x-5 gap-y-2 text-xs font-medium text-white/80">
                <span className="flex items-center gap-1.5"><MdCheckCircle className="text-status-inside" /> Role-based access</span>
                <span className="flex items-center gap-1.5"><MdCheckCircle className="text-status-inside" /> Gate events are auditable</span>
                <span className="flex items-center gap-1.5"><MdCheckCircle className="text-status-inside" /> Guardians see status, not coordinates</span>
              </div>
            </div>

            <div className="relative mx-auto w-full max-w-[540px]">
              <div className="absolute -inset-4 rounded-xl bg-brand-glow/10 blur-2xl" aria-hidden />
              <div className="relative overflow-hidden rounded-xl border border-white/10 bg-navy/90 p-4 shadow-raised backdrop-blur sm:p-5">
                <div className="flex items-start justify-between gap-3 px-1 pb-4">
                  <div><p className="text-xs font-semibold text-white/60">Perimeter overview</p><p className="mt-1 text-lg font-semibold">North Campus</p></div>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-status-inside/40 bg-status-inside/20 px-3 py-2 text-xs font-semibold text-white"><i className="size-2 rounded-full bg-status-inside" /> Live overview</span>
                </div>
                <div className="relative overflow-hidden rounded-lg border border-white/10 bg-navy">
                  <svg viewBox="0 0 520 360" role="img" aria-label="Illustration of a campus geofence and monitored gates" className="block w-full">
                    <defs>
                      <pattern id="campus-grid" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M32 0H0V32" fill="none" stroke="var(--color-muted)" strokeOpacity=".16" /></pattern>
                      <linearGradient id="campus-fill" x1="0" x2="1" y1="0" y2="1"><stop stopColor="var(--color-brand)" stopOpacity=".24" /><stop offset="1" stopColor="var(--color-brand-glow)" stopOpacity=".08" /></linearGradient>
                    </defs>
                    <rect width="520" height="360" fill="url(#campus-grid)" />
                    <path d="M80 71 194 43l111 21 94 51 24 93-57 83-116 25-132-33-52-80 12-91Z" fill="none" stroke="var(--color-status-grace)" strokeOpacity=".18" strokeWidth="30" strokeLinejoin="round" />
                    <path d="M80 71 194 43l111 21 94 51 24 93-57 83-116 25-132-33-52-80 12-91Z" fill="url(#campus-fill)" stroke="var(--color-brand-glow)" strokeWidth="3" strokeLinejoin="round" />
                    <path d="m142 112 72-20 77 19 67 32 23 67-46 48-82 21-96-23-35-55 7-55Z" fill="var(--color-ink)" stroke="var(--color-secondary)" strokeWidth="1.5" />
                    <rect x="216" y="126" width="62" height="40" rx="8" fill="var(--color-navy)" stroke="var(--color-muted)" /><rect x="291" y="157" width="47" height="51" rx="8" fill="var(--color-navy)" stroke="var(--color-muted)" /><rect x="191" y="188" width="57" height="39" rx="8" fill="var(--color-navy)" stroke="var(--color-muted)" />
                    <text x="247" y="150" textAnchor="middle" fill="var(--color-surface-card)" fontSize="10" fontWeight="600">ACADEMIC BLOCK</text><text x="314" y="185" textAnchor="middle" fill="var(--color-surface-card)" fontSize="9" fontWeight="600">LIBRARY</text>
                    <path d="M38 182h46m-15-9 15 9-15 9M435 129h49m-15-9 15 9-15 9" fill="none" stroke="var(--color-subtle)" strokeWidth="1.5" />
                    <text x="38" y="166" fill="var(--color-surface-card)" fontSize="10" fontWeight="600">NORTH GATE</text><text x="424" y="113" fill="var(--color-surface-card)" fontSize="10" fontWeight="600">EAST GATE</text>
                    <circle cx="142" cy="111" r="6" fill="var(--color-status-inside)"><animate attributeName="r" values="5;9;5" dur="2.4s" repeatCount="indefinite" /></circle><circle cx="142" cy="111" r="14" fill="var(--color-status-inside)" opacity=".12" />
                    <circle cx="389" cy="205" r="6" fill="var(--color-status-grace)"><animate attributeName="r" values="5;9;5" dur="2.4s" begin=".7s" repeatCount="indefinite" /></circle><circle cx="389" cy="205" r="14" fill="var(--color-status-grace)" opacity=".12" />
                    <circle cx="341" cy="266" r="6" fill="var(--color-status-outside)"><animate attributeName="r" values="5;9;5" dur="2.4s" begin="1.2s" repeatCount="indefinite" /></circle><circle cx="341" cy="266" r="14" fill="var(--color-status-outside)" opacity=".12" />
                    <g transform="translate(24 314)" fontSize="9" fontWeight="600"><circle cx="4" cy="0" r="4" fill="var(--color-status-inside)" /><text x="14" y="3" fill="var(--color-surface-card)">Inside</text><circle cx="78" cy="0" r="4" fill="var(--color-status-grace)" /><text x="88" y="3" fill="var(--color-surface-card)">Grace zone</text><circle cx="181" cy="0" r="4" fill="var(--color-status-outside)" /><text x="191" y="3" fill="var(--color-surface-card)">Attention</text></g>
                  </svg>
                  <div className="absolute right-3 top-3 rounded-md border border-white/10 bg-navy/80 px-3 py-2 backdrop-blur"><p className="text-xs font-semibold text-white/60">Boundary</p><p className="mt-1 text-xs font-semibold text-white">Active · monitored</p></div>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2">
                  {[['01', 'North gate'], ['02', 'East gate'], ['03', 'South exit']].map(([n, name]) => <div key={n} className="rounded-md border border-white/10 bg-white/5 px-3 py-3"><p className="font-mono text-xs text-white/60">Lane {n}</p><p className="mt-1 text-xs font-semibold text-white">{name} · Ready</p></div>)}
                </div>
              </div>
              <div className="absolute -bottom-5 -left-3 hidden items-center gap-3 rounded-lg border border-white/10 bg-navy/95 px-4 py-3 shadow-raised backdrop-blur sm:flex">
                <span className="grid size-11 place-items-center rounded-md bg-status-inside/20 text-white"><MdVerifiedUser className="text-xl" /></span>
                <div><p className="text-sm font-semibold text-white">Privacy by role</p><p className="mt-1 text-xs text-white/60">Only the right view, for each person</p></div>
              </div>
            </div>
          </div>
        </section>

        {cfg?.demo && stats && <section className="mx-auto max-w-7xl px-4 pt-8 sm:px-6 lg:px-8" aria-labelledby="sample-stats">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div><p className="text-sm font-semibold text-brand">Campus at a glance</p><h2 id="sample-stats" className="mt-1 font-display text-2xl font-bold tracking-tight">A live picture, built from real signals.</h2></div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-status-grace bg-status-grace-bg px-3 py-2 text-xs font-semibold text-status-grace"><MdFingerprint aria-hidden /> Sample data · Demo mode</span>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">{statRows.map(([label, value, Icon]) => <div key={label} className="rounded-lg border border-line bg-surface-card p-4 shadow-card sm:p-5"><div className="flex items-center justify-between gap-2"><p className="text-xs font-semibold text-muted">{label}</p><Icon className="text-xl text-brand" aria-hidden /></div><p className="mt-2 font-display text-2xl font-bold tracking-tight tabular-nums text-ink">{label === 'Average alert response' ? <><CountUp value={value} /> <span className="text-base font-semibold">min</span></> : <CountUp value={value} />}</p><p className="mt-1 text-xs text-muted">Calculated from fictional demo records</p></div>)}</div>
        </section>}

        <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8" aria-labelledby="roles-title">
          <div className="max-w-2xl"><p className="text-sm font-semibold text-brand">One campus. Connected teams.</p><h2 id="roles-title" className="mt-2 font-display text-display font-bold tracking-tight text-ink">Designed around the people who keep campus moving.</h2><p className="mt-3 text-base leading-7 text-secondary">Every role sees a focused workspace, with useful context and access that stays in its lane.</p></div>
          <div className="mt-8 grid gap-6 lg:grid-cols-[.8fr_1.2fr]">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-1" role="tablist" aria-label="CampusPulse roles">
              {featureRoles.map(({ role, icon: Icon, title }, index) => <button key={role} type="button" role="tab" id={`role-tab-${role}`} aria-selected={role === selected} aria-controls="role-panel" tabIndex={role === selected ? 0 : -1} onKeyDown={(event) => {
                if (event.key === 'ArrowRight' || event.key === 'ArrowDown') { event.preventDefault(); const next = featureRoles[(index + 1) % featureRoles.length]; setSelected(next.role); document.getElementById(`role-tab-${next.role}`)?.focus(); }
                if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') { event.preventDefault(); const next = featureRoles[(index - 1 + featureRoles.length) % featureRoles.length]; setSelected(next.role); document.getElementById(`role-tab-${next.role}`)?.focus(); }
              }} onClick={() => setSelected(role)} className={`flex min-h-14 items-center gap-2 rounded-md border px-3 text-left text-sm font-semibold transition duration-fast sm:px-4 ${role === selected ? 'border-brand bg-tint text-brand-hover shadow-card' : 'border-line bg-surface-card text-secondary hover:border-border-medium hover:bg-tint'} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow`}><Icon className="shrink-0 text-xl" aria-hidden />{title}</button>)}
            </div>
            <article id="role-panel" role="tabpanel" aria-labelledby={`role-tab-${selected}`} className="flex min-h-64 flex-col justify-between rounded-lg border border-line bg-surface-card p-6 shadow-card sm:p-8">
              <div><span className="grid size-12 place-items-center rounded-md bg-tint-strong text-2xl text-brand-hover"><FeatureIcon aria-hidden /></span><h3 className="mt-5 font-display text-2xl font-bold tracking-tight text-ink">{feature.heading}</h3><p className="mt-3 max-w-xl leading-7 text-secondary">{feature.body}</p></div>
              <Link to="/login" className="mt-6 inline-flex min-h-11 w-fit items-center gap-2 rounded-md text-sm font-semibold text-brand-link hover:text-brand-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow">Continue as {feature.title.replace('For ', '')} <MdArrowForward aria-hidden /></Link>
            </article>
          </div>
        </section>

        <section id="how-it-works" className="border-y border-line bg-surface-card py-16 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="text-center"><p className="text-sm font-semibold text-brand">Simple by design</p><h2 className="mt-2 font-display text-display font-bold tracking-tight text-ink">How CampusPulse works</h2><p className="mt-3 text-secondary">Clear steps. Responsible signals. Better-informed decisions.</p></div>
            <div className="mt-10 grid gap-4 md:grid-cols-3">{[
              { Icon: MdLocationOn, number: '01', title: 'Set the campus boundary', body: 'Administrators configure the geofence and its grace zone around campus.' },
              { Icon: MdQrCodeScanner, number: '02', title: 'Verify movement at the gate', body: 'Students present a rotating pass code; security confirms each entry or exit.' },
              { Icon: MdNotificationsActive, number: '03', title: 'Respond with context', body: 'Authorized teams see status changes and alerts, with an auditable movement trail.' },
            ].map(({ Icon, number, title, body }) => <article key={number} className="rounded-lg border border-line bg-canvas p-6 sm:p-7"><div className="flex items-center justify-between"><span className="grid size-11 place-items-center rounded-md bg-surface-card text-2xl text-brand shadow-card"><Icon aria-hidden /></span><span className="font-mono text-sm font-semibold text-muted">{number}</span></div><h3 className="mt-5 font-display text-lg font-bold text-ink">{title}</h3><p className="mt-2 text-sm leading-6 text-secondary">{body}</p></article>)}</div>
          </div>
        </section>

        {cfg?.demo && stats && <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8" aria-labelledby="weekly-sample">
          <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm font-semibold text-brand">Campus movement</p><h2 id="weekly-sample" className="mt-1 font-display text-2xl font-bold tracking-tight text-ink">Movement patterns, made visible.</h2></div><span className="rounded-full border border-status-grace bg-status-grace-bg px-3 py-2 text-xs font-semibold text-status-grace">Sample data · Demo mode</span></div>
          <div className="mt-6 grid gap-4 lg:grid-cols-2">
            <div className="rounded-lg border border-line bg-surface-card p-5 shadow-card sm:p-7">
              <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-display text-lg font-bold text-ink">Gate movement by hour</h3><p className="mt-1 text-sm text-muted">Today · calculated from sample records</p></div><span className="rounded-full bg-status-grace-bg px-3 py-2 text-xs font-semibold text-status-grace">Sample data</span></div>
              <div className="mt-5 grid h-44 grid-cols-[repeat(24,minmax(0,1fr))] items-end gap-1 sm:h-52 sm:gap-2" role="img" aria-label={`Today's hourly gate movements: ${stats.hourly.map((hour) => `${hour.hour}:00, ${hour.entries} entries and ${hour.exits} exits`).join('; ')}`}>
                {stats.hourly.map((hour) => { const max = Math.max(1, ...stats.hourly.flatMap((row) => [row.entries, row.exits])); return <div key={hour.hour} className="flex h-full flex-col items-center justify-end gap-1"><div className="flex h-full w-full items-end justify-center gap-px"><span className="w-[42%] min-w-0.5 rounded-t bg-brand" style={{ height: `${Math.max(2, hour.entries / max * 100)}%` }} title={`${hour.entries} entries at ${hour.hour}:00`} /><span className="w-[42%] min-w-0.5 rounded-t bg-brand-glow" style={{ height: `${Math.max(2, hour.exits / max * 100)}%` }} title={`${hour.exits} exits at ${hour.hour}:00`} /></div><span className="h-3 text-xs text-muted">{hour.hour % 3 === 0 ? String(hour.hour).padStart(2, '0') : ''}</span></div>; })}
              </div>
              <div className="mt-3 flex flex-wrap gap-4 text-sm font-medium text-secondary"><span className="inline-flex items-center gap-2"><i className="size-2 rounded-sm bg-brand" />Entries</span><span className="inline-flex items-center gap-2"><i className="size-2 rounded-sm bg-brand-glow" />Exits</span></div>
            </div>
            <div className="rounded-lg border border-line bg-surface-card p-5 shadow-card sm:p-7">
              <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-display text-lg font-bold text-ink">Weekly movement trend</h3><p className="mt-1 text-sm text-muted">Last 7 days · within a 30-day sample</p></div><span className="rounded-full bg-status-grace-bg px-3 py-2 text-xs font-semibold text-status-grace">Sample data</span></div>
              <div className="mt-5 grid h-44 grid-cols-7 items-end gap-3 sm:h-52 sm:gap-6" role="img" aria-label={`Weekly entries and exits: ${stats.weekly.map((d) => `${d.label}: ${d.entries} entries, ${d.exits} exits`).join('; ')}`}>
                {stats.weekly.map((day) => { const max = Math.max(1, ...stats.weekly.flatMap((d) => [d.entries, d.exits])); return <div key={day.label} className="flex h-full flex-col items-center justify-end gap-2"><div className="flex h-full w-full items-end justify-center gap-1"><span className="w-[36%] min-w-2 rounded-t-md bg-brand transition-all duration-fast" style={{ height: `${Math.max(3, day.entries / max * 100)}%` }} title={`${day.entries} entries`} /><span className="w-[36%] min-w-2 rounded-t-md bg-brand-glow transition-all duration-fast" style={{ height: `${Math.max(3, day.exits / max * 100)}%` }} title={`${day.exits} exits`} /></div><span className="text-sm font-medium text-secondary">{day.label}</span></div>; })}
              </div>
              <div className="mt-3 flex flex-wrap gap-4 text-sm font-medium text-secondary"><span className="inline-flex items-center gap-2"><i className="size-2 rounded-sm bg-brand" />Entries</span><span className="inline-flex items-center gap-2"><i className="size-2 rounded-sm bg-brand-glow" />Exits</span></div>
            </div>
          </div>
          <p className="mt-4 text-xs text-muted">Counts are calculated from the fictional 30-day movement history in this demo.</p>
        </section>}

        <section className="border-y border-line bg-surface-card py-16 sm:py-20">
          <div className="mx-auto grid max-w-7xl gap-10 px-4 sm:px-6 lg:grid-cols-[.8fr_1.2fr] lg:px-8">
            <div><p className="text-sm font-semibold text-brand">Common questions</p><h2 className="mt-2 font-display text-display font-bold tracking-tight text-ink">Good to know.</h2><p className="mt-3 leading-7 text-secondary">A few details about how campus monitoring is designed to work.</p></div>
            <div className="divide-y divide-line border-y border-line">{[
              ['Who can see a student’s location?', 'Access depends on role. Exact coordinates are limited to authorized staff and are hidden for students safely inside campus. Guardians see status and gate events, never raw coordinates.'],
              ['How does gate verification work?', 'A student presents a rotating six-digit code. Security staff verify it at a selected lane, and the system records the decision.'],
              ['What happens when an account is registered?', 'Student and faculty registrations wait for administrator approval before the account can be used.'],
              ['What does the roadmap mean?', 'These are areas identified for future work. Their appearance here is a planning note, not a statement of status.'],
            ].map(([q, a], index) => <details key={q} open={openFaq === index} onToggle={(event) => { if ((event.currentTarget as HTMLDetailsElement).open) setOpenFaq(index); }} className="group py-4"><summary className="flex min-h-11 list-none cursor-pointer items-center justify-between gap-4 rounded-md text-left text-sm font-semibold text-ink marker:hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow">{q}<span className={`grid size-8 shrink-0 place-items-center rounded-full bg-tint text-lg transition duration-fast ${openFaq === index ? 'rotate-45' : ''}`} aria-hidden>+</span></summary><p className="max-w-3xl pr-8 pt-2 text-sm leading-6 text-secondary">{a}</p></details>)}</div>
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8" aria-labelledby="compliance-roadmap">
          <div className="rounded-xl border border-line bg-tint p-6 sm:p-9">
            <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-sm font-semibold text-brand">Looking ahead</p><h2 id="compliance-roadmap" className="mt-2 font-display text-2xl font-bold tracking-tight text-ink">Compliance roadmap (planned, not certified)</h2></div><span className="rounded-full border border-border-medium bg-surface-card px-3 py-2 text-xs font-semibold text-secondary">Planned work</span></div>
            <div className="mt-6 grid gap-3 md:grid-cols-3">{['India’s DPDP Act', 'ISO 27001', 'WCAG 2.2 AA'].map((item) => <div key={item} className="flex items-center justify-between gap-3 rounded-md border border-line bg-surface-card px-4 py-4"><span className="text-sm font-semibold text-body">{item}</span><span className="rounded-full bg-tint px-3 py-2 text-xs font-semibold text-secondary">Planned</span></div>)}</div>
          </div>
        </section>
      </main>
      <footer className="border-t border-line bg-surface-card">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-6 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <Link to="/" className="flex min-h-11 items-center gap-2 rounded-md text-sm font-bold text-ink"><img src="/logo-mark.png" alt="" className="h-7" /> CampusPulse</Link>
          <p className="text-sm text-muted">Campus safety operations, with privacy and clarity at the center.</p>
          <div className="flex gap-4 text-sm font-semibold text-secondary"><Link to="/login" className="rounded-md px-2 py-2 hover:text-brand focus-visible:outline-2 focus-visible:outline-brand-glow">Sign in</Link><Link to="/register" className="rounded-md px-2 py-2 hover:text-brand focus-visible:outline-2 focus-visible:outline-brand-glow">Register</Link></div>
        </div>
      </footer>
    </div>
  );
}

export function Login({ onLogin }: { onLogin(token: string, user: PublicUser, remember: boolean): void }) {
  const { data: cfg } = useData<PublicConfig>('/api/config');
  const [role, setRole] = useState<Role>('STUDENT');
  const [loginId, setId] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(false);
  const { busy, error, run } = useAction();
  const tab = ROLE_TABS.find((t) => t.role === role)!;
  const submit = (e: FormEvent) => run(async () => {
    const r = await api<{ token: string; user: PublicUser }>('/api/auth/login', { loginId, password, role });
    onLogin(r.token, r.user, remember);
  }, e);

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <TopBar><Link to="/" className="hidden min-h-11 items-center rounded-md px-3 text-sm font-semibold text-secondary hover:bg-tint sm:inline-flex">Home</Link><span className="hidden text-sm text-secondary sm:inline">New here?</span><Link to="/register" className="inline-flex min-h-11 items-center rounded-md border border-border-medium bg-surface-card px-4 text-sm font-semibold text-ink transition duration-fast hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow">Create account</Link></TopBar>
      <main className="mx-auto grid min-h-[calc(100vh-64px)] max-w-7xl items-stretch gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[1fr_.88fr] lg:gap-12 lg:px-8 lg:py-10">
        <aside className="relative hidden overflow-hidden rounded-xl bg-navy p-9 text-white lg:flex lg:flex-col lg:justify-between xl:p-12">
          <div className="absolute -right-32 -top-24 size-96 rounded-full bg-brand/15 blur-3xl" aria-hidden />
          <div className="relative"><span className="inline-flex items-center gap-2 rounded-full border border-brand-glow/40 bg-white/5 px-3 py-2 text-xs font-semibold text-brand-glow"><MdVerifiedUser className="text-base" /> Campus safety command center</span><h1 className="mt-8 max-w-lg font-display text-4xl leading-tight font-bold">Good to have you back.</h1><p className="mt-4 max-w-md text-base leading-7 text-white/80">A clear view of the campus, the gate, and the people you look after.</p></div>
          <div className="relative my-10 rounded-lg border border-white/10 bg-white/5 p-5">
            <div className="flex items-center justify-between"><div><p className="text-xs font-semibold text-white/60">Campus boundary</p><p className="mt-1 font-semibold">North Campus · Active</p></div><span className="rounded-full bg-status-inside/20 px-3 py-2 text-xs font-semibold text-white">Monitoring</span></div>
            <svg viewBox="0 0 420 210" role="img" aria-label="Decorative campus boundary preview" className="mt-3 w-full">
              <path d="M48 53 131 25l96 20 85 37 28 69-61 34-103-3-99-27-43-53 14-49Z" fill="var(--color-brand)" fillOpacity=".14" stroke="var(--color-brand-glow)" strokeWidth="2" strokeLinejoin="round" />
              <path d="M121 71h65v38h-65zm77 21h60v51h-60zm-77 49h58v28h-58z" fill="var(--color-secondary)" fillOpacity=".3" stroke="var(--color-subtle)" strokeOpacity=".5" />
              <circle cx="91" cy="111" r="6" fill="var(--color-status-inside)" /><circle cx="329" cy="121" r="6" fill="var(--color-status-grace)" /><circle cx="273" cy="168" r="6" fill="var(--color-status-outside)" />
              <path d="M13 111h35m-12-8 12 8-12 8M348 87h44m-12-8 12 8-12 8" stroke="var(--color-subtle)" strokeWidth="1.5" fill="none" />
            </svg>
            <div className="mt-2 flex flex-wrap gap-4 text-xs text-white/80"><span className="flex items-center gap-1.5"><i className="size-2 rounded-full bg-status-inside" />Inside</span><span className="flex items-center gap-1.5"><i className="size-2 rounded-full bg-status-grace" />Grace zone</span><span className="flex items-center gap-1.5"><i className="size-2 rounded-full bg-status-outside" />Attention</span></div>
          </div>
          <p className="relative text-xs text-white/60">Role-based access · Privacy-aware views · Auditable gate events</p>
        </aside>

        <section className="mx-auto flex w-full max-w-xl flex-col justify-center">
          <div className="mb-5 lg:hidden"><p className="text-sm font-semibold text-brand">Campus safety portal</p><h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink">Welcome back</h1><p className="mt-1 text-sm text-secondary">Sign in to your campus workspace.</p></div>
          <form onSubmit={submit} className="rounded-lg border border-line bg-surface-card p-5 shadow-card sm:p-7 lg:p-8">
            <div className="hidden lg:block"><p className="text-sm font-semibold text-brand">Secure portal access</p><h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-ink">Sign in to CampusPulse</h2><p className="mt-1 text-sm text-secondary">Choose your role to open the right workspace.</p></div>
            <fieldset className="mt-1 lg:mt-6"><legend className="mb-3 text-sm font-semibold text-body">I’m signing in as</legend>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">{ROLE_TABS.map((t) => <button key={t.role} type="button" aria-pressed={role === t.role} onClick={() => { setRole(t.role); setId(''); }} className={`flex min-h-[76px] flex-col items-center justify-center gap-2 rounded-md border p-2 text-center transition duration-fast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow ${role === t.role ? 'border-brand bg-tint text-brand-hover shadow-card' : 'border-line bg-surface-card text-secondary hover:border-border-medium hover:bg-tint'}`}><t.icon className="text-xl" aria-hidden /><span className="text-xs font-semibold">{t.label}</span></button>)}</div>
            </fieldset>
            <div className="mt-5 space-y-4">
              <Field label={tab.id}><input className="field" required autoComplete="username" value={loginId} onChange={(e) => setId(e.target.value)} /></Field>
              <Field label="Password"><span className="relative block"><input className="field pr-16" required type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /><button type="button" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)} className="absolute inset-y-0 right-2 min-w-12 rounded-md px-2 text-xs font-semibold text-brand-link hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow">{show ? 'Hide' : 'Show'}</button></span></Field>
            </div>
            <label className="mt-4 flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-secondary"><input className="size-4 accent-brand" type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Keep me signed in on this device</label>
            <ErrorNote>{error}</ErrorNote>
            <Button type="submit" disabled={busy} className="mt-4 min-h-12 w-full">{busy ? 'Signing in…' : `Sign in as ${tab.label}`} <MdArrowForward aria-hidden /></Button>
            <p className="mt-4 text-center text-xs leading-5 text-muted">Forgot your password? Contact your campus administrator.</p>
          </form>

          <div className="mt-4 space-y-4">
            {cfg?.demo && <div className="rounded-lg border border-status-grace bg-status-grace-bg p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="text-sm font-bold text-status-grace">Demo access</h2><p className="mt-1 text-sm text-status-grace">Select a fictional role to fill in demo credentials.</p></div><span className="rounded-full border border-status-grace bg-surface-card px-3 py-2 text-xs font-semibold text-status-grace">Demo data</span></div>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">{cfg.demoAccounts.map(([r, id]) => <button key={r} type="button" onClick={() => { setRole(r); setId(id); setPassword(cfg.demoPassword!); }} className="flex min-h-11 items-center justify-between gap-2 rounded-md border border-status-grace bg-surface-card px-3 text-left text-sm transition duration-fast hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow"><span className="font-semibold text-body">{ROLE_TABS.find((t) => t.role === r)!.label}</span><code className="font-mono text-xs text-muted">{id}</code></button>)}</div>
              {cfg.demoAccountSamples?.length && <ul className="mt-3 grid gap-1 text-xs text-status-grace sm:grid-cols-2">{cfg.demoAccountSamples.map(([role, ids]) => <li key={role}><b>{ROLE_TABS.find((tab) => tab.role === role)!.label} IDs:</b> {ids}</li>)}</ul>}
            </div>}
            <div className="flex gap-3 rounded-lg border border-line bg-surface-card p-4 shadow-card"><span className="grid size-11 shrink-0 place-items-center rounded-md bg-tint text-xl text-brand"><MdVerifiedUser aria-hidden /></span><div><h2 className="text-sm font-semibold text-ink">Privacy-aware by design</h2><p className="mt-1 text-sm leading-5 text-secondary">Guardians see campus status and gate events, never raw coordinates. Access depends on your role.</p></div></div>
          </div>
        </section>
      </main>
    </div>
  );
}

interface Registration {
  name: string; loginId: string; email: string; phone: string; department: string; semester: string; yearOfStudy: string; section: string; bloodGroup: string;
  residency: string; hostelBlock: string; designation: string; password: string;
}
const EMPTY_REGISTRATION: Registration = { name: '', loginId: '', email: '', phone: '', department: '', semester: '1', yearOfStudy: '1', section: '', bloodGroup: '', residency: 'HOSTELLER', hostelBlock: 'Block A', designation: '', password: '' };
const REGISTRATION_DRAFT = 'campuspulse-registration-draft';
function readRegistrationDraft(): { role: 'STUDENT' | 'FACULTY'; step: number; values: Registration; consent: boolean } {
  try {
    const saved = JSON.parse(sessionStorage.getItem(REGISTRATION_DRAFT) ?? 'null');
    if (saved && (saved.role === 'STUDENT' || saved.role === 'FACULTY')) return {
      role: saved.role as 'STUDENT' | 'FACULTY',
      step: Number.isInteger(saved.step) && saved.step >= 0 && saved.step <= 2 ? saved.step : 0,
      values: { ...EMPTY_REGISTRATION, ...saved.values, password: '' },
      consent: saved.consent === true,
    };
  } catch { /* Continue with a fresh draft when storage is unavailable or invalid. */ }
  return { role: 'STUDENT' as const, step: 0, values: EMPTY_REGISTRATION, consent: false };
}

export function Register() {
  const { data: cfg } = useData<PublicConfig>('/api/config');
  const [draft] = useState(readRegistrationDraft);
  const [role, setRole] = useState<'STUDENT' | 'FACULTY'>(draft.role);
  const [step, setStep] = useState(draft.step);
  const [values, setValues] = useState(draft.values);
  const [consent, setConsent] = useState(draft.consent);
  const [photo, setPhoto] = useState<File>();
  const [resume, setResume] = useState<File>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [done, setDone] = useState('');
  const { busy, error, run } = useAction();
  useEffect(() => {
    try { sessionStorage.setItem(REGISTRATION_DRAFT, JSON.stringify({ role, step, values: { ...values, password: '' }, consent })); } catch { /* Draft saving is optional when storage is unavailable. */ }
  }, [role, step, values, consent]);
  const update = (key: keyof Registration, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: '' }));
  };
  const validateStep = () => {
    const next: Record<string, string> = {};
    if (step === 0) {
      if (values.name.trim().length < 2) next.name = 'Enter your full name.';
      if (values.loginId.trim().length < 4) next.loginId = 'Enter an ID with at least 4 characters.';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) next.email = 'Enter a valid institutional email.';
    } else if (step === 1) {
      if (!values.department) next.department = 'Choose your department.';
      if (role === 'FACULTY' && values.designation.trim().length < 2) next.designation = 'Enter your designation.';
      if (role === 'STUDENT') {
        if (!values.section.trim()) next.section = 'Enter your section.';
        if (!values.yearOfStudy) next.yearOfStudy = 'Choose your year of study.';
        if (!values.bloodGroup) next.bloodGroup = 'Choose your blood group.';
        if (values.residency === 'HOSTELLER' && !values.hostelBlock) next.hostelBlock = 'Choose your hostel block.';
      }
    } else {
      if (values.phone.trim().length < 8) next.phone = 'Enter a valid mobile number.';
      if (values.password.length < 10) next.password = 'Use at least 10 characters.';
      if (!consent) next.consent = 'Consent is required to continue.';
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    if (step < 2) {
      event.preventDefault();
      if (validateStep()) { setStep((current) => Math.min(current + 1, 2)); setErrors({}); }
      return;
    }
    return run(async () => {
      if (!validateStep()) return;
      const body = {
        role,
        name: values.name,
        loginId: values.loginId,
        email: values.email,
        phone: values.phone,
        department: values.department,
        password: values.password,
        ...(role === 'STUDENT' ? {
          locationConsent: String(consent),
          semester: values.semester, yearOfStudy: values.yearOfStudy, section: values.section,
          bloodGroup: values.bloodGroup, residency: values.residency,
          ...(values.residency === 'HOSTELLER' ? { hostelBlock: values.hostelBlock } : {}),
        } : { designation: values.designation }),
      };
      const form = new FormData();
      for (const [key, value] of Object.entries(body)) form.append(key, String(value));
      if (photo) form.append('photo', photo);
      if (resume) form.append('resume', resume);
      setDone((await api<{ message: string }>('/api/auth/register', form)).message);
      try { sessionStorage.removeItem(REGISTRATION_DRAFT); } catch { /* Ignore unavailable storage. */ }
    }, event);
  };
  const steps = ['Your details', 'Campus profile', 'Secure account'];
  const changeRole = (nextRole: 'STUDENT' | 'FACULTY') => { setRole(nextRole); setStep(0); setErrors({}); setValues(EMPTY_REGISTRATION); setPhoto(undefined); setResume(undefined); };

  if (done) return <div className="min-h-screen bg-canvas"><TopBar><Link to="/login" className="inline-flex min-h-11 items-center rounded-md px-3 py-2 text-sm font-semibold text-brand-hover transition duration-fast hover:bg-tint focus-visible:outline-2 focus-visible:outline-brand-glow">Sign in</Link></TopBar><main className="mx-auto max-w-xl px-4 py-12"><div className="rounded-lg border border-status-inside bg-surface-card p-7 text-center shadow-card sm:p-9"><span className="mx-auto grid size-14 place-items-center rounded-full bg-status-inside-bg text-3xl text-status-inside"><MdCheckCircle aria-hidden /></span><h1 className="mt-4 font-display text-2xl font-bold text-ink">Registration received</h1><div className="mt-3 text-left"><Toast>{done}</Toast></div><Button className="mt-6 min-h-11" onClick={() => go('/login')}>Go to sign in</Button></div></main></div>;

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <TopBar><span className="hidden text-sm text-secondary sm:inline">Already have an account?</span><Link to="/login" className="inline-flex min-h-11 items-center rounded-md border border-border-medium bg-surface-card px-4 text-sm font-semibold text-ink shadow-card transition duration-fast hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow">Sign in</Link></TopBar>
      <main className="mx-auto grid min-h-[calc(100vh-73px)] max-w-7xl items-start gap-6 px-4 py-7 sm:px-6 sm:py-10 lg:grid-cols-[.8fr_1.2fr] lg:gap-10 lg:px-8">
        <aside className="relative hidden min-h-[610px] flex-col justify-between overflow-hidden rounded-xl bg-navy p-8 text-white lg:flex xl:p-10">
          <div className="absolute -right-32 -top-20 size-96 rounded-full bg-brand/15 blur-3xl" aria-hidden />
          <div className="relative"><span className="inline-flex items-center gap-2 rounded-full border border-brand-glow/40 bg-white/5 px-3 py-2 text-xs font-semibold text-brand-glow"><MdVerifiedUser aria-hidden /> Campus community</span><h2 className="mt-8 font-display text-3xl font-bold leading-tight tracking-tight xl:text-4xl">Your campus.<br />Your people.<br /><span className="text-brand-glow">A little more connected.</span></h2><p className="mt-4 max-w-sm text-sm leading-6 text-white/80">Create a campus account in a few clear steps. New registrations are reviewed before access is enabled.</p></div>
          <div className="relative rounded-lg border border-white/10 bg-white/5 p-5"><p className="text-sm font-semibold text-white/80">Account review</p><div className="mt-4 space-y-4">{[['1', 'Your details', 'Confirm your campus identity'], ['2', 'Campus profile', 'Tell us your department and role'], ['3', 'Secure account', 'Set up access and consent']].map(([number, title, body]) => <div key={number} className="flex items-center gap-3"><span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-glow/20 text-xs font-bold text-brand-glow">{number}</span><div><p className="text-sm font-semibold text-white">{title}</p><p className="mt-1 text-xs text-white/70">{body}</p></div></div>)}</div></div>
          <p className="relative text-xs text-white/70">Your access stays pending until an administrator reviews your registration.</p>
        </aside>
        <section className="mx-auto w-full max-w-3xl">
        <div className="mb-6"><p className="text-sm font-semibold text-brand">Join your campus</p><h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink">Create an account</h1><p className="mt-2 max-w-xl text-sm leading-6 text-secondary">Register as a student or faculty member. An administrator reviews each account before access is enabled.</p></div>
        <div className="mb-5 grid grid-cols-2 gap-2 rounded-lg border border-line bg-surface-card p-2 shadow-card">{(['STUDENT', 'FACULTY'] as const).map((r) => { const Icon = r === 'STUDENT' ? MdSchool : MdBadge; return <button key={r} type="button" aria-pressed={role === r} onClick={() => changeRole(r)} className={`flex min-h-11 items-center justify-center gap-2 rounded-md px-3 text-sm font-semibold transition duration-fast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow ${role === r ? 'bg-brand text-white shadow-primary' : 'text-secondary hover:bg-tint'}`}><Icon aria-hidden />{r === 'STUDENT' ? 'Student' : 'Faculty / staff'}</button>; })}</div>
        <section className="rounded-lg border border-line bg-surface-card p-5 shadow-card sm:p-8">
          <div className="mb-6">
            <div className="flex items-center justify-between gap-3"><p className="text-sm font-semibold text-ink">Step {step + 1} of 3 <span className="font-normal text-muted">· {steps[step]}</span></p><span className="text-xs font-semibold text-muted">{Math.round((step + 1) / 3 * 100)}%</span></div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-line" role="progressbar" aria-label="Registration progress" aria-valuemin={1} aria-valuemax={3} aria-valuenow={step + 1}><div className="h-full rounded-full bg-brand transition-all duration-fast motion-reduce:transition-none" style={{ width: `${(step + 1) / 3 * 100}%` }} /></div>
            <div className="mt-3 grid grid-cols-3 gap-2">{steps.map((label, index) => <span key={label} className={`text-xs font-medium ${index <= step ? 'text-brand-hover' : 'text-muted'}`}>{label}</span>)}</div>
          </div>
          <form onSubmit={submit} noValidate>
            {step === 0 && <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full legal name"><input className="field" autoComplete="name" value={values.name} onChange={(e) => update('name', e.target.value)} aria-invalid={!!errors.name} />{errors.name && <span className="mt-1 block text-xs font-medium text-status-outside">{errors.name}</span>}</Field>
              <Field label={role === 'STUDENT' ? 'University Seat Number (USN)' : 'Employee ID'}><input className="field" autoComplete="username" placeholder={role === 'STUDENT' ? '1BI23CS104' : 'EMP-CS-2041'} value={values.loginId} onChange={(e) => update('loginId', e.target.value)} aria-invalid={!!errors.loginId} />{errors.loginId && <span className="mt-1 block text-xs font-medium text-status-outside">{errors.loginId}</span>}</Field>
              <Field label="Institutional email"><input type="email" className="field" autoComplete="email" placeholder="you@campus.edu" value={values.email} onChange={(e) => update('email', e.target.value)} aria-invalid={!!errors.email} />{errors.email && <span className="mt-1 block text-xs font-medium text-status-outside">{errors.email}</span>}</Field>
            </div>}
            {step === 1 && <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Department"><select className="field" value={values.department} onChange={(e) => update('department', e.target.value)} aria-invalid={!!errors.department}><option value="">Select department</option>{cfg?.departments.map((department) => <option key={department}>{department}</option>)}</select>{errors.department && <span className="mt-1 block text-xs font-medium text-status-outside">{errors.department}</span>}</Field>
              {role === 'STUDENT' ? <>
                <Field label="Current semester"><select className="field" value={values.semester} onChange={(e) => update('semester', e.target.value)}>{[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>Semester {n}</option>)}</select></Field>
                <Field label="Year of study"><select className="field" value={values.yearOfStudy} onChange={(e) => update('yearOfStudy', e.target.value)} aria-invalid={!!errors.yearOfStudy}><option value="">Select year</option>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>Year {n}</option>)}</select>{errors.yearOfStudy && <span className="mt-1 block text-xs font-medium text-status-outside">{errors.yearOfStudy}</span>}</Field>
                <Field label="Section"><select className="field" value={values.section} onChange={(e) => update('section', e.target.value)} aria-invalid={!!errors.section}><option value="">Select section</option>{['A', 'B', 'C', 'D'].map((section) => <option key={section}>{section}</option>)}</select>{errors.section && <span className="mt-1 block text-xs font-medium text-status-outside">{errors.section}</span>}</Field>
                <Field label="Blood group"><select className="field" value={values.bloodGroup} onChange={(e) => update('bloodGroup', e.target.value)} aria-invalid={!!errors.bloodGroup}><option value="">Select blood group</option>{['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((group) => <option key={group}>{group}</option>)}</select>{errors.bloodGroup && <span className="mt-1 block text-xs font-medium text-status-outside">{errors.bloodGroup}</span>}</Field>
                <Field label="Campus residency"><select className="field" value={values.residency} onChange={(e) => update('residency', e.target.value)}><option value="HOSTELLER">Hosteller</option><option value="DAY_SCHOLAR">Day scholar</option></select></Field>
                {values.residency === 'HOSTELLER' && <Field label="Hostel block"><select className="field" value={values.hostelBlock} onChange={(e) => update('hostelBlock', e.target.value)} aria-invalid={!!errors.hostelBlock}><option>Block A</option><option>Block B</option><option>Block C</option></select>{errors.hostelBlock && <span className="mt-1 block text-xs font-medium text-status-outside">{errors.hostelBlock}</span>}</Field>}
                <Field label="Student photo (optional)" hint="JPEG, PNG or WebP · 5 MB max"><input type="file" accept="image/jpeg,image/png,image/webp" className="field py-2" onChange={(e) => setPhoto(e.currentTarget.files?.[0])} /></Field>
                <Field label="Resume (optional)" hint="PDF · 10 MB max"><input type="file" accept="application/pdf,.pdf" className="field py-2" onChange={(e) => setResume(e.currentTarget.files?.[0])} /></Field>
              </> : <Field label="Designation"><input className="field" placeholder="Assistant Professor" value={values.designation} onChange={(e) => update('designation', e.target.value)} aria-invalid={!!errors.designation} />{errors.designation && <span className="mt-1 block text-xs font-medium text-status-outside">{errors.designation}</span>}</Field>}
            </div>}
            {step === 2 && <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Mobile number"><input type="tel" className="field" autoComplete="tel" placeholder="+91 98765 43210" value={values.phone} onChange={(e) => update('phone', e.target.value)} aria-invalid={!!errors.phone} />{errors.phone && <span className="mt-1 block text-xs font-medium text-status-outside">{errors.phone}</span>}</Field>
              <Field label="Create password" hint="Use at least 10 characters"><input type="password" className="field" autoComplete="new-password" value={values.password} onChange={(e) => update('password', e.target.value)} aria-invalid={!!errors.password} />{errors.password && <span className="mt-1 block text-xs font-medium text-status-outside">{errors.password}</span>}</Field>
              <label className="flex min-h-11 items-start gap-3 rounded-md border border-line bg-tint p-3 text-sm leading-5 text-body sm:col-span-2"><input type="checkbox" checked={consent} onChange={(e) => { setConsent(e.target.checked); setErrors((current) => ({ ...current, consent: '' })); }} className="mt-1 size-4 shrink-0 accent-brand" /><span>{role === 'STUDENT' ? 'I explicitly consent to required location processing while I am signed in. I understand that only I see my exact position; staff see status and zone, and verified guardians see status and time without coordinates.' : 'I agree to the campus safety rules and understand the role-based access and privacy rules.'}</span></label>
              {errors.consent && <p className="-mt-2 text-xs font-medium text-status-outside sm:col-span-2">{errors.consent}</p>}
            </div>}
            <ErrorNote>{error}</ErrorNote>
            <div className="mt-7 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
              {step > 0 ? <button type="button" onClick={() => { setStep(step - 1); setErrors({}); }} className="min-h-11 rounded-md px-4 text-sm font-semibold text-secondary transition duration-fast hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow">Back</button> : <span />}
              {step < 2 ? <Button type="submit" className="min-h-11 px-5">Continue <MdArrowForward aria-hidden /></Button> : <Button type="submit" disabled={busy} className="min-h-11 px-5">{busy ? 'Sending…' : 'Submit registration'} <MdArrowForward aria-hidden /></Button>}
            </div>
          </form>
        </section>
        <p className="mt-4 text-center text-xs text-muted">Your registration is reviewed by a campus administrator before you can sign in.</p>
        </section>
      </main>
    </div>
  );
}
