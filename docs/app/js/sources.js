import { PLACE_CATEGORIES } from './constants.js';
import { cuisinePhotoFor, haversineMeters } from './engine.js';

const TILES_BASE = 'https://corner-ming.github.io/ele-overture-data/tiles';
const GRID_SCALE = 20;

let tileIndexPromise = null;
let tileIndexSet = null;
let tileMeta = null;
const tileCache = new Map();

function mapOvertureCategoryZh(name, cat, tax) {
  const c = `${cat || ''} ${tax || ''}`.toLowerCase();
  const n = (name || '').toLowerCase();
  const has = (...kws) => kws.some((k) => c.includes(k));
  const hasN = (...kws) => kws.some((k) => n.includes(k));

  const byTax = (() => {
    if (has('bubble_tea', 'boba', 'milk_tea', 'juice_bar', 'smoothie', 'beverage', 'tea_house')) return '手搖茶飲';
    if (has('coffee', 'cafe') && !has('internet_cafe', 'cyber_cafe', 'gaming_cafe')) return '咖啡廳';
    if (has('bakery', 'pastry', 'donut', 'patisserie')) return '烘焙甜點';
    if (has('ice_cream', 'gelato', 'frozen_yogurt', 'dessert')) return '冰品甜點';
    if (has('breakfast', 'brunch')) return '早午餐';
    if (has('ramen', 'noodle', 'udon')) return '麵食拉麵';
    if (has('sushi', 'japanese', 'izakaya', 'yakitori', 'donburi')) return '日式料理';
    if (has('korean')) return '韓式料理';
    if (has('thai', 'vietnamese', 'southeast_asian')) return '東南亞料理';
    if (has('italian', 'pasta')) return '義式料理';
    if (has('pizza')) return '披薩';
    if (has('steak')) return '牛排';
    if (has('hot_pot', 'hotpot', 'shabu')) return '火鍋';
    if (has('barbecue', 'bbq', 'yakiniku')) return '燒烤';
    if (has('burger')) return '美式漢堡';
    if (has('pub', 'wine_bar', 'cocktail', 'beer_bar', 'nightclub') || /\bbar\b/.test(c)) {
      if (!has('snack_bar', 'juice_bar', 'sushi_bar', 'salad_bar')) return '餐酒館';
    }
    if (has('snack_bar', 'street_food', 'food_stand', 'food_truck')) return '小吃';
    if (has('fast_food')) return '速食';
    return '餐廳';
  })();

  if (byTax === '餐廳' || byTax === '速食') {
    if (hasN('手搖', '紅茶', '綠茶', '奶茶', '珍奶', '茶飲', '果汁', '50嵐', '五十嵐', '可不可', '清心', '迷客夏', '麻古', '大苑子', '龜記', '鶴茶樓', '一沐日', '得正', '茶湯會', '茶の魔手', '萬波', '五桐號', 'coco都可', 'bubble tea')) return '手搖茶飲';
    if (hasN('咖啡', '星巴克', '路易莎', 'cama', 'coffee', 'cafe')) return '咖啡廳';
    if (hasN('早餐', '早午餐', '蛋餅', '美而美', '麥味登', '拉亞', '美芝城', 'q burger', '豆漿', 'brunch', 'breakfast')) return '早午餐';
    if (hasN('麵包', '烘焙', '蛋糕', 'bakery')) return '烘焙甜點';
    if (hasN('牛排', 'steak')) return '牛排';
    if (hasN('火鍋', '涮涮鍋', '麻辣鍋', 'hotpot')) return '火鍋';
    if (hasN('拉麵', '牛肉麵', '烏龍麵', 'ramen')) return '麵食拉麵';
    if (hasN('鹽酥雞', '鹹酥雞', '滷味', '臭豆腐', '麵線', '車輪餅', '蚵仔煎')) return '小吃';
    if (hasN('居酒屋', '串燒', '酒吧', '餐酒館', 'izakaya')) return '餐酒館';
  }
  return byTax;
}

export async function getOvertureMeta() {
  await ensureTileIndex();
  return tileMeta;
}

