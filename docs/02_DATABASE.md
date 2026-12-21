# AgriGo - Database Architecture (MongoDB & Mongoose)

AgriGo uses **MongoDB Atlas / Mongoose ODM** for document storage, transactional operations, financial ledger accounting, and aggregation pipelines.

---

## 1. Collections & Document Relationships

```mermaid
erDiagram
  User ||--o| FarmerProfile : "1:1 user"
  User ||--o| BuyerProfile : "1:1 user"
  User ||--o| CompanyProfile : "1:1 user"
  User ||--o{ Product : "farmer creates"
  User ||--o{ Requirement : "company posts"
  Requirement ||--o| MatchPlan : "confirmed as"
  User ||--o{ Order : "buyer places"
  Requirement ||--o| Order : "bulk order for"
  Order ||--|{ OrderItem : "embedded in order"
  Order ||--o| InventoryReservation : "holds stock for checkout"
  Order ||--o{ Payment : "authorized & captured"
  Order ||--o{ Refund : "dispatched against"
  Order ||--o{ Delivery : "one leg per farmer"
  LogisticsProvider ||--o{ Delivery : "assigned carrier"
  Order ||--o{ Rating : "rated per farmer post-delivery"
  Order ||--o{ FarmerLedgerEntry : "credited & debited"
  FarmerLedgerEntry ||--o| Payout : "batched into disbursement"
  Order ||--o{ PaymentAuditLog : "immutable audit trail"
  User ||--o{ Notification : "receives alerts"
```

---

## 2. Collection Schemas & Key Fields

