# AgriGo

**A modern digital agricultural marketplace and multi-farmer supply aggregation platform.** Farmers list harvest produce; individual consumers search and order; institutional companies post bulk procurement requirements, and AgriGo algorithmically matches farmers by volume, price, quality grade, distance, harvest availability date, and verified ratings—aggregating produce across multiple farms into unified orders coordinated via third-party logistics (3PL) with secure Razorpay payments, double-entry farmer ledger, and atomic inventory reservation.

**Technology Stack:**
- **Frontend:** Pure HTML5, Modern Vanilla CSS3 (Custom Design System), Vanilla JavaScript (ES6+). No React/Angular/Vue, No Tailwind, No Build Tools.
- **Backend:** Node.js, Express.js (REST API, JWT Authentication, Razorpay Node SDK).
- **Database:** MongoDB Atlas / Local MongoDB (Mongoose ODM with compound indexes, aggregation pipelines, and partial unique indexes).
- **Testing:** Native Node.js test runner (`node --test`), with 118 test declarations covering unit, integration, concurrency, payment, and end-to-end flows.

---

## Quick Start Guide

For a beginner-friendly setup, see [BEGINNER_GUIDE.md](BEGINNER_GUIDE.md).

### Prerequisites
- Node.js 18+
- MongoDB instance (MongoDB Atlas connection string or local `mongod` on port 27017)

### 1. Backend Setup & Configuration
```bash
# Navigate to backend
cd backend

# Create environment configuration
copy .env.example .env      # Windows (or cp .env.example .env on Linux/macOS)

# Security Note: Any credentials previously committed to source control or exposed in demo setups must be rotated immediately before production deployment. Never commit .env files.

# Install dependencies
npm install
```

### 2. Environment Configuration Reference

The application reads runtime configuration from `backend/.env`. When Razorpay keys are omitted, the server operates normally while payment checkout endpoints gracefully return `503 Service Unavailable` ("Payment service not configured").

| Variable | Default Value | Description | Production Requirement |
|---|---|---|---|
| `NODE_ENV` | `development` | Runtime environment mode | Set to `production` |
| `PORT` | `5000` | HTTP listen port | Set as required by host |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/agrigo` | MongoDB connection string | MongoDB Atlas replica set with TLS |
| `JWT_SECRET` | *(template)* | HMAC SHA-256 signing secret for auth tokens | **Must be $\ge$ 32 chars** and not contain "change_in_production" (enforced at boot) |
| `JWT_EXPIRES_IN` | `7d` | Token expiration duration | Recommended `24h` or `7d` |
| `RAZORPAY_KEY_ID` | *(blank)* | Razorpay Key ID (`rzp_test_...` or `rzp_live_...`) | Required for live checkout |
| `RAZORPAY_KEY_SECRET` | *(blank)* | Razorpay Key Secret | Required for signature verification |
| `RAZORPAY_WEBHOOK_SECRET` | *(blank)* | Razorpay Webhook Secret | Required for webhook HMAC verification |
| `PAYMENT_RESERVATION_TTL_MINUTES` | `15` | Minutes inventory is reserved before auto-release | Integer (e.g. 15) |
| `PAYMENT_CURRENCY` | `INR` | Default transaction currency | `INR` |
| `PLATFORM_FEE_PERCENT` | `0` | Platform take rate deducted from farmer earnings | E.g., `5` for 5% commission |
| `REQUIRE_GST_VERIFIED_FOR_BULK` | `true` | Enforces verified GST before company bulk checkout | `true` |
| `PAYOUT_HOLD_DAYS` | `2` | Days before delivered ledger entries become payable | Integer (default 2 days) |
| `TRUST_PROXY` | `false` | Express trust proxy setting | Set `true` if behind reverse proxy (Nginx, Cloudflare) |

---

### 3. Razorpay Sandbox & Webhook Setup

#### A. Generating Test Keys
1. Sign up or log into [Razorpay Dashboard](https://dashboard.razorpay.com).
2. Switch to **Test Mode** (toggle on top left/navigation).
3. Navigate to **Settings** $\rightarrow$ **API Keys** $\rightarrow$ **Generate Test Key**.
4. Copy `Key Id` into `RAZORPAY_KEY_ID` and `Key Secret` into `RAZORPAY_KEY_SECRET`.

#### B. Configuring Webhooks for Local Testing
To receive real-time webhook events during local development:
1. Start an HTTPS tunnel via ngrok:
   ```bash
   ngrok http 5000
   ```
2. In Razorpay Dashboard $\rightarrow$ **Settings** $\rightarrow$ **Webhooks** $\rightarrow$ **Add New Webhook**:
   - **Webhook URL:** `https://<your-ngrok-subdomain>.ngrok-free.app/api/payments/webhook`
   - **Secret:** Enter a strong secret string and paste it into `RAZORPAY_WEBHOOK_SECRET` in `backend/.env`.
   - **Active Events:**
     - `order.paid`
     - `payment.captured`
     - `payment.failed`
     - `refund.processed`