async function ensureTileIndex() {
  if (tileIndexSet) return tileIndexSet;
  if (!tileIndexPromise) {
    tileIndexPromise = fetch(`${TILES_BASE}/index.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.tiles) {
          tileMeta = { release: data.release, rowCount: data.rowCount, tileCount: data.tileCount, photosCount: data.photosCount || 0, generatedAt: data.generatedAt };
          tileIndexSet = new Set(data.tiles);
        } else {
          tileIndexSet = new Set();
        }
        return tileIndexSet;
      })
      .catch(() => {
        tileIndexSet = new Set();
        return tileIndexSet;
      });
  }
  return tileIndexPromise;
}

const EXCLUDED_OVERTURE_CATS = [
  'public_transit', 'bus_station', 'train_station', 'parking', 'hotel', 'motel', 'hostel',
  'lodging', 'bed_and_breakfast', 'hospital', 'clinic', 'pharmacy', 'school', 'bank',
  'gas_station', 'real_estate', 'beauty', 'salon', 'liquor_store', 'wine_shop',
  'supermarket', 'grocery', 'internet_cafe', 'cyber_cafe', 'gaming_cafe', 'karaoke', 'ktv'
];

const BAD_REAL_PHOTO_HINTS = [
  'yahoo_default_logo', 'default_logo', 'fb_icon', 'no-image', 'noimage',
  'placeholder', 'avatar', 'favicon', 'wretch.cc', 's.yimg.com/cv/apiv2/social/images/yahoo_default'
];

function isUsableRealPhotoUrl(url) {
  if (!url || typeof url !== 'string' || !url.startsWith('https://')) return false;
  const low = url.toLowerCase();
  return !BAD_REAL_PHOTO_HINTS.some((h) => low.includes(h));
}

export async function fetchOvertureNearby(origin, radiusMeters, limit = 120) {
  const indexSet = await ensureTileIndex();
  if (!indexSet.size) return [];

  const dLat = radiusMeters / 111320;
  const cosLat = Math.max(0.2, Math.cos((origin.lat * Math.PI) / 180));
  const dLng = radiusMeters / (111320 * cosLat);
  const minLatIdx = Math.floor((origin.lat - dLat) * GRID_SCALE);
  const maxLatIdx = Math.floor((origin.lat + dLat) * GRID_SCALE);
  const minLngIdx = Math.floor((origin.lng - dLng) * GRID_SCALE);
  const maxLngIdx = Math.floor((origin.lng + dLng) * GRID_SCALE);

  const keys = [];
  for (let la = minLatIdx; la <= maxLatIdx; la++) {
    for (let ln = minLngIdx; ln <= maxLngIdx; ln++) {
      const k = `${la}_${ln}`;
      if (indexSet.has(k)) keys.push(k);
    }
  }
  if (!keys.length) return [];

  const tiles = await Promise.all(
    keys.map(async (k) => {
      if (tileCache.has(k)) return tileCache.get(k);
      try {
        const resp = await fetch(`${TILES_BASE}/${k}.json`);
        if (!resp.ok) return [];
        const data = await resp.json();
        tileCache.set(k, data);
        return data;
      } catch {
        return [];
      }
    })
  );

const STUB_NAME_RE = /^(?:台北|新北|大安|信義|台中|高雄)?[\u4e00-\u9fff]{1,2}店$/;

  const hits = [];
  for (const arr of tiles) {
    for (const row of arr) {
      const [id, rawName, cat, tax, lat, lng, address = '', phone = '', website = '', realPhoto = ''] = row;
      const trimmedName = String(rawName || '').trim();
      if (trimmedName.length <= 1 || STUB_NAME_RE.test(trimmedName)) continue;
      const rawCat = `${cat || ''} ${tax || ''}`.toLowerCase();
      if (EXCLUDED_OVERTURE_CATS.some((ex) => rawCat.includes(ex))) continue;
      const nameLow = trimmedName.toLowerCase();
      if (rawCat.includes('food_and_beverage_store') && (nameLow.includes('wine') || nameLow.includes('cellar') || nameLow.includes('酒窖') || nameLow.includes('酒專'))) continue;
      const dist = haversineMeters(origin.lat, origin.lng, lat, lng);
      if (dist > radiusMeters) continue;
      const mappedCat = mapOvertureCategoryZh(rawName, cat, tax);
      const tags = [cat, tax].filter(Boolean).map((t) => String(t).replace(/_/g, ' '));
      const resId = `ov_${id}`;
      const fallback = cuisinePhotoFor(rawName, mappedCat, tags, resId);
      const hasReal = isUsableRealPhotoUrl(realPhoto);
      const photo = hasReal ? realPhoto : fallback;
      hits.push({
        id: resId,
        name: rawName,
        category: mappedCat,
        cuisineTags: [...new Set(tags)],
        address,
        shortAddress: address || mappedCat,
        lat,
        lng,
        rating: null,
        reviewCount: 0,
        priceLevel: null,
        estimatedCostText: '',
        openStatus: 'UNKNOWN',
        weeklyHours: [],
        photoUrls: [photo],
        fallbackPhotoUrl: fallback,
        realPhotoUrl: hasReal ? realPhoto : null,
        isPhotoPlaceholder: !hasReal,
        phone: phone || null,
        websiteUrl: website && website.startsWith('http') ? website : null,
        googleMapsUri: null,
        source: 'OVERTURE',
        distanceMeters: Math.round(dist),
        travelMinutes: 0
      });
    }
  }
  hits.sort((a, b) => a.distanceMeters - b.distanceMeters);
  return hits.slice(0, limit);
}

// --- OSM Overpass (live supplement) ---
function parseOsmOpeningHours(raw) {
  if (!raw) return 'UNKNOWN';
  const s = raw.trim().toLowerCase();
  if (s === '24/7') return 'OPEN';
  const match = s.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
  if (!match) return 'UNKNOWN';
  const now = new Date();
  const curMin = now.getHours() * 60 + now.getMinutes();
  const openMin = parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
  let closeMin = parseInt(match[3], 10) * 60 + parseInt(match[4], 10);
  if (closeMin <= openMin) closeMin += 1440;
  const checkCur = curMin < openMin ? curMin + 1440 : curMin;
  if (checkCur >= openMin && checkCur < closeMin) return 'OPEN';
  return 'CLOSED';
}

function mapOsmCategory(name, amenity, cuisine) {
  const c = (cuisine || '').toLowerCase();
  if (c.includes('ramen') || c.includes('noodle')) return '麵食拉麵';
  if (c.includes('japanese') || c.includes('sushi')) return '日式料理';
  if (c.includes('korean')) return '韓式料理';
  if (c.includes('thai') || c.includes('vietnamese')) return '東南亞料理';
  if (c.includes('italian') || c.includes('pizza') || c.includes('pasta')) return '義式料理';
  if (c.includes('hotpot') || c.includes('hot_pot')) return '火鍋';
  if (c.includes('taiwanese')) return '台式小吃';
  if (amenity === 'cafe' || amenity === 'coffee') return '咖啡甜點';
  if (amenity === 'bakery') return '烘焙甜點';
  if (amenity === 'ice_cream') return '冰品甜點';
  if (amenity === 'tea' || amenity === 'beverages' || c.includes('bubble_tea')) return '手搖茶飲';
  if (amenity === 'fast_food') return '速食';
  if (amenity === 'bar' || amenity === 'pub') return '餐酒館';
  return mapOvertureCategoryZh(name, amenity, cuisine);
}

export async function fetchOsmNearby(origin, radiusMeters) {
  const r = Math.min(1800, Math.max(400, Math.round(radiusMeters)));
  const q = `[out:json][timeout:6];(node["amenity"~"restaurant|cafe|fast_food|bar|pub|ice_cream|tea|beverages"](around:${r},${origin.lat},${origin.lng});node["shop"~"bakery|tea|beverages"](around:${r},${origin.lat},${origin.lng}););out 60;`;
  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter'
  ];
  for (const ep of endpoints) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 5500);
      const resp = await fetch(ep, { method: 'POST', body: q, signal: ctrl.signal });
      clearTimeout(t);
      if (!resp.ok) continue;
      const data = await resp.json();
      const out = [];
      for (const el of data.elements || []) {
        const tags = el.tags || {};
        const name = tags['name:zh'] || tags['name:zh-Hant'] || tags.name;
        if (!name || el.lat == null || el.lon == null) continue;
        const amenity = tags.amenity || tags.shop || 'restaurant';
        const cuisine = tags.cuisine || '';
        const category = mapOsmCategory(name, amenity, cuisine);
        const cTags = cuisine.split(';').map((x) => x.trim()).filter(Boolean);
        const id = `osm_${el.type || 'n'}_${el.id}`;
        const fallback = cuisinePhotoFor(name, category, cTags, id);
        let directImg = null;
        if (isUsableRealPhotoUrl(tags.image)) {
          directImg = tags.image;
        } else if (tags.wikimedia_commons && /^File:/i.test(tags.wikimedia_commons)) {
          const fn = String(tags.wikimedia_commons).replace(/^File:/i, '').trim().replace(/ /g, '_');
          directImg = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(fn)}?width=800`;
        }
        const photo = directImg || fallback;
        const street = [tags['addr:city'], tags['addr:district'], tags['addr:street'], tags['addr:housenumber']].filter(Boolean).join('');
        out.push({
          id,
          name,
          category,
          cuisineTags: cTags,
          address: street,
          shortAddress: street || category,
          lat: el.lat,
          lng: el.lon,
          rating: null,
          reviewCount: 0,
          priceLevel: null,
          estimatedCostText: '',
          openStatus: parseOsmOpeningHours(tags.opening_hours),
          weeklyHours: tags.opening_hours ? [tags.opening_hours] : [],
          photoUrls: [photo],
          fallbackPhotoUrl: fallback,
          realPhotoUrl: directImg,
          isPhotoPlaceholder: !directImg,
          dineIn: tags.indoor_seating === 'yes' ? true : (tags.indoor_seating === 'no' ? false : null),
          takeout: tags.takeaway === 'yes' || tags.takeaway === 'only' ? true : (tags.takeaway === 'no' ? false : null),
          phone: tags.phone || tags['contact:phone'] || null,
          websiteUrl: tags.website || tags['contact:website'] || null,
          googleMapsUri: null,
          source: 'OSM',
          distanceMeters: Math.round(haversineMeters(origin.lat, origin.lng, el.lat, el.lon)),
          travelMinutes: 0
        });
      }
      return out;
    } catch {
      continue;
    }
  }
  return [];
}

