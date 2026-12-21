# AgriGo - System Architecture & Payment Engine

> **AgriGo is a digital agricultural marketplace and multi-farmer supply coordination platform** that connects farmers with individual buyers and institutional enterprises, matches bulk demand with distributed farm supply (quantity, price, quality, distance, availability date, farmer rating), aggregates produce from multiple farmers, coordinates multi-leg delivery through contracted third-party logistics, and processes secure escrow payments, refunds, and farmer payouts.

---

## 1. Technology Stack

| Layer | Technology | Details |
|---|---|---|
| **Frontend** | HTML5, CSS3, Vanilla JavaScript (ES6+) | Modern custom Design System, dynamic app shell, modal engine, toast notifications, Razorpay Standard Checkout SDK integration. No React/Vue/Angular, no TypeScript, no build step. |
| **Backend** | Node.js + Express.js | Modular REST API, JWT authentication, role guards, timing-safe crypto signature verification, raw body webhook parser, scheduled background jobs. |
| **Database** | MongoDB Atlas / Local MongoDB (Mongoose ODM) | Document-oriented collections with compound indexes, atomic conditional updates, double-entry settlement ledger, and aggregation pipelines. |
| **Payment Gateway** | Razorpay Standard SDK (`razorpay`) | Sandbox/Production adapter (`config/razorpay.js`) with test mock injection, HMAC SHA-256 checkout/webhook signature verification, and authoritative server verification. |
| **Testing** | Node.js Native Test Runner (`node --test`) | 96 automated unit, integration, concurrency, and E2E payment journey tests (100% pass rate). |
| **Tools** | VS Code, Postman, Git | Pure lightweight architecture — no Docker requirements. |

---

## 2. Modular Monolith & Payment Ecosystem

```
 Browser (Pure HTML5 + Modern Vanilla CSS + JS ES6+)
   Landing / Register / Login       farmer/*       customer/*       company/*       admin/*
        │
        │   All pages load js/api.js + js/common.js + js/shell.js + js/payments.js
        ▼
 ┌──────────────────────────────── Express Server (backend/server.js) ─────────────────────────────┐
 │  Middleware: cors, express.raw('/api/payments/webhook'), express.json(2mb), auth, requireRole, │
 │              rate limiters, errorHandler                                                       │
 │                                                                                                 │
 │  Routes:                                                                                        │
 │   ├── /api/auth          → authController (Register, Login, Me, Profile Updates)                │
 │   ├── /api/products      → productController (Marketplace search, Farmer listings, Inventory)   │
 │   ├── /api/requirements  → requirementController (Bulk matching, Quote verification, Confirm)  │
 │   ├── /api/orders        → orderController (Atomic orders, Status recompute, Cancellation)      │
 │   ├── /api/deliveries    → deliveryController (3PL assignment, Milestone advancement)           │
 │   ├── /api/ratings       → ratingController (Tri-criteria scoring & aggregate pipeline)        │
 │   ├── /api/notifications → notificationController (In-app notifications)                       │
 │   ├── /api/farmer        → farmerRoutes (Authoritative earnings buckets, Bank payout records)  │
 │   ├── /api/admin         → adminRoutes + adminController (Finance dashboard, Payouts, Ledger)   │
 │   └── /api               → paymentRoutes (Order checkout, HMAC verify, Status, Raw Webhooks)    │
 │                                                                                                 │
 │  Services:                                                                                      │
 │   ├── matching.js               → Pure algorithmic scoring & fractional multi-farmer allocation │
 │   ├── inventoryService.js       → Journal reservations, decrement/restore, stale/expiry sweep   │
 │   ├── paymentService.js         → Gateway orders, timing-safe verify, capture, self-heal status │
 │   ├── refundService.js          → Atomic refunds, webhook processing, order status flips        │
 │   ├── settlementService.js      → Immutable double-entry ledger, hold maturity, admin payouts   │
 │   ├── reconciliationService.js  → Periodic & CLI audit daemon healing dangling payments/refunds │
 │   ├── orderService.js           → Multi-item order creation, delivery spawning, status compute  │
 │   └── notify.js                 → Automated in-app event notifications                          │
 │                                                                                                 │
 │  Database Layer:                                                                                │
 │   └── models/                   → Mongoose Schemas with Compound & Unique Indexes               │
 └─────────────────────────────────────────────────────────────────────────────────────────────────┘
                                         │
                        MongoDB Atlas Cluster / Local MongoDB
```

---

## 3. Financial & Operational State Machines

