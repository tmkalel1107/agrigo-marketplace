# Reference Analysis - Greensource (AgroDirect)

What the reference contains: a **React 18 + TypeScript + Vite + Redux + Tailwind/MUI** frontend (consumer/farmer app, delivery portal, admin portal) and **6 Express + MongoDB microservices** behind an API gateway, started with Docker.
For AgriGo we reuse the **ideas, screens and flows only**. Do not copy its tooling.

## Screens in the reference → AgriGo page to build (plain HTML)

| Greensource component | AgriGo page |
|---|---|
| HomePage, Login, Signup | `index.html` (done), `login.html`, role registration pages (done) |
| ProductsPage, ProductCard, MarketPage | `customer/products.html` (shared public `products.html`), product details |
| CartPage | `customer/cart.html` (cart kept in the browser until checkout) |
| ConsumerOrdersPage, OrderDetailsPage, OrderTracker | `customer/orders.html`, `customer/order-details.html` with status stepper |
| ConsumerProfilePage, ConsumerSavedPage | `customer/profile.html`; saved items optional (localStorage) |
| FarmerDashboard, FarmerProducts, FarmerProductCard | `farmer/dashboard.html`, `farmer/products.html` |
| FarmerOrdersPage | `farmer/orders.html` (accept / reject / ready) |
| FarmerEarnings, FarmerProfile | `farmer/earnings.html`, `farmer/profile.html` |
| deliveryFrontend | Folded into `admin/deliveries.html` (admin plays the logistics provider in the MVP) |
| adminFrontend | `admin/dashboard.html`, users, requirements, deliveries |

## What the reference does NOT have (AgriGo's contribution)
Company accounts with GST · requirement posting · matching/ranking engine · multi-farmer aggregation · distance/availability/quality-aware planning · farmer-rating-based trust loop feeding the matching.

## What we deliberately do differently
| Reference | AgriGo |
|---|---|
| Microservices + gateway + Docker | One Express app (modular) |
| MongoDB / Mongoose | MySQL / mysql2 with transactions |
| React + Redux state | Vanilla JS + `fetch` + `localStorage` for the token |
| Hard-coded `http://localhost:3800` URLs in components | One `js/api.js` with a configurable base |
| Product price/total sent from the client | Server reads prices from the database |
| Order categories: vegetables, fruits, dairy, meat, grains | Vegetables, fruits, grains, pulses, oilseeds, other (matches the AgriGo landing page) |

## Order status vocabulary
Reference: PENDING, CONFIRMED, SHIPPED, ON THE WAY, DELIVERED, CANCELLED. AgriGo uses `pending, confirmed, in_progress, delivered, cancelled` for the order and a separate delivery status (`assigned, pickup_scheduled, picked_up, in_transit, delivered`) so a multi-farmer order can have several pickups.