// --- Optional Session-Only Google Places BYOK ---
export async function fetchGooglePlacesByok(apiKey, origin, radiusMeters, categoryId, onlyOpen, isEn) {
  const key = (apiKey || '').trim();
  if (!key) return [];
  const cat = PLACE_CATEGORIES[categoryId] || PLACE_CATEGORIES.ALL;
  const dLat = radiusMeters / 111320;
  const cosLat = Math.max(0.2, Math.cos((origin.lat * Math.PI) / 180));
  const dLng = radiusMeters / (111320 * cosLat);
  const body = {
    textQuery: isEn ? cat.queryEn : cat.queryZh,
    languageCode: isEn ? 'en' : 'zh-TW',
    pageSize: 20,
    rankPreference: 'RELEVANCE',
    ...(onlyOpen ? { openNow: true } : {}),
    locationRestriction: {
      rectangle: {
        low: { latitude: origin.lat - dLat, longitude: origin.lng - dLng },
        high: { latitude: origin.lat + dLat, longitude: origin.lng + dLng }
      }
    }
  };
  const resp = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.shortFormattedAddress,places.location,places.rating,places.userRatingCount,places.priceLevel,places.currentOpeningHours,places.regularOpeningHours,places.primaryType,places.primaryTypeDisplayName,places.types,places.nationalPhoneNumber,places.websiteUri,places.googleMapsUri,places.photos'
    },
    body: JSON.stringify(body)
  });
  if (!resp.ok) throw new Error(`Google Places HTTP ${resp.status}`);
  const data = await resp.json();
  return (data.places || []).map((item) => {
    const name = item.displayName?.text || '';
    const lat = item.location?.latitude;
    const lng = item.location?.longitude;
    if (!name || lat == null || lng == null) return null;
    const catName = item.primaryTypeDisplayName?.text || (item.primaryType || 'restaurant').replace(/_/g, ' ');
    const tags = [item.primaryType, ...(item.types || [])].filter(Boolean).map((t) => t.replace(/_/g, ' '));
    const id = `gp_${item.id}`;
    const fallback = cuisinePhotoFor(name, catName, tags, id);
    const firstPhotoName = item.photos?.[0]?.name || null;
    const realPhotoUrl = firstPhotoName ? `https://places.googleapis.com/v1/${firstPhotoName}/media?maxWidthPx=640&key=${encodeURIComponent(key)}` : null;
    const openNow = item.currentOpeningHours?.openNow;
    return {
      id,
      name,
      category: catName,
      cuisineTags: [...new Set(tags)],
      address: item.formattedAddress || '',
      shortAddress: item.shortFormattedAddress || item.formattedAddress || '',
      lat,
      lng,
      rating: item.rating || null,
      reviewCount: item.userRatingCount || 0,
      priceLevel: item.priceLevel ? { PRICE_LEVEL_INEXPENSIVE: 1, PRICE_LEVEL_MODERATE: 2, PRICE_LEVEL_EXPENSIVE: 3, PRICE_LEVEL_VERY_EXPENSIVE: 4 }[item.priceLevel] || null : null,
      estimatedCostText: '',
      openStatus: openNow === true ? 'OPEN' : openNow === false ? 'CLOSED' : 'UNKNOWN',
      weeklyHours: item.regularOpeningHours?.weekdayDescriptions || [],
      photoUrls: [realPhotoUrl || fallback],
      fallbackPhotoUrl: fallback,
      realPhotoUrl,
      isPhotoPlaceholder: !realPhotoUrl,
      phone: item.nationalPhoneNumber || null,
      websiteUrl: item.websiteUri || null,
      googleMapsUri: item.googleMapsUri || null,
      source: 'GOOGLE_PLACES',
      distanceMeters: 0,
      travelMinutes: 0
    };
  }).filter(Boolean);
}

