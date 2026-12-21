/**
 * AgriGo matching + multi-farmer aggregation engine.
 * PURE functions only (no database, no Express) so they are easy to test and explain in a viva.
 * Quantities are always in KG and prices in INR per KG.
 */

const GRADE_RANK = { A: 3, B: 2, C: 1 };

// Weights must add up to 1.0 (change here to tune the algorithm)
const WEIGHTS = { quantity: 0.2, price: 0.25, quality: 0.1, distance: 0.2, availability: 0.1, rating: 0.15 };
const MAX_DISTANCE_KM = 500; // anything further scores 0 for distance

const clamp01 = (n) => Math.max(0, Math.min(1, n));
const daysBetween = (fromStr, toStr) => Math.round((Date.parse(toStr) - Date.parse(fromStr)) / 86400000);

function matchesProductName(productName, reqProductName) {
  if (!productName || !reqProductName) return false;
  const target = String(reqProductName).toLowerCase().trim();
  if (target.length < 2) return false;
  const candidate = String(productName).toLowerCase().trim();
  if (candidate.length < 2) return false;

  const escapedTarget = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const targetRegex = new RegExp(`(^|\\s|\\b)${escapedTarget}(\\b|\\s|$)`, 'i');
  if (targetRegex.test(candidate)) return true;

  const escapedCandidate = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const candRegex = new RegExp(`(^|\\s|\\b)${escapedCandidate}(\\b|\\s|$)`, 'i');
  if (candRegex.test(target)) return true;

  const targetWords = target.split(/[\s,()\-]+/).filter((w) => w.length >= 3 && !['grade'].includes(w));
  const candWords = candidate.split(/[\s,()\-]+/).filter((w) => w.length >= 3 && !['grade'].includes(w));
  if (targetWords.some((tw) => candWords.includes(tw))) return true;

  return false;
}

/**
 * Step 1 - hard filters. Returns structured diagnostic reason if excluded, or null if eligible.
 * requirement: { productName, quantityKg, maxPricePerKg|null, minGrade, neededBy, maxDistanceKm|null }
 * product: { availableKg, pricePerKg, grade, availableFrom, distanceKm|null, name }
 */
function getExclusionReason(req, p) {
  if (!matchesProductName(p.name, req.productName)) {
    return {
      code: 'NAME_MISMATCH',
      message: `Product "${p.name}" does not match requested commodity "${req.productName}"`,
    };
  }
  if (!(p.availableKg > 0)) {
    return {
      code: 'ZERO_STOCK',
      message: 'Listing currently has 0 kg available stock',
    };
  }
  if ((GRADE_RANK[p.grade] || 0) < (GRADE_RANK[req.minGrade] || 0)) {
    return {
      code: 'GRADE_RESTRICTION',
      message: `Grade "${p.grade}" is below required minimum grade "${req.minGrade}"`,
    };
  }
  if (req.maxPricePerKg && p.pricePerKg > req.maxPricePerKg) {
    return {
      code: 'PRICE_EXCEEDS_MAX',
      message: `Price ₹${p.pricePerKg}/kg exceeds maximum price limit of ₹${req.maxPricePerKg}/kg`,
    };
  }
  if (req.neededBy && p.availableFrom > req.neededBy) {
    return {
      code: 'AVAILABLE_TOO_LATE',
      message: `Available date (${p.availableFrom}) is after required deadline (${req.neededBy})`,
    };
  }
  if (req.maxDistanceKm && (p.distanceKm === null || p.distanceKm > req.maxDistanceKm)) {
    return {
      code: 'DISTANCE_EXCEEDED',
      message: p.distanceKm === null
        ? 'Location coordinates missing or unverified for distance calculation'
        : `Distance (${Math.round(p.distanceKm)} km) exceeds maximum distance (${req.maxDistanceKm} km)`,
    };
  }
  return null;
}

function isEligible(req, p) {
  return getExclusionReason(req, p) === null;
}

/** Step 2 - give each eligible product a 0-100 suitability score and a per-factor breakdown. */
function scoreCandidates(req, eligible, today) {
  if (!eligible.length) return [];
  const prices = eligible.map((p) => p.pricePerKg);
  const minP = Math.min(...prices);
  const maxP = Math.max(...prices);
  const windowDays = Math.max(1, req.neededBy ? daysBetween(today, req.neededBy) : 30);

  return eligible.map((p) => {
    const parts = {
      quantity: clamp01(Math.min(p.availableKg, req.quantityKg) / req.quantityKg),
      price: maxP === minP ? 1 : (maxP - p.pricePerKg) / (maxP - minP),
      quality: (GRADE_RANK[p.grade] || 1) / 3,
      distance: p.distanceKm === null ? 0.5 : clamp01(1 - p.distanceKm / MAX_DISTANCE_KM),
      availability: req.neededBy ? clamp01((daysBetween(p.availableFrom, req.neededBy)) / windowDays) : 0.5,
      rating: p.rating ? clamp01(p.rating / 5) : 0.6, // new farmers get a neutral score
    };
    const score = Object.keys(WEIGHTS).reduce((sum, k) => sum + parts[k] * WEIGHTS[k], 0) * 100;
    return { ...p, score: Math.round(score * 10) / 10, breakdown: parts };
  });
}

