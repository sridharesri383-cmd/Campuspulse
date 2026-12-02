import { useState, type FormEvent } from 'react';
import { ZONE_LABEL, type LocationReason, type PublicUser, type Zone } from '../../../shared/types';
import { ago, api, dateTime, useAction, useData } from '../lib';
import { Button, Card, ErrorNote, Field, Loading, PageHead, ZONE_STYLE } from '../ui';

interface Ward { student: { name: string }; zone: Zone; since: number; lastFixAt: number | null; locationStatus: string; locationReason?: LocationReason }
export function Guardian({ user }: { user: PublicUser }) {
  const { data, error, reload } = useData<Ward>('/api/guardian');
  const [code, setCode] = useState('');
  const action = useAction();
  const verify = (event: FormEvent) => action.run(async () => {
    await api('/api/guardian/verify', { code });
    setCode('');
    reload();
  }, event);
  if (!data && error?.includes('Verify your guardian invite code')) return <>
    <PageHead eyebrow="Guardian verification" title={`Welcome, ${user.name}`} sub="Your linked student must share a one-time invite code before any student information is visible." />
    <Card title="Verify your invite code" className="mx-auto max-w-xl">
      <form className="space-y-3" onSubmit={verify}>
        <Field label="One-time code"><input className="field font-mono uppercase" required minLength={8} maxLength={20} autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} /></Field>
        <ErrorNote>{action.error || error}</ErrorNote>
        <Button type="submit" disabled={action.busy}>{action.busy ? 'Verifying…' : 'Verify and continue'}</Button>
      </form>
    </Card>
  </>;
  if (!data) return <Loading error={error} />;
  const displayZone: Zone = data.locationStatus === 'DETECTED' ? data.zone : 'LOCATION_LOST';
  const Icon = ZONE_STYLE[displayZone].icon;
  const statusLabel = data.locationStatus === 'DETECTED'
    ? data.zone === 'INSIDE' ? 'Inside' : data.zone === 'GRACE' ? 'Grace Zone' : data.zone === 'OUTSIDE' ? 'Outside' : ZONE_LABEL[data.zone]
    : 'Location Lost';
  const reasonLabel: Record<LocationReason, string> = {
    PERMISSION_DENIED: 'location permission turned off', GPS_WEAK: 'GPS signal weak or timed out',
    NO_INTERNET: 'no internet connection', SERVICES_OFF: 'device location services turned off',
    STALE: 'no recent location update', SUSPECTED_FAKE: 'location signal looks unreliable',
  };
  return (
    <>
      <PageHead eyebrow="Guardian portal" title={`Welcome, ${user.name}`} sub={data.student.name} />
      <Card title="Student location status" className={`max-w-2xl ${ZONE_STYLE[displayZone].chip}`}>
        <p className="flex flex-wrap items-center gap-3 font-display text-3xl font-bold"><span className="grid size-12 shrink-0 place-items-center rounded-md bg-surface-card/70"><Icon className="text-2xl" aria-hidden /></span>{statusLabel}</p>
        <p className="mt-3 text-sm">Reason: {data.locationReason ? reasonLabel[data.locationReason] : data.locationStatus === 'DETECTED' ? 'Location is currently detected.' : 'No first location fix received.'}</p>
        <p className="mt-1 text-sm">Last update: {data.lastFixAt ? dateTime(data.lastFixAt) : 'Not detected'}</p>
        <p className="mt-1 text-xs text-muted">Status changed {dateTime(data.since)} · Exact position is not available in the guardian portal.</p>
      </Card>
    </>
  );
}