// --- Free Place Search (Nominatim -> Photon fallback) ---
export async function searchPlacesFree(query, isEn) {
  const q = (query || '').trim();
  if (q.length < 2) return [];
  try {
    const lang = isEn ? 'en' : 'zh-TW';
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=6&countrycodes=tw&accept-language=${lang}&q=${encodeURIComponent(q)}`;
    const resp = await fetch(url);
    if (resp.ok) {
      const list = await resp.json();
      const hits = list.map((it) => {
        const parts = (it.display_name || '').split(',').map((s) => s.trim()).filter(Boolean);
        return {
          name: it.name || parts[0] || q,
          subtitle: parts.slice(1, 4).join(' · '),
          lat: parseFloat(it.lat),
          lng: parseFloat(it.lon),
          source: 'OSM'
        };
      }).filter((x) => !Number.isNaN(x.lat) && !Number.isNaN(x.lng));
      if (hits.length) return hits;
    }
  } catch { /* fallback to Photon */ }
  try {
    const resp = await fetch(`https://photon.komoot.io/api/?limit=6&q=${encodeURIComponent(q)}`);
    if (!resp.ok) return [];
    const data = await resp.json();
    return (data.features || []).map((f) => ({
      name: f.properties?.name || q,
      subtitle: [f.properties?.city, f.properties?.district, f.properties?.street].filter(Boolean).join(' · '),
      lat: f.geometry?.coordinates?.[1],
      lng: f.geometry?.coordinates?.[0],
      source: 'Photon'
    })).filter((x) => x.lat != null && x.lng != null);
  } catch {
    return [];
  }
}