### 3.1 Order Lifecycle State Machine
```
[User Checkout / Bulk Confirm]
               │
               ▼
     ┌───────────────────┐
     │ awaiting_payment  │ ◄── Stock reserved via InventoryReservation (15-min TTL)
     └─────────┬─────────┘
               │
      ┌────────┴─────────────────────────────────────────┐
      │ Payment Captured                                 │ Reservation Expired / Cancelled
      ▼                                                  ▼
┌──────────────┐                                   ┌──────────────┐
│   pending    │                                   │  cancelled   │ ◄── Stock restored
└──────┬───────┘                                   └──────────────┘
       │ Farmer accepts & readies items
       ▼
┌──────────────┐
│  confirmed   │
└──────┬───────┘
       │ 3PL Carrier picked up produce
       ▼
┌──────────────┐
│ in_progress  │
└──────┬───────┘
       │ 3PL Carrier delivers produce
       ▼
┌──────────────┐
│  delivered   │ ◄── Promotes pending ledger entries to 'earned'
└──────────────┘
```

### 3.2 Payment State Machine
```
[Initiate Checkout]
        │
        ▼
 ┌─────────────┐
 │   created   │ ◄── Gateway order generated (amount in integer paise)
 └──────┬──────┘
        │
    ┌───┴──────────────────────────────┐
    │ Gateway Authorized               │ Gateway Payment Failed / Dismissed
    ▼                                  ▼
┌──────────────┐                 ┌──────────────┐
│  authorized  │                 │    failed    │ ◄── Order stays awaiting_payment for retry
└───────┬──────┘                 └──────────────┘
        │
        │ Gateway Captured (HMAC Verified or Webhook)
        ▼
┌──────────────┐
│   captured   │ ◄── Commits reservation, spawns deliveries, creates pending ledger rows
└──────────────┘
```

### 3.3 Refund State Machine
```
[Buyer Cancel / Farmer Reject / Late Payment]
                    │
                    ▼
            ┌───────────────┐
            │  processing   │ ◄── Order paymentStatus: 'refund_pending'
            └───────┬───────┘     (Never prematurely marked 'refunded')
                    │
        ┌───────────┴──────────────────────────┐
        │ refund.processed webhook             │ refund.failed webhook
        ▼                                      ▼
┌───────────────┐                      ┌───────────────┐
│   processed   │                      │    failed     │
└───────────────┘                      └───────────────┘
        │                                      │
        ▼                                      ▼
Order paymentStatus:                   Order reverts to 'paid'
'refunded' (full) or                   (Alert logged, admin retry available)
'partially_refunded' (partial)
+ Negative ledger adjustment
```

---

## 4. Double-Entry Farmer Settlement Ledger

AgriGo enforces strict double-entry ledger semantics (`FarmerLedgerEntry`). Balances are recomputed dynamically from ledger rows and are **never derived from mutable order documents**.

### Ledger Row Types:
1. `sale` (+ paise): Credited upon successful payment capture.
2. `platform_fee` (- paise): Retained platform commission according to `PLATFORM_FEE_PERCENT`.
3. `adjustment` (- paise): Reverse debits recorded upon confirmed gateway refunds.
4. `payout` (- paise): Bank disbursement allocations.

### Farmer Settlement Buckets:
$$\begin{aligned}
\text{1. In Escrow (Pending)} &= \sum \text{amountPaise where status} = \text{'pending'} \\
\text{2. Earned (Delivery Hold)} &= \sum \text{amountPaise where status} = \text{'earned'} \quad (\text{availableAt} > \text{now}) \\
\text{3. Payable (Matured)} &= \sum \text{amountPaise where status} = \text{'payable'} \quad (\text{payout} = \text{null}) \\
\text{4. Processing Payout} &= \sum \text{amountPaise linked to Payout in status 'processing'} \\
\text{5. Paid Out (Bank)} &= \sum \text{amountPaise where status} = \text{'paid\_out'} \\
\text{6. Adjustments} &= \sum \text{amountPaise where type} = \text{'adjustment'}
\end{aligned}$$

### Invariable Financial Reconciliation Formula (The Gate Condition):
$$\text{Total Inflow (Captured)} - \text{Total Refunds} = \sum(\text{Farmer Sales} + \text{Platform Fees} + \text{Adjustments})$$

---

## 5. Background Daemons & Self-Healing

1. **Reservation Expiry Sweeper (`jobs/expireReservations.js`)**:
   Runs every 60 seconds; restores inventory for expired active reservations and transitions unfulfilled `awaiting_payment` orders to `cancelled`. Also lazily checked on order reads.
2. **Reconciliation Daemon (`services/reconciliationService.js`)**:
   Runs every 15 minutes (or via `npm run reconcile`):
   - Scans dangling `created`/`authorized` payments older than 15 min; authoritatively resolves via gateway query.
   - Scans `processing` refunds older than 1 hour; fetches gateway status.
   - Identifies paid orders missing ledger rows and generates verified entries.
   - Creates immutable audit records in `PaymentAuditLog`.
