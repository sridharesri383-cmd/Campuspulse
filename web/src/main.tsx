import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MdAssignment, MdBarChart, MdCampaign, MdDashboard, MdDoorFront, MdHistory, MdLocationOn, MdLogout, MdManageAccounts, MdNotificationsActive, MdPeople, MdPerson, MdPolyline, MdQrCode2, MdQrCodeScanner, MdRadar, MdReceiptLong, MdReportProblem, MdTune, MdVerifiedUser } from 'react-icons/md';
import type { PublicUser, Role } from '../../shared/types';
import { api, getToken, go, Link, LiveContext, setToken, useData, useLiveSocket, usePath } from './lib';
import { Accounts, Analytics, Audit, DemoDataManagement, GeofenceEditor, LocationMonitoring, Proctors } from './pages/admin';
import { Gates, Incidents, Scan } from './pages/gate';
import { Guardian } from './pages/guardian';
import { Landing, Login, Register } from './pages/public';
import { AlertsPage, History, IssueInbox, Overview, PassApprovals, Roster } from './pages/staff';
import { Diagnostics, LocationGate, MyHistory, Pass, Radar, StudentProfile, StudentSupport, TrackerContext, useTracker } from './pages/student';
import { Notifications } from './pages/notifications';
import { Loading } from './ui';

type Item = [path: string, label: string, icon: typeof MdRadar];
const ADMIN_GROUPS: [string, Item[]][] = [
  ['Monitor', [['', 'Dashboard', MdDashboard], ['roster', 'Roster', MdPeople], ['alerts', 'Alerts', MdNotificationsActive], ['analytics', 'Analytics', MdBarChart], ['history', 'History', MdHistory], ['audit', 'Audit log', MdReceiptLong]]],
  ['Gate', [['gates', 'Gates', MdDoorFront], ['scan', 'Scan', MdQrCodeScanner], ['incidents', 'Incidents', MdCampaign]]],
  ['Manage', [['geofence', 'Geofence', MdPolyline], ['location', 'Location', MdLocationOn], ['proctors', 'Proctors', MdPeople], ['passes', 'Passes', MdAssignment], ['accounts', 'Accounts', MdManageAccounts]]],
];
const PRIMARY_MOBILE: Partial<Record<Role, string[]>> = {
  STUDENT: ['', 'pass', 'history', 'diagnostics'],
  FACULTY: ['', 'alerts', 'passes', 'history'],
  SECURITY: ['', 'scan', 'gates', 'alerts'],
  ADMIN: ['', 'roster', 'alerts', 'scan'],
  GUARDIAN: [''],
};
const MENU: Record<Role, Item[]> = {
  STUDENT: [['', 'Radar', MdRadar], ['pass', 'Pass', MdQrCode2], ['history', 'History', MdHistory], ['issues', 'Help & issues', MdReportProblem], ['profile', 'Profile', MdPerson], ['diagnostics', 'Diagnostics', MdTune], ['notifications', 'Notifications', MdNotificationsActive]],
  FACULTY: [['', 'Students', MdPeople], ['alerts', 'Alerts', MdNotificationsActive], ['passes', 'Passes', MdAssignment], ['inbox', 'Issue inbox', MdReportProblem], ['history', 'History', MdHistory], ['notifications', 'Notifications', MdNotificationsActive]],
  SECURITY: [['', 'Overview', MdDashboard], ['scan', 'Scan', MdQrCodeScanner], ['gates', 'Live gate', MdDoorFront], ['alerts', 'Alerts', MdNotificationsActive], ['incidents', 'Incidents', MdCampaign], ['inbox', 'Issue inbox', MdReportProblem], ['roster', 'Roster', MdPeople], ['history', 'History', MdHistory], ['notifications', 'Notifications', MdNotificationsActive]],
  ADMIN: [['', 'Dashboard', MdDashboard], ['geofence', 'Geofence', MdPolyline], ['location', 'Location', MdLocationOn], ['proctors', 'Proctors', MdPeople], ['roster', 'Roster', MdPeople], ['alerts', 'Alerts', MdNotificationsActive], ['gates', 'Gates', MdDoorFront], ['scan', 'Scan', MdQrCodeScanner], ['incidents', 'Incidents', MdCampaign], ['inbox', 'Issue inbox', MdReportProblem], ['passes', 'Passes', MdAssignment], ['analytics', 'Analytics', MdBarChart], ['history', 'History', MdHistory], ['accounts', 'Accounts', MdManageAccounts], ['audit', 'Audit log', MdReceiptLong], ['notifications', 'Notifications', MdNotificationsActive]],
  GUARDIAN: [['', 'Overview', MdVerifiedUser]],
};

