# AG-01 | AgriGo Repository Baseline & Audit Report

**Date:** 2026-10-04  
**Project:** AgriGo  
**Phase:** Phase 0 — Repository Baseline & Architecture Audit  
**Status:** COMPLETED & VERIFIED (GATE PASSED)  

---

## 1. Executive Summary

A comprehensive repository inspection, test suite execution, and JavaScript syntax verification have been conducted on the AgriGo codebase.

The system is a partially migrated Node.js + Express.js backend with Mongoose ODM and a Vanilla HTML/CSS/JavaScript frontend. The core matching engine is healthy with 100% test pass rate (8/8 tests). However, critical legacy MySQL remnants, model reference mismatches, missing transactional safety, and incomplete frontend pages exist and have been cataloged.

---

## 2. Baseline Verification Results

| Check | Target / Tool | Result | Details |
|---|---|---|---|
| **Unit Test Suite** | `npm test` (`node --test`) | **PASS (8/8)** | All matching engine test suites passed in 93ms. Zero failures. |
| **JS Syntax Check** | `node --check` | **PASS (37/37 files)** | Validated all non-node_modules backend and frontend JavaScript files. |
| **Package & Dependencies** | `package.json` | **STABLE** | `express@4.19.2`, `mongoose@8.8.0`, `bcryptjs@2.4.3`, `jsonwebtoken@9.0.2`, `cors@2.8.5`, `dotenv@16.4.5`. |

---

## 3. Directory & File Inventory

```text
AgriGo/
├── backend/
│   ├── config/
│   │   └── db.js                        # Mongoose connection manager
│   ├── controllers/
│   │   ├── adminController.js           # Admin stats, users, verification, logistics, all products
│   │   ├── authController.js            # Farmer/Buyer/Company registration, login, profile me
│   │   ├── deliveryController.js        # Delivery listing, logistics assignment, status flow
│   │   ├── notificationController.js    # Notification listing and mark-as-read
│   │   ├── orderController.js           # Order CRUD, response, payment simulation, cancellation
│   │   ├── productController.js         # Product search, get, mine, create, update, remove
│   │   ├── ratingController.js          # [DEFECT] Legacy MySQL/SQL queries & pool usage
│   │   └── requirementController.js     # Requirement post, match, confirm [needs MatchPlan model]
│   ├── middleware/
│   │   ├── auth.js                      # JWT verification & role authorization (requireRole)
│   │   └── errorHandler.js              # Error middleware (contains legacy MySQL error code check)
│   ├── models/
│   │   └── index.js                     # Mongoose schemas: User, FarmerProfile, BuyerProfile,
│   │                                    # CompanyProfile, Product, Requirement, Order, Delivery,
│   │                                    # Notification, LogisticsProvider, Rating
│   ├── routes/
│   │   ├── adminRoutes.js
│   │   ├── authRoutes.js
│   │   ├── deliveryRoutes.js
│   │   ├── notificationRoutes.js
│   │   ├── orderRoutes.js
│   │   ├── productRoutes.js
│   │   ├── ratingRoutes.js
│   │   └── requirementRoutes.js
│   ├── scripts/
│   │   └── seed.js                      # DB seed script (references missing wheat.png)
│   ├── services/
│   │   ├── matching.js                  # Algorithmic supply aggregation & ranking engine
│   │   ├── notify.js                    # In-app notification creation service
│   │   └── orderService.js              # Order creation & status recomputation logic
│   ├── tests/
│   │   └── matching.test.js             # 8 unit tests for matching engine
│   ├── utils/
│   │   ├── errors.js                    # HttpError & asyncHandler helper
│   │   ├── geo.js                       # Approximate geocoding & Haversine distance
│   │   └── validate.js                  # Validation helpers (email, mobile, GST, positive numbers)
│   ├── package.json
│   └── server.js                        # Express server entry point & static frontend server
│
├── frontend/
│   ├── admin/
│   │   └── dashboard.html               # Admin dashboard (missing users, products, reqs, orders, deliveries, logistics)
│   ├── company/
│   │   ├── company-registration.html / js / css
│   │   └── dashboard.html               # Company dashboard (missing post-req, reqs, orders, profile)
│   ├── customer/
│   │   ├── customer-registration.html / js / css
│   │   └── dashboard.html               # Buyer dashboard (missing cart, orders, profile)
│   ├── farmer/
│   │   ├── farmer-registration.html / js / css
│   │   └── dashboard.html               # Farmer dashboard (missing products, add-product, orders, earnings, ratings, profile)
│   ├── js/
│   │   ├── api.js                       # Shared API client and Auth helper
│   │   ├── common.js                    # Shared toast, modal, formatters, and escapeHtml
│   │   └── shell.js                     # Standardized App Shell (Sidebar, Topbar, Nav drawer)
│   ├── css/
│   │   ├── common.css
│   │   └── dashboard.css
│   ├── index.html / index.js / index.css # Landing page (marketplace browsing)
│   ├── login.html / login.js            # Shared login portal
│   └── assets (PNGs)                    # red_onion.png, sunflower_seeds.png, tur_dal.png, yellow_soybean.png
│
├── database/
│   └── agrigo.sql                       # Historical SQL schema (OBSOLETE — To be archived)
├── docs/                                # Architectural & API specs (Need MongoDB sync)
└── antigravity/                         # Migration & execution tracking guides
```

