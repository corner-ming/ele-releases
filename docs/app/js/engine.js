import {
  CUISINE_PHOTO_POOLS,
  DISTRICT_SEARCH_RADIUS_METERS,
  FEATURED_FALLBACK_IDS,
  OVERSEAS_FALLBACK_METERS,
  PRESET_AREAS,
  SORT_PRESETS,
  TRAVEL_MODES
} from './constants.js';

export function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000.0;
  const toRad = (d) => (d * Math.PI) / 180.0;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export function formatDistance(meters) {
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)}m`;
}

export function estimateTravel(fromLat, fromLng, toLat, toLng, modeId) {
  const mode = TRAVEL_MODES[modeId] || TRAVEL_MODES.WALKING;
  const straight = haversineMeters(fromLat, fromLng, toLat, toLng);
  const roadDistance = Math.max(10, Math.round(straight * mode.detour));
  const rawMinutes = roadDistance / mode.metersPerMin + mode.overhead;
  return {
    distanceMeters: roadDistance,
    travelMinutes: Math.max(1, Math.round(rawMinutes))
  };
}

export function maxReachableStraightMeters(modeId, maxMinutes, fuzzyBufferMinutes) {
  const mode = TRAVEL_MODES[modeId] || TRAVEL_MODES.WALKING;
  const eff = Math.max(1, maxMinutes + fuzzyBufferMinutes);
  const travelMin = Math.max(1.0, eff - mode.overhead);
  return Math.max(250, Math.min(12000, Math.round((travelMin * mode.metersPerMin) / 1.02)));
}

export function searchRadiusMeters(modeId, maxMinutes, fuzzyBufferMinutes, districtMode = false) {
  if (districtMode) return DISTRICT_SEARCH_RADIUS_METERS;
  const maxStraight = maxReachableStraightMeters(modeId, maxMinutes, fuzzyBufferMinutes);
  return Math.max(350, Math.min(12000, Math.round(maxStraight * 1.06)));
}

export function isPlausibleOsrmDistance(straightMeters, osrmDistMeters) {
  const minOk = Math.round(straightMeters * 0.9);
  const maxOk = Math.max(Math.round(straightMeters * 2.15 + 150), 350);
  return osrmDistMeters >= minOk && osrmDistMeters <= maxOk;
}

export function calibrateOsrmMinutes(distanceMeters, rawDurationSeconds, modeId) {
  if (modeId === 'SCOOTER') {
    return Math.max(1, Math.round(Math.max((rawDurationSeconds * 1.28 + 60) / 60, distanceMeters / 420 + 1.5)));
  }
  if (modeId === 'DRIVING') {
    return Math.max(1, Math.round(Math.max((rawDurationSeconds * 1.40 + 120) / 60, distanceMeters / 370 + 2.5)));
  }
  const m = TRAVEL_MODES[modeId] || TRAVEL_MODES.WALKING;
  return Math.max(1, Math.round(distanceMeters / m.metersPerMin + m.overhead));
}

export function applyEstimates(origin, restaurants, modeId) {
  return restaurants.map((p) => {
    const est = estimateTravel(origin.lat, origin.lng, p.lat, p.lng, modeId);
    return { ...p, distanceMeters: est.distanceMeters, travelMinutes: est.travelMinutes, isRouteVerified: false };
  });
}

export async function refineWithOsrm(origin, restaurants, modeId) {
  const mode = TRAVEL_MODES[modeId];
  if (!mode || !mode.osrm || restaurants.length === 0) return restaurants;
  const sorted = [...restaurants].sort((a, b) => a.distanceMeters - b.distanceMeters);
  const top = sorted.slice(0, 40);
  const rest = sorted.slice(40);
  const coords = [`${origin.lng},${origin.lat}`, ...top.map((r) => `${r.lng},${r.lat}`)].join(';');
  const url = `https://router.project-osrm.org/table/v1/driving/${coords}?sources=0&annotations=duration,distance`;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    const resp = await fetch(url, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!resp.ok) return restaurants;
    const data = await resp.json();
    if (data?.code !== 'Ok') return restaurants;
    const durs = data.durations?.[0] || [];
    const dists = data.distances?.[0] || [];
    const refinedTop = top.map((place, idx) => {
      const dur = durs[idx + 1];
      const dist = dists[idx + 1];
      if (dur && dur > 0 && dist && dist > 0) {
        const straight = Math.round(haversineMeters(origin.lat, origin.lng, place.lat, place.lng));
        const rawDist = Math.round(dist);
        if (isPlausibleOsrmDistance(straight, rawDist)) {
          const finalDist = Math.max(rawDist, straight, 10);
          return {
            ...place,
            distanceMeters: finalDist,
            travelMinutes: calibrateOsrmMinutes(finalDist, dur, modeId),
            isRouteVerified: true
          };
        }
      }
      return place;
    });
    return [...refinedTop, ...rest];
  } catch {
    return restaurants;
  }
}

