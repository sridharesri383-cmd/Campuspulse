import type { InAppNotification } from '../../../shared/types';
import { api, dateTime, useAction, useData } from '../lib';
import { Button, Card, Empty, ErrorNote, Loading, PageHead, Tag } from '../ui';

interface PushConfig { configured: boolean; publicKey?: string }

function decodeKey(value: string) {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

export function Notifications() {
  const { data, error, reload } = useData<InAppNotification[]>('/api/notifications');
  const { data: push } = useData<PushConfig>('/api/push/config');
  const action = useAction();
  const enablePush = () => action.run(async () => {
    if (!push?.configured || !push.publicKey) throw new Error('Push notifications are not configured on this server.');
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('This browser does not support push notifications.');
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('Allow notifications in your browser settings to enable push.');
    const registration = await navigator.serviceWorker.register('/sw.js');
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeKey(push.publicKey) });
    await api('/api/push/subscriptions', subscription.toJSON());
    reload();
  });
  const disablePush = () => action.run(async () => {
    const registration = await navigator.serviceWorker.getRegistration('/');
    const subscription = await registration?.pushManager.getSubscription();
    if (subscription) {
      await api('/api/push/subscriptions', { endpoint: subscription.endpoint }, 'DELETE');
      await subscription.unsubscribe();
    }
    reload();
  });
  if (!data) return <Loading error={error} />;
  const unread = data.filter((item) => !item.readAt).length;
  const pushStatus = (item: InAppNotification) => ({
    SENT: 'accepted by push service',
    FAILED: 'provider request failed',
    PENDING: 'sending',
    NO_SUBSCRIPTION: 'no device subscription',
    NOT_CONFIGURED: 'not configured',
  }[item.pushStatus ?? 'NOT_CONFIGURED']);
  return (
    <>
      <PageHead eyebrow="Your updates" title="Notifications" sub={`${unread} unread notification${unread === 1 ? '' : 's'}`} />
      <Card title="Browser push" action={push?.configured ? <Tag tone="green">Server configured</Tag> : <Tag tone="amber">Not configured</Tag>}>
        <p className="mb-3 text-sm text-muted">Push delivery uses this browser's notification service. Each notification shows its recorded delivery status below.</p>
        <div className="flex flex-wrap gap-2">
          <Button disabled={action.busy || !push?.configured} onClick={enablePush}>Enable push on this device</Button>
          <Button variant="secondary" disabled={action.busy} onClick={disablePush}>Disable push on this device</Button>
        </div>
        <ErrorNote>{action.error}</ErrorNote>
      </Card>
      <Card title="Recent notifications" className="mt-4">
        {!data.length && <Empty>No notifications yet.</Empty>}
        <ul className="space-y-2">{data.map((item) => (
          <li key={item.id} className={`rounded-md border p-4 ${item.readAt ? 'border-line bg-surface-card' : 'border-border-medium bg-tint'}`}>
            <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold">{item.title}</p><p className="mt-1 text-sm text-muted">{item.message}</p></div><Tag tone={item.readAt ? 'gray' : 'blue'}>{item.readAt ? 'Read' : 'Unread'}</Tag></div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span>{dateTime(item.at)} · Push: {pushStatus(item)}</span>
              {!item.readAt && <Button variant="soft" className="py-1 text-xs" disabled={action.busy} onClick={() => action.run(async () => { await api(`/api/notifications/${item.id}/read`, {}); reload(); })}>Mark read</Button>}
            </div>
          </li>
        ))}</ul>
      </Card>
    </>
  );
}
