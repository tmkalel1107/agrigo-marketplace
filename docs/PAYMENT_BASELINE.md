# Payment Baseline & Phase 0 Hardening Report

**Date:** 2026-10-14  
**Project:** AgriGo  
**Phase:** Phase 0 — Hardening + Baseline  
**Gate Status:** PASSED (42/42 tests passing)

---

## 1. Test Suite Execution Summary

- **Runner:** Native Node.js test runner (`node --test`) with ESLint syntax verification (`eslint --rule no-undef:error .`)
- **Total Tests:** 42
- **Passing:** 42
- **Failing:** 0
- **Execution Time:** ~2.0s
- **Test Suites Covered:**
  - `matching.test.js`: Algorithmic supply aggregation, weights, constraints, ranking, and shortfall handling (8 tests)
  - `businessLogic.test.js`: Validation helpers, JWT auth middleware, role guards, error handlers, grade ranks, and image resolvers (7 tests)
  - `models.test.js`: Mongoose models export, MatchPlan schema, Rating schema (3 tests)
  - `e2e.test.js`: 4 End-to-End procurement journeys, multi-farmer allocation, Haversine geo calculations, tri-pillar ratings (4 tests)
  - `concurrency.test.js`: Atomic inventory decrements, cancellation stock replenishment, delivery state progression guards, concurrent delta update safety (7 tests)
  - `securityFixes.test.js`: Whole-word geocoding, product search, imageUrl XSS protection, negative stock 409 conflict, delivery progression checks, lockout protection, mobile & address coordinate cleaning, item input validation, farmer rejection guards, and production startup JWT secret enforcement (13 tests)

---

## 2. Phase 0 Audit & Hardening Fixes (Items a..i)

| Item | Requirement & Fix Details | Regression Test Coverage | Status |
|---|---|---|---|
| **a** | **Secrets & Production Startup Guard:** Verified `backend/.env` is in `.gitignore` and untouched. In `server.js`, added production startup check refusing startup if `JWT_SECRET` is shorter than 32 characters or contains `"change_in_production"`. Added committed credentials rotation note to `README.md`. | `Production startup check rejects weak or default JWT_SECRET` | VERIFIED |
| **b** | **XSS via imageUrl:** `frontend/products.js` escapes `imgSrc` with `AgriUI.escapeHtml`. In `productController.js` (`readProductBody`), URLs are rejected with 400 unless empty, beginning with `/` (same-origin), or matching `^https://`. `frontend/index.js` escapes `user.firstName` in navbar. | `Product controller rejects invalid or dangerous imageUrl strings` | VERIFIED |
| **c** | **Negative Stock Prevention:** In `productController.update`, stock decrement uses conditional filter `{ _id, farmer, quantityKg: { $gte: -diff } }` when `diff < 0` and returns `409 'Stock changed, reload and try again'` on failure (clamping removed). `runValidators: true` added to `findOneAndUpdate`. | `Stock decrement diff cannot drive quantity below 0` | VERIFIED |
| **d** | **Rate Limiting:** `app.set('trust proxy', ...)` configured via `TRUST_PROXY` environment variable. IP-keyed limiter active for auth routes. Added second email-keyed rate limiter (10 attempts / 15 min) for `/api/auth/login`. | `Account lockout blocks user after 5 failed login attempts` | VERIFIED |
| **e** | **Profile Update Validation:** `updateProfile` validates mobile with `isMobile` (400 on invalid format), and clears `latitude`/`longitude` to `null` if the updated address cannot be geocoded (preventing stale coordinates). | `Profile update validates mobile format and does not keep stale coordinates` | VERIFIED |
| **f** | **Public Search Hardening:** Whitelisted `category` against `CATEGORIES` in `productController.search` (non-whitelisted categories filter to zero products). Expanded candidate fetch before applying in-memory `maxDistance`/`minRating` and distance/rating sorting. Added pagination (`page`, `limit <= 100`) while preserving existing response keys. | `productController.search implements category whitelist, pagination, and filter-before-limit` | VERIFIED |
| **g** | **Whole-Word Geocoder:** `geo.js` (`geocode()`) uses word-boundary regexes (`\b`) and prioritizes longer names over shorter substrings. | `Geocoder matches whole words and prioritizes longer names` (checks "Navi Mumbai" vs "Mumbai", "Hawaii Road" vs "Wai", "Sawai Madhopur" vs "Wai", "Kotagiri" vs "Kota", "Magra" & "Magra Road" vs "Agra") | VERIFIED |
| **h** | **Farmer Respond Rejection Guard:** In `orderController.farmerRespond`, a farmer is blocked with 400 if attempting to reject an item when its delivery leg is `picked_up`, `in_transit`, or `delivered`. | `farmerRespond blocks rejection when delivery is picked_up, in_transit, or delivered` | VERIFIED |
| **i** | **Order Creation Input Validation:** In `orderController.create` and `orderService.createOrder`, verified items is an array (1–50 items), each item is an object with `productId` and positive finite `quantityKg` (`Number.isFinite(qty) && qty > 0`). Returns 400 for malformed payloads. | `createOrder rejects null items and caps orders at 50 items`<br>`orderController.create validates items: rejects non-finite or non-positive quantities and bad payload` | VERIFIED |