// --- Free Wikimedia Photo Lookup (Batch Wikipedia + Commons exact-phrase bitmap search, CORS-safe via origin=*) ---
const wikiPhotoCache = new Map();
const WIKI_BAD_HINTS = ['.svg', '.ico', '.pdf', '.tif', 'commons-logo', 'taiwan-icon', 'wikipedia-logo', 'wikimedia-logo', 'flag_of', 'map_of', 'locator', 'logo', 'emblem', 'stub', 'pictogram', 'seal_of'];

function isUsableWikiPhoto(src) {
  if (!src || !src.startsWith('https://')) return false;
  const low = src.toLowerCase();
  return !WIKI_BAD_HINTS.some((b) => low.includes(b));
}

function extractCoreShopName(rawName) {
  return String(rawName || '')
    .replace(/\s*[\(\[（【][^)\]）】]*[\)\]）】]/g, '')
    .replace(/\s+(?:台北|新北|台中|台南|高雄|桃園|新竹)?[\u4e00-\u9fff]{1,4}(?:店|門市|分店|旗艦店)$/g, '')
    .trim();
}

const WIKI_FOOD_KEYWORDS = [
  '餐', '店', '茶', '咖啡', '飲', '麵', '飯', '鍋', '餅', '冰', '燒', '烤',
  '料理', '小吃', '烘焙', '甜點', '連鎖', '美食', '酒', '壽司', '漢堡', '披薩',
  '便當', '牛排', '蛋糕', '麵包', 'restaurant', 'cafe', 'coffee', 'tea',
  'bakery', 'food', 'chain', 'noodle', 'sushi', 'burger', 'pizza', 'dining',
  'bistro', 'dessert'
];

