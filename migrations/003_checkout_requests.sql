CREATE TABLE checkout_requests (
  request_key TEXT PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id)
);

INSERT INTO checkout_requests (request_key, booking_id)
SELECT request_key, id FROM bookings;