export function nearestPresetAreas(origin, limit = 6) {
  const ranked = PRESET_AREAS.map((area) => ({
    area,
    dist: haversineMeters(origin.lat, origin.lng, area.lat, area.lng)
  })).sort((a, b) => a.dist - b.dist);
  if (!ranked.length) return [];
  if (ranked[0].dist > OVERSEAS_FALLBACK_METERS) {
    const byId = new Map(ranked.map((r) => [r.area.id, r]));
    return FEATURED_FALLBACK_IDS.map((id) => byId.get(id)).filter(Boolean).slice(0, limit);
  }
  return ranked.slice(0, limit);
}

// --- Chain Brand Catalog ---
let cachedBrands = [];

const LIVE_BRANDS_URL = 'https://corner-ming.github.io/ele-overture-data/logos/brands.json';

export async function loadChainBrands() {
  if (cachedBrands.length) return cachedBrands;
  for (const url of [LIVE_BRANDS_URL, './data/brands.json']) {
    try {
      const resp = await fetch(url);
      if (!resp.ok) continue;
      const raw = await resp.json();
      if (Array.isArray(raw) && raw.length > 0) {
        cachedBrands = raw.map(([id, keywords, monogram, bg, fg, logoUrl]) => ({
          id, keywords, monogram, bg, fg, logoUrl: logoUrl || null
        }));
        return cachedBrands;
      }
    } catch { /* fallback to local snapshot */ }
  }
  cachedBrands = [];
  return cachedBrands;
}

function isAsciiAlphaNum(ch) {
  const c = ch.charCodeAt(0);
  return (c >= 97 && c <= 122) || (c >= 48 && c <= 57);
}

function matchBrandKeyword(text, kw) {
  if (!kw) return false;
  let isShortAscii = kw.length <= 5;
  if (isShortAscii) {
    for (let i = 0; i < kw.length; i++) {
      if (kw.charCodeAt(i) >= 128) { isShortAscii = false; break; }
    }
  }
  if (!isShortAscii) return text.includes(kw);
  let start = 0;
  while (start <= text.length - kw.length) {
    const idx = text.indexOf(kw, start);
    if (idx < 0) return false;
    const beforeOk = idx === 0 || !isAsciiAlphaNum(text[idx - 1]);
    const afterIdx = idx + kw.length;
    const afterOk = afterIdx >= text.length || !isAsciiAlphaNum(text[afterIdx]);
    if (beforeOk && afterOk) return true;
    start = idx + 1;
  }
  return false;
}

export function matchChainBrand(name) {
  const lower = (name || '').trim().toLowerCase();
  if (!lower || !cachedBrands.length) return null;
  for (const b of cachedBrands) {
    for (const kw of b.keywords) {
      if (matchBrandKeyword(lower, kw)) return b;
    }
  }
  return null;
}

