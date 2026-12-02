# CampusPulse

Campus geofence monitoring and gate management, built from the Stitch designs.

## Run the demo
Needs Node.js 22 or newer.

```bash
npm install
npm run demo
```
Open http://localhost:4000. Click a role in the "Demo mode" box, then sign in.
The demo uses fictional people, shared password `campus-demo-2026`, and only listens on your own computer.
It seeds 1,600 students, 100 faculty, five security accounts and one admin. `npm run demo:seed`
generates or completes the data without starting the web server; `npm run demo:reset` replaces and
regenerates only the dedicated `data/campuspulse-demo.json` demo database. The production `DATA_FILE`
setting is ignored in demo mode; set `DEMO_DATA_FILE` only to a separate path with "demo" in its
filename. Production startup rejects demo-named files and files marked as demo data.

All demo accounts use `campus-demo-2026` (stored as a salted scrypt hash):

| Role | Sample login IDs |
|---|---|
| Admin | `ADMIN01` |
| Faculty | `FAC001`–`FAC100` |
| Student | `1BI21CS094`, `1BI26CS0002`–`1BI26CV1600` |
| Security | `SEC01`–`SEC05` |

The demo creates four section faculty and one reserve faculty for each department/year pair.
That is 20 faculty per department, 100 total. Students are distributed as 400 per year, 80 per
department/year, and 20 per section. This implies 320 students per department overall; the separate
request for 100 per department overall conflicts with those totals and is not used.

**Try this:** sign in as Student in one browser window and Security in a private window.
Press **Outside** on the student radar and watch the alert appear (exit is confirmed after 60 s).
Then enter the student's 6-digit pass code on the Security **Scan** page.
Exits after 20:30 (India time) are denied unless the student has an approved pass.

## What each role can do
| Role | Pages |
|---|---|
| Student | Geofence radar, rotating gate code, pass requests, history, device check, issue/emergency reports and notifications |
| Faculty | Assigned year and up to 20 assigned students: status, alerts, pass approval, issue inbox, history (no coordinates) |
| Security | Overview map, gate verification, lanes, alerts, visitors, broadcast, issue inbox, roster (phones masked), and account-scoped activity history |
| Admin | All of the above, cohort and status dashboard totals, year-wise Proctors page, student transfers and bulk assignment, promotion preview, boundary editor, location escalation/retention settings and unresolved location cases, analytics, account approval and disable controls, audit log |
| Guardian | Verified linked student's location status, reason and update times only (no coordinates or movement history) |

## Stack: requested and used
| Requested | In this version |
|---|---|
| Next.js | React 19 single-page app bundled with esbuild |
| React, TypeScript, Tailwind | Used |
| NestJS | Plain Node.js HTTP server in TypeScript (`server/app.ts`) |
| REST APIs | Used |
| Socket.IO | WebSocket (`ws`) |
| PostgreSQL | JSON file store; `db/schema.sql` provided, not connected |
| Redis | Not used (live state is in the server process) |
| Turf.js | Own geometry functions (`shared/geo.ts`) |
| GPS, server-side verification | Browser Geolocation API, verified on the server |
| JWT, role-based access | Used |
| React Native, Expo | Not built |

## Run for real
```bash
npm run build
JWT_SECRET="<32+ random characters>" ADMIN_ID=ADMIN01 ADMIN_PASSWORD="<12+ characters>" npm start
```
`ADMIN_ID` and `ADMIN_PASSWORD` are only needed on the first run. Students and faculty register
themselves and wait for approval. The admin creates security and guardian accounts.
Optional: `PORT`, `HOST`, `DATA_FILE`, `CAMPUS_TZ`.

Student registration collects explicit location consent as well as department, year, section (A–D), blood group and semester. After login, students must allow location and receive a server-verified fix before opening the dashboard; gate passes and gate scans reject missing or stale fixes. Permission, GPS, network, device-service, stale-app and suspicious-location failures are tracked separately. Administrators set the warning, escalation, reminder and retention intervals under **Manage → Location** (defaults: 2 minutes, 10 minutes, 30 minutes and 7 days). A single failure never alerts; an unresolved case produces one alert, with reminders no more often than the configured interval.

