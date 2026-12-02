import { randomBytes } from 'node:crypto';
import path from 'node:path';

const env = process.env;
const demo = env.DEMO_MODE === '1';
if (!demo && (env.JWT_SECRET?.length ?? 0) < 32)
  throw new Error('Set JWT_SECRET (at least 32 characters), or run "npm run demo" for a local demo.');
const vapidValues = [env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.VAPID_SUBJECT];
if (vapidValues.some(Boolean) && !vapidValues.every(Boolean))
  throw new Error('Set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, and VAPID_SUBJECT together, or leave all three unset.');
const resendValues = [env.RESEND_API_KEY, env.LOCATION_ALERT_FROM_EMAIL];
if (resendValues.some(Boolean) && !resendValues.every(Boolean))
  throw new Error('Set RESEND_API_KEY and LOCATION_ALERT_FROM_EMAIL together, or leave both unset.');
const twilioValues = [env.TWILIO_ACCOUNT_SID, env.TWILIO_AUTH_TOKEN, env.TWILIO_FROM_NUMBER];
if (twilioValues.some(Boolean) && !twilioValues.every(Boolean))
  throw new Error('Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER together, or leave all three unset.');
const productionDataFile = path.resolve(env.DATA_FILE ?? 'data/db.json');
const demoDataFile = path.resolve(env.DEMO_DATA_FILE ?? 'data/campuspulse-demo.json');
if (demo && !/demo/i.test(path.basename(demoDataFile)))
  throw new Error('DEMO_DATA_FILE must have "demo" in its filename to protect production data.');
if (demo && env.DATA_FILE && demoDataFile === productionDataFile)
  throw new Error('DEMO_DATA_FILE must be separate from the production DATA_FILE.');

export const config = {
  demo,
  // The demo has published passwords, so it only listens on this machine.
  host: demo ? '127.0.0.1' : env.HOST ?? '0.0.0.0',
  port: Number(env.PORT ?? 4000),
  secret: env.JWT_SECRET ?? randomBytes(32).toString('hex'),
  dataFile: demo ? demoDataFile : productionDataFile,
  uploadDir: path.resolve(env.UPLOAD_DIR ?? 'data/uploads'),
  timeZone: env.CAMPUS_TZ ?? 'Asia/Kolkata',
  tokenTtlSec: 8 * 3600,
  vapidPublicKey: env.VAPID_PUBLIC_KEY,
  vapidPrivateKey: env.VAPID_PRIVATE_KEY,
  vapidSubject: env.VAPID_SUBJECT,
  pushConfigured: vapidValues.every(Boolean),
  resendApiKey: env.RESEND_API_KEY,
  locationAlertFromEmail: env.LOCATION_ALERT_FROM_EMAIL,
  twilioAccountSid: env.TWILIO_ACCOUNT_SID,
  twilioAuthToken: env.TWILIO_AUTH_TOKEN,
  twilioFromNumber: env.TWILIO_FROM_NUMBER,
};
export const DEMO_PASSWORD = 'campus-demo-2026';
