# CampusPulse Feature Gap Report

Audit date: 2026-11-30

## Remediation status

The original table below is a snapshot of the pre-remediation audit. The following directly related
gaps have since been addressed and verified:

| Area | Result |
|---|---|
| Admin dashboard | Added server-backed department, year, section, account, unassigned, and presence totals. |
| Student APIs | General roster endpoints now return 25-row pages by default, support search/filtering and an explicit full export; student detail includes pass history. |
| Student self-service | Added 30-day attendance totals and own-account contact editing, including clearing a phone number. Registration drafts use session storage instead of persistent local storage. |
| Security accounts | Admin can disable/re-enable security accounts. Disabling increments the account auth version, invalidates existing tokens, closes live sockets, and creates an audit entry. |
| Security activity | Security users can view only their own eligible gate/visitor/broadcast activity. |
| Faculty and roster UI | Added cohort/capacity indicators, section and last-event details, and filtered CSV export. |
| SQL target | User account status now matches runtime status values and includes auth-version storage. |

The JSON runtime store, single-process constraint, and the integration gaps listed below remain.

## Baseline audit

Statuses below describe the project before the remediation work in this audit.

| Feature | Status | Problem | Required solution |
|---|---|---|---|
| Admin dashboard | Partial | Server-backed totals and movement data exist, but cohort breakdowns, status totals, and unassigned count are not all shown on the dashboard. | Expose and display cohort and status aggregates. |
| Student management | Partial | Roster search and year-wise proctor workflows exist. Student detail returns movement history but not pass history; the general `/api/students` endpoint returns the entire roster. | Add profile history and make every student-list API paginated. |
| Faculty management | Partial | Year/section assignment, roster counts, and CSV export exist. Capacity thresholds are not clearly labelled, and security-account administration is absent. | Add capacity indicators and security-account controls. |
| Security management | Partial | Admin can create security accounts and inspect the general audit log, but cannot enable/disable accounts or view account-scoped activity. | Add audited enable/disable controls and security activity history. |
| Other admin features | Partial | Geofence editor, analytics, audit, accounts, passes, alerts, and demo management are present. Physical gate hardware is not integrated. | Keep simulated lane controls clearly labelled; integrate hardware separately if required. |
| Faculty dashboard | Partial | Assigned-student scoping, alerts, pass approvals, and issue responses work. The dashboard does not clearly show all assigned cohort details or remaining capacity; emergency handling is acknowledgement-based. | Show year/department/section/capacity and document the emergency response boundary. |
| My Students | Partial | Server-side search and 25-row pagination work, with status and movement inspection. Section and last-event details are not prominent. | Complete roster details and expose student pass history in the profile. |
| Student dashboard | Partial | Status, geofence, pass requests, movement, issues, emergency, and notifications exist. Attendance summary and editable profile settings are missing; year/section are not explicit on the radar. | Add a server-calculated attendance summary and safe contact-profile editing. |
| Security dashboard | Partial | Gate verification, lane state, movement, visitors, incidents, and alerts exist. Verification is manual code entry, and security users lack a self-scoped activity page. | Add activity history; leave camera/QR scanning as an explicit integration gap. |
| Demo data | Done | Deterministic fictional seed, 1,600-student cohort, demo-only label, login panel, and isolated guarded reset are implemented. | Preserve separation and keep the documented department-total arithmetic caveat. |
| Faculty assignment | Done | Approval assignment, year/cohort checks, 20-student cap, atomic bulk assignment, preview, and in-process simultaneous-request tests exist. | Keep single-process limitation explicit; a database transaction/lock is required before horizontal scaling. |
| Geofencing | Partial | Server verifies GPS fixes and applies boundary, accuracy, speed, grace, exit, and lost-signal rules. Initial boundary coordinates are design/demo coordinates, not surveyed campus coordinates. | Survey and publish a real boundary before live use; use HTTPS and a supported browser/device. |
| QR verification | Missing | The UI icon says scanner, but the workflow verifies a rotating six-digit code entered manually; there is no camera or QR payload reader. | Add a camera-based QR scanner only if a real QR workflow is required. |
| Notifications | Partial | In-app notifications work. Browser push needs VAPID configuration; email and SMS providers are not configured. | Configure VAPID for push and integrate an approved email/SMS provider if required. |
| Emergency workflow | Partial | Student emergency reports create critical alerts and notify staff; staff can acknowledge alerts. There is no responder assignment, resolution workflow, or external emergency dispatch. | Add explicit responder/resolve states and operational escalation policy before real use. |
| Database | Missing | Runtime uses a JSON file store. `db/schema.sql` is a migration target only; the user account status type does not match runtime statuses. There is no database adapter, migration runner, runtime indexing, or multi-process locking. | Align the target schema, then implement and test a transactional database adapter before production scale-out. |
| Authentication | Partial | Salted scrypt passwords, role-scoped APIs, signed expiring JWTs, login throttling, and pending approvals exist. Password reset, email/mobile verification, and refresh/session management are not implemented. | Add verified recovery and session lifecycle features before real accounts. |
| Mobile responsiveness | Partial | Responsive layouts and 390px checks exist, but there is no automated browser/visual regression suite. | Repeat browser checks for key flows and add a maintained visual test suite if needed. |

