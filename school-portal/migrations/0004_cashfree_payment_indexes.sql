-- Replace the previous provider-specific open-order constraint with Cashfree's order constraint.
DROP INDEX IF EXISTS idx_fee_payments_one_open_razorpay_order;
CREATE INDEX IF NOT EXISTS idx_fee_payments_cashfree_order
  ON fee_payments(provider, provider_order_id, status);
CREATE INDEX IF NOT EXISTS idx_fee_payments_cashfree_payment
  ON fee_payments(provider, provider_payment_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_fee_payments_one_open_cashfree_order
  ON fee_payments(charge_id)
  WHERE provider = 'cashfree' AND status = 'created';
CREATE INDEX IF NOT EXISTS idx_payment_webhook_events_cashfree
  ON payment_webhook_events(provider, provider_event_id);
