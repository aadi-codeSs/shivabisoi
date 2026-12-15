CREATE TABLE bookings (
  id UUID PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('held', 'failed', 'cancelled', 'uncertain', 'confirmed', 'review', 'refunded', 'expired')),
  hold_expires_at TIMESTAMPTZ NOT NULL,
  request_key TEXT NOT NULL UNIQUE,
  session_digest TEXT NOT NULL,
  provider_environment TEXT NOT NULL,
  provider_order_id TEXT UNIQUE,
  provider_order_started_at TIMESTAMPTZ,
  winning_payment_id TEXT UNIQUE,
  reference TEXT NOT NULL UNIQUE,
  code TEXT UNIQUE,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  next_check_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX bookings_inventory ON bookings(event_id, state, hold_expires_at);
CREATE INDEX bookings_session ON bookings(session_digest, event_id, created_at DESC);
CREATE INDEX bookings_reconcile ON bookings(provider_environment, next_check_at);

CREATE TABLE payment_attempts (
  provider_payment_id TEXT PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('created', 'authorized', 'captured', 'failed', 'refunded')),
  refunded_amount INTEGER NOT NULL DEFAULT 0,
  provider_created_at TIMESTAMPTZ,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE provider_events (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('processed', 'ignored')),
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE confirmation_jobs (
  booking_id UUID PRIMARY KEY REFERENCES bookings(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'retry', 'sent', 'cancelled', 'exhausted')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  first_attempt_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ
);

CREATE TABLE operator_alerts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id),
  kind TEXT NOT NULL,
  provider_payment_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  first_attempt_at TIMESTAMPTZ,
  notified_at TIMESTAMPTZ,
  UNIQUE (booking_id, kind, provider_payment_id)
);

CREATE TABLE checkout_limits (
  bucket TEXT NOT NULL,
  minute TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (bucket, minute)
);