3. Save the webhook. Incoming events will be verified via HMAC SHA-256 and processed with at-most-once idempotency.

---

### 4. Seed Demo Data
Populate the database with verified farmers, produce listings (Wheat, Red Onions, Soybean, Tur Dal, Sunflower Seeds), buyers, companies, and logistics carriers:
```bash
npm run seed
```

### 5. Run Automated Tests
```bash
npm test
```
Run the suite after installing dependencies. It covers the matching engine, authentication, inventory races, payment verification, webhooks, refunds, ledger settlement, and end-to-end journeys.

Additional test scripts:
```bash
npm run lint         # Check code quality and formatting
npm run reconcile    # Execute reconciliation daemon once
```

### 6. Start Development Server
```bash
npm start
```
Open **`http://localhost:5000`** in any web browser.

---

## Default Demo Logins

| Role | Email | Password | Access Capabilities |
|---|---|---|---|
| **System Admin** | `admin@agrigo.com` | `Agrigo@123` | Platform oversight, user management, GST verification, 3PL dispatch, ledger reconciliation & payouts |
| **Farmer (Producer)** | `ramesh@demo.com` | `Agrigo@123` | Inventory management, add harvest, order requests, mature balance & earnings ledger, reviews |
| **Buyer (Customer)** | `priya@demo.com` | `Agrigo@123` | Produce search, live shopping cart, Razorpay checkout, logistics tracker, ratings |
| **Company (Enterprise)** | `company@demo.com` | `Agrigo@123` | Post bulk requirement, multi-farmer matching engine, quote confirmation, bulk payment checkout |

---

## Repository Structure

```
AgriGo/
├── backend/
│   ├── config/              # MongoDB (Mongoose) & Razorpay gateway configurations
│   ├── controllers/         # REST API controller handlers (orders, payments, requirements, admin, etc.)
│   ├── middleware/          # Auth, role guard, error shielding, rate limiting, security headers
│   ├── models/              # Mongoose schemas & indexes (User, Product, Order, Payment, Refund, FarmerLedgerEntry, etc.)
│   ├── routes/              # Express API route declarations
│   ├── scripts/             # Database seeding scripts (seed.js)
│   ├── services/            # Matching engine, inventory reservation, refund service, ledger, reconciliation
│   ├── tests/               # 96 automated unit, integration, concurrency, and e2e test suites
│   ├── utils/               # Geocoding, Haversine distance, validators, error handlers
│   └── server.js            # Express application entrypoint & background daemon initialization
├── frontend/
│   ├── admin/               # Admin portal (dashboard, users, products, requirements, orders, deliveries, logistics, payouts)
│   ├── company/             # Enterprise portal (dashboard, post requirement, requirements, match plan, orders, profile)
│   ├── customer/            # Buyer portal (dashboard, cart, orders, order details, profile)
│   ├── farmer/              # Farmer portal (dashboard, products, add product, orders, earnings ledger, ratings, profile)
│   ├── css/                 # Common CSS styles and dashboard tokens
│   ├── js/                  # Reusable client utilities (api.js, common.js, cart.js, payments.js, shell.js)
│   ├── index.html           # Platform landing page & features showcase
│   ├── products.html        # Public agricultural marketplace & real-time search
│   └── products.js          # Marketplace search, filtering, and cart integration
├── docs/                    # Architectural specs, database schema, API documentation, release checklist
└── antigravity/             # Phased implementation & verification reports
```

---

## Production Deployment Checklist

Prior to switching traffic to live production:
1. **Enforce HTTPS:** Ensure all traffic passes through an SSL/TLS terminating load balancer or reverse proxy (`TRUST_PROXY=true`).
2. **Secrets Management:** Ensure `.env` is never committed. Supply `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` strictly via host environment variables.
3. **Strong JWT Secret:** Ensure `JWT_SECRET` is set to a cryptographically random string $\ge 32$ characters. In production, the server will refuse to start if this check fails.
4. **Auto-Capture Policy:** In the Razorpay Merchant Dashboard, ensure payment capture setting matches platform expectations (Automatic capture enabled).
5. **Webhook Endpoints:** Ensure live webhook URL is registered in Razorpay Live Dashboard (`https://<domain>/api/payments/webhook`) with `RAZORPAY_WEBHOOK_SECRET`.
6. **MongoDB Indexes:** Ensure all compound and partial unique indexes are built before starting multiple clustered Node processes (`FarmerLedgerEntry` partial unique index, `Payment` unique idempotency index).
7. **Background Jobs:** Ensure background worker / daemons (`inventoryReservationExpiry`, `reconciliationService`) are active to continuously reap expired stock locks and heal orphaned payments.