function isFoodRelatedWikiExtract(extract) {
  if (!extract || typeof extract !== 'string') return false;
  const low = extract.toLowerCase();
  return WIKI_FOOD_KEYWORDS.some((kw) => low.includes(kw));
}

function normalizeMatchText(str) {
  return String(str || '').toLowerCase().replace(/[\s\-–—·•|/_,.;:()\[\]【】「」『』]/g, '');
}

async function fetchCommonsBitmapPhoto(core) {
  if (core.length < 3 || core.length > 24) return null;
  const coreNorm = normalizeMatchText(core);
  if (coreNorm.length < 3) return null;
  try {
    const q = `"${core}" filetype:bitmap`;
    const url = `https://commons.wikimedia.org/w/api.php?action=query&origin=*&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(q)}&gsrlimit=4&prop=imageinfo&iiprop=url|mime&iiurlwidth=640&format=json`;
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const data = await resp.json();
    const pages = Object.values(data?.query?.pages || {});
    for (const p of pages) {
      const titleNorm = normalizeMatchText(String(p?.title || '').replace(/^File:/i, ''));
      if (!titleNorm.includes(coreNorm)) continue;
      const ii = p?.imageinfo?.[0];
      if (!ii || !/^image\/(jpeg|png|webp)$/i.test(ii.mime || '')) continue;
      if (isUsableWikiPhoto(ii.thumburl)) return ii.thumburl;
      if (isUsableWikiPhoto(ii.url)) return ii.url;
    }
  } catch { /* ignore */ }
  return null;
}

export async function resolveWikimediaPhoto(rawName) {
  const core = extractCoreShopName(rawName);
  if (core.length < 2 || core.length > 24) return null;
  if (wikiPhotoCache.has(core)) return wikiPhotoCache.get(core);
  let found = null;
  try {
    const url = `https://zh.wikipedia.org/w/api.php?action=query&origin=*&titles=${encodeURIComponent(core)}&redirects=1&prop=pageimages|extracts&exintro=1&exchars=180&explaintext=1&pithumbsize=640&format=json`;
    const resp = await fetch(url);
    if (resp.ok) {
      const data = await resp.json();
      const pages = data?.query?.pages || {};
      for (const [k, p] of Object.entries(pages)) {
        if (k === '-1') continue;
        const src = p?.thumbnail?.source;
        if (isUsableWikiPhoto(src) && isFoodRelatedWikiExtract(p?.extract)) { found = src; break; }
      }
    }
  } catch { /* fallback to Commons */ }
  if (!found) {
    found = await fetchCommonsBitmapPhoto(core);
  }
  wikiPhotoCache.set(core, found);
  return found;
}

