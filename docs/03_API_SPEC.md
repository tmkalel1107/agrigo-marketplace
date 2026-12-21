# AgriGo - REST API Specification

Base URL: `http://localhost:5000/api` · JSON in/out · Protected routes require `Authorization: Bearer <token>` header.
Every response provides standard format: `{ "success": true|false, ... }`.
Errors: `{ "success": false, "message": "..." }` with status codes 400 (bad input), 401 (unauthorized / blocked), 403 (forbidden role), 404 (not found), 409 (conflict / stock changed), 410 (retired endpoint), 500 (internal error), 503 (gateway unconfigured).
All quantities are in **kg**, prices in **INR per kg**, financial amounts in integer **paise** ($1\text{ INR} = 100\text{ paise}$).

---

## 1. Authentication & Profile (`/api/auth`)

| Method & Path | Access | Payload / Notes |
|---|---|---|
| `POST /api/auth/register/farmer` | Public | `firstName, lastName, mobile, email, password(min 8), farmLocation` + optional produce fields → `201 { token, user }` |
| `POST /api/auth/register/buyer` | Public | `firstName, lastName, mobile, email, password, location, interests` → `201 { token, user }` |
| `POST /api/auth/register/company` | Public | `companyName, contactPerson, gstNumber(15-char GSTIN), mobile, email, password` → `201 { token, user }` |
| `POST /api/auth/login` | Public | `email, password` → `200 { token, user }` (Enforces 5-attempt rate limit lockout) |
| `GET /api/auth/me` | Protected | Current user token inspection → `200 { user, profile }` |
| `PUT /api/auth/profile` | Protected | Updates `firstName, lastName, mobile, location, interests` → `200 { user, profile }` |

---

## 2. Produce & Inventory (`/api/products`)

| Method & Path | Access | Payload / Notes |
|---|---|---|
| `GET /api/products` | Public | Query filters: `q, category, minPrice, maxPrice, minQty, grade, availableBefore, minRating, location, lat, lng, maxDistance, sort` → `200 { count, products[] }` |
| `GET /api/products/:id` | Public | Product details with hydrated farmer rating and verification badge |
| `GET /api/products/farmer/my-products` | Farmer | Returns active and inactive listings created by authenticated farmer |
| `POST /api/products` | Farmer | `name, category, quantityKg, pricePerKg, grade(A/B/C), availableFrom, description?, imageUrl?, location?` → `201 { productId }` (Validates safe imageUrl format) |
| `PUT /api/products/:id` | Farmer (Owner) | Atomic quantity delta and price updates |
| `DELETE /api/products/:id` | Farmer (Owner) | Deactivates product listing |

---

## 3. Institutional Requirements & Matching (`/api/requirements`)

| Method & Path | Access | Payload / Notes |
|---|---|---|
| `POST /api/requirements` | Company | `productName, quantityKg, minGrade(A/B/C), neededBy, deliveryLocation, maxPricePerKg?, maxDistanceKm?, notes?` → `201 { requirementId }` |
| `GET /api/requirements` | Company / Admin | List requirements (companies see own, admin sees all) |
| `GET /api/requirements/:id` | Owner / Admin | Requirement details |
| `POST /api/requirements/:id/match` | Owner / Admin | **Algorithm preview & quote.** Computes allocation, returns `candidatesFound`, `topCandidates[]`, `plan`, `quoteHash`, and `quoteExpiresAt` (5 min TTL) |
| `POST /api/requirements/:id/confirm` | Company | `{ quoteHash, allowPartial: boolean }`. Verifies quote drift (returns 409 if drift detected), atomically reserves all allocations as a single journal, creates unified bulk `Order` in `awaiting_payment` |
| `POST /api/requirements/:id/cancel` | Company | Cancels open requirement |

---

## 4. Orders & Fulfillment (`/api/orders`)

