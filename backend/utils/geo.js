// Distance helpers. Supports coordinate strings, Indian pincode prefixes, and comprehensive city tables.

const CITIES = {
  // Maharashtra
  kolhapur: [16.705, 74.2433], karveer: [16.705, 74.2433], ichalkaranji: [16.6912, 74.4598],
  sangli: [16.8524, 74.5815], miraj: [16.8272, 74.6469],
  satara: [17.6805, 74.0183], karad: [17.2894, 74.1818], wai: [17.9482, 73.8927],
  pune: [18.5204, 73.8567], pimpri: [18.6279, 73.8009], baramati: [18.1517, 74.5772],
  mumbai: [19.076, 72.8777], thane: [19.2183, 72.9781], navi_mumbai: [19.033, 73.0297], kalyan: [19.2403, 73.1305],
  nashik: [19.9975, 73.7898], malegaon: [20.5539, 74.5288],
  nagpur: [21.1458, 79.0882], aurangabad: [19.8762, 75.3433], chhatrapati_sambhajinagar: [19.8762, 75.3433],
  solapur: [17.6599, 75.9064], pandharpur: [17.6778, 75.3284],
  ahmednagar: [19.0948, 74.748], shirdi: [19.7645, 74.4762],
  latur: [18.4088, 76.5604], nanded: [19.1383, 77.321],
  jalgaon: [21.0077, 75.5626], bhusawal: [21.0455, 75.7873],
  amravati: [20.9374, 77.7796], akola: [20.7002, 77.0082],
  dhule: [20.9042, 74.7749], jalna: [19.841, 75.8864],
  beed: [18.9891, 75.7601], osmanabad: [18.1861, 76.0419], dharashiv: [18.1861, 76.0419],
  parbhani: [19.2686, 76.7708], ratnagiri: [16.9902, 73.312], sindhudurg: [16.1264, 73.7029],
  wardha: [20.7453, 78.6022], chandrapur: [19.9615, 79.2961], yavatmal: [20.3888, 78.1204],
  gondia: [21.4624, 80.1961], bhandara: [21.1714, 79.6548], gadchiroli: [20.1809, 80.003],
  washim: [20.1114, 77.134], hingoli: [19.7189, 77.1491], nandurbar: [21.3703, 74.2407],
  palghar: [19.6967, 72.7699], raigad: [18.5158, 73.1812], alibag: [18.6414, 72.8722],
  // Other Indian agricultural and metro centers
  belgaum: [15.8497, 74.4977], belagavi: [15.8497, 74.4977], hubli: [15.3647, 75.124], dharwad: [15.4589, 75.0078],
  bengaluru: [12.9716, 77.5946], mysuru: [12.2958, 76.6394], mangaluru: [12.9141, 74.856],
  hyderabad: [17.385, 78.4867], vijayawada: [16.5062, 80.648], visakhapatnam: [17.6868, 83.2185],
  indore: [22.7196, 75.8577], bhopal: [23.2599, 77.4126], gwalior: [26.2183, 78.1828], jabalpur: [23.1815, 79.9864],
  ahmedabad: [23.0225, 72.5714], surat: [21.1702, 72.8311], vadodara: [22.3072, 73.1812], rajkot: [22.3039, 70.8022],
  delhi: [28.6139, 77.209], noida: [28.5355, 77.391], gurugram: [28.4595, 77.0266],
  jaipur: [26.9124, 75.7873], jodhpur: [26.2389, 73.0243], kota: [25.2138, 75.8648],
  lucknow: [26.8467, 80.9462], kanpur: [26.4499, 80.3319], varanasi: [25.3176, 82.9739], agra: [27.1767, 78.0081],
  chandigarh: [30.7333, 76.7794], ludhiana: [30.901, 75.8573], amritsar: [31.634, 74.8723], jalandhar: [31.326, 75.5762],
  karnal: [29.6857, 76.9905], shimla: [31.1048, 77.1734],
  raipur: [21.2514, 81.6296], ranchi: [23.3441, 85.3096], bhubaneswar: [20.2961, 85.8245],
  kolkata: [22.5726, 88.3639], patna: [25.5941, 85.1376], guwahati: [26.1445, 91.7362],
  chennai: [13.0827, 80.2707], coimbatore: [11.0168, 76.9558], madurai: [9.9252, 78.1198],
  kochi: [9.9312, 76.2673], thiruvananthapuram: [8.5241, 76.9366],
};

const SORTED_CITIES = Object.entries(CITIES)
  .map(([name, coords]) => ({
    name,
    cleanName: name.replace(/_/g, ' '),
    coords,
  }))
  .sort((a, b) => b.cleanName.length - a.cleanName.length);

const PINCODE_PREFIXES = {
  '411': [18.5204, 73.8567], // Pune
  '412': [18.5204, 73.8567], // Pune rural / Haveli
  '416': [16.705, 74.2433],  // Kolhapur / Sangli
  '415': [17.6805, 74.0183], // Satara
  '400': [19.076, 72.8777],  // Mumbai
  '422': [19.9975, 73.7898], // Nashik
  '440': [21.1458, 79.0882], // Nagpur
  '431': [19.8762, 75.3433], // Aurangabad
  '413': [17.6599, 75.9064], // Solapur
  '560': [12.9716, 77.5946], // Bengaluru
  '500': [17.385, 78.4867],  // Hyderabad
  '110': [28.6139, 77.209],   // Delhi
};

/** "Karveer, Kolhapur, Maharashtra" -> { lat, lng } or null when no known city is found. */
function geocode(text) {
  if (!text) return null;
  const t = String(text).trim();

  // 1. Direct coordinate string support: "18.5204, 73.8567" or "18.5204,73.8567"
  const coordMatch = t.match(/^(-?\d+(\.\d+)?)\s*,\s*(-?\d+(\.\d+)?)$/);
  if (coordMatch) {
    const lat = Number(coordMatch[1]);
    const lng = Number(coordMatch[3]);
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return { lat, lng };
    }
  }

  // 2. City name match (whole word \b, longer names first)
  for (const city of SORTED_CITIES) {
    const pattern = new RegExp(`\\b${city.cleanName.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}\\b`, 'i');
    if (pattern.test(t)) {
      return { lat: city.coords[0], lng: city.coords[1] };
    }
  }

  // 3. 6-digit Indian Pincode match
  const pinMatch = t.match(/\b([1-9][0-9]{2})[0-9]{3}\b/);
  if (pinMatch && PINCODE_PREFIXES[pinMatch[1]]) {
    const coords = PINCODE_PREFIXES[pinMatch[1]];
    return { lat: coords[0], lng: coords[1] };
  }

  return null;
}

/** Prefer real coordinates supplied by the device, then fall back to our text geocoder. */
function resolveCoordinates(latitude, longitude, text) {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
    return { lat, lng };
  }
  return geocode(text) || {};
}

/** Great-circle distance in km (Haversine). Returns null if any coordinate is missing. */
function haversineKm(lat1, lng1, lat2, lng2) {
  if ([lat1, lng1, lat2, lng2].some((v) => v === null || v === undefined || Number.isNaN(Number(v)))) return null;
  const R = 6371;
  const toRad = (d) => (Number(d) * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)) * 10) / 10;
}

module.exports = { geocode, resolveCoordinates, haversineKm, CITIES };