// --- Deterministic Cuisine Photo Catalog ---
export function cuisinePhotoFor(name, category, tags = [], seedKey = name) {
  const text = `${name || ''} ${category || ''} ${(tags || []).join(' ')}`.toLowerCase();
  const has = (...kws) => kws.some((k) => text.includes(k));
  let pool = CUISINE_PHOTO_POOLS.general;
  if (has('牛肉麵', 'beef noodle')) pool = CUISINE_PHOTO_POOLS.beefNoodle;
  else if (has('拉麵', '豚骨', '沾麵', '烏龍', 'ramen', 'udon')) pool = CUISINE_PHOTO_POOLS.ramen;
  else if (has('壽司', '生魚片', '刺身', '丼', 'sushi', 'sashimi', 'japanese')) pool = CUISINE_PHOTO_POOLS.sushi;
  else if (has('火鍋', '麻辣', '涮涮', '酸菜魚', '鍋', 'hotpot', 'shabu')) pool = CUISINE_PHOTO_POOLS.hotpot;
  else if (has('韓式', '韓流', '石鍋', '拌飯', '部隊鍋', 'korean')) pool = CUISINE_PHOTO_POOLS.korean;
  else if (has('泰式', '打拋', '越式', '越南', '東南亞', 'thai', 'vietnamese')) pool = CUISINE_PHOTO_POOLS.thai;
  else if (has('牛排', '排餐', 'steak')) pool = CUISINE_PHOTO_POOLS.steak;
  else if (has('燒肉', '五花肉', '烤肉', '炭烤', 'bbq')) pool = CUISINE_PHOTO_POOLS.bbq;
  else if (has('居酒屋', '串燒', 'izakaya', 'bar', 'pub')) pool = CUISINE_PHOTO_POOLS.izakaya;
  else if (has('漢堡', '美式', 'burger')) pool = CUISINE_PHOTO_POOLS.burger;
  else if (has('披薩', '義式', '義大利麵', '燉飯', 'pizza', 'pasta', 'italian')) pool = CUISINE_PHOTO_POOLS.italian;
  else if (has('水餃', '鍋貼', '煎餃', '湯包', '小籠包', 'dumpling')) pool = CUISINE_PHOTO_POOLS.dumpling;
  else if (has('鹽酥雞', '鹹酥雞', '炸物', '炸雞', '雞排', 'fried')) pool = CUISINE_PHOTO_POOLS.fried;
  else if (has('便當', '雞腿飯', '燒臘', '飯', 'bento', 'rice')) pool = CUISINE_PHOTO_POOLS.bento;
  else if (has('早午餐', '吐司', '蛋餅', '三明治', '貝果', 'brunch', 'breakfast', 'sandwich')) pool = CUISINE_PHOTO_POOLS.brunch;
  else if (has('咖啡', 'coffee', 'cafe')) pool = CUISINE_PHOTO_POOLS.cafe;
  else if (has('豆花', '剉冰', '冰品', '冰淇淋', 'ice')) pool = CUISINE_PHOTO_POOLS.ice;
  else if (has('手搖', '奶茶', '飲料', '茶飲', '果汁', 'tea', 'beverage', 'juice')) pool = CUISINE_PHOTO_POOLS.drinks;
  else if (has('甜點', '蛋糕', '烘焙', '麵包', 'bakery', 'dessert', 'pastry')) pool = CUISINE_PHOTO_POOLS.dessert;

  const key = seedKey || name || 'ele';
  let h = 0;
  for (let i = 0; i < key.length; i++) {
    h = (Math.imul(31, h) + key.charCodeAt(i)) | 0;
  }
  return pool[(h & 0x7fffffff) % pool.length];
}

