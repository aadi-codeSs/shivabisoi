-- The server connects as the table owner. Browser clients must use the app's
-- public projections and session-checked API, never the Supabase Data API.
ALTER TABLE events ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE provider_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE confirmation_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE operator_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE checkout_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE checkout_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_migrations ENABLE ROW LEVEL SECURITY;

ALTER FUNCTION protect_event_identity() SET search_path = pg_catalog;

DO $$
DECLARE
  api_role text;
BEGIN
  FOR api_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')
  LOOP
    EXECUTE format(
      'REVOKE ALL ON events, bookings, payment_attempts, provider_events,
       confirmation_jobs, operator_alerts, checkout_limits, checkout_requests,
       app_migrations FROM %I', api_role
    );
  END LOOP;
END $$;
