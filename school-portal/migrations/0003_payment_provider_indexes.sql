-- Shared payment provider lookup indexes. Provider-specific open-order uniqueness is managed by later migrations.
CREATE INDEX IF NOT EXISTS idx_fee_payments_provider_order
  ON fee_payments(provider, provider_order_id, status);
CREATE INDEX IF NOT EXISTS idx_fee_payments_provider_payment
  ON fee_payments(provider, provider_payment_id);
CREATE INDEX IF NOT EXISTS idx_payment_webhook_events_provider
  ON payment_webhook_events(provider, provider_event_id);
