CREATE TABLE events (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description TEXT NOT NULL CHECK (length(trim(description)) > 0),
  image TEXT,
  image_alt TEXT,
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL CHECK (end_at > start_at),
  time_zone TEXT NOT NULL,
  public_location TEXT NOT NULL CHECK (length(trim(public_location)) > 0),
  private_address TEXT,
  price_minor INTEGER NOT NULL CHECK (price_minor > 0),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  price_version INTEGER NOT NULL DEFAULT 1 CHECK (price_version > 0),
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  sales_cutoff TIMESTAMPTZ NOT NULL CHECK (sales_cutoff <= start_at),
  published BOOLEAN NOT NULL,
  cancelled BOOLEAN NOT NULL,
  details TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  first_published_at TIMESTAMPTZ,
  CHECK (image IS NULL OR (image_alt IS NOT NULL AND length(trim(image_alt)) > 0)),
  CHECK (NOT published OR first_published_at IS NOT NULL)
);

CREATE INDEX events_upcoming_idx ON events (start_at, id)
  WHERE published AND NOT cancelled;

CREATE FUNCTION protect_event_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.first_published_at IS NOT NULL THEN
      RAISE EXCEPTION 'Unpublish a shared event instead of deleting its URL';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Event IDs cannot change';
  END IF;
  IF OLD.first_published_at IS NOT NULL AND (
    NEW.slug IS DISTINCT FROM OLD.slug OR
    NEW.first_published_at IS DISTINCT FROM OLD.first_published_at
  ) THEN
    RAISE EXCEPTION 'The identity of a previously published event cannot change';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER events_protect_identity
  BEFORE UPDATE OR DELETE ON events FOR EACH ROW EXECUTE FUNCTION protect_event_identity();
