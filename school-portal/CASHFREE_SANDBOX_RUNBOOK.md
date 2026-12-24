# Cashfree Sandbox Verification Runbook

This runbook is for the K.P. Rose Valley School portal's **Cashfree Test/Sandbox mode only**. It does not authorize production payments, a live deployment, or real parent/student data.

## Current implementation contract

- Worker mode must be exactly `CASHFREE_MODE=sandbox`; any other value leaves checkout disabled.
- Required Worker secrets: `CASHFREE_APP_ID` and `CASHFREE_SECRET_KEY`.
- The Worker calls only `https://sandbox.cashfree.com/pg` and uses API version `2025-01-01`.
- Webhook endpoint path: `/api/webhooks/cashfree`.
- Parent checkout and verification require a signed-in active Parent session, same-origin request and CSRF token.
- The server calculates the outstanding INR balance. Never accept an amount from the browser as authoritative.
- The server verifies the order, currency, exact amount and successful provider payment before issuing a receipt.
- Parent receipt access is limited to payments for that parent's currently linked active children.

## Before enabling Sandbox

1. The school account owner must create/authorize the Cashfree merchant account and enable Test Mode.
2. Confirm the account is approved for the required payment method in Test Mode.
3. Configure the Worker secrets in the Cloudflare dashboard or an approved secure operator workflow. **Never paste App ID, Secret Key, webhook signing secrets, admin bootstrap tokens, or parent credentials into ChatGPT, GitHub issues, source files, or commits.**
4. Set the non-secret Worker variable `CASHFREE_MODE=sandbox`.
5. Configure the Cashfree Test Mode webhook destination as the exact HTTPS Worker URL plus `/api/webhooks/cashfree`, subscribing to payment success events. Keep webhook signing configuration aligned with the secret used by the Worker.
6. Confirm the Worker is connected to an isolated test D1 database containing synthetic records only. Do not use production student/parent records.
7. Confirm `GET /api/health` reports healthy on the isolated test deployment.

## Required test matrix

Record the Cashfree order reference, expected outcome, receipt state and test date in the school's secure operations log. Do not record secrets or full payment credentials.

| Scenario | Expected result |
|---|---|
| Correct Sandbox configuration | Checkout order can be created for a linked child's outstanding balance |
| Successful test payment | Provider status is independently verified; exactly one successful payment and receipt appear |
| Webhook success | Valid signature and exact INR amount/order are accepted; receipt is issued once |
| Duplicate webhook delivery | No duplicate payment or receipt is created |
| Invalid webhook signature | Request is rejected; no fee/payment state changes |
| Wrong currency or amount | Payment is not marked successful |
| Failed or pending payment | No receipt is issued; balance remains outstanding |
| Parent cancels checkout | No successful payment is recorded |
| Parent tries another child's/unlinked charge ID | Request is rejected; no order is created |
| Parent requests another guardian's receipt | Not found/denied; no receipt data is disclosed |
| Repeated checkout for same pending order | Existing pending order is resumed, not duplicated |
| Fully paid or waived charge | New checkout is rejected |
| Missing parent mobile number | Checkout is rejected with a school-office correction message |
| Missing Sandbox credentials | Checkout remains disabled with a safe configuration message |

## After each test

- Compare the Cashfree Test Mode order/payment record with the portal fee register and audit log.
- Confirm failed/cancelled attempts do not issue receipts or reduce the outstanding balance.
- Confirm duplicate events do not create duplicate successful payments.
- Confirm the parent can view only their linked child's receipt.
- Save test evidence without secrets or personal student data.

## Exit criteria

Sandbox is considered verified only after the school-authorized operator records successful, failed, cancelled, duplicate-webhook, invalid-signature, amount-mismatch and parent-ownership test outcomes, and the code/Worker test suite passes.

**Production remains disabled.** Live mode requires separate school-owner approval, Cashfree KYC and settlement verification, approved fees/refund policy, production secret provisioning, production webhook setup, a production backup/recovery plan, and explicit deployment authorization. Never change the Worker to Live Mode as part of this runbook.