| Method & Path | Access | Payload / Notes |
|---|---|---|
| `POST /api/orders` | Buyer / Company | `{ deliveryAddress, items: [{ productId, quantityKg }] }` → `201 { orderId, totalAmount, reservationId, paymentDueBy }`. Atomically reserves inventory journal with 15-min TTL. |
| `GET /api/orders` | Protected | Role-filtered order history (farmers see only their items, awaiting_payment orders hidden from farmers) |
| `GET /api/orders/:id` | Owner / Admin / Farmer | Detailed order breakdown with line items, deliveries, and payment status (lazily sweeps expired reservations) |
| `POST /api/orders/:id/pay` | Buyer / Company | **Retired (410 Gone).** Real payments are initiated via `POST /api/orders/:id/payments` |
| `POST /api/orders/:id/cancel` | Buyer / Company | Cancels order. If unpaid, releases inventory journal. If paid, restores inventory and dispatches real refund via `refundService.createRefund` (`refund_pending`) |
| `PUT /api/orders/:orderId/items/:itemId/status` | Farmer | Updates item status (`accepted`, `ready`, `rejected`). Rejecting a paid item restocks stock and issues line item refund. |

---

## 5. Gateway Payments & Checkout (`/api`)

| Method & Path | Access | Payload / Notes |
|---|---|---|
| `POST /api/orders/:id/payments` | Buyer / Company | `{ idempotencyKey: string }` → `201 { gatewayOrderId, amountPaise, currency, keyId }`. Computes server-authoritative paise amount and creates Razorpay order. |
| `POST /api/payments/verify` | Buyer / Company | `{ orderId, razorpay_order_id, razorpay_payment_id, razorpay_signature }`. Timing-safe HMAC SHA-256 signature verification, authoritative gateway fetch, marks captured, commits reservation, generates deliveries and pending ledger lines. |
| `GET /api/orders/:id/payment-status` | Owner / Admin | Returns `{ orderStatus, paymentStatus, paidAmountPaise, payment }`. Self-heals dangling created payments older than 60s via gateway lookup. |
| `POST /api/payments/webhook` | Gateway (Public) | Raw body webhook handler with `x-razorpay-signature` verification. Deduplicates by `eventId`. Processes `payment.captured`, `order.paid`, `payment.authorized`, `payment.failed`, `refund.processed`, `refund.failed`. |
| `POST /api/admin/payments/:id/reconcile` | Admin | Admin manual reconciliation route against authoritative gateway status. |

---

## 6. Farmer Financials & Settlements (`/api/farmer`)

| Method & Path | Access | Payload / Notes |
|---|---|---|
| `GET /api/farmer/earnings` | Farmer | Returns 6 authoritative ledger buckets: `awaitingPaise`, `earnedPaise` (on delivery hold), `payablePaise` (matured for payout), `processingPayoutPaise`, `paidOutPaise`, and `adjustmentsPaise`, plus the 50 most recent immutable ledger rows. |
| `GET /api/farmer/payouts` | Farmer | Returns farmer's bank transfer payout records with status and Bank UTR tracking numbers. |

---

## 7. Admin Finance & Ledger (`/api/admin`)

| Method & Path | Access | Payload / Notes |
|---|---|---|
| `GET /api/admin/finance/summary` | Admin | Aggregate financial health: total captured (rupees/paise), processed refunds, net revenue, platform fees retained, farmer payable balance, total paid out, and pending refund count. |
| `GET /api/admin/payments` | Admin | Paginated list of gateway payment records with status, method, and buyer info. |
| `GET /api/admin/refunds` | Admin | List of customer refunds with status, gateway refund ID, and reasons. |
| `GET /api/admin/ledger` | Admin | Immutable ledger entry journal with filters for farmer, status, and type (`sale`, `platform_fee`, `adjustment`, `payout`). |
| `GET /api/admin/payouts` | Admin | List of all payout batches with status, bank UTR, and entry counts. |
| `POST /api/admin/payouts` | Admin | `{ farmerId, entryIds: [string], note?: string }`. Validates entries are payable and unassigned; creates `Payout` in `processing` status. |
| `PATCH /api/admin/payouts/:id` | Admin | `{ status: 'paid' | 'failed', utr?: string, note?: string }`. If `paid`, transitions entries to `paid_out`. If `failed`, returns entries to `payable`. |
| `POST /api/admin/refunds/:id/retry` | Admin | Retries a `failed` refund at the gateway with a fresh receipt key. |
| `GET /api/admin/stats` | Admin | Returns platform counts and revenue computed as $\text{captured payments} - \text{processed refunds}$. |
