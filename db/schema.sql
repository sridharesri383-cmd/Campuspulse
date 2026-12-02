-- PostgreSQL 14+ layout matching shared/types.ts. The app currently stores data in a JSON file;
-- this schema is the target for moving it to PostgreSQL.
BEGIN;
CREATE TYPE role AS ENUM ('STUDENT','FACULTY','SECURITY','ADMIN','GUARDIAN');
CREATE TYPE zone AS ENUM ('INSIDE','GRACE','EXIT_PENDING','OUTSIDE','LOCATION_LOST','UNKNOWN');
CREATE TYPE request_status AS ENUM ('PENDING','APPROVED','REJECTED');
CREATE TYPE account_status AS ENUM ('ACTIVE','PENDING','REJECTED','DISABLED');

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role role NOT NULL,
  login_id text NOT NULL UNIQUE CHECK (login_id = upper(login_id)),
  name text NOT NULL,
  password_hash text NOT NULL,
  status account_status NOT NULL DEFAULT 'PENDING',
  auth_version integer NOT NULL DEFAULT 0 CHECK (auth_version >= 0),
  department text, semester smallint CHECK (semester BETWEEN 1 AND 8),
  year_of_study smallint CHECK (year_of_study BETWEEN 1 AND 4),
  academic_status text NOT NULL DEFAULT 'ACTIVE' CHECK (academic_status IN ('ACTIVE','PASSED_OUT')),
  assigned_year smallint CHECK (assigned_year BETWEEN 1 AND 4), section text,
  blood_group text CHECK (blood_group IN ('A+','A-','B+','B-','AB+','AB-','O+','O-')),
  residency text CHECK (residency IN ('HOSTELLER','DAY_SCHOLAR')), hostel_block text,
  designation text, email text, phone text,
  proctor_id uuid REFERENCES users(id),
  proctor_assignment_reviewed boolean NOT NULL DEFAULT false,
  ward_id uuid REFERENCES users(id)
);
CREATE INDEX users_student_cohort_idx ON users (department, year_of_study, section, status) WHERE role = 'STUDENT';
CREATE INDEX users_student_proctor_idx ON users (proctor_id, year_of_study, status) WHERE role = 'STUDENT';
CREATE INDEX users_faculty_assignment_idx ON users (department, assigned_year, section, status) WHERE role = 'FACULTY';
CREATE TABLE geofences (
  version integer PRIMARY KEY,
  vertices jsonb NOT NULL,          -- [[lng, lat], ...]
  grace_meters real NOT NULL, exit_window_sec integer NOT NULL,
  student_recovery_sec integer NOT NULL, staff_recovery_sec integer NOT NULL, min_samples smallint NOT NULL,
  max_accuracy_m real NOT NULL, max_speed_kmh real NOT NULL, lost_after_sec integer NOT NULL,
  gate_open time NOT NULL, gate_close time NOT NULL, curfew time NOT NULL,
  published_by text NOT NULL, published_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE presence (
  student_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  zone zone NOT NULL DEFAULT 'UNKNOWN', since timestamptz NOT NULL DEFAULT now(),
  last_fix_at timestamptz, lng double precision, lat double precision, accuracy_m real,
  outside_since timestamptz, outside_samples integer NOT NULL DEFAULT 0, hold_until timestamptz,
  live boolean NOT NULL DEFAULT false
);
CREATE TABLE movement_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES users(id), at timestamptz NOT NULL DEFAULT now(),
  type text NOT NULL CHECK (type IN ('ENTRY','EXIT','ZONE')), source text NOT NULL CHECK (source IN ('GPS','GATE')),
  zone zone NOT NULL, gate text, permitted boolean, note text NOT NULL
);
CREATE INDEX ON movement_events (student_id, at DESC);
CREATE TABLE alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES users(id), kind text NOT NULL, severity text NOT NULL,
  message text NOT NULL, at timestamptz NOT NULL DEFAULT now(), ack_by text, ack_at timestamptz,
  escalation_stage text CHECK (escalation_stage IN ('STUDENT','FACULTY','SECURITY')),
  escalate_at timestamptz, resolved_at timestamptz, resolution text
);
CREATE INDEX ON alerts (at DESC) WHERE ack_at IS NULL;
CREATE INDEX alerts_student_at_idx ON alerts (student_id, at DESC);
CREATE TABLE gate_passes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES users(id), type text NOT NULL, reason text NOT NULL,
  valid_from timestamptz NOT NULL, valid_to timestamptz NOT NULL CHECK (valid_to > valid_from),
  status request_status NOT NULL DEFAULT 'PENDING', created_at timestamptz NOT NULL DEFAULT now(), decided_by text
);
CREATE INDEX gate_passes_student_status_idx ON gate_passes (student_id, status, valid_from DESC);
CREATE TABLE lanes (id text PRIMARY KEY, name text NOT NULL, direction text NOT NULL CHECK (direction IN ('IN','OUT')), kind text NOT NULL, locked boolean NOT NULL DEFAULT false, open_until timestamptz);
CREATE TABLE visitors (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, vehicle text NOT NULL DEFAULT '', purpose text NOT NULL, in_at timestamptz NOT NULL DEFAULT now(), out_at timestamptz, logged_by text NOT NULL);
CREATE TABLE broadcasts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), message text NOT NULL, at timestamptz NOT NULL DEFAULT now(), sent_by text NOT NULL);
CREATE TABLE audit_log (seq bigint PRIMARY KEY, at timestamptz NOT NULL, actor text NOT NULL, action text NOT NULL, detail text NOT NULL, prev_hash text NOT NULL, hash text NOT NULL);
CREATE TABLE student_files (
  student_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('photo','resume')), filename text NOT NULL UNIQUE,
  mime_type text NOT NULL, size_bytes integer NOT NULL CHECK (size_bytes > 0),
  uploaded_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (student_id, kind)
);
CREATE TABLE push_subscriptions (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE, expiration_time bigint, keys jsonb NOT NULL,
  PRIMARY KEY (user_id, endpoint)
);
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL, title text NOT NULL, message text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(), read_at timestamptz,
  push_status text NOT NULL CHECK (push_status IN ('NOT_CONFIGURED','NO_SUBSCRIPTION','PENDING','SENT','FAILED'))
);
CREATE INDEX ON notifications (user_id, at DESC);
CREATE TABLE issue_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject text NOT NULL, message text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL CHECK (status IN ('OPEN','REVIEWED'))
);
CREATE TABLE issue_remarks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_id uuid NOT NULL REFERENCES issue_reports(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users(id), message text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