---

## 4. Key Architectural Findings & Defect Matrix

| ID | Component | Defect / Inconsistency | Required Fix (Phase) |
|---|---|---|---|
| **D-01** | `backend/controllers/ratingController.js` | Uses legacy MySQL `pool.query`, `withTransaction`, and raw SQL queries (`INSERT INTO ratings`, `UPDATE farmers`). | **Phase 1 & Phase 3**: Full rewrite to Mongoose with compound unique index `{ order: 1, farmer: 1, buyer: 1 }` and aggregate rating calculation. |
| **D-02** | `backend/controllers/productController.js` | Populates `farmer.user` assuming `Product.farmer -> FarmerProfile`, but `Product.farmer` references `User`. Rating information and farmer names fail to resolve cleanly. | **Phase 2 & Phase 3**: Fix population and profile resolution so `Product.farmer` maps `User` and resolves `FarmerProfile` ratings properly. |
| **D-03** | `backend/controllers/productController.js` | Product grade filter logic inverted: Minimum grade filter `q.grade = 'A'` matches `r <= 3` (all grades) instead of $r \ge rank$. | **Phase 3**: Align grade filter with matching engine ($A \rightarrow [A]$, $B \rightarrow [A,B]$, $C \rightarrow [A,B,C]$). |
| **D-04** | `backend/models/index.js` & `backend/services/orderService.js` | No persistent `MatchPlan` collection/model. Plan ID generated via `Date.now()`. Concurrency on stock decrements lacks atomic protection / sessions. | **Phase 2 & Phase 4**: Add `MatchPlan` Mongoose schema and enforce atomic stock conditional decrements / transaction sessions. |
| **D-05** | `backend/middleware/errorHandler.js` | Checks `err.code === 'ER_DUP_ENTRY'` (MySQL) instead of MongoDB's duplicate error code `11000`. | **Phase 1**: Add Mongo error code `11000` handling. |
| **D-06** | `backend/scripts/seed.js` | Refers to `/wheat.png` which does not exist in `frontend/`. | **Phase 1**: Add/fix asset reference. |
| **D-07** | Frontend Subpages | Navigation shell (`shell.js`) references 18 subpages that do not exist yet (e.g., `farmer/products.html`, `customer/cart.html`, `company/post-requirement.html`, `admin/users.html`). | **Phases 8–11**: Systematically build all missing pages using the established design system and `shell.js`. |
| **D-08** | Frontend Error Handling | Silent `.catch(() => emptyState)` patterns in existing dashboards hide server errors. | **Phase 6**: Standardize on `renderError()` and loading indicators. |

---

## 5. Phase 0 Gate Validation

- [x] Directory structure cataloged
- [x] All backend and frontend JS files syntax checked (`node --check` passed)
- [x] Test suite executed (`npm test` passed 8/8)
- [x] Architecture contradictions and defect points documented
- [x] Non-negotiable technical constraints verified (No React, No MySQL, MongoDB + Mongoose source of truth)

**PHASE 0 GATE STATUS: APPROVED / PROCEED TO PHASE 1**