| Collection | Model Name | Primary Purpose | Key Fields & Indexes |
|---|---|---|---|
| `users` | `User` | Unified login & authentication across all roles | `email` (unique), `passwordHash`, `role` (`farmer`, `buyer`, `company`, `admin`), `status` (`active`, `blocked`). **Index:** `{ role: 1, status: 1 }` |
| `farmerprofiles` | `FarmerProfile` | Producer farm details & aggregate ratings | `user` (ref: User, unique), `location`, `latitude`, `longitude`, `avgRating`, `ratingCount`, `verified` |
| `buyerprofiles` | `BuyerProfile` | Consumer delivery location & preferences | `user` (ref: User, unique), `location`, `latitude`, `longitude`, `interests` |
| `companyprofiles` | `CompanyProfile` | Enterprise GST credentials & requirements | `user` (ref: User, unique), `companyName`, `gstNumber` (unique), `gstVerified`, `monthlyRequirementKg` |
| `products` | `Product` | Active farm harvest inventory | `farmer` (ref: User), `name`, `category`, `quantityKg`, `pricePerKg`, `grade` (A/B/C), `status` (`active`, `sold_out`, `inactive`). **Indexes:** `{ farmer: 1, status: 1 }`, `{ status: 1, category: 1, createdAt: -1 }`, `{ name: 1, status: 1 }` |
| `requirements` | `Requirement` | Enterprise bulk commodity requests | `company` (ref: User), `productName`, `quantityKg`, `minGrade`, `neededBy`, `maxPricePerKg`, `maxDistanceKm`, `status` (`open`, `confirmed`, `fulfilled`, `cancelled`). **Index:** `{ company: 1, status: 1, createdAt: -1 }` |
| `matchplans` | `MatchPlan` | Immutable multi-farmer supply aggregation record | `requirement` (ref: Requirement), `company` (ref: User), `requestedKg`, `allocatedKg`, `shortfallKg`, `fulfilled`, `totalCost`, `allocations: [...]`, `status`. **Indexes:** `{ requirement: 1, createdAt: -1 }`, `{ company: 1, createdAt: -1 }` |
| `inventoryreservations` | `InventoryReservation` | Atomic inventory reservation journal preventing overselling | `order` (ref: Order, nullable), `buyer` (ref: User), `items: [{ product, farmer, quantityKg, decremented, restored }]`, `status` (`reserving`, `active`, `committed`, `released`), `releaseReason`, `expiresAt`. **Index:** `{ status: 1, expiresAt: 1 }` |
| `orders` | `Order` | Consumer & institutional purchase orders | `buyer` (ref: User), `orderType` (`individual`, `bulk`), `requirement`, `matchPlan`, `totalAmount`, `originalTotalPaise`, `paidAmountPaise`, `reservation` (ref: InventoryReservation), `cancelReason`, `paymentDueBy`, `status` (`awaiting_payment`, `pending`, `confirmed`, `in_progress`, `delivered`, `cancelled`), `paymentStatus` (`pending`, `processing`, `paid`, `failed`, `refund_pending`, `partially_refunded`, `refunded`), `refundedAmount`, `items: [{ product, farmer, quantityKg, pricePerKg, pricePerKgPaise, lineTotal, subtotalPaise, farmerStatus, restocked }]`. **Indexes:** `{ buyer: 1, status: 1, createdAt: -1 }`, `{ 'items.farmer': 1, createdAt: -1 }` |
| `payments` | `Payment` | Gateway checkout & webhook payment records | `order` (ref: Order), `buyer` (ref: User), `provider` (`razorpay`), `gatewayOrderId` (unique), `gatewayPaymentId` (sparse unique), `amountPaise`, `currency` (`INR`), `status` (`created`, `authorized`, `captured`, `failed`), `idempotencyKey`, `method`, `failureCode`, `failureDescription`, `capturedAt`, `attempt`, `rawEventLog: [...]`. **Indexes:** `{ order: 1, buyer: 1, idempotencyKey: 1 }` (unique), `{ order: 1, createdAt: -1 }` |
| `refunds` | `Refund` | Processed and pending customer refunds | `order` (ref: Order), `payment` (ref: Payment), `buyer` (ref: User), `itemId`, `amountPaise`, `currency`, `status` (`requested`, `processing`, `processed`, `failed`), `reason`, `gatewayRefundId` (sparse unique), `requestedBy`, `idempotencyKey` (sparse unique), `failureReason`, `processedAt`. **Index:** `{ order: 1, createdAt: -1 }` |
| `farmerledgerentries` | `FarmerLedgerEntry` | Double-entry farmer earnings and platform fee journal | `farmer` (ref: User), `order` (ref: Order), `itemId`, `type` (`sale`, `platform_fee`, `adjustment`, `payout`), `amountPaise` (signed integer: sales positive, fees/adjustments/payouts negative), `status` (`pending`, `earned`, `payable`, `paid_out`), `availableAt`, `payout` (ref: Payout). **Indexes:** `{ order: 1, itemId: 1, type: 1 }` (unique partial filter on `sale` and `platform_fee`), `{ farmer: 1, status: 1, availableAt: 1 }`, `{ farmer: 1, createdAt: -1 }` |
| `payouts` | `Payout` | Admin-managed off-platform disbursement records | `farmer` (ref: User), `amountPaise`, `status` (`processing`, `paid`, `failed`), `method` (`bank_transfer`), `utr`, `note`, `createdBy` (ref: User), `entries: [ref: FarmerLedgerEntry]`. **Index:** `{ farmer: 1, createdAt: -1 }` |
| `processedwebhooks` | `ProcessedWebhook` | Webhook idempotency de-duplication registry | `eventId` (unique), `event`, `receivedAt`, `payloadHash` |
| `paymentauditlogs` | `PaymentAuditLog` | Append-only security & reconciliation audit trail | `actor`, `action`, `order` (ref: Order), `payment` (ref: Payment), `meta`, `at`. **Index:** `{ order: 1, at: -1 }` |
| `deliveries` | `Delivery` | Discrete pickup-to-destination transport leg | `order` (ref: Order), `farmer` (ref: User), `provider` (ref: LogisticsProvider), `vehicle`, `driverName`, `driverPhone`, `pickupDate`, `status`. **Indexes:** `{ order: 1, farmer: 1 }`, `{ farmer: 1, status: 1 }` |
| `logisticsproviders` | `LogisticsProvider` | Contracted 3PL fleet carriers | `name`, `contactPhone`, `vehicleTypes`, `active` |
| `ratings` | `Rating` | Tri-criteria farmer performance evaluations | `order` (ref: Order), `farmer` (ref: User), `buyer` (ref: User), `quality` (1-5), `communication` (1-5), `reliability` (1-5), `overall`. **Compound Unique Index:** `{ order: 1, farmer: 1, buyer: 1 }`, `{ farmer: 1, createdAt: -1 }` |
| `notifications` | `Notification` | In-app user notifications | `user` (ref: User), `title`, `message`, `isRead`. **Index:** `{ user: 1, isRead: 1, createdAt: -1 }` |