// --- Tightened 6-Category Classifier ---
export function matchesCategory(r, category) {
  if (!category || category === 'ALL') return true;
  const nameLower = (r.name || '').toLowerCase();
  const catLower = (r.category || '').toLowerCase();
  const nameCat = `${nameLower} ${catLower}`;
  const tags = (r.cuisineTags || []).map((t) => t.toLowerCase());
  const tagSet = new Set(tags);
  const primaryTag = tags[0] || '';
  const hasAny = (list, target) => list.some((k) => target.includes(k));
  const hasTag = (list) => list.some((t) => tagSet.has(t));

  if (category === 'DRINKS') {
    const explicit = [
      '手搖', '飲料', '飲品', '茶飲', '茶舖', '茶亭', '茶作', '茶聚', '茶霸', '茶魔', '茶の魔手',
      '老賴', '上宇林', '烏弄', '樺達', '水巷茶弄', '鮮自然', '日出茶太', '歇腳亭', '貢茶',
      '吃茶三千', '先喝道', '抿茶', '有飲', '七盞茶', '拾汣茶屋', '白巷子', '發發', '鮮茶', '茗茶',
      '紅茶', '綠茶', '青茶', '烏龍茶', '奶茶', '珍奶', '波霸', '果汁', '果茶', '木瓜牛奶',
      '冬瓜茶', '冬瓜露', '青草茶', '仙草茶', '檸檬茶', '檸檬汁', '涼茶', '冰沙', '綠豆沙',
      '楊枝甘露', '可不可', '50嵐', '五十嵐', '清心', '迷客夏', '麻古', '大苑子', '龜記',
      '珍煮丹', '鶴茶樓', '一沐日', '春水堂', '鮮茶道', '萬波', '五桐號', '得正', '再睡5分鐘',
      '八曜', '茶湯會', '功夫茶', 'comebuy', 'coco都可', 'mr.wish', 'teatop', '約翰紅茶', '翰林茶館',
      'bubble tea', 'boba', 'milk tea', 'juice bar', 'smoothie'
    ];
    const coffeeBrands = ['咖啡', '星巴克', '路易莎', 'cama', '85度c', 'starbucks', 'louisa'];
    const explicitTea = ['紅茶', '綠茶', '奶茶', '珍奶', '茶飲', '手搖', '果汁', 'boba', 'bubble tea'];
    if (hasAny(coffeeBrands, nameLower) && !hasAny(explicitTea, nameLower)) return false;
    if (hasAny(explicit, nameLower)) return true;

    const excl = [
      '牛排', 'steak', '烏龍麵', '拉麵', '牛肉麵', '乾麵', '陽春麵', '麵線', '麵館', '意麵',
      '炒飯', '滷肉飯', '魯肉飯', '便當', '丼飯', '咖哩', '火鍋', '涮涮鍋', '麻辣鍋', '燒肉',
      '燒烤', '炭烤', '串燒', '居酒屋', '餐酒館', '酒吧', '熱炒', '快炒', '早餐', '早午餐',
      '蛋餅', '漢堡', '披薩', '義大利麵', '壽司', '水餃', '鍋貼', '滷味', '鹽酥雞', '鹹酥雞',
      '雞排', '臭豆腐', '茶餐廳', '港式飲茶', '港點', '茶葉行', '茶行', '烘焙', '麵包', '蛋糕',
      '吐司', '豆花', '雪花冰', '剉冰', '刨冰', '冰淇淋', '飯店', '食堂', '餐館', '小館', '餐廳'
    ];
    if (hasAny(excl, nameLower)) return false;
    const nonDrinkTags = [
      'restaurant', 'steak_house', 'steak house', 'steakhouse', 'ramen_restaurant', 'ramen restaurant',
      'noodle_restaurant', 'noodle restaurant', 'chinese_restaurant', 'chinese restaurant',
      'japanese_restaurant', 'japanese restaurant', 'korean_restaurant', 'korean restaurant',
      'thai_restaurant', 'thai restaurant', 'italian_restaurant', 'italian restaurant',
      'sushi_restaurant', 'sushi restaurant', 'fast_food_restaurant', 'fast food restaurant',
      'breakfast_restaurant', 'breakfast restaurant', 'brunch_restaurant', 'brunch restaurant',
      'bar', 'pub', 'bakery', 'ice_cream_shop', 'ice cream shop', 'coffee_shop', 'coffee shop'
    ];
    if (hasTag(nonDrinkTags)) return false;
    return hasTag([
      'bubble_tea', 'bubble tea', 'bubble_tea_shop', 'bubble tea shop', 'juice_bar', 'juice bar',
      'smoothie_juice_bar', 'smoothie juice bar', 'beverage_shop', 'beverage shop', 'beverages',
      'tea_house', 'tea house', 'tea'
    ]) || hasAny(['手搖', '茶飲', '飲料', '飲品', '果汁'], catLower);
  }

  if (category === 'MEAL') {
    const isTeaDining = hasAny(['春水堂', '翰林', '喫茶趣'], nameLower);
    if (matchesCategory(r, 'DRINKS') && !isTeaDining) return false;
    const nonMealPrimary = new Set(['bakery', 'dessert_shop', 'dessert shop', 'ice_cream_shop', 'ice cream shop', 'coffee_shop', 'coffee shop', 'cafe', 'tea_house', 'tea house', 'bar', 'pub']);
    const nonMealNames = ['麵包', '烘焙', '蛋糕', '甜點', '咖啡', '星巴克', '路易莎', '豆花', '雪花冰', '剉冰', '冰淇淋', '酒吧', '手搖', '飲料'];
    const exceptions = ['餐酒館', '簡餐', '定食', '拉麵', '牛肉麵', '烏龍麵', '火鍋', '牛排', '義大利麵', '燉飯', '咖哩', '便當', '早午餐'];
    if ((nonMealPrimary.has(primaryTag) || hasAny(nonMealNames, nameLower)) && !hasAny(exceptions, nameLower)) return false;
    return hasTag([
      'restaurant', 'ramen_restaurant', 'ramen restaurant', 'chinese_restaurant', 'chinese restaurant',
      'japanese_restaurant', 'japanese restaurant', 'korean_restaurant', 'korean restaurant',
      'thai_restaurant', 'thai restaurant', 'italian_restaurant', 'italian restaurant',
      'steak_house', 'steak house', 'steakhouse', 'sushi_restaurant', 'sushi restaurant',
      'fast_food_restaurant', 'fast food restaurant', 'food_court', 'food court'
    ]) || hasAny([
      '餐廳', '餐館', '食堂', '小館', '簡餐', '定食', '拉麵', '牛肉麵', '烏龍麵', '乾麵', '陽春麵',
      '意麵', '義大利麵', '涼麵', '麵館', '麵店', '炒麵', '滷肉飯', '魯肉飯', '炒飯', '便當',
      '丼飯', '排骨飯', '雞腿飯', '燒臘', '燴飯', '咖哩', '火鍋', '涮涮鍋', '麻辣鍋', '牛排',
      '披薩', '壽司', '生魚片', '韓式', '泰式', '越式', '義式', '漢堡', '鍋貼', '水餃', '鐵板燒',
      '快炒', '熱炒', '燒肉', 'steak', 'ramen', 'noodle', 'sushi', 'hotpot', 'curry', 'bento', 'pizza', 'burger', 'pasta', 'restaurant'
    ], nameCat);
  }

  if (category === 'BREAKFAST') {
    if (hasAny(['火鍋', '燒肉', '居酒屋', '牛排', '拉麵', '鹽酥雞', '鹹酥雞', '滷味', '熱炒', '手搖', '飲料', '酒吧', '餐酒館', '雪花冰', '剉冰'], nameLower)) return false;
    return hasTag(['breakfast_restaurant', 'breakfast restaurant', 'brunch_restaurant', 'brunch restaurant', 'sandwich_shop', 'sandwich shop']) ||
      hasAny(['早餐', '早午餐', '蛋餅', '吐司', '豆漿', '燒餅', '油條', '飯糰', '美而美', '美芝城', '麥味登', '拉亞', '弘爺', '晨間廚房', '呷尚寶', 'q burger', '早安', '永和豆漿', 'brunch', 'breakfast', 'sandwich'], nameCat);
  }

  if (category === 'CAFE_DESSERT') {
    if (matchesCategory(r, 'DRINKS')) return false;
    if (hasAny(['牛排', '拉麵', '牛肉麵', '烏龍麵', '火鍋', '燒肉', '居酒屋', '熱炒', '滷肉飯', '便當', '水餃', '鍋貼', '鹽酥雞', '滷味', '茶餐廳', '港式飲茶'], nameLower)) return false;
    return hasTag(['cafe', 'coffee_shop', 'coffee shop', 'dessert_shop', 'dessert shop', 'ice_cream_shop', 'ice cream shop', 'bakery']) ||
      hasAny(['咖啡', '甜點', '甜品', '蛋糕', '烘焙', '麵包', '鬆餅', '舒芙蕾', '可麗餅', '司康', '千層', '泡芙', '豆花', '刨冰', '剉冰', '雪花冰', '冰淇淋', '霜淇淋', '冰店', '下午茶', '抹茶', '星巴克', '路易莎', 'cama', '85度c', 'cafe', 'coffee', 'dessert', 'bakery', 'gelato', 'ice cream'], nameCat);
  }

  if (category === 'SNACK_DRINK') {
    if (matchesCategory(r, 'DRINKS')) return false;
    const nonSnackPrimary = new Set(['cafe', 'coffee_shop', 'coffee shop', 'bakery', 'dessert_shop', 'dessert shop', 'ice_cream_shop', 'ice cream shop']);
    if (nonSnackPrimary.has(primaryTag) || hasAny(['牛排', '火鍋', '涮涮鍋', '麻辣鍋', '燒肉', '居酒屋', '餐酒館', '酒吧', '自助餐'], nameLower)) return false;
    return hasTag(['snack_bar', 'snack bar', 'street_food', 'street food', 'food_stand', 'food stand', 'food_truck', 'food truck', 'sandwich_shop', 'sandwich shop']) ||
      hasAny(['小吃', '滷味', '鹽酥雞', '鹹酥雞', '雞排', '麵線', '水餃', '鍋貼', '煎餃', '臭豆腐', '肉圓', '胡椒餅', '車輪餅', '紅豆餅', '章魚燒', '蔥油餅', '蔥抓餅', '潤餅', '割包', '刈包', '肉包', '小籠包', '湯包', '生煎包', '關東煮', '黑白切', '米糕', '碗粿', '蚵仔煎', '輕食', '三明治', '潛艇堡', '沙拉', '健康餐', 'subway', 'snack', 'street food', 'sandwich'], nameCat);
  }

  if (category === 'LATE_NIGHT') {
    const daytime = ['早餐', '早午餐', '咖啡', '麵包', '烘焙', '蛋糕', '手搖', '飲料', '便當'];
    const lateExc = ['永和豆漿', '豆漿', '宵夜', '消夜', '深夜', '24小時'];
    if (hasAny(daytime, nameLower) && !hasAny(lateExc, nameLower)) return false;
    return hasTag(['bar', 'pub', 'izakaya', 'night_club', 'night club', 'ramen_restaurant', 'ramen restaurant']) ||
      hasAny(['宵夜', '消夜', '深夜', '居酒屋', '串燒', '燒烤', '炭烤', '燒肉', '鹽酥雞', '鹹酥雞', '雞排', '滷味', '東山鴨頭', '熱炒', '快炒', '薑母鴨', '羊肉爐', '麻辣鍋', '火鍋', '拉麵', '永和豆漿', '豆漿', '清粥小菜', '餐酒館', '酒吧', '小酒館', '精釀', 'izakaya', 'yakitori', 'bar', 'pub', 'bistro'], nameCat);
  }
  return true;
}

