-- Remove the legacy single-provider constraint from earlier development builds.
DROP INDEX IF EXISTS idx_fee_payments_one_open_razorpay_order;

-- Shared provider lookup indexes are created in 0003; only Cashfree's
-- one-open-order-per-charge invariant is provider-specific.
CREATE UNIQUE INDEX IF NOT EXISTS idx_fee_payments_one_open_cashfree_order
  ON fee_payments(charge_id)
  WHERE provider = 'cashfree' AND status = 'created';