export async function resolveBatchPhotos(places, maxWaitMs = 1300) {
  const results = new Map();
  const pendingByCore = new Map();

  for (const r of places || []) {
    const core = extractCoreShopName(r.name);
    if (core.length < 2 || core.length > 24) continue;
    if (wikiPhotoCache.has(core)) {
      const hit = wikiPhotoCache.get(core);
      if (hit) results.set(r.id, hit);
      continue;
    }
    if (!pendingByCore.has(core)) pendingByCore.set(core, []);
    pendingByCore.get(core).push(r.id);
    if (pendingByCore.size >= 24) break;
  }

  const cores = [...pendingByCore.keys()];
  if (!cores.length) return results;

  const work = (async () => {
    const unmatched = new Set(cores);
    // 1. Single batch Wikipedia lookup (up to 24 titles in one CORS request, verified food-related)
    try {
      const url = `https://zh.wikipedia.org/w/api.php?action=query&origin=*&titles=${encodeURIComponent(cores.join('|'))}&redirects=1&prop=pageimages|extracts&exintro=1&exchars=180&explaintext=1&pithumbsize=640&format=json`;
      const resp = await fetch(url);
      if (resp.ok) {
        const data = await resp.json();
        const normMap = new Map();
        for (const n of data?.query?.normalized || []) normMap.set(n.from, n.to);
        const redirMap = new Map();
        for (const rd of data?.query?.redirects || []) redirMap.set(rd.from, rd.to);
        const thumbByTitle = new Map();
        for (const [k, p] of Object.entries(data?.query?.pages || {})) {
          if (k === '-1' || !p?.title) continue;
          const src = p?.thumbnail?.source;
          if (isUsableWikiPhoto(src) && isFoodRelatedWikiExtract(p?.extract)) thumbByTitle.set(p.title, src);
        }
        for (const core of cores) {
          let title = normMap.get(core) || core;
          title = redirMap.get(title) || title;
          const hit = thumbByTitle.get(title);
          if (hit) {
            wikiPhotoCache.set(core, hit);
            unmatched.delete(core);
            for (const id of pendingByCore.get(core)) results.set(id, hit);
          }
        }
      }
    } catch { /* proceed to Commons */ }

    // 2. Parallel Commons exact-phrase bitmap fallback for up to 6 remaining shops
    const commonsTargets = [...unmatched].filter((c) => c.length >= 3).slice(0, 6);
    if (commonsTargets.length) {
      await Promise.all(
        commonsTargets.map(async (core) => {
          const hit = await fetchCommonsBitmapPhoto(core);
          wikiPhotoCache.set(core, hit);
          if (hit) {
            for (const id of pendingByCore.get(core)) results.set(id, hit);
          }
        })
      );
    }
    for (const core of unmatched) {
      if (!wikiPhotoCache.has(core)) wikiPhotoCache.set(core, null);
    }
  })();

  await Promise.race([
    work,
    new Promise((resolve) => setTimeout(resolve, maxWaitMs))
  ]);
  return results;
}

export function buildMapsNavigationUrl(r, modeId) {
  const navMode = (modeId === 'CYCLING' ? 'bicycling' : modeId === 'DRIVING' ? 'driving' : modeId === 'TRANSIT' ? 'transit' : modeId === 'SCOOTER' ? 'two_wheeler' : 'walking');
  if (r.source === 'GOOGLE_PLACES' && r.id.startsWith('gp_')) {
    const placeId = r.id.slice(3);
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(r.name)}&destination_place_id=${encodeURIComponent(placeId)}&travelmode=${navMode}&dir_action=navigate`;
  }
  const dest = r.address ? `${r.name} ${r.address}` : `${r.lat},${r.lng}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=${navMode}&dir_action=navigate`;
}

export function buildMapsViewUrl(r) {
  if (r.googleMapsUri) return r.googleMapsUri;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${r.name} ${r.address || ''}`.trim())}`;
}

export function buildGooglePhotoSearchUrl(r) {
  const q = `${r.name} ${r.shortAddress || '台灣'}`.trim();
  return `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}`;
}
