const GENERIC_FARM_IMAGE = 'https://images.unsplash.com/photo-1501004318641-b39e6451bec6?auto=format&fit=crop&w=1200&q=80';

const PRODUCT_IMAGE_MAP = {
  wheat: 'https://images.unsplash.com/photo-1574323347407-f5e1ad6d020b?auto=format&fit=crop&w=1200&q=80',
  rice: 'https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=1200&q=80',
  tomato: 'https://images.unsplash.com/photo-1592924357228-91a4daadcfea?auto=format&fit=crop&w=1200&q=80',
  potato: 'https://images.unsplash.com/photo-1518977676601-b53f82aba655?auto=format&fit=crop&w=1200&q=80',
  onion: 'https://images.unsplash.com/photo-1603112579618-3df49a09f9b8f?auto=format&fit=crop&w=1200&q=80',
  'red onion': 'https://images.unsplash.com/photo-1603112579618-3df49a09f9b8f?auto=format&fit=crop&w=1200&q=80',
  broccoli: 'https://images.unsplash.com/photo-1615485290382-441e4d049cb5?auto=format&fit=crop&w=1200&q=80',
  soybean: 'https://images.unsplash.com/photo-1550583724-b2692b85b150?auto=format&fit=crop&w=1200&q=80',
  'yellow soybean': 'https://images.unsplash.com/photo-1550583724-b2692b85b150?auto=format&fit=crop&w=1200&q=80',
  'sunflower': 'https://images.unsplash.com/photo-1471193945509-9ad0617afabf?auto=format&fit=crop&w=1200&q=80',
  'sunflower seed': 'https://images.unsplash.com/photo-1471193945509-9ad0617afabf?auto=format&fit=crop&w=1200&q=80',
  'sunflower seeds': 'https://images.unsplash.com/photo-1471193945509-9ad0617afabf?auto=format&fit=crop&w=1200&q=80',
  'tur dal': 'https://images.unsplash.com/photo-1604908554101-10c2371d8208?auto=format&fit=crop&w=1200&q=80',
  'pigeon pea': 'https://images.unsplash.com/photo-1604908554101-10c2371d8208?auto=format&fit=crop&w=1200&q=80',
  dal: 'https://images.unsplash.com/photo-1604908554101-10c2371d8208?auto=format&fit=crop&w=1200&q=80',
  maize: 'https://images.unsplash.com/photo-1551754655-cd27e38d2076?auto=format&fit=crop&w=1200&q=80',
  'corn': 'https://images.unsplash.com/photo-1551754655-cd27e38d2076?auto=format&fit=crop&w=1200&q=80',
  cotton: 'https://images.unsplash.com/photo-1591701698697-df90d140d8d5?auto=format&fit=crop&w=1200&q=80',
  groundnut: 'https://images.unsplash.com/photo-1603048588665-791ca8aea617?auto=format&fit=crop&w=1200&q=80',
  peanut: 'https://images.unsplash.com/photo-1603048588665-791ca8aea617?auto=format&fit=crop&w=1200&q=80',
  turmeric: 'https://images.unsplash.com/photo-1596040033229-a9821ebd058d?auto=format&fit=crop&w=1200&q=80',
  pomegranate: 'https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=1200&q=80',
  grape: 'https://images.unsplash.com/photo-1615485290382-441e4d049cb5?auto=format&fit=crop&w=1200&q=80',
  grapes: 'https://images.unsplash.com/photo-1615485290382-441e4d049cb5?auto=format&fit=crop&w=1200&q=80',
  'green chilli': 'https://images.unsplash.com/photo-1584515933487-779824d29309?auto=format&fit=crop&w=1200&q=80',
  chilli: 'https://images.unsplash.com/photo-1584515933487-779824d29309?auto=format&fit=crop&w=1200&q=80',
  chili: 'https://images.unsplash.com/photo-1584515933487-779824d29309?auto=format&fit=crop&w=1200&q=80',
};

function normalizeProductName(name = '') {
  return String(name)
    .toLowerCase()
    .replace(/[_/\\]+/g, ' ')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function looksLikeLegacyCropAsset(url = '') {
  const cleaned = String(url).toLowerCase();
  return cleaned.includes('yellow_soybean') ||
    cleaned.includes('red_onion') ||
    cleaned.includes('sunflower_seeds') ||
    cleaned.includes('tur_dal') ||
    cleaned.includes('wheat.png') ||
    cleaned.includes('/wheat') ||
    cleaned.includes('generic') ||
    cleaned.endsWith('.png') && (cleaned.includes('soybean') || cleaned.includes('onion') || cleaned.includes('wheat') || cleaned.includes('tur') || cleaned.includes('sunflower'));
}

function resolveProductImage(name, fallbackImage = GENERIC_FARM_IMAGE) {
  if (!name) return fallbackImage;

  const normalizedName = normalizeProductName(name);
  if (!normalizedName) return fallbackImage;

  for (const [key, imageUrl] of Object.entries(PRODUCT_IMAGE_MAP)) {
    const normalizedKey = normalizeProductName(key);
    if (!normalizedKey) continue;
    if (
      normalizedName === normalizedKey ||
      normalizedName.includes(normalizedKey) ||
      normalizedKey.includes(normalizedName)
    ) {
      return imageUrl;
    }
  }

  return fallbackImage;
}

module.exports = {
  GENERIC_FARM_IMAGE,
  PRODUCT_IMAGE_MAP,
  resolveProductImage,
  normalizeProductName,
  looksLikeLegacyCropAsset,
};