## Baseline findings: incomplete backend/API coverage

- `GET /api/students` returned every active student even though the UI uses the paginated search route.
- `GET /api/students/:id` returned movement events but omitted gate-pass history.
- No student self-service profile-update or attendance-summary API existed.
- No security-account enable/disable API or security-user activity API existed.
- The SQL target used `request_status` for user accounts even though runtime account states are `ACTIVE`, `PENDING`, and `REJECTED`.

## Implemented only in simulation/UI

- Gate lane lock/raise state is stored in CampusPulse; it does not operate a physical turnstile or boom barrier.
- The gate page’s scanner icon is not a camera scanner. Staff type the student's USN and rotating six-digit code.
- The campus map and initial fence are design/demo representations and are not proof of a surveyed real-world perimeter.

## Security and privacy

- Staff student rows and guardian responses omit precise coordinates; security contact details are masked. Student status is visible to the student themselves.
- Demo credentials are intentionally public and restricted to a loopback listener. Do not expose demo mode to a public network.
- The audit hash chain detects accidental edits but is not an independently anchored, tamper-proof audit service.
- The JSON store and rate limits are process-local. Run one server process; multiple instances can race, lose updates, or disagree about live sessions.
- Student photo/resume uploads are stored locally. Protect the upload directory, backups, retention, and access controls.
- Registration drafts use session storage (password excluded) and clear on successful registration; they are scoped to the current browser tab.
- Real deployment requires informed consent, retention rules, institutional privacy/legal review, HTTPS, a verified perimeter, secure backup, and a reviewed reverse-proxy/IP configuration.

## External services and deployment requirements

- Browser geolocation requires a secure context (HTTPS, except localhost) and user permission.
- Browser push is optional and requires `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` together.
- No email/SMS provider, password-reset provider, map-tile API, gate hardware, or camera QR service is configured.
- The project runs on Node.js 22+. `npm install` was not needed for this audit because dependencies were present.
- Runtime commands and demo credentials are documented in [README.md](./README.md).

## Baseline verification

- `npm test`: passed, 44/44.
- `npm run typecheck`: passed.
- `npm run build`: passed.
- Existing API tests cover role permissions, assignments/capacity, demo reset isolation, geofence transitions, emergency alerts, and all five security logins.

## Post-remediation verification

- `npm test`: passed, 46/46, including pagination/export, security disable/token invalidation and activity scoping, student profile/attendance/pass history, and assignment audit coverage.
- `npm run typecheck`: passed.
- `npm run build`: passed.
- Browser smoke checks: Admin, Faculty, Student, and Security dashboards loaded with demo accounts at desktop size; Admin/Security and Student dashboards were also checked at 390 × 844. Screenshots were captured during the verification session.

## Remaining gaps

- Runtime persistence is still a JSON file store; there is no PostgreSQL adapter, migration runner, transactional locking, runtime indexing, or safe multi-process operation.
- Gate lane controls do not operate physical hardware. The gate workflow uses manual rotating-code entry; there is no camera QR scanner.
- Initial geofence coordinates are design/demo coordinates, not a surveyed campus boundary.
- Email/SMS delivery, verified email/mobile, password recovery, and external emergency dispatch are not integrated.
- Browser checks were manual smoke/responsive checks, not a maintained automated screenshot or visual-regression suite.
