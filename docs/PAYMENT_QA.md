# AgriGo Razorpay Payment QA & Verification Guide

This document defines the manual and automated Quality Assurance procedures for the Razorpay sandbox payment integration in AgriGo (Phase 2 & Phase 3).

### Automated Walkthrough Recording
- **Browser Walkthrough Recording:** `customer_checkout_walkthrough_1791999998831.webp`
- **Location:** `C:\Users\littl\.gemini\antigravity-ide\brain\2b5ee182-c407-4385-8791-f74d008821e0\customer_checkout_walkthrough_1791999998831.webp`
- **Recorded Flow:** Customer registration, authentication, orders page navigation, payment/delivery status badge verification, and cart flow inspection.

---

## 1. Sandbox Credentials & Environment Setup

Razorpay sandbox mode is enabled by configuring sandbox API credentials in `.env` (or environment variables).

> **Security Note:** Never commit real API keys or webhook secrets to version control. The client frontend only receives `keyId`; secrets remain strictly server-side.

### Required Environment Configuration
```env
RAZORPAY_KEY_ID=rzp_test_...
RAZORPAY_KEY_SECRET=...
RAZORPAY_WEBHOOK_SECRET=...
PAYMENT_RESERVATION_TTL_MINUTES=15
PAYMENT_CURRENCY=INR
PLATFORM_FEE_PERCENT=0
REQUIRE_GST_VERIFIED_FOR_BULK=true
```

---

## 2. Test Payment Methods (Razorpay Sandbox)

### A. Test Credit & Debit Cards
- **Success Card (Visa / Mastercard):**
  - **Card Number:** `4111 1111 1111 1111`
  - **Expiry:** Any future date (e.g., `12/30`)
  - **CVV:** `123`
  - **OTP:** `123456` (or click "Success" in the sandbox simulator)
- **Declined Card (Insufficient Funds / Decline):**
  - **Card Number:** `4000 0000 0000 0002` or `4000 0000 0000 0004`
  - **CVV:** `123`
- **Authentication Failure:**
  - In the OTP modal, select "Failure" or enter invalid OTP.

### B. Test UPI (Unified Payments Interface)
- **Instant Success VPA:** `success@razorpay`
- **Instant Failure VPA:** `failure@razorpay`

---

## 3. Test Scenarios & Expected Outcomes

### Scenario 1: Standard Checkout & Verification (Success)
1. Log in as a customer (`buyer`).
2. Add produce from Marketplace (`/products.html`) to cart.
3. In `/customer/cart.html`, enter delivery address and click **Confirm & Place Order**.
4. **Expected:**
   - Cart is cleared from `localStorage`.
   - Buyer is redirected to `/customer/order-details.html?id=<orderId>&pay=1`.
   - Checkout script (`checkout.js`) loads dynamically.
   - Razorpay payment modal opens displaying exact order amount in INR.
5. Enter test card `4111 1111 1111 1111` and complete OTP verification.
6. **Expected:**
   - AgriPay client triggers `POST /api/payments/verify`.
   - Polling checks `GET /api/orders/:id/payment-status`.
   - UI updates to:
     - Payment Status Badge: `💳 Paid`
     - Fulfillment Status: `Pending` (order moved from `awaiting_payment` to `pending`)
     - Green confirmation banner displayed.
     - Delivery tracking leg is scheduled.

---

### Scenario 2: Checkout Dismissal / Modal Cancellation
1. Navigate to `/customer/order-details.html?id=<orderId>` for an unpaid order.
2. Click **🔒 Pay ₹X securely**.
3. When Razorpay modal appears, click the close button `(X)` or press `Esc`.
4. **Expected:**
   - Razorpay emits `modal.ondismiss`.
   - AgriPay invokes `onDismiss` callback.
   - Info toast displayed: *"Checkout was closed. You can retry payment anytime before expiry."*
   - Pay button is re-enabled immediately.
   - Order remains in `awaiting_payment` status with reservation countdown ticking.

---

