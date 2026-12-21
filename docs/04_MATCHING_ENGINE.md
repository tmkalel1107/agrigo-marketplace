# AgriGo - Matching and Aggregation Engine

Code: `backend/services/matching.js` (pure functions, tested by `backend/tests/matching.test.js`, run with `npm test`).
No AI/ML. It is deterministic, explainable rules - appropriate for the MVP.

## Pipeline

```
Requirement ──► 1. HARD FILTERS ──► 2. SCORE (0-100) ──► 3. RANK ──► 4. AGGREGATE ──► Supply plan
```

### 1. Hard filters (a listing failing any rule is discarded)
product name contains the requested name · stock > 0 · grade ≥ minimum grade (A > B > C) · price ≤ max price (if set) · `available_from` ≤ `needed_by` · distance ≤ max distance (if set and known).

### 2. Score
Each factor is normalised to 0-1, multiplied by its weight, summed, ×100.

| Factor | Weight | 0-1 value |
|---|---:|---|
| Price | 0.25 | cheapest candidate = 1, most expensive = 0 (1 if all equal) |
| Quantity | 0.20 | `min(available, required) / required` (bigger holdings → fewer pickups) |
| Distance | 0.20 | `1 - distance/500km`, clamped; unknown distance = 0.5 |
| Rating | 0.15 | `rating / 5`; farmer with no rating = 0.6 (neutral) |
| Quality | 0.10 | A = 1, B = 0.67, C = 0.33 |
| Availability | 0.10 | earlier than the deadline is better, relative to days left |

Weights live in `WEIGHTS` at the top of the file and must sum to 1 (a test checks this).

### 3-4. Rank and aggregate (greedy)
Sort by score descending, then take `min(available, remainingNeeded)` from each farmer until the requirement is covered.

Example (300 t wheat, Grade A, before 20 Oct): Farmers A(100 t), C(80 t), B(70 t), D(50 t) → all four are used, `allocatedKg = 300000`, `fulfilled = true`. If supply is only 100 t, the plan returns `fulfilled=false, shortfallKg=200000` and the company decides whether to accept a partial supply (`allowPartial`).

## Why greedy is acceptable (and its limit)
Greedy-by-score is simple and explainable. It is not guaranteed to give the *cheapest total* plan in all cases (that is a knapsack / min-cost-flow problem). Mention this as future scope: optimise total transport cost or minimise the number of pickups.

## Where it is called
- `POST /requirements/:id/match` - preview (no writes)
- `POST /requirements/:id/confirm` - recomputed on the server, then saved as `match_plans` + `match_plan_items`, then `createOrder(... orderType:'bulk')`.

## Distance
`utils/geo.js`: `geocode(text)` finds a known city in the address text (table of ~27 Indian cities) and `haversineKm()` computes the straight-line distance. Straight-line ≠ road distance - state this in the report. Replace `geocode()` with Google Maps Geocoding/Distance Matrix later without touching the engine.