/**
 * Step 3 - aggregation. Walk down the ranked list and take quantity from each farmer
 * until the requirement is covered (greedy: best score first).
 */
function aggregate(req, ranked) {
  let remaining = req.quantityKg;
  const allocations = [];
  for (const p of ranked) {
    if (remaining <= 0) break;
    const take = Math.min(p.availableKg, remaining);
    allocations.push({
      productId: p.productId, farmerId: p.farmerId, farmerName: p.farmerName,
      allocatedKg: take, pricePerKg: p.pricePerKg, distanceKm: p.distanceKm,
      grade: p.grade, rating: p.rating, score: p.score, lineTotal: Math.round(take * p.pricePerKg * 100) / 100,
    });
    remaining -= take;
  }
  const totalKg = req.quantityKg - Math.max(0, remaining);
  const totalCost = allocations.reduce((s, a) => s + a.lineTotal, 0);
  return {
    fulfilled: remaining <= 0,
    requiredKg: req.quantityKg,
    allocatedKg: totalKg,
    shortfallKg: Math.max(0, remaining),
    farmersCount: new Set(allocations.map((a) => a.farmerId)).size,
    totalCost: Math.round(totalCost * 100) / 100,
    avgPricePerKg: totalKg ? Math.round((totalCost / totalKg) * 100) / 100 : 0,
    allocations,
  };
}

/** Run the whole pipeline: filter -> score -> sort -> aggregate with diagnostics. */
function matchRequirement(req, products, today = new Date().toISOString().slice(0, 10), extraDiagnostics = {}) {
  const eligible = [];
  const excluded = [];

  for (const p of products) {
    const reason = getExclusionReason(req, p);
    if (!reason) {
      eligible.push(p);
    } else {
      excluded.push({
        productId: p.productId,
        name: p.name,
        availableKg: p.availableKg,
        grade: p.grade,
        pricePerKg: p.pricePerKg,
        code: reason.code,
        message: reason.message,
      });
    }
  }

  const ranked = scoreCandidates(req, eligible, today).sort((a, b) => b.score - a.score);
  const plan = aggregate(req, ranked);

  const exclusionSummary = {};
  for (const ex of excluded) {
    exclusionSummary[ex.code] = (exclusionSummary[ex.code] || 0) + 1;
  }

  let explanation = '';
  if (plan.allocations.length === 0) {
    if (products.length === 0) {
      explanation = `No active candidate listings found for "${req.productName}".`;
      if (extraDiagnostics.outOfStockCount > 0) {
        explanation += ` Note: ${extraDiagnostics.outOfStockCount} listing(s) have 0 kg stock.`;
      }
      if (extraDiagnostics.inactiveCount > 0) {
        explanation += ` ${extraDiagnostics.inactiveCount} listing(s) are inactive or unverified.`;
      }
    } else {
      const parts = Object.entries(exclusionSummary).map(([code, count]) => `${count} listing(s) excluded due to ${code}`);
      explanation = `Evaluated ${products.length} listing(s) but 0 were eligible: ${parts.join(', ')}.`;
      if (extraDiagnostics.outOfStockCount > 0) {
        explanation += ` Additionally, ${extraDiagnostics.outOfStockCount} listing(s) have 0 kg stock.`;
      }
    }
  } else if (!plan.fulfilled) {
    explanation = `Partially allocated ${plan.allocatedKg} of ${plan.requiredKg} kg (${plan.shortfallKg} kg shortfall).`;
  } else {
    explanation = `Requirement fully satisfied: ${plan.allocatedKg} kg allocated across ${plan.farmersCount} farmer(s).`;
  }

  const diagnostics = {
    totalEvaluated: products.length,
    eligibleCount: eligible.length,
    excludedCount: excluded.length,
    exclusionSummary,
    explanation,
    outOfStockCount: extraDiagnostics.outOfStockCount || 0,
    inactiveCount: extraDiagnostics.inactiveCount || 0,
  };

  return {
    candidatesFound: ranked.length,
    ranked,
    plan,
    diagnostics,
  };
}

module.exports = {
  matchRequirement,
  isEligible,
  getExclusionReason,
  scoreCandidates,
  aggregate,
  matchesProductName,
  WEIGHTS,
  GRADE_RANK,
};
