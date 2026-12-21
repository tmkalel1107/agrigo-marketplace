# AgriGo - Project Report (Draft for the college report / synopsis)

*This is a working draft written from the project concept. Replace bracketed items [ ] with your own details (names, guide, college, dates). Sections can be pasted into the SRS, synopsis and PPT.*

## 1. Title
**AgriGo - A Digital Agricultural Marketplace and Supply Coordination Platform**

## 2. Abstract
Farmers often receive a low share of the final price of their produce because it passes through several intermediaries. At the same time, individual buyers struggle to find reliable farmers, and companies that need bulk quantities cannot rely on a single farmer to supply them. AgriGo is a web-based platform that connects farmers directly with individual buyers and company buyers. A coordination layer matches buyer demand with farmer supply using quantity, price, quality grade, distance, availability date and farmer rating. For bulk requirements it aggregates produce from several farmers into one supply plan, and it coordinates pick-up and delivery through third-party logistics providers. After delivery, buyers rate farmers, and the rating improves future matching. The system is built with HTML, CSS and JavaScript on the front end, Node.js and Express.js on the back end, and MySQL as the database.

## 3. Problem statement
1. Farmers depend on intermediaries and do not get the true value of their produce.
2. Farmers find it hard to reach buyers beyond their local market.
3. Companies need large quantities, but one farmer rarely has enough.
4. Buyers cannot easily compare price, quality, distance, availability and reliability.
5. Delivery of perishable produce must be arranged within the required time.

## 4. Objectives
- Provide a direct digital channel between farmers and buyers.
- Support individual buyers and company (bulk) buyers.
- Match requirements with suitable farmers using transparent rules.
- Combine supply from multiple farmers to fulfil one bulk requirement.
- Coordinate delivery through third-party logistics.
- Build trust through ratings.
- Give administrators visibility over users, orders and deliveries.

## 5. Positioning - what AgriGo is and is not
AgriGo adds a **coordination layer**, but it is **not a traditional middleman**: it does not buy and resell produce or take control of prices. It organises information, matches supply and demand, aggregates quantity, coordinates logistics and keeps the process transparent, so that farmers reach buyers directly. Define it as *"a digital agricultural marketplace and supply coordination platform"*.

**Reference and difference.** KisanKonnect-style platforms demonstrate direct farmer-to-consumer selling. AgriGo extends that idea to include company procurement, multi-farmer aggregation, a matching engine and third-party logistics.

## 6. Scope
**In scope (MVP):** registration/login for farmer, buyer, company (with GST number); farmer product listings; search and filters; company requirement posting; rule-based matching; multi-farmer aggregation; order creation with stock control; simulated payment; delivery management by an admin; rating and review; admin dashboard.
**Out of scope for the MVP (future scope):** real payment gateway, live map routing, SMS/email, AI/ML price or demand prediction, mobile app, automatic quality inspection.

## 7. Users
Farmer · Individual buyer · Company buyer · Administrator · (external) Logistics provider.

## 8. Functional requirements (SRS-style)
| ID | Requirement |
|---|---|
| FR-1 | The system shall let farmers, buyers and companies register and log in securely. |
| FR-2 | Company registration shall require a valid GSTIN format; the admin can mark it verified. |
| FR-3 | A farmer shall add, edit and remove product listings with quantity, price, grade, availability date and location. |
| FR-4 | Buyers shall search products and filter by name, category, price, quantity, grade, location/distance, availability date and farmer rating. |
| FR-5 | A buyer shall place an order, pay (simulated) and track its status. |
| FR-6 | A company shall post a requirement (product, quantity, grade, price limit, deadline, delivery location). |
| FR-7 | The system shall rank suitable farmers for a requirement using a suitability score. |
| FR-8 | The system shall combine multiple farmers to cover the required quantity and report any shortfall. |
| FR-9 | Stock shall be reserved when an order is placed and restored on rejection or cancellation. |
| FR-10 | A farmer shall accept, reject or mark items ready. |
| FR-11 | The admin shall assign a logistics provider and update delivery status. |
| FR-12 | After delivery the buyer shall rate the farmer; the farmer's average rating shall update. |
| FR-13 | Users shall receive in-app notifications for key events. |
| FR-14 | The admin shall view statistics, manage users and verify companies. |

## 9. Non-functional requirements
Security (hashed passwords, token authentication, role checks, parameterised SQL) · Usability (simple responsive pages) · Reliability (transactions for orders) · Maintainability (layered code: routes/controllers/services) · Performance (indexed search, suitable for hundreds of listings) · Portability (runs on any machine with Node.js and MySQL).

## 10. System design
See `01_ARCHITECTURE.md` (architecture and workflows), `02_DATABASE.md` (ER diagram, tables), `03_API_SPEC.md` (REST API), `04_MATCHING_ENGINE.md` (algorithm). Diagrams to draw for the report: use-case diagram (4 actors), DFD level 0/1, ER diagram (provided as Mermaid), sequence diagram for "company confirms bulk order", activity diagram for matching, class/module diagram of backend layers.

### Worked example for the report
Company requirement: 300 tonnes Grade A wheat before 20 October. Farmers A (100 t, 40 km, 4.8), C (80 t, 30 km, 4.7), B (70 t, 60 km, 4.5), D (50 t, 80 km, 4.2) all pass the filters. After scoring, they are ranked and 100 + 80 + 70 + 50 = 300 t are allocated; four orders items and four pickup legs are created.

## 11. Implementation summary
Frontend: HTML, CSS, JavaScript, `fetch` calls to the REST API. Backend: Express.js with JWT authentication and role middleware. Database: MySQL with foreign keys, CHECK constraints and transactions. Matching: pure JavaScript service with automated tests.

## 12. Testing plan
Unit tests for the matching engine (`npm test`) · API tests with Postman (collection described in `antigravity/02_*.md`) · manual test cases per workflow: registration validation, duplicate email, stock exhaustion, partial supply, rejection restoring stock, rating only after delivery, role access (farmer cannot open company routes). **[Record your actual results here after testing.]**

## 13. Limitations
Straight-line distance, not road distance · greedy aggregation is not guaranteed to be the cheapest plan · payment is simulated · logistics status is entered by the admin rather than by provider APIs · city lookup table instead of a geocoding service.

## 14. Future scope
Google Maps distance and route optimisation · payment gateway · SMS/email notifications · logistics partner API/portal · price analysis against market (mandi) rates · demand prediction · quality certification · analytics dashboards · mobile app.

## 15. Conclusion
AgriGo shows how a coordinated digital platform can connect farmers directly with both individual and corporate buyers, solve the bulk-quantity problem through multi-farmer aggregation, and build trust with ratings, while remaining a realistic web project built on a standard JavaScript and MySQL stack.