---

## 3. Indexes & Performance Optimization

To guarantee high throughput, data integrity, and idempotency, the following indexes are strictly enforced:

1. **Authentication & Identity:**
   - `User.email`: Unique index for instant authentication lookups.
   - `CompanyProfile.gstNumber`: Unique sparse index for enterprise verification.
2. **Inventory Search & Allocation:**
   - `Product`: Compound index `{ status: 1, category: 1, createdAt: -1 }` and `{ name: 1, status: 1 }` for active marketplace search and matching candidate filtering.
   - `InventoryReservation`: Compound index `{ status: 1, expiresAt: 1 }` powering the background reservation expiry daemon.
3. **Payments & Webhooks:**
   - `Payment.gatewayOrderId`: Unique index for fast gateway order mapping.
   - `Payment.gatewayPaymentId`: Sparse unique index ensuring no single payment ID is captured across multiple records.
   - `Payment`: Compound unique index `{ order: 1, buyer: 1, idempotencyKey: 1 }` preventing duplicate payment attempt submissions.
   - `ProcessedWebhook.eventId`: Unique index enforcing strict at-most-once webhook processing.
4. **Ledger & Accounting Integrity:**
   - `FarmerLedgerEntry`: Partial unique compound index `{ order: 1, itemId: 1, type: 1 }` where `type` in `['sale', 'platform_fee']`. Prevents duplicate accruals for the same item.
   - `FarmerLedgerEntry`: Compound index `{ farmer: 1, status: 1, availableAt: 1 }` for instant mature balance calculation and payout processing.
5. **Fulfillment & Ratings:**
   - `Rating`: Compound unique index `{ order: 1, farmer: 1, buyer: 1 }` preventing duplicate ratings.
   - `Delivery`: Compound index `{ order: 1, farmer: 1 }` and `{ farmer: 1, status: 1 }`.

---

## 4. Status Progression State Machines

### A. Order Fulfillment (`Order.status`)
`awaiting_payment` $\rightarrow$ `pending` $\rightarrow$ `confirmed` $\rightarrow$ `in_progress` $\rightarrow$ `delivered` (or `cancelled`).
- `awaiting_payment`: Initial order state upon reservation creation. Order holds temporary stock lock.
- `pending`: Payment captured successfully, awaiting farmer line-item acceptance.
- `confirmed`: Farmers have accepted items, deliveries scheduled with logistics providers.
- `in_progress`: Pickups underway by 3PL drivers.
- `delivered`: All delivery legs completed.

### B. Payment Status (`Order.paymentStatus` & `Payment.status`)
- **Order Level:** `pending` $\rightarrow$ `processing` $\rightarrow$ `paid` $\rightarrow$ `refund_pending` $\rightarrow$ `partially_refunded` $\rightarrow$ `refunded` (or `failed`).
- **Payment Record Level:** `created` $\rightarrow$ `authorized` $\rightarrow$ `captured` (or `failed`).

### C. Inventory Reservation (`InventoryReservation.status`)
`reserving` $\rightarrow$ `active` $\rightarrow$ `committed` (or `released`).
- `reserving`: Transient state during atomic conditional decrement loop.
- `active`: All items successfully decremented, waiting for payment confirmation within TTL window (15 min).
- `committed`: Payment captured. Reservation permanently bound to order.
- `released`: Expired by reservation daemon, cancelled by user, or refunded. Stock replenished via atomic increment.

### D. Farmer Ledger & Earnings (`FarmerLedgerEntry.status`)
`pending` $\rightarrow$ `earned` $\rightarrow$ `payable` $\rightarrow$ `paid_out`.
- `pending`: Initial credit created on payment capture.
- `earned`: Farmer accepts line item and delivery completes.
- `payable`: Payout hold duration passes (`PAYOUT_HOLD_DAYS = 2`) without active dispute.
- `paid_out`: Admin records disbursement with bank transfer UTR.

### E. Refund State Machine (`Refund.status`)
`requested` $\rightarrow$ `processing` $\rightarrow$ `processed` (or `failed`).
- `processing`: Initiated via gateway API, order set to `refund_pending`.
- `processed`: Webhook `refund.processed` confirms money returned to source. Order set to `refunded` or `partially_refunded`. Single restocking path triggers if restock is due.
