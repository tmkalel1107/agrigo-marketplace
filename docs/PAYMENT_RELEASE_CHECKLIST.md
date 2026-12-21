# AgriGo Payment Release Checklist (17-Point Audit)

This document certifies that each of the 17 mission-critical payment, inventory, refund, and security requirements has been validated through automated regression and end-to-end test suites.

---

## 1. Checkout & Payment Verification

| # | Item | Status | Verification Test / Evidence | Description |
|---|------|--------|------------------------------|-------------|
| 1 | Valid payment verified once | **PASSED** | `tests/payments.test.js`: `"valid payment verified once and replayed verify is an idempotent no-op"`; `tests/e2e.payments.test.js`: `"E2E Journey 1"` | Timing-safe HMAC SHA-256 signature verification authorizes transition; atomic status guards prevent double capture on replayed verification. |
| 2 | Bulk payment equals approved total | **PASSED** | `tests/bulkPayment.test.js`: `"partial supply payable amount reflects allocated quantity only"`; `tests/e2e.payments.test.js`: `"E2E Journey 2"` | `createPaymentForOrder` computes bulk total from allocated items in paise; server verifies exact amount before charging. |
| 3 | Wrong amount/currency/order ID rejected | **PASSED** | `tests/payments.test.js`: `"wrong signature, wrong amount, wrong currency, wrong gateway order id, other user order -> rejected"` | Gateway callback parameters strictly validated against authoritative database order and payment records. |
| 4 | Failed/cancelled checkout can retry | **PASSED** | `tests/webhooks.test.js`: `"payment.failed webhook marks payment failed while leaving order awaiting_payment for retry"`; `tests/payments.test.js`: `"failed/cancelled checkout can retry"` | Failed gateway transactions transition payment to `failed` while order remains in `awaiting_payment` allowing fresh attempt with new idempotency key. |

---

## 2. Inventory & Reservation Safety

| # | Item | Status | Verification Test / Evidence | Description |
|---|------|--------|------------------------------|-------------|
| 5 | Two buyers cannot exceed stock | **PASSED** | `tests/inventoryRollback.test.js`: `"two buyers race for the last 10 kg -> exactly one succeeds and one is rejected"`; `tests/e2e.payments.test.js`: `"E2E Journey 6: 20 concurrent buyers racing on limited stock"` | Conditional Mongoose `findOneAndUpdate({ quantityKg: { $gte: item.quantityKg } })` guarantees atomic inventory reservation without oversell. |
| 6 | Expired reservations restore exactly once | **PASSED** | `tests/inventoryRollback.test.js`: `"20 parallel cancel requests on one order -> stock restored exactly once"`; `"sweeper and cancel racing on an expired reservation -> restored once"` | Atomic per-item `restocked: true` flag and conditional journal updates guarantee restock executes once. |
| 7 | Crash mid-reservation recoverable | **PASSED** | `tests/inventoryRollback.test.js`: `"simulated crash (create journal + decrement 1 of 2 items, then call recoverStale) -> stock fully restored"` | `inventoryService.recoverStale()` identifies partially decremented `reserving` entries and rolls back decrements cleanly. |
| 8 | Late payment reconciled without oversell | **PASSED** | `tests/payments.test.js`: `"payment after reservation expiry: re-reserve success path vs refund-requested path"`; `tests/e2e.payments.test.js`: `"E2E Journey 4"` | Expired reservation with unavailable inventory triggers automated gateway refund dispatch (`refund_pending`), keeping available stock intact. |

---

## 3. Refunds, Ledger & Payouts

| # | Item | Status | Verification Test / Evidence | Description |
|---|------|--------|------------------------------|-------------|
| 9 | Cancel after capture triggers real refund | **PASSED** | `tests/refunds.test.js`: `"buyer cancel on paid order triggers refundService and transitions to refund_pending"`; `tests/e2e.payments.test.js`: `"E2E Journey 3"` | Cancelling a paid order triggers `refundService.createRefund`, setting status `processing` and order `refund_pending`. |
| 10 | Pending refund never shown complete | **PASSED** | `tests/refunds.test.js`: `"refund pending never shown as refunded"` | Order paymentStatus is strictly `refund_pending` until authoritative gateway `refund.processed` webhook arrives. |
| 11 | Partial refund adjusts right lines + ledger | **PASSED** | `tests/refunds.test.js`: `"partial refund adjusts correct item and farmer ledger"` | Line rejection or partial return dispatches item-level refund and generates negative `adjustment` row in `FarmerLedgerEntry` for the correct farmer. |
| 12 | Payout failure doesn't mark paid | **PASSED** | `tests/ledger.test.js`: `"payout failure returns entries to payable and never marks paid"` | Marking payout as `failed` unlinks entries, returns them to `status: 'payable'`, and logs audit trail. |

---

## 4. Security & Operations

| # | Item | Status | Verification Test / Evidence | Description |
|---|------|--------|------------------------------|-------------|
| 13 | Webhook signature on raw body | **PASSED** | `tests/webhooks.test.js`: `"webhook with bad or missing signature is rejected with 400"` | Express `raw({ type: 'application/json' })` captures unparsed raw Buffer before body parser for HMAC verification. |
| 14 | Duplicate webhook no double effect | **PASSED** | `tests/webhooks.test.js`: `"webhook duplicate event id deduplication has no second effect"`; `tests/e2e.payments.test.js`: `"E2E Journey 5"` | Webhooks recorded in `ProcessedWebhook` with unique `eventId` index; duplicate events return 200 without second effect. |
| 15 | Users cannot pay or view others' orders | **PASSED** | `tests/payments.test.js`: `"other user order -> rejected"`; `tests/ledger.test.js`: `"farmer sees only own ledger and earnings"` | Route middleware checks JWT authenticated `req.user.id` against `order.buyer` and `ledger.farmer`. |
| 16 | Admin finance actions authorized + audited | **PASSED** | `tests/ledger.test.js`: `"non-admin cannot reach admin finance endpoints"`; `"admin payout lifecycle"` | Admin endpoints guarded by `requireRole('admin')`; every financial transition creates immutable `PaymentAuditLog` entries. |
| 17 | Baseline matching, delivery, and order tests pass | **PASSED** | `tests/matching.test.js`, `tests/delivery.test.js`, `tests/e2e.test.js`, `tests/auth.test.js` | All 22 baseline pre-existing tests and Phase 1-5 tests pass (96 total passing tests, 0 failures). |

---

## GATE Verification Check
- **Money In = Money Out:** Verified in `tests/ledger.test.js`:
  $$\text{capturedAmountPaise} - \text{refundedAmountPaise} = \sum(\text{salePaise} + \text{platformFeePaise} + \text{adjustmentPaise})$$
- **Total Test Suite:** 96 passing, 0 failing.
- **Code Linter:** `npm run lint` cleanly passes with zero undef errors.