// --- Scoring & Filtering ---
const PRIOR_REVIEWS = 30.0;
const PRIOR_MEAN_RATING = 4.0;

function resolvedPriceRangeNtd(r) {
  if (r.estimatedMinNtd != null && r.estimatedMaxNtd != null && r.estimatedMaxNtd >= r.estimatedMinNtd) {
    return [r.estimatedMinNtd, r.estimatedMaxNtd];
  }
  if (r.estimatedMinNtd != null) return [r.estimatedMinNtd, r.estimatedMinNtd + 150];
  if (r.estimatedMaxNtd != null) return [0, r.estimatedMaxNtd];
  if (r.priceLevel === 1) return [40, 200];
  if (r.priceLevel === 2) return [100, 450];
  if (r.priceLevel === 3) return [350, 900];
  if (r.priceLevel === 4) return [750, 1800];
  return null;
}

function isBudgetUnlimited(filter) {
  return (filter.minBudgetNtd ?? 0) <= 0 && (filter.maxBudgetNtd ?? 1500) >= 1500;
}

function computeBudgetScore(r, filter) {
  if (isBudgetUnlimited(filter)) return 85;
  const range = resolvedPriceRangeNtd(r);
  if (!range) return 60;
  const uMin = filter.minBudgetNtd ?? 0;
  const uMax = (filter.maxBudgetNtd ?? 1500) >= 1500 ? Number.MAX_SAFE_INTEGER : filter.maxBudgetNtd;
  const overlaps = range[1] >= uMin && range[0] <= uMax;
  if (overlaps) return 96;
  const gap = Math.min(Math.abs(range[1] - uMin), uMax === Number.MAX_SAFE_INTEGER ? Infinity : Math.abs(range[0] - uMax));
  if (gap <= 100) return 60;
  return 25;
}