function Page({ user, page, demo }: { user: PublicUser; page: string; demo: boolean }) {
  // The menu doubles as the list of pages a role may open. The API enforces the same rules.
  const allowed = MENU[user.role].some(([p]) => p === page) || (demo && user.role === 'ADMIN' && page === 'demo-data') ? page : '';
  const pages: Record<string, () => React.ReactNode> = {
    '': () => user.role === 'STUDENT' ? <Radar user={user} demo={demo} />
      : user.role === 'FACULTY' ? <Roster user={user} />
        : user.role === 'GUARDIAN' ? <Guardian user={user} /> : <Overview user={user} />,
    pass: () => <Pass user={user} />, history: () => user.role === 'STUDENT' ? <MyHistory /> : <History user={user} />, diagnostics: () => <Diagnostics />,
    profile: () => <StudentProfile user={user} demo={demo} />,
    alerts: () => <AlertsPage />, passes: () => <PassApprovals />, scan: () => <Scan />, gates: () => <Gates />, incidents: () => <Incidents />,
    inbox: () => <IssueInbox />, issues: () => <StudentSupport />, notifications: () => <Notifications />,
    roster: () => <Roster user={user} />, geofence: () => <GeofenceEditor />, proctors: () => <Proctors />, analytics: () => <Analytics />, accounts: () => <Accounts />, audit: () => <Audit />,
    location: () => <LocationMonitoring />, 'demo-data': () => <DemoDataManagement />,
  };
  return <>{pages[allowed]()}</>;
}