Students generate one-time guardian invite codes from **Profile settings**. Guardians need an admin-created linked account and must verify with a student-issued code before they can view status or receive location alerts. Guardian notifications go by email through Resend (`RESEND_API_KEY`, `LOCATION_ALERT_FROM_EMAIL`) or SMS through Twilio (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`). Configure either provider in the server environment. Each attempted delivery is audited as Sent, Delivered, Failed or Not sent; without a complete provider configuration the delivery is explicitly Not sent. Provider acceptance is recorded as Sent; delivery-receipt webhooks are not yet integrated, so Delivered is not currently produced. Browser push uses the VAPID settings below.

The demo
departments are Computer Science (CSE), Electronics and Communication (ECE), Mechanical Engineering
(ME), Information Science (ISE), and Civil Engineering (CIVIL). After admin
approval, students are assigned to a matching department/year/section proctor first, then a reserve
proctor for the same department and year. If no capacity remains, the student stays unassigned and
admins receive an alert. Assignment is not changed by subsequent sign-ins.
Student photo (JPEG/PNG/WebP,
5 MB max) and resume (PDF, 10 MB max) are optional and stored locally under `UPLOAD_DIR`
(default `data/uploads`); authenticated access is restricted to that student. Keep this directory
private and include it in your backup and retention procedures.

Browser push is optional. Configure `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT`
together; the private key must remain server-side. Generate a key pair once with
`npx web-push generate-vapid-keys`. In-app notification records are available without push. Push
status is `NOT_CONFIGURED`, `NO_SUBSCRIPTION`, `PENDING`, `SENT` (accepted by the push service), or
`FAILED`; the app does not claim device receipt. Email/SMS location alerts require one of the provider
configurations above. Email/mobile verification and password reset are not implemented.

Admins manage proctors from **Manage → Proctors**. Faculty members are assigned to one study year;
active students can only be assigned to faculty in the same year, with a server-enforced limit of
20 students per faculty member. Bulk assignments are validated as one atomic batch. The demo has
one faculty member per department/year/section and one reserve faculty member per department/year.
Auto-assignment previews use section, department, year and available capacity before confirmation.
General staff student-list APIs use server-side search and 25-row pagination; full-list export is
explicit. The Proctors page supports filtered student export. Student detail includes movement and
pass history. Student Profile allows students to update their own contact email and phone, while
the student radar summarizes attendance over the last 30 days. Admins can disable or re-enable
security accounts; disabling invalidates existing tokens and is recorded in the audit log. At year rollover,
the preview shows the cohort counts; confirming advances years 1–3, marks year 4 as passed out, retains
all student movement records (available from the passed-out archive), clears active proctor links and
requires faculty year assignments to be confirmed again. Existing JSON stores are migrated with
student year, faculty-year, and legacy department-name defaults. The demo generator preserves
existing manual proctor assignments and presence when it fills or repairs the sample roster.

Demo admins also have a **Demo data** page with account and cohort totals, faculty capacity, generate
and reset actions, and faculty CSV export. Use **Proctors** for server-filtered student search,
25-row pagination, assignment management, unassigned students, and filtered student CSV export.

## Demo test walkthrough
1. Run `npm run demo:seed`, then `npm run demo`; open http://localhost:4000.
2. Log in using each role's sample ID and the common password. Confirm the admin dashboard and Demo
   data page show 1,600 students, 100 faculty, five security users, and one admin.
3. Use **Proctors** to filter department/year/section, search and page through records, export a CSV,
   and confirm faculty capacity stays at or below 20.
4. Register a student with a new USN, approve it from **Accounts**, then check their assigned faculty
   on **Proctors**. Sign in again and confirm the assignment is unchanged.
5. Sign in as faculty and verify **My students** only shows their own roster. Submit a student
   emergency and confirm it appears in the appropriate staff alerts.
6. Sign in as each `SEC01`–`SEC05` account and test gate verification using a student's rotating code.
7. Use **Demo data → Reset demo data** (or `npm run demo:reset`) to return to a fresh cohort. Reset
   only touches the dedicated demo file.

Run `npm test`, `npm run typecheck`, and `npm run build` for automated verification.

The default grace zone is 100 m. Location-integrity alerts notify the student first, then escalate
to the assigned Faculty Proctor after the student recovery window, and to security/admin after the
staff recovery window. Admins can configure both recovery windows. Faculty only receive student
presence status; exact coordinates are not returned in staff APIs.

## Before using it with real students
- **Check the boundary.** The starting 10 points come from the design and enclose about 4.6 hectares. The designs also say 21 and 38.4 hectares. Walk the real perimeter and publish the correct shape.
- **Serve over HTTPS** (browsers require it for location). Login rate limits use the connecting IP, so review them behind a reverse proxy.
- **Background tracking:** a web page cannot reliably report location when closed or the screen is locked. That needs the mobile app.
- **GPS can be faked.** The accuracy and speed checks catch obvious cases only. Treat gate scans as stronger evidence.
- **Privacy:** get informed consent, set a retention period and follow India's DPDP rules. Involve your institution's legal team.
- **Not included:** gate hardware control, camera QR/NFC scanning, SMS/email delivery, email/mobile verification, password change or reset, database backups, single sign-on.
- The current JSON store has no database indexes or multi-process locking; the PostgreSQL schema includes cohort, faculty, roster, alert, and pass indexes as a migration target.
- Run one server process only; the file store and live connections are not shared between processes.

## Develop
`npm test` runs the tests. `npm run build` rebuilds the web app.
