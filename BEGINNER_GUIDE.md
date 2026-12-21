# AgriGo Beginner Guide

This guide is for running the project locally and preparing it for a polished demo.

## 1. Install the prerequisites

- Node.js 18 or newer
- MongoDB locally, or a MongoDB Atlas connection string
- A modern browser

## 2. Install backend packages

Open Terminal:

```bash
cd /Users/tusharkalel/Downloads/AgriGo/backend
npm install
```

## 3. Create your environment file

```bash
cp .env.example .env
```

Open `.env` and replace the JWT secret with a long random value. You can generate one with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

For the first local demo, Razorpay keys may remain blank. Browsing, registration, matching, inventory, delivery, ratings, and admin pages will still work; payment checkout will correctly show that the gateway is not configured.

## 4. Start MongoDB

If MongoDB is installed locally, start its service. On macOS with Homebrew this is commonly:

```bash
brew services start mongodb-community
```

If you use Atlas, put the Atlas connection string in `MONGODB_URI` in `.env` instead.

## 5. Load demo data

```bash
npm run seed
```

The seed command creates demo users, farmers, products, a company, and logistics providers. It resets an existing local demo database, so never use it against a production database without understanding the `--force` protection.

## 6. Run the automated checks

```bash
npm test
```

The current suite contains 118 tests. A successful run ends with `pass 118` and `fail 0`.

## 7. Start the website

```bash
npm start
```

Open [http://localhost:5000](http://localhost:5000).

If MongoDB is not installed and you only want to see a complete local demo, use this instead:

```bash
npm run dev:demo
```

This starts a temporary database, seeds demo users and products, and runs the website. All demo data disappears when you stop the process. Razorpay checkout still needs Razorpay test keys.

For this demo command, open [http://localhost:5050](http://localhost:5050).

Demo accounts use the password `Agrigo@123`:

| Role | Email |
|---|---|
| Admin | `admin@agrigo.com` |
| Farmer | `ramesh@demo.com` |
| Buyer | `priya@demo.com` |
| Company | `company@demo.com` |

## 8. Recommended demo order

1. Open the marketplace as a buyer and add produce to the cart.
2. Place an order and inspect its reservation/payment state.
3. Open the farmer portal and accept the order.
4. Open the admin delivery page, assign a logistics provider, and move the delivery through its statuses.
5. Mark delivery complete and submit a buyer rating.
6. Log in as admin and inspect finance, ledger, and payout pages.
7. Log in as the company, post a bulk requirement, review the matching plan, and confirm it.

## 9. Before calling it production-ready

- Use MongoDB Atlas or a managed replica set with backups and TLS.
- Set `NODE_ENV=production`, a strong `JWT_SECRET`, and exact `ALLOWED_ORIGINS`.
- Configure live Razorpay keys and verify the webhook URL using HTTPS.
- Replace base64 product images with object storage such as S3 or Cloudinary.
- Move rate limiting to Redis or the hosting platform’s gateway.
- Complete legal pages, support contacts, refund policy, and privacy retention details.
- Run role-based staging tests with real payment sandbox events.
- Do not publish the demo credentials or commit `.env`.

The project is a strong MVP. Premium quality now comes from reliable deployment, real integrations, polished copy, and careful staging verification—not from adding more screens without testing the business flows.

## 10. If the app does not start

- `JWT_SECRET is missing`: run `cp .env.example .env`, then put a long random secret in `.env`.
- MongoDB connection timeout: start local MongoDB, or put a MongoDB Atlas URI in `MONGODB_URI`.
- Payment gateway not configured: add Razorpay test keys to `.env`. The checkout code is already connected, but it cannot charge real money until keys and webhook configuration exist.

## 11. APK and iPhone app plan

The current project is a responsive web application. An Android APK or an iPhone app is a packaging step around this frontend, not a replacement for the backend.

Before packaging, deploy the backend to a public HTTPS domain and set the mobile API base URL to that domain. Do not point a phone app to `localhost`; on a phone, `localhost` means the phone itself.

For Android, install Java 17 and Android Studio, then use a Capacitor wrapper:

```bash
cd /Users/tusharkalel/Downloads/AgriGo
npm install @capacitor/core @capacitor/cli @capacitor/android
npm run mobile:add-android
npm run mobile:sync
npm run mobile:open
```

In Android Studio, test on an emulator or phone first. For a public APK, create a signed release build. For iPhone, use macOS Xcode and an Apple Developer account to create an IPA/TestFlight build. The same backend, login, order, delivery, and Razorpay verification flow must be tested again inside the mobile wrapper.

Do not publish an APK until these pass on staging: registration, login, product listing, cart, Razorpay test payment, payment failure/retry, refund, delivery tracking, rating, farmer earnings, and admin payout.