### Scenario 3: Card Declined & Payment Retry
1. Open checkout for an active `awaiting_payment` order.
2. Enter declining test card `4000 0000 0000 0002`.
3. Complete the mock bank decline prompt.
4. **Expected:**
   - Razorpay emits `payment.failed`.
   - Client records failure; Pay button re-enables with `🔄 Retry Payment`.
   - Banner displays: *"Payment Declined or Failed: Your previous payment attempt was declined. Stock remains reserved for you."*
   - User clicks **🔄 Retry Payment** and completes with valid card `4111 1111 1111 1111`.
   - Order transitions to `paid` successfully.

---

### Scenario 4: Double-Click & Rapid Action Prevention
1. Open `/customer/order-details.html` for an unpaid order.
2. Rapidly double-click or triple-click the **Pay Securely** button.
3. **Expected:**
   - First click immediately transitions button to `⏳ Processing Payment...` and disables it.
   - In-flight map (`inFlightCheckouts`) intercepts subsequent calls, returning the active promise.
   - Only a single gateway order is created; no duplicate charges or gateway orders occur.

---

### Scenario 5: Payment Window Expiry (15-Minute TTL) & Reorder
1. Allow the 15-minute reservation timer to expire (or simulate by setting `paymentDueBy` in past).
2. **Expected:**
   - Timer displays `00:00 (Expired)` with red alert styling.
   - Pay button is permanently disabled: `🔒 Payment Window Expired`.
   - Banner updates to: *"Payment Reservation Expired: The 15-minute payment window closed and reserved stock was released back to the marketplace."*
   - **🛒 Reorder Items** button appears.
3. Click **🛒 Reorder Items**.
4. **Expected:**
   - System checks active product availability.
   - Items with available stock are re-added to cart.
   - User is redirected to `/customer/cart.html` with inventory notice.

---

### Scenario 6: Page Refresh & Mid-Payment Recovery (Self-Healing)
1. Complete a payment in Razorpay modal.
2. Immediately press `F5` / Refresh before verification callback finishes rendering.
3. **Expected:**
   - On page reload, URL parameter `?pay=1` is not re-executed if payment was completed.
   - Server-side `GET /api/orders/:id/payment-status` checks authoritative state.
   - If payment is already captured on gateway or server, UI displays `💳 Paid` and confirmation banner.
   - No duplicate orders or error messages appear.

---

### Scenario 7: Out-of-Order Webhook Delivery vs Client Verification
1. Simulated via automated tests in `backend/tests/webhooks.test.js`:
   - **Webhook First:** Webhook `payment.captured` arrives and marks order paid. Subsequent client `POST /api/payments/verify` detects order already paid and returns clean idempotent `200 { success: true, status: 'paid' }`.
   - **Client First:** Browser verification succeeds and marks order paid. Subsequent webhook arrives with duplicate event or captured state; deduplication via `ProcessedWebhook` prevents second processing and returns `200`.

---

### Scenario 8: Admin Reconciliation
1. Admin user requests `POST /api/admin/payments/:id/reconcile`.
2. Server queries authoritative gateway payment entity.
3. If gateway shows `captured` and database was pending, server syncs state and writes immutable `PaymentAuditLog`.

---

## 4. Verification Checkpoints Matrix

| Checkpoint | Tested Mechanism | Pass Criteria |
| :--- | :--- | :--- |
| **Idempotency** | Double verify / webhook replay | Zero duplicate stock decrements or double charges |
| **Data Integrity** | Amount in integer paise | Server verifies `Payment.amountPaise == gatewayPayment.amount` |
| **Trust Boundary** | Server-stored order ID lookup | Client cannot submit a mismatched or spoofed gateway order ID |
| **Security Headers** | CSP directives | `checkout.razorpay.com`, `api.razorpay.com`, `lumberjack.razorpay.com` permitted |
| **Secrets Isolation**| Browser payload analysis | `RAZORPAY_KEY_SECRET` never present in client scripts or responses |