export function scoreRestaurant(r, filter, fuzzyDelta = 0, relativeMinTravel = null) {
  const preset = SORT_PRESETS[filter.sortPreset] || SORT_PRESETS.WEIGHTED;
  const w = preset.weights;

  let timeScore;
  if (relativeMinTravel !== null) {
    const d = Math.max(0, r.travelMinutes - relativeMinTravel);
    timeScore = Math.max(45, Math.min(100, 100 - d * 4.5));
  } else {
    const ratio = r.travelMinutes / Math.max(1, filter.maxTravelMinutes);
    if (fuzzyDelta > 0) timeScore = Math.max(20, 62 - fuzzyDelta * 12);
    else timeScore = Math.max(35, Math.min(100, 100 - ratio * 42));
  }

  const hasRating = r.rating && r.rating > 0;
  let ratingScore = 0;
  if (hasRating) {
    const v = Math.max(0, r.reviewCount || 0);
    const bayes = (v / (v + PRIOR_REVIEWS)) * r.rating + (PRIOR_REVIEWS / (v + PRIOR_REVIEWS)) * PRIOR_MEAN_RATING;
    ratingScore = Math.max(0, Math.min(100, ((bayes - 3.0) / 2.0) * 100));
  }

  const popularityScore = r.reviewCount > 0
    ? Math.max(10, Math.min(100, (Math.log(r.reviewCount + 1) / Math.log(2000)) * 100))
    : 42;

  const budgetScore = computeBudgetScore(r, filter);

  const availabilityScore = r.openStatus === 'OPEN' ? 100
    : r.openStatus === 'CLOSING_SOON' ? ((r.minutesUntilClose ?? 20) <= 15 ? 55 : 72)
    : r.openStatus === 'OPENING_SOON' ? 78
    : r.openStatus === 'CLOSED' ? 10
    : 60;

  let total;
  if (hasRating) {
    total = timeScore * w.time + ratingScore * w.rating + popularityScore * w.popularity + budgetScore * w.budget + availabilityScore * w.availability;
  } else {
    const rem = Math.max(0.001, w.time + w.popularity + w.budget + w.availability);
    total = timeScore * (w.time / rem) + popularityScore * (w.popularity / rem) + budgetScore * (w.budget / rem) + availabilityScore * (w.availability / rem);
  }

  return {
    totalScore: Math.max(0, Math.min(100, Math.round(total))),
    timeScore: Math.round(timeScore),
    ratingScore: Math.round(ratingScore),
    popularityScore: Math.round(popularityScore),
    budgetScore: Math.round(budgetScore),
    availabilityScore: Math.round(availabilityScore)
  };
}