function Shell({ user, path, signOut }: { user: PublicUser; path: string; signOut(): void }) {
  const live = useLiveSocket(user);
  const tracker = useTracker(user.role === 'STUDENT');
  const { data: cfg } = useData<{ demo: boolean }>('/api/config');
  const menu = user.role === 'ADMIN' && cfg?.demo
    ? [...MENU.ADMIN, ['demo-data', 'Demo data', MdTune] as Item]
    : MENU[user.role];
  const page = path.split('/')[2] ?? '';
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => { setMoreOpen(false); }, [page]);
  const link = ([p, label, Icon]: Item, mobile: boolean) => {
    const on = p === page;
    return <Link key={p} to={p ? `/app/${p}` : '/app'} aria-current={on ? 'page' : undefined} className={mobile
      ? `flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[10px] font-semibold ${on ? 'text-brand-hover' : 'text-muted'}`
      : `flex min-h-11 items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition duration-fast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow ${on ? 'bg-brand text-white shadow-primary' : 'text-white/75 hover:bg-white/10 hover:text-white'}`}><Icon className="text-xl" aria-hidden />{label}</Link>;
  };
  const primaryItems = PRIMARY_MOBILE[user.role] ?? menu.slice(0, 4).map(([p]) => p);
  const mobileItems = primaryItems.map((path) => menu.find(([itemPath]) => itemPath === path)).filter((item): item is Item => !!item);
  const moreItems = menu.filter(([p]) => !primaryItems.includes(p));
  const adminGroups = ADMIN_GROUPS.map(([group, items]) => [
    group, group === 'Manage' && cfg?.demo ? [...items, ['demo-data', 'Demo data', MdTune] as Item] : items,
  ] as [string, Item[]]);
  const desktopNav = user.role === 'ADMIN'
    ? adminGroups.map(([group, items]) => <section key={group} className="mb-5"><h2 className="px-3 pb-2 text-[10px] font-bold uppercase tracking-[.16em] text-slate-500">{group}</h2><div className="space-y-1">{items.map((item) => link(item, false))}</div></section>)
    : <div className="space-y-1">{menu.map((item) => link(item, false))}</div>;
  return (
    <LiveContext.Provider value={live}><TrackerContext.Provider value={tracker}>
      <div className="min-h-screen lg:pl-60">
        <aside className="fixed inset-y-0 left-0 hidden w-60 flex-col bg-navy p-3 text-white lg:flex">
          <div className="flex items-center gap-2 px-2 py-3"><span className="rounded-md bg-surface-card p-1"><img src="/logo-mark.png" alt="" className="h-6" /></span><span className="font-display text-lg font-bold">CampusPulse</span></div>
          <nav className="mt-2 flex-1 overflow-y-auto" aria-label="Main">{desktopNav}</nav>
          <div className="rounded-md border border-white/10 bg-white/5 p-3 text-xs"><p className="font-semibold">{user.name}</p><p className="mt-1 text-white/60">{user.designation ?? user.loginId} · {user.role}</p></div>
        </aside>
        <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-line bg-surface-card/95 px-4 py-2.5 backdrop-blur">
          <div className="flex items-center gap-2"><img src="/logo-mark.png" alt="CampusPulse" className="h-7 lg:hidden" /><span className="flex items-center gap-2 rounded-full bg-tint px-3 py-2 text-xs font-semibold" role="status"><i className={`size-2 rounded-full ${live.connected ? 'bg-status-inside' : 'bg-status-grace'}`} />{live.connected ? 'Live' : 'Reconnecting'}</span>{cfg?.demo && <span className="rounded-full bg-status-grace-bg px-3 py-2 text-xs font-semibold text-status-grace">Demo data</span>}</div>
          <div className="flex items-center gap-2 sm:gap-3"><span className="hidden text-sm font-semibold sm:block">{user.name}</span><button type="button" aria-label="Sign out" onClick={signOut} className="flex min-h-11 items-center gap-1 whitespace-nowrap rounded-md border border-line px-2 text-sm font-semibold transition duration-fast hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-glow sm:px-3"><MdLogout aria-hidden /><span className="hidden sm:inline">Sign out</span></button></div>
        </header>
        {live.broadcast && <div role="alert" className="flex items-center justify-between gap-3 bg-status-outside px-4 py-3 text-sm font-semibold text-white"><span className="flex items-center gap-2"><MdCampaign className="text-xl" aria-hidden />{live.broadcast.message} ({live.broadcast.by})</span><button type="button" onClick={live.dismiss} className="min-h-11 rounded-md px-2 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">Dismiss</button></div>}
        {user.role === 'STUDENT'
          ? <LocationGate user={user}><main className="mx-auto max-w-7xl p-4 pb-24 lg:p-6"><Page key={page} user={user} page={page} demo={!!cfg?.demo} /></main></LocationGate>
          : <main className="mx-auto max-w-7xl p-4 pb-24 lg:p-6"><Page key={page} user={user} page={page} demo={!!cfg?.demo} /></main>}
        <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface-card/95 px-2 pt-1.5 pb-[max(env(safe-area-inset-bottom),0.25rem)] shadow-raised backdrop-blur lg:hidden" aria-label="Main">
          {moreOpen && moreItems.length > 0 && <div className="absolute inset-x-3 bottom-full mb-2 max-h-[60vh] overflow-y-auto rounded-lg border border-line bg-surface-card p-2 shadow-raised">{moreItems.map((item) => link(item, false))}</div>}
          <div className="flex items-stretch gap-1">{mobileItems.map((item) => link(item, true))}
            {moreItems.length > 0 && <button type="button" aria-expanded={moreOpen} aria-label="More navigation options" onClick={() => setMoreOpen(!moreOpen)} className={`flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[10px] font-semibold ${moreOpen || moreItems.some(([p]) => p === page) ? 'text-brand-hover' : 'text-muted'}`}><MdTune className="text-xl" aria-hidden />More</button>}
          </div>
        </nav>
      </div>
    </TrackerContext.Provider></LiveContext.Provider>
  );
}

function App() {
  const path = usePath();
  const [user, setUser] = useState<PublicUser | null>();
  const signOut = () => { setToken(null); setUser(null); go('/login'); };
  useEffect(() => {
    const out = () => signOut();
    window.addEventListener('cp-signout', out);
    if (getToken()) api<PublicUser>('/api/me').then(setUser).catch(() => setUser(null)); else setUser(null);
    return () => window.removeEventListener('cp-signout', out);
  }, []);
  useEffect(() => { if (user === null && path.startsWith('/app')) go('/login'); }, [user, path]);
  if (user === undefined) return <Loading />;
  if (path.startsWith('/app')) return user ? <Shell key={user.id} user={user} path={path} signOut={signOut} /> : null;
  if (path === '/login') return <Login onLogin={(token, u, remember) => { setToken(token, remember); setUser(u); go('/app'); }} />;
  if (path === '/register') return <Register />;
  return <Landing />;
}
createRoot(document.getElementById('root')!).render(<App />);
