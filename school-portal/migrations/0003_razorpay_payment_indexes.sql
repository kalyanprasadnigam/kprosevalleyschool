-- Razorpay Standard Checkout payment lifecycle support.
-- Apply only to the development D1 database until the school approves production migration.
CREATE INDEX IF NOT EXISTS idx_fee_payments_provider_order
  ON fee_payments(provider, provider_order_id, status);
CREATE INDEX IF NOT EXISTS idx_fee_payments_provider_payment
  ON fee_payments(provider, provider_payment_id);
CREATE INDEX IF NOT EXISTS idx_payment_webhook_events_provider
  ON payment_webhook_events(provider, provider_event_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_fee_payments_one_open_razorpay_order
  ON fee_payments(charge_id)
  WHERE provider = 'razorpay' AND status = 'created';