export function filterAndRank(raw, filter, skippedIds = new Set(), ignoreTravelLimit = false) {
  const q = (filter.query || '').trim().toLowerCase();
  const eligible = [];
  for (const r of raw) {
    if (skippedIds.has(r.id)) continue;

    let fuzzyDelta = 0;
    if (!ignoreTravelLimit) {
      const buf = filter.fuzzyEnabled ? Math.max(0, filter.fuzzyBufferMinutes || 2) : 0;
      const effMax = filter.maxTravelMinutes + buf;
      if (r.travelMinutes > effMax) continue;
      const m = TRAVEL_MODES[filter.travelMode] || TRAVEL_MODES.WALKING;
      const maxRoad = Math.max(350, Math.round(Math.max(1, effMax - m.overhead) * m.metersPerMin * 1.18));
      if (r.distanceMeters > maxRoad) continue;
      fuzzyDelta = Math.max(0, r.travelMinutes - filter.maxTravelMinutes);
    }

    if (filter.onlyOpen) {
      const ok = r.openStatus === 'OPEN' || r.openStatus === 'CLOSING_SOON' ||
        r.openStatus === 'UNKNOWN' ||
        (r.openStatus === 'OPENING_SOON' && filter.fuzzyEnabled && (r.minutesUntilOpen ?? 99) <= 15);
      if (!ok) continue;
    }

    if (!isBudgetUnlimited(filter)) {
      const range = resolvedPriceRangeNtd(r);
      if (!range) {
        if (!filter.fuzzyEnabled) continue;
      } else {
        const tol = filter.fuzzyEnabled ? 120 : 20;
        const uMin = filter.minBudgetNtd ?? 0;
        const uMax = (filter.maxBudgetNtd ?? 1500) >= 1500 ? Number.MAX_SAFE_INTEGER : filter.maxBudgetNtd;
        const lowerOk = range[1] >= uMin - tol;
        const upperOk = uMax === Number.MAX_SAFE_INTEGER || range[0] <= uMax + tol;
        if (!lowerOk || !upperOk) continue;
      }
    }

    if (!q && !matchesCategory(r, filter.placeCategory)) continue;

    if (q) {
      const hay = `${r.name} ${r.category} ${(r.cuisineTags || []).join(' ')} ${r.shortAddress || ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    eligible.push({ place: r, fuzzyDelta });
  }

  const minTravel = ignoreTravelLimit && eligible.length
    ? Math.min(...eligible.map((e) => e.place.travelMinutes))
    : null;

  return eligible
    .map(({ place, fuzzyDelta }) => ({
      ...place,
      fuzzyMinuteDelta: fuzzyDelta,
      scoreBreakdown: scoreRestaurant(place, filter, fuzzyDelta, minTravel)
    }))
    .sort((a, b) =>
      b.scoreBreakdown.totalScore - a.scoreBreakdown.totalScore ||
      a.travelMinutes - b.travelMinutes ||
      (b.rating || 0) - (a.rating || 0)
    );
}

export function pickRandom(candidates, weighted = true, excludeIds = new Set()) {
  const pool = candidates.filter((c) => !excludeIds.has(c.id));
  if (!pool.length) return null;
  if (pool.length === 1 || !weighted) return pool[Math.floor(Math.random() * pool.length)];
  const weights = pool.map((c) => Math.max(10, c.scoreBreakdown?.totalScore || 50) ** 1.4);
  const sum = weights.reduce((a, b) => a + b, 0);
  let target = Math.random() * sum;
  for (let i = 0; i < pool.length; i++) {
    target -= weights[i];
    if (target <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

// --- Multi-signal Cross-Source Deduplicator ---
const GENERIC_FOOD_WORDS = new Set([
  '拉麵', '牛肉麵', '麵店', '麵線', '小吃', '咖啡', '咖啡廳', '茶飲', '飲料', '手搖',
  '早餐', '早午餐', '便當', '火鍋', '牛排', '燒烤', '滷味', '壽司', '麵包', '甜點',
  '冰品', '水餃', '豆漿', '飯糰', '餐廳', '美食', '酒館', '酒吧', '茶館', '炸雞',
  '漢堡', '披薩', '餐酒館', 'cafe', 'coffee', 'tea', 'bar', 'ramen', 'sushi', 'bakery', 'bistro', 'food', 'restaurant'
]);
const BRACKET_RE = /\([^)]*\)|\[[^\]]*\]|【[^】]*】|「[^」]*」|『[^』]*』/g;
const BRANCH_SUFFIXES = ['旗艦店', '創始店', '專賣店', '直營店', '加盟店', '概念店', '形象店', '門市', '分店', '總店', '本店', '專櫃', '店', '站'];
const BRANCH_NOISE_RE = /門市|分店|旗艦店|直營店|加盟店|概念店|形象店|專櫃|店|台北|新北|台中|台南|高雄|台灣|[\s\-–—·•|/_,.;:()\[\]【】「」『』]/g;

function normalizePhone(raw) {
  if (!raw) return null;
  let d = String(raw).replace(/\D/g, '');
  if (d.startsWith('886')) d = '0' + d.slice(3).replace(/^0+/, '');
  if (d.length < 8 || d.startsWith('0800') || d.startsWith('0809')) return null;
  return d;
}

function fingerprint(r) {
  let s = (r.name || '').normalize('NFKC').toLowerCase().trim()
    .replaceAll('臺', '台').replaceAll('魯', '滷').replaceAll('鹹', '鹽')
    .replaceAll('麺', '麵').replaceAll('麪', '麵').replaceAll('舘', '館')
    .replaceAll('五十嵐', '50嵐').replaceAll('85°c', '85度c');
  let rawBranch = null;
  const stripped = s.replace(BRACKET_RE, (m) => {
    rawBranch = m.slice(1, -1);
    return ' ';
  }).trim();
  if (stripped) s = stripped;
  const tokens = s.split(/[\s\-–—·•|/_]+/).filter(Boolean);
  if (tokens.length >= 2) {
    const last = tokens[tokens.length - 1];
    if (BRANCH_SUFFIXES.some((sf) => last.endsWith(sf))) {
      const prefix = tokens.slice(0, -1).join(' ');
      if (prefix.length >= 2) {
        if (!rawBranch) rawBranch = last;
        s = prefix;
      }
    }
  }
  const branchTag = rawBranch ? (rawBranch.toLowerCase().replace(BRANCH_NOISE_RE, '') || null) : null;
  const compact = s.replace(/[^a-z0-9\u4e00-\u9fff\u3040-\u30ff]/g, '');
  const cjk = compact.replace(/[^\u4e00-\u9fff]/g, '');
  return {
    brandId: matchChainBrand(r.name)?.id || null,
    phone: normalizePhone(r.phone),
    compact,
    cjk,
    branchTag: branchTag && !['總', '本', '創始'].includes(branchTag) ? branchTag : null
  };
}

function bigramDice(a, b) {
  if (a.length < 2 || b.length < 2) return 0;
  if (a === b) return 1;
  const map = new Map();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    map.set(bg, (map.get(bg) || 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const c = map.get(bg);
    if (c > 0) { overlap++; map.set(bg, c - 1); }
  }
  return (2 * overlap) / (a.length - 1 + b.length - 1);
}

function isSamePlace(a, fpA, b, fpB) {
  if (a.id === b.id) return true;
  const dist = haversineMeters(a.lat, a.lng, b.lat, b.lng);
  if (dist > 180) return false;
  if (fpA.brandId && fpB.brandId && fpA.brandId !== fpB.brandId) return false;
  if (fpA.branchTag && fpB.branchTag && fpA.branchTag !== fpB.branchTag &&
    !fpA.branchTag.includes(fpB.branchTag) && !fpB.branchTag.includes(fpA.branchTag) && dist >= 15) return false;
  if (fpA.brandId && fpA.brandId === fpB.brandId && dist <= 100) return true;
  if (fpA.phone && fpA.phone === fpB.phone && dist <= 150) return true;
  if (fpA.compact.length >= 2 && fpA.compact === fpB.compact && dist <= 150) return true;
  if (fpA.cjk.length >= 2 && fpA.cjk === fpB.cjk && dist <= 110) return true;
  if (dist <= 95 && fpA.compact.length >= 2 && fpB.compact.length >= 2) {
    const [shorter, longer] = fpA.compact.length <= fpB.compact.length ? [fpA.compact, fpB.compact] : [fpB.compact, fpA.compact];
    if (!GENERIC_FOOD_WORDS.has(shorter) && longer.includes(shorter)) return true;
  }
  const dice = Math.max(bigramDice(fpA.compact, fpB.compact), (fpA.cjk.length >= 3 && fpB.cjk.length >= 3) ? bigramDice(fpA.cjk, fpB.cjk) : 0);
  if (dist <= 90 && dice >= 0.60) return true;
  if (dist <= 40 && dice >= 0.45) return true;
  return false;
}

const SOURCE_PRI = { GOOGLE_PLACES: 4, OSM: 3, OVERTURE: 2, DEMO: 1 };

export function mergeDeduplicated(...lists) {
  const flat = lists.flat().map((r, i) => ({ r, i, pri: SOURCE_PRI[r.source] || 1 }));
  flat.sort((a, b) => b.pri - a.pri || (b.r.rating ? 1 : 0) - (a.r.rating ? 1 : 0) || a.i - b.i);
  const kept = [];
  for (const { r } of flat) {
    const fp = fingerprint(r);
    let dup = false;
    for (const entry of kept) {
      if (isSamePlace(entry.r, entry.fp, r, fp)) {
        if (!entry.r.phone && r.phone) entry.r = { ...entry.r, phone: r.phone };
        if (!entry.r.websiteUrl && r.websiteUrl) entry.r = { ...entry.r, websiteUrl: r.websiteUrl };
        if (!entry.r.address && r.address) entry.r = { ...entry.r, address: r.address };
        dup = true;
        break;
      }
    }
    if (!dup) kept.push({ r, fp });
  }
  return kept.map((e) => e.r);
}
