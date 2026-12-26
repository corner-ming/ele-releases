import {
  ACCENT_COLORS,
  DISTRICT_SEARCH_RADIUS_METERS,
  PLACE_CATEGORIES,
  PRESET_AREAS,
  SEAL_PATH_D,
  SORT_PRESETS,
  STRINGS,
  TRAVEL_MODES,
  smartDefaultCategory
} from './constants.js';
import {
  applyEstimates,
  estimateTravel,
  filterAndRank,
  formatDistance,
  loadChainBrands,
  matchChainBrand,
  mergeDeduplicated,
  nearestPresetAreas,
  pickRandom,
  refineWithOsrm,
  searchRadiusMeters
} from './engine.js';
import { generateShareCardBlob } from './shareCard.js';
import {
  buildMapsNavigationUrl,
  buildMapsViewUrl,
  fetchGooglePlacesByok,
  fetchOsmNearby,
  fetchOvertureNearby,
  getOvertureMeta,
  searchPlacesFree
} from './sources.js';

// --- Ephemeral Session State (NO Pocket List / NO persistent history / NO persistent blocklist) ---
const state = {
  tab: 'explore', // 'explore' | 'settings'
  lang: 'zh',
  theme: 'system', // 'system' | 'light' | 'dark'
  oled: false,
  accent: '#E0532C',
  layout: 'list', // 'list' | 'grid'
  location: { ...PRESET_AREAS[0], label: PRESET_AREAS[0].zh, isGps: false },
  actualGpsLocation: null,
  isLocating: false,
  filter: {
    query: '',
    travelMode: 'WALKING',
    maxTravelMinutes: 12,
    fuzzyEnabled: true,
    fuzzyBufferMinutes: 2,
    placeCategory: smartDefaultCategory(),
    onlyOpen: true,
    sortPreset: 'WEIGHTED'
  },
  rawCandidates: [],
  ranked: [],
  skippedSessionIds: new Set(),
  isLoading: false,
  activeSource: 'OVERTURE',
  overtureMeta: null,
  byokApiKey: '', // memory-only, cleared when tab closes
  modal: null, // null | 'location' | 'filter' | 'detail' | 'randomizer' | 'peek'
  selectedPlace: null,
  detailMode: 'WALKING',
  rand: {
    weighted: true,
    spinning: false,
    shown: null,
    winner: null,
    skippedIds: new Set()
  },
  placeSuggestions: [],
  isSearchingPlaces: false,
  toast: null
};

const ICON = {
  explore: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  dice: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8.5" cy="8.5" r="1.2" fill="currentColor"/><circle cx="15.5" cy="8.5" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="8.5" cy="15.5" r="1.2" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.2" fill="currentColor"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>',
  gps: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><line x1="12" y1="2" x2="12" y2="5"/><line x1="12" y1="19" x2="12" y2="22"/><line x1="2" y1="12" x2="5" y2="12"/><line x1="19" y1="12" x2="22" y2="12"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
  tune: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>',
  grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/></svg>',
  more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>',
  nav: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg>',
  share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>',
  eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
  walk: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="13" cy="4" r="2"/><path d="M13 8l-2 5 4 3v5M9 13l-2 8M11 11l-4 1"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
  phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.81.36 1.6.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c1.21.34 2 .58 2.81.7A2 2 0 0 1 22 16.92z"/></svg>',
  globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>'
};

const T = () => STRINGS[state.lang];
const isEn = () => state.lang === 'en';
const isDistrictMode = () => !state.location.isGps;
const travelOrigin = () => state.actualGpsLocation || state.location;

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sealSvg(cls = 'seal-icon') {
  return `<svg class="${cls}" viewBox="16 16 76 76" aria-hidden="true">
    <path fill="var(--accent)" d="M37,28 L71,28 C75.97,28 80,32.03 80,37 L80,71 C80,75.97 75.97,80 71,80 L37,80 C32.03,80 28,75.97 28,71 L28,37 C28,32.03 32.03,28 37,28 Z"/>
    <path fill="#FFFDF8" d="${SEAL_PATH_D}"/>
  </svg>`;
}

function applyTheme() {
  const sysDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const effectiveDark = state.theme === 'dark' || (state.theme === 'system' && sysDark);
  document.documentElement.dataset.theme = effectiveDark ? 'dark' : 'light';
  document.documentElement.dataset.oled = effectiveDark && state.oled ? 'true' : 'false';
  document.documentElement.style.setProperty('--accent', state.accent);
  document.documentElement.style.setProperty('--accent-soft', hexToRgba(state.accent, effectiveDark ? 0.18 : 0.11));
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', state.accent);
}

function isEffectiveDark() {
  return document.documentElement.dataset.theme === 'dark';
}

function hexToRgba(hex, alpha) {
  const c = hex.replace('#', '');
  const r = parseInt(c.slice(0, 2), 16);
  const g = parseInt(c.slice(2, 4), 16);
  const b = parseInt(c.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

let toastTimer = null;
function showToast(text, undoLabel = null, onUndo = null) {
  clearTimeout(toastTimer);
  state.toast = { text, undoLabel, onUndo };
  renderToast();
  toastTimer = setTimeout(() => {
    state.toast = null;
    renderToast();
  }, undoLabel ? 4200 : 2600);
}

function renderToast() {
  const root = document.getElementById('toastRoot');
  if (!state.toast) { root.innerHTML = ''; return; }
  root.innerHTML = `<div class="toast">
    <span>${esc(state.toast.text)}</span>
    ${state.toast.undoLabel ? `<button type="button" data-action="toast-undo">${esc(state.toast.undoLabel)}</button>` : ''}
  </div>`;
  const btn = root.querySelector('[data-action="toast-undo"]');
  if (btn && state.toast.onUndo) {
    btn.addEventListener('click', () => {
      const fn = state.toast.onUndo;
      state.toast = null;
      renderToast();
      fn();
    });
  }
}

function rerank() {
  state.ranked = filterAndRank(
    state.rawCandidates,
    state.filter,
    state.skippedSessionIds,
    isDistrictMode()
  );
}

let fetchSeq = 0;
async function loadRestaurants() {
  const seq = ++fetchSeq;
  state.isLoading = true;
  renderApp();

  const origin = state.location;
  const distMode = isDistrictMode();
  const radius = searchRadiusMeters(
    state.filter.travelMode,
    state.filter.maxTravelMinutes,
    state.filter.fuzzyBufferMinutes,
    distMode
  );

  const [ovList, osmList, gpList] = await Promise.all([
    fetchOvertureNearby(origin, radius, 140),
    fetchOsmNearby(origin, radius),
    state.byokApiKey
      ? fetchGooglePlacesByok(state.byokApiKey, origin, radius, state.filter.placeCategory, state.filter.onlyOpen, isEn()).catch(() => [])
      : Promise.resolve([])
  ]);
  if (seq !== fetchSeq) return;

  const merged = mergeDeduplicated(gpList, osmList, ovList);
  const withEst = applyEstimates(travelOrigin(), merged, state.filter.travelMode);
  state.rawCandidates = withEst;
  state.activeSource = gpList.length ? 'GOOGLE_PLACES' : (ovList.length ? 'OVERTURE' : (osmList.length ? 'OSM' : 'EMPTY'));
  state.isLoading = false;
  rerank();
  renderApp();

  if (TRAVEL_MODES[state.filter.travelMode]?.osrm && withEst.length) {
    const refined = await refineWithOsrm(travelOrigin(), withEst, state.filter.travelMode);
    if (seq !== fetchSeq) return;
    state.rawCandidates = refined;
    rerank();
    renderApp();
  }
}

function requestGps(silent = false) {
  if (!navigator.geolocation) {
    if (!silent) showToast(isEn() ? 'Geolocation unavailable' : '此裝置不支援 GPS 定位');
    return;
  }
  if (!silent) { state.isLocating = true; renderApp(); renderModal(); }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const gps = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        label: isEn() ? 'Current GPS' : '目前位置',
        isGps: true
      };
      state.actualGpsLocation = gps;
      state.isLocating = false;
      if (!silent) {
        state.location = gps;
        state.modal = null;
        loadRestaurants();
        renderModal();
      } else if (isDistrictMode() && state.rawCandidates.length) {
        state.rawCandidates = applyEstimates(gps, state.rawCandidates, state.filter.travelMode);
        rerank();
        renderApp();
      }
    },
    () => {
      state.isLocating = false;
      if (!silent) {
        showToast(isEn() ? 'GPS denied. Pick an area instead.' : '無法取得定位權限，請改選熱門商圈');
        renderApp();
        renderModal();
      }
    },
    { enableHighAccuracy: true, timeout: 7000, maximumAge: 60000 }
  );
}

function statusMeta(r) {
  const s = T();
  if (r.openStatus === 'OPEN') return { cls: 'status-open', text: s.openOpen };
  if (r.openStatus === 'OPENING_SOON') return { cls: 'status-soon', text: s.openSoon(r.minutesUntilOpen || 10) };
  if (r.openStatus === 'CLOSING_SOON') return { cls: 'status-closed', text: s.openClosing(r.minutesUntilClose || 15) };
  if (r.openStatus === 'CLOSED') return { cls: 'status-closed', text: s.openClosed };
  return { cls: 'status-unknown', text: s.openUnknown };
}

function renderVisualHtml(place, isCompact = true) {
  const brand = matchChainBrand(place.name);
  if (brand) {
    if (brand.logoUrl) {
      return `<div class="brand-tile" style="background:#FFFFFF">
        <img src="${esc(brand.logoUrl)}" alt="${esc(place.name)}" loading="lazy" onerror="this.outerHTML='<span class=\\'monogram\\' style=\\'color:${brand.bg};font-size:${isCompact ? 17 : 34}px\\'>${esc(brand.monogram)}</span>'" />
      </div>`;
    }
    const fSize = brand.monogram.length <= 2 ? (isCompact ? 26 : 52) : (brand.monogram.length <= 4 ? (isCompact ? 18 : 36) : (isCompact ? 13 : 26));
    return `<div class="brand-tile" style="background:${brand.bg};color:${brand.fg}">
      <span class="monogram" style="font-size:${fSize}px">${esc(brand.monogram)}</span>
    </div>`;
  }
  return `<img class="cover-photo" src="${esc(place.fallbackPhotoUrl)}" alt="${esc(place.name)}" loading="lazy" />`;
}

function renderApp() {
  const app = document.getElementById('app');
  const s = T();
  const mode = TRAVEL_MODES[state.filter.travelMode] || TRAVEL_MODES.WALKING;
  const cat = PLACE_CATEGORIES[state.filter.placeCategory] || PLACE_CATEGORIES.ALL;

  app.innerHTML = `
    <aside class="left-rail">
      <a class="brand-row" href="../" title="${esc(s.backToSite)}">
        ${sealSvg('seal-icon')}
        <div>
          <div class="brand-name">${esc(s.appName)}</div>
          <div class="brand-sub">${esc(s.appSub)}</div>
        </div>
      </a>

      <nav class="rail-nav">
        <button type="button" class="nav-item ${state.tab === 'explore' ? 'active' : ''}" data-nav="explore">
          ${ICON.explore}<span>${esc(s.tabExplore)}</span>
          <span class="nav-badge tabular">${state.ranked.length}</span>
        </button>
        <button type="button" class="nav-item ${state.tab === 'settings' ? 'active' : ''}" data-nav="settings">
          ${ICON.settings}<span>${esc(s.tabSettings)}</span>
        </button>
      </nav>

      <button type="button" class="draw-cta-rail" data-action="open-randomizer">
        ${ICON.dice}<span>${esc(s.drawBtn)}</span>
      </button>

      <div class="rail-quick-filters">
        <div class="rail-section-label">${esc(s.chooseLoc)}</div>
        <button type="button" class="rail-loc-btn" data-action="open-location">
          ${ICON.pin}<span>${esc(state.location.label)}</span>
        </button>
        <div class="rail-section-label" style="margin-top:4px">${esc(s.travelMode)}</div>
        <div style="display:flex;flex-wrap:wrap;gap:5px">
          ${Object.values(TRAVEL_MODES).map((m) => `
            <button type="button" class="chip ${state.filter.travelMode === m.id ? 'active' : ''}" data-mode="${m.id}">${esc(isEn() ? m.en : m.zh)}</button>
          `).join('')}
        </div>
      </div>

      <div class="rail-footer">
        <a href="../">${ICON.download} ${esc(s.backToSite)} / APK</a>
        <a href="../privacy.html">${isEn() ? 'Privacy Policy' : '隱私權政策'}</a>
      </div>
    </aside>

    <main class="main-content" id="mainScroll">
      ${state.tab === 'explore' ? renderExploreHtml(s, mode, cat) : renderSettingsHtml(s)}
    </main>

    <div class="mobile-bottom-bar" role="navigation">
      <button type="button" class="mobile-tab-btn ${state.tab === 'explore' ? 'active' : ''}" data-nav="explore">
        ${ICON.explore}<span>${esc(s.tabExplore)}</span>
      </button>
      <button type="button" class="mobile-tab-btn ${state.tab === 'settings' ? 'active' : ''}" data-nav="settings">
        ${ICON.settings}<span>${esc(s.tabSettings)}</span>
      </button>
      <button type="button" class="mobile-draw-btn" data-action="open-randomizer">
        ${ICON.dice}<span>${esc(s.drawShort)}</span>
      </button>
    </div>
  `;

  bindAppEvents();
}

function renderExploreHtml(s, mode, cat) {
  const modeLbl = isEn() ? mode.en : mode.zh;
  const catLbl = isEn() ? cat.en : cat.zh;
  const summaryText = isDistrictMode()
    ? `${state.ranked.length} ${isEn() ? 'places' : '間'} · ${state.filter.placeCategory !== 'ALL' ? catLbl + ' · ' : ''}${s.districtBadge}`
    : `${state.ranked.length} ${isEn() ? 'places' : '間'} · ${state.filter.placeCategory !== 'ALL' ? catLbl + ' · ' : ''}${modeLbl} ${state.filter.maxTravelMinutes}${isEn() ? 'm' : ' 分'}`;

  const sourceText = state.activeSource === 'GOOGLE_PLACES'
    ? 'Google BYOK + Overture'
    : (state.activeSource === 'OVERTURE' ? 'Overture 280k + OSM' : (state.activeSource === 'OSM' ? 'OpenStreetMap' : 'Overture'));

  let bodyHtml = '';
  if (state.isLoading) {
    bodyHtml = `<div class="venue-container list">${'<div class="skeleton-card"></div>'.repeat(6)}</div>`;
  } else if (!state.ranked.length) {
    bodyHtml = `<div class="empty-state">
      <h3>${esc(s.emptyTitle)}</h3>
      <p>${esc(s.emptyHint)}</p>
      <button type="button" class="btn-primary" data-action="relax-filters">${esc(s.relaxBtn)}</button>
    </div>`;
  } else {
    bodyHtml = `<div class="venue-container ${state.layout}">
      ${state.ranked.map((r) => renderVenueCard(r, s)).join('')}
    </div>`;
  }

  return `
    <div class="explore-header">
      <div class="header-top-row">
        <a class="mobile-brand" href="../" title="${esc(s.backToSite)}">${sealSvg('seal-icon')}</a>
        <button type="button" class="loc-chip" data-action="open-location">
          ${ICON.pin}<span>${esc(state.isLocating ? s.locating : state.location.label)}</span>
        </button>
        <div class="search-wrap">
          ${ICON.search}
          <input id="searchInput" type="search" value="${esc(state.filter.query)}" placeholder="${esc(s.searchPh)}" autocomplete="off" />
        </div>
        <button type="button" class="icon-btn" data-action="toggle-layout" title="${state.layout === 'list' ? 'Grid' : 'List'}">
          ${state.layout === 'list' ? ICON.grid : ICON.list}
        </button>
        <button type="button" class="icon-btn ${state.filter.placeCategory !== 'ALL' ? 'accent-dot' : ''}" data-action="open-filter" title="${esc(s.filtersTitle)}">
          ${ICON.tune}
        </button>
      </div>

      <div class="chips-strip">
        ${Object.values(PLACE_CATEGORIES).map((c) => `
          <button type="button" class="chip ${state.filter.placeCategory === c.id ? 'active' : ''}" data-cat="${c.id}">${esc(isEn() ? c.en : c.zh)}</button>
        `).join('')}
      </div>
    </div>

    <div class="meta-row">
      <button type="button" style="display:inline-flex;align-items:center;gap:6px;font-weight:600;color:var(--text-2)" data-action="open-filter">
        <span class="tabular">${esc(summaryText)}</span>
      </button>
      <div style="display:inline-flex;align-items:center;gap:8px">
        <span class="source-pill"><span class="dot"></span>${esc(sourceText)}</span>
      </div>
    </div>

    ${isDistrictMode() ? `
      <div class="info-banner">
        <span>${esc(s.districtNotice(state.location.label))}</span>
        <button type="button" class="text-link-btn" data-action="use-gps">${esc(s.useGps)}</button>
      </div>
    ` : ''}

    ${bodyHtml}
  `;
}

function renderVenueCard(r, s) {
  const isGrid = state.layout === 'grid';
  const st = statusMeta(r);
  return `<article class="venue-card ${isGrid ? 'is-grid' : 'is-list'}" data-open-detail="${esc(r.id)}">
    <div class="card-media">
      ${renderVisualHtml(r, true)}
      <span class="score-badge">${r.scoreBreakdown?.totalScore ?? 0}</span>
    </div>
    <div class="card-body">
      <div>
        <div class="card-title-row">
          <h3 class="card-title">${esc(r.name)}</h3>
          <div class="card-actions-inline">
            <button type="button" class="mini-icon-btn" data-open-peek="${esc(r.id)}" aria-label="More">${ICON.more}</button>
          </div>
        </div>
        <div class="card-meta-line">
          ${r.rating ? `<span style="color:var(--gold);display:inline-flex;align-items:center;gap:2px">${ICON.star.replace('<svg ', '<svg width="12" height="12" ')}<b>${r.rating.toFixed(1)}</b></span><span>·</span>` : ''}
          <span>${esc(r.category)}</span>
          ${r.fuzzyMinuteDelta > 0 ? `<span class="fuzzy-tag">+${r.fuzzyMinuteDelta}${isEn() ? 'm' : '分'}</span>` : ''}
        </div>
      </div>
      <div class="card-bottom-row">
        <span class="travel-text">${ICON.walk} ${s.minShort(r.travelMinutes)} · ${formatDistance(r.distanceMeters)}</span>
        <span class="status-tag ${st.cls}">${esc(st.text)}</span>
      </div>
    </div>
  </article>`;
}

function renderSettingsHtml(s) {
  const meta = state.overtureMeta;
  const ovText = meta
    ? `${meta.release} · ${Number(meta.rowCount).toLocaleString()} ${isEn() ? 'places' : '筆'}`
    : (isEn() ? 'Connected (GitHub Pages tiles)' : '已連線（GitHub Pages 分塊圖資）');

  return `
    <div class="page-header">
      <h1 class="page-title">${esc(s.tabSettings)}</h1>
    </div>

    <div class="settings-group">
      <div class="settings-group-title">${esc(s.settingsAppearance)}</div>
      <div class="settings-row">
        <div>${esc(s.themeLabel)}</div>
        <div style="display:flex;gap:5px">
          ${['system', 'light', 'dark'].map((t) => `
            <button type="button" class="chip ${state.theme === t ? 'active' : ''}" data-set-theme="${t}">
              ${esc(t === 'system' ? s.themeSystem : (t === 'light' ? s.themeLight : s.themeDark))}
            </button>
          `).join('')}
        </div>
      </div>
      <div class="settings-row">
        <div>${esc(s.oledLabel)}</div>
        <button type="button" class="toggle-switch ${state.oled ? 'on' : ''}" data-action="toggle-oled" aria-label="OLED"></button>
      </div>
      <div class="settings-row">
        <div>${esc(s.accentLabel)}</div>
        <div class="accent-swatches">
          ${ACCENT_COLORS.map((c) => `
            <button type="button" class="swatch-dot ${state.accent === c.hex ? 'active' : ''}" style="background:${c.hex}" data-set-accent="${c.hex}" title="${esc(isEn() ? c.en : c.zh)}"></button>
          `).join('')}
        </div>
      </div>
      <div class="settings-row">
        <div>${esc(s.langLabel)}</div>
        <div style="display:flex;gap:5px">
          <button type="button" class="chip ${state.lang === 'zh' ? 'active' : ''}" data-set-lang="zh">繁體中文</button>
          <button type="button" class="chip ${state.lang === 'en' ? 'active' : ''}" data-set-lang="en">English</button>
        </div>
      </div>
    </div>

    <div class="settings-group">
      <div class="settings-group-title">${esc(s.settingsData)}</div>
      <div class="settings-row">
        <div>
          <div>${esc(s.overtureLabel)}</div>
          <div class="settings-row-sub">${esc(ovText)}</div>
        </div>
      </div>
      <div class="settings-row" style="flex-direction:column;align-items:stretch;gap:8px">
        <div>
          <div>${esc(s.byokTitle)}</div>
          <div class="settings-row-sub">${esc(s.byokHint)}</div>
        </div>
        <div style="display:flex;gap:8px">
          <input id="byokInput" class="text-input" type="password" value="${esc(state.byokApiKey)}" placeholder="AIza..." autocomplete="off" />
          <button type="button" class="btn-secondary" data-action="save-byok">${esc(s.byokSave)}</button>
          ${state.byokApiKey ? `<button type="button" class="btn-secondary" data-action="clear-byok">${esc(s.byokClear)}</button>` : ''}
        </div>
      </div>
    </div>

    <div class="settings-group" style="padding:18px 20px">
      <div style="display:flex;align-items:center;gap:12px;margin-bottom:10px">
        ${sealSvg('seal-icon')}
        <div>
          <div style="font-size:15.5px;font-weight:800">${esc(s.androidTitle)}</div>
          <div style="font-size:12.5px;color:var(--text-2);margin-top:3px;line-height:1.55">${esc(s.androidDesc)}</div>
        </div>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px">
        <a class="btn-primary" href="../#download">${ICON.download}<span>${esc(s.androidCta)}</span></a>
        <a class="btn-secondary" href="../">${esc(s.backToSite)}</a>
      </div>
    </div>
  `;
}

function bindAppEvents() {
  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.nav;
      if (state.tab === target) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        state.tab = target;
        renderApp();
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
    });
  });

  const searchInput = document.getElementById('searchInput');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      const pos = e.target.selectionStart;
      state.filter.query = e.target.value;
      rerank();
      renderApp();
      const restored = document.getElementById('searchInput');
      if (restored) { restored.focus(); restored.setSelectionRange(pos, pos); }
    });
  }

  document.querySelectorAll('[data-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filter.placeCategory = btn.dataset.cat;
      rerank();
      if (state.byokApiKey) loadRestaurants();
      else renderApp();
    });
  });

  document.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.mode;
      if (state.filter.travelMode === next) return;
      state.filter.travelMode = next;
      state.rawCandidates = applyEstimates(travelOrigin(), state.rawCandidates, next);
      rerank();
      if (!isDistrictMode()) loadRestaurants();
      else renderApp();
    });
  });

  document.querySelector('[data-action="open-location"]')?.addEventListener('click', () => {
    state.modal = 'location';
    state.placeSuggestions = [];
    renderModal();
  });
  document.querySelectorAll('[data-action="open-location"]').forEach((el) => {
    el.onclick = () => { state.modal = 'location'; state.placeSuggestions = []; renderModal(); };
  });
  document.querySelectorAll('[data-action="open-filter"]').forEach((el) => {
    el.onclick = () => { state.modal = 'filter'; renderModal(); };
  });
  document.querySelector('[data-action="toggle-layout"]')?.addEventListener('click', () => {
    state.layout = state.layout === 'list' ? 'grid' : 'list';
    renderApp();
  });
  document.querySelector('[data-action="use-gps"]')?.addEventListener('click', () => requestGps(false));
  document.querySelector('[data-action="relax-filters"]')?.addEventListener('click', () => {
    state.filter.query = '';
    state.filter.placeCategory = 'ALL';
    state.filter.onlyOpen = false;
    state.filter.maxTravelMinutes = Math.min(45, state.filter.maxTravelMinutes + 10);
    loadRestaurants();
  });

  document.querySelectorAll('[data-action="open-randomizer"]').forEach((el) => {
    el.onclick = () => openRandomizer();
  });

  document.querySelectorAll('[data-open-peek]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const place = state.ranked.find((x) => x.id === btn.dataset.openPeek);
      if (place) { state.selectedPlace = place; state.modal = 'peek'; renderModal(); }
    });
  });

  document.querySelectorAll('[data-open-detail]').forEach((card) => {
    card.addEventListener('click', () => {
      const place = state.ranked.find((x) => x.id === card.dataset.openDetail);
      if (place) {
        state.selectedPlace = place;
        state.detailMode = state.filter.travelMode;
        state.modal = 'detail';
        renderModal();
      }
    });
  });

  // Settings
  document.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.addEventListener('click', () => { state.theme = btn.dataset.setTheme; applyTheme(); renderApp(); });
  });
  document.querySelector('[data-action="toggle-oled"]')?.addEventListener('click', () => {
    state.oled = !state.oled;
    applyTheme();
    renderApp();
  });
  document.querySelectorAll('[data-set-accent]').forEach((btn) => {
    btn.addEventListener('click', () => { state.accent = btn.dataset.setAccent; applyTheme(); renderApp(); });
  });
  document.querySelectorAll('[data-set-lang]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.lang = btn.dataset.setLang;
      renderApp();
    });
  });
  document.querySelector('[data-action="save-byok"]')?.addEventListener('click', () => {
    const val = document.getElementById('byokInput')?.value?.trim() || '';
    state.byokApiKey = val;
    showToast(isEn() ? 'Session API key applied' : '已套用本次瀏覽 API Key');
    loadRestaurants();
  });
  document.querySelector('[data-action="clear-byok"]')?.addEventListener('click', () => {
    state.byokApiKey = '';
    showToast(isEn() ? 'Key cleared' : '已清除 Key');
    loadRestaurants();
  });
}

function skipPlaceForSession(place) {
  state.skippedSessionIds.add(place.id);
  rerank();
  if (state.modal === 'detail' || state.modal === 'peek') state.modal = null;
  renderApp();
  renderModal();
  showToast(T().skippedToast(place.name), T().undo, () => {
    state.skippedSessionIds.delete(place.id);
    rerank();
    renderApp();
  });
}

async function sharePlace(place, modeId) {
  const blob = await generateShareCardBlob(place, modeId, state.accent, isEffectiveDark(), isEn());
  const mode = TRAVEL_MODES[modeId] || TRAVEL_MODES.WALKING;
  const text = `${isEn() ? 'Ele Pick' : '《餓了》推薦'}：${place.name} · ${isEn() ? mode.en : mode.zh} ${place.travelMinutes}${isEn() ? 'm' : '分'} · ${buildMapsViewUrl(place)}`;
  if (blob && navigator.canShare) {
    const file = new File([blob], 'ele-pick.png', { type: 'image/png' });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: place.name, text });
        return;
      } catch { /* user cancelled or fallback */ }
    }
  }
  if (blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ele-pick.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  try { await navigator.clipboard.writeText(text); } catch {}
  showToast(isEn() ? 'Card saved & link copied' : '已下載圖卡並複製分享文字');
}

function openRandomizer() {
  if (!state.ranked.length) {
    showToast(isEn() ? 'No places to pick from' : '目前沒有可抽籤的店家');
    return;
  }
  state.rand.spinning = false;
  state.rand.winner = null;
  state.rand.skippedIds = new Set();
  state.rand.shown = state.ranked[0];
  state.modal = 'randomizer';
  renderModal();
}

async function spinRandomizer() {
  if (state.rand.spinning) return;
  const pool = state.ranked.filter((c) => !state.rand.skippedIds.has(c.id));
  if (!pool.length) {
    state.rand.skippedIds = new Set();
  }
  const effective = state.ranked.filter((c) => !state.rand.skippedIds.has(c.id));
  const chosen = pickRandom(effective, state.rand.weighted);
  if (!chosen) return;
  state.rand.spinning = true;
  state.rand.winner = null;
  renderModal();

  const steps = 12;
  for (let i = 0; i < steps; i++) {
    state.rand.shown = effective[i % effective.length];
    renderModal();
    if (navigator.vibrate) try { navigator.vibrate(10); } catch {}
    await new Promise((r) => setTimeout(r, 55 + i * 18));
  }
  state.rand.spinning = false;
  state.rand.shown = chosen;
  state.rand.winner = chosen;
  if (navigator.vibrate) try { navigator.vibrate([18, 40, 26]); } catch {}
  renderModal();
}

function renderModal() {
  const root = document.getElementById('modalRoot');
  if (!state.modal) { root.innerHTML = ''; return; }
  const s = T();
  let inner = '';

  if (state.modal === 'location') {
    const hotspots = nearestPresetAreas(travelOrigin(), 6);
    inner = `<div class="modal-card">
      <div class="modal-header">
        <h2>${esc(s.chooseLoc)}</h2>
        <button type="button" class="mini-icon-btn" data-close-modal>${ICON.close}</button>
      </div>
      <div class="modal-body" style="display:flex;flex-direction:column;gap:14px">
        <button type="button" class="btn-primary" style="width:100%" data-action="modal-gps">${ICON.gps}<span>${esc(state.isLocating ? s.locating : s.useGps)}</span></button>
        <input id="placeQueryInput" class="text-input" type="search" placeholder="${esc(s.placePh)}" autocomplete="off" />
        <div id="placeSugBox"></div>
        <div class="field-label" style="margin:4px 0 0">${esc(s.nearbyHotspots)}</div>
        <div class="hotspot-grid">
          ${hotspots.map(({ area, dist }) => {
            const label = isEn() ? area.en : area.zh;
            const dText = dist > 350000 ? '' : (dist < 150 ? s.nearbyLabel : (dist < 1000 ? `${Math.max(100, Math.round(dist / 50) * 50)} m` : (dist < 10000 ? `${(dist / 1000).toFixed(1)} km` : `${Math.round(dist / 1000)} km`)));
            const active = !state.location.isGps && state.location.label === label;
            return `<button type="button" class="hotspot-btn ${active ? 'active' : ''}" data-pick-area="${area.id}">
              <span class="name">${esc(label)}</span>
              ${dText ? `<span class="dist tabular">${esc(dText)}</span>` : ''}
            </button>`;
          }).join('')}
        </div>
      </div>
    </div>`;
  } else if (state.modal === 'filter') {
    const f = state.filter;
    inner = `<div class="modal-card">
      <div class="modal-header">
        <h2>${esc(s.filtersTitle)}</h2>
        <button type="button" class="mini-icon-btn" data-close-modal>${ICON.close}</button>
      </div>
      <div class="modal-body">
        <div class="field-label">${esc(s.travelMode)}</div>
        <div style="display:grid;grid-template-columns:repeat(5,1fr);gap:6px">
          ${Object.values(TRAVEL_MODES).map((m) => `
            <button type="button" class="cat-tile ${f.travelMode === m.id ? 'active' : ''}" style="height:40px;font-size:12px" data-f-mode="${m.id}">${esc(isEn() ? m.en : m.zh)}</button>
          `).join('')}
        </div>

        ${isDistrictMode() ? `
          <div class="info-banner" style="margin-top:14px;margin-bottom:0">
            <span>${esc(s.districtNotice(state.location.label))}</span>
          </div>
        ` : `
          <div class="field-label"><span>${esc(s.maxTime)}</span><span id="fTimeVal" class="tabular" style="color:var(--accent)">${f.maxTravelMinutes} ${isEn() ? 'min' : '分鐘'}</span></div>
          <div class="range-row"><input id="fTimeSlider" type="range" min="3" max="45" value="${f.maxTravelMinutes}" /></div>
          <label style="display:inline-flex;align-items:center;gap:8px;font-size:12.5px;color:var(--text-2);margin-top:8px;cursor:pointer">
            <input id="fFuzzyCheck" type="checkbox" ${f.fuzzyEnabled ? 'checked' : ''} style="accent-color:var(--accent)" />
            <span>${esc(s.fuzzyCheck)}</span>
          </label>
        `}

        <div class="field-label">${esc(s.category)}</div>
        <div class="cat-grid-row cols-3">
          ${['ALL', 'MEAL', 'DRINKS'].map((id) => `<button type="button" class="cat-tile ${f.placeCategory === id ? 'active' : ''}" data-f-cat="${id}">${esc(isEn() ? PLACE_CATEGORIES[id].en : PLACE_CATEGORIES[id].zh)}</button>`).join('')}
        </div>
        <div class="cat-grid-row cols-2">
          ${['BREAKFAST', 'CAFE_DESSERT'].map((id) => `<button type="button" class="cat-tile ${f.placeCategory === id ? 'active' : ''}" data-f-cat="${id}">${esc(isEn() ? PLACE_CATEGORIES[id].en : PLACE_CATEGORIES[id].zh)}</button>`).join('')}
        </div>
        <div class="cat-grid-row cols-2">
          ${['SNACK_DRINK', 'LATE_NIGHT'].map((id) => `<button type="button" class="cat-tile ${f.placeCategory === id ? 'active' : ''}" data-f-cat="${id}">${esc(isEn() ? PLACE_CATEGORIES[id].en : PLACE_CATEGORIES[id].zh)}</button>`).join('')}
        </div>

        <div class="field-label">${esc(s.sortLabel)}</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px">
          ${Object.values(SORT_PRESETS).map((p) => `
            <button type="button" class="chip ${f.sortPreset === p.id ? 'active' : ''}" data-f-sort="${p.id}">${esc(isEn() ? p.en : p.zh)}</button>
          `).join('')}
        </div>

        <label style="display:flex;align-items:center;justify-content:space-between;margin-top:16px;font-size:13.5px;font-weight:600;cursor:pointer">
          <span>${esc(s.onlyOpen)}</span>
          <input id="fOpenCheck" type="checkbox" ${f.onlyOpen ? 'checked' : ''} style="accent-color:var(--accent);width:18px;height:18px" />
        </label>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn-secondary" data-action="f-reset">${esc(s.reset)}</button>
        <button type="button" class="btn-primary" style="flex:1" data-action="f-apply">${esc(s.apply)}</button>
      </div>
    </div>`;
  } else if (state.modal === 'peek' && state.selectedPlace) {
    const p = state.selectedPlace;
    inner = `<div class="modal-card" style="max-width:340px">
      <div class="modal-header">
        <h2 style="font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.name)}</h2>
        <button type="button" class="mini-icon-btn" data-close-modal>${ICON.close}</button>
      </div>
      <div>
        <a class="action-menu-item" href="${esc(buildMapsNavigationUrl(p, state.filter.travelMode))}" target="_blank" rel="noopener" style="text-decoration:none;color:var(--accent)">
          <span>${esc(s.navigate)}</span>${ICON.nav}
        </a>
        <button type="button" class="action-menu-item" data-action="peek-share"><span>${esc(s.shareCard)}</span>${ICON.share}</button>
        <button type="button" class="action-menu-item" data-action="peek-detail"><span>${esc(s.viewDetail)}</span>${ICON.explore}</button>
        <button type="button" class="action-menu-item danger" data-action="peek-skip"><span>${esc(s.skipSession)}</span>${ICON.eyeOff}</button>
      </div>
    </div>`;
  } else if (state.modal === 'detail' && state.selectedPlace) {
    const p = state.selectedPlace;
    const est = estimateTravel(travelOrigin().lat, travelOrigin().lng, p.lat, p.lng, state.detailMode);
    const showDist = state.detailMode === state.filter.travelMode && p.isRouteVerified ? p.distanceMeters : est.distanceMeters;
    const showMin = state.detailMode === state.filter.travelMode && p.isRouteVerified ? p.travelMinutes : est.travelMinutes;
    const bd = p.scoreBreakdown || { totalScore: 0, timeScore: 0, ratingScore: 0, popularityScore: 0, budgetScore: 0, availabilityScore: 0 };
    const bars = [
      [s.wTime, bd.timeScore, 'var(--accent)'],
      [s.wRating, bd.ratingScore, 'var(--gold)'],
      [s.wPop, bd.popularityScore, '#3B82F6'],
      [s.wBudget, bd.budgetScore, 'var(--open)'],
      [s.wAvail, bd.availabilityScore, 'var(--amber)']
    ];
    inner = `<div class="modal-card wide">
      <div class="detail-hero">
        ${renderVisualHtml(p, false)}
        <div class="detail-hero-bar">
          <button type="button" class="hero-circle-btn" data-close-modal aria-label="Close">${ICON.close}</button>
          <div style="display:flex;gap:8px">
            <button type="button" class="hero-circle-btn" data-action="detail-skip" title="${esc(s.skipSession)}">${ICON.eyeOff}</button>
            <button type="button" class="hero-circle-btn" data-action="detail-share" title="${esc(s.shareCard)}">${ICON.share}</button>
          </div>
        </div>
      </div>
      <div class="modal-body" style="display:flex;flex-direction:column;gap:14px">
        <div>
          <h2 style="margin:0 0 6px;font-size:22px;font-weight:900">${esc(p.name)}</h2>
          <div class="card-meta-line" style="font-size:13px">
            ${p.rating ? `<span style="color:var(--gold)">★ <b>${p.rating.toFixed(1)}</b> (${p.reviewCount})</span><span>·</span>` : ''}
            <span>${esc(p.category)}</span>
            <span>·</span>
            <span class="tabular"><b>${s.minShort(showMin)} · ${formatDistance(showDist)}</b></span>
          </div>
        </div>

        <div style="display:flex;gap:6px;flex-wrap:wrap">
          ${Object.values(TRAVEL_MODES).map((m) => `
            <button type="button" class="chip ${state.detailMode === m.id ? 'active' : ''}" data-d-mode="${m.id}">${esc(isEn() ? m.en : m.zh)}</button>
          `).join('')}
        </div>

        <div style="padding:14px;border-radius:14px;background:var(--bg);border:1px solid var(--hairline)">
          <div style="display:flex;justify-content:space-between;margin-bottom:10px;font-weight:800">
            <span>${esc(s.scoreTitle)}</span>
            <span class="tabular" style="color:var(--accent)">${bd.totalScore} ${isEn() ? 'pts' : '分'}</span>
          </div>
          ${bars.map(([lbl, val, col]) => `
            <div class="score-bar-row">
              <span style="color:var(--text-2)">${esc(lbl)}</span>
              <div class="score-track"><div class="score-fill" style="width:${val}%;background:${col}"></div></div>
              <span class="tabular" style="text-align:right;font-weight:700">${val}</span>
            </div>
          `).join('')}
        </div>

        ${p.address ? `<div style="font-size:13.5px;color:var(--text-2);cursor:pointer" data-copy-addr="${esc(p.address)}">${ICON.pin.replace('<svg ', '<svg width="14" height="14" style="vertical-align:-2px;margin-right:6px" ')}${esc(p.address)}</div>` : ''}
        ${p.phone ? `<a href="tel:${esc(p.phone)}" style="font-size:13.5px;color:var(--accent);text-decoration:none;font-weight:600">${ICON.phone.replace('<svg ', '<svg width="14" height="14" style="vertical-align:-2px;margin-right:6px" ')}${esc(p.phone)}</a>` : ''}
        ${p.websiteUrl ? `<a href="${esc(p.websiteUrl)}" target="_blank" rel="noopener" style="font-size:13.5px;color:var(--accent);text-decoration:none;font-weight:600">${ICON.globe.replace('<svg ', '<svg width="14" height="14" style="vertical-align:-2px;margin-right:6px" ')}${isEn() ? 'Website / Booking' : '官方網站 / 訂位頁'}</a>` : ''}

        <button type="button" class="btn-danger-soft" data-action="detail-skip">${ICON.eyeOff}<span>${esc(s.skipSession)}</span></button>
      </div>
      <div class="modal-footer">
        <a class="btn-secondary" href="${esc(buildMapsViewUrl(p))}" target="_blank" rel="noopener">${esc(s.openMaps)}</a>
        <a class="btn-primary" style="flex:1" href="${esc(buildMapsNavigationUrl(p, state.detailMode))}" target="_blank" rel="noopener">${ICON.nav}<span>${esc(s.navigate)}</span></a>
      </div>
    </div>`;
  } else if (state.modal === 'randomizer') {
    const shown = state.rand.winner || state.rand.shown;
    inner = `<div class="modal-card">
      <div class="modal-header">
        <h2>${esc(s.randomizerTitle)}</h2>
        <button type="button" class="mini-icon-btn" data-close-modal>${ICON.close}</button>
      </div>
      <div class="modal-body">
        <div style="display:flex;justify-content:center;gap:6px;margin-bottom:8px">
          <button type="button" class="chip ${state.rand.weighted ? 'active' : ''}" data-rand-w="1">${esc(s.weighted)}</button>
          <button type="button" class="chip ${!state.rand.weighted ? 'active' : ''}" data-rand-w="0">${esc(s.uniform)}</button>
        </div>
        ${shown ? `
          <div class="rand-preview" style="transform:scale(${state.rand.spinning ? 0.97 : 1});transition:transform 160ms var(--ease)">
            <div class="rand-hero">${renderVisualHtml(shown, false)}<span class="score-badge">${shown.scoreBreakdown?.totalScore ?? 0}</span></div>
            <div class="rand-body">
              <h3 class="rand-name">${esc(shown.name)}</h3>
              <div class="rand-meta">
                <span>${esc(shown.category)}</span><span>·</span>
                <span class="tabular"><b>${s.minShort(shown.travelMinutes)} · ${formatDistance(shown.distanceMeters)}</b></span>
              </div>
            </div>
          </div>
        ` : ''}
      </div>
      <div class="modal-footer" style="flex-wrap:wrap">
        ${state.rand.winner ? `
          <button type="button" class="btn-secondary" data-action="rand-skip">${esc(s.skipSession)}</button>
          <button type="button" class="btn-secondary" data-action="rand-share">${ICON.share}</button>
          <button type="button" class="btn-secondary" data-action="rand-detail">${esc(s.viewDetail)}</button>
          <button type="button" class="btn-primary" style="flex:1" data-action="rand-spin">${esc(s.redraw)}</button>
        ` : `
          <button type="button" class="btn-primary" style="width:100%" data-action="rand-spin" ${state.rand.spinning ? 'disabled' : ''}>${ICON.dice}<span>${esc(s.startDraw)}</span></button>
        `}
      </div>
    </div>`;
  }

  root.innerHTML = `<div class="modal-backdrop" id="modalBackdrop">${inner}</div>`;
  bindModalEvents();
}

function bindModalEvents() {
  document.getElementById('modalBackdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'modalBackdrop') { state.modal = null; renderModal(); }
  });
  document.querySelectorAll('[data-close-modal]').forEach((b) => {
    b.onclick = () => { state.modal = null; renderModal(); };
  });

  // Location modal
  document.querySelector('[data-action="modal-gps"]')?.addEventListener('click', () => requestGps(false));
  document.querySelectorAll('[data-pick-area]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const area = PRESET_AREAS.find((a) => a.id === btn.dataset.pickArea);
      if (area) {
        state.location = { lat: area.lat, lng: area.lng, label: isEn() ? area.en : area.zh, isGps: false };
        state.modal = null;
        renderModal();
        loadRestaurants();
      }
    });
  });

  const pq = document.getElementById('placeQueryInput');
  if (pq) {
    let deb = null;
    pq.addEventListener('input', (e) => {
      clearTimeout(deb);
      const val = e.target.value;
      deb = setTimeout(async () => {
        const res = await searchPlacesFree(val, isEn());
        const box = document.getElementById('placeSugBox');
        if (!box) return;
        box.innerHTML = res.map((it, i) => `
          <button type="button" class="list-row" style="width:100%;text-align:left" data-pick-sug="${i}">
            <div class="list-row-main">
              <div class="list-row-title">${esc(it.name)}</div>
              <div class="list-row-sub">${esc(it.subtitle)}</div>
            </div>
          </button>
        `).join('');
        box.querySelectorAll('[data-pick-sug]').forEach((b) => {
          b.onclick = () => {
            const pick = res[parseInt(b.dataset.pickSug, 10)];
            if (pick) {
              state.location = { lat: pick.lat, lng: pick.lng, label: pick.name, isGps: false };
              state.modal = null;
              renderModal();
              loadRestaurants();
            }
          };
        });
      }, 320);
    });
  }

  // Filter modal
  const slider = document.getElementById('fTimeSlider');
  if (slider) {
    slider.oninput = () => {
      const lbl = document.getElementById('fTimeVal');
      if (lbl) lbl.textContent = `${slider.value} ${isEn() ? 'min' : '分鐘'}`;
    };
  }
  document.querySelectorAll('[data-f-mode]').forEach((b) => {
    b.onclick = () => {
      state.filter.travelMode = b.dataset.fMode;
      renderModal();
    };
  });
  document.querySelectorAll('[data-f-cat]').forEach((b) => {
    b.onclick = () => {
      state.filter.placeCategory = b.dataset.fCat;
      renderModal();
    };
  });
  document.querySelectorAll('[data-f-sort]').forEach((b) => {
    b.onclick = () => {
      state.filter.sortPreset = b.dataset.fSort;
      renderModal();
    };
  });
  document.querySelector('[data-action="f-reset"]')?.addEventListener('click', () => {
    state.filter = { query: '', travelMode: 'WALKING', maxTravelMinutes: 12, fuzzyEnabled: true, fuzzyBufferMinutes: 2, placeCategory: 'ALL', onlyOpen: true, sortPreset: 'WEIGHTED' };
    state.modal = null;
    renderModal();
    loadRestaurants();
  });
  document.querySelector('[data-action="f-apply"]')?.addEventListener('click', () => {
    if (slider) state.filter.maxTravelMinutes = parseInt(slider.value, 10) || 12;
    const fz = document.getElementById('fFuzzyCheck');
    if (fz) state.filter.fuzzyEnabled = fz.checked;
    const op = document.getElementById('fOpenCheck');
    if (op) state.filter.onlyOpen = op.checked;
    state.rawCandidates = applyEstimates(travelOrigin(), state.rawCandidates, state.filter.travelMode);
    state.modal = null;
    renderModal();
    loadRestaurants();
  });

  // Peek & Detail
  document.querySelector('[data-action="peek-share"]')?.addEventListener('click', () => sharePlace(state.selectedPlace, state.filter.travelMode));
  document.querySelector('[data-action="peek-detail"]')?.addEventListener('click', () => {
    state.detailMode = state.filter.travelMode;
    state.modal = 'detail';
    renderModal();
  });
  document.querySelector('[data-action="peek-skip"]')?.addEventListener('click', () => skipPlaceForSession(state.selectedPlace));
  document.querySelectorAll('[data-action="detail-skip"]').forEach((b) => {
    b.onclick = () => skipPlaceForSession(state.selectedPlace);
  });
  document.querySelector('[data-action="detail-share"]')?.addEventListener('click', () => sharePlace(state.selectedPlace, state.detailMode));
  document.querySelectorAll('[data-d-mode]').forEach((b) => {
    b.onclick = () => { state.detailMode = b.dataset.dMode; renderModal(); };
  });
  document.querySelector('[data-copy-addr]')?.addEventListener('click', async (e) => {
    try { await navigator.clipboard.writeText(e.currentTarget.dataset.copyAddr); showToast(T().copied); } catch {}
  });

  // Randomizer
  document.querySelectorAll('[data-rand-w]').forEach((b) => {
    b.onclick = () => { state.rand.weighted = b.dataset.randW === '1'; renderModal(); };
  });
  document.querySelector('[data-action="rand-spin"]')?.addEventListener('click', spinRandomizer);
  document.querySelector('[data-action="rand-skip"]')?.addEventListener('click', () => {
    if (state.rand.winner) state.rand.skippedIds.add(state.rand.winner.id);
    spinRandomizer();
  });
  document.querySelector('[data-action="rand-share"]')?.addEventListener('click', () => {
    if (state.rand.winner) sharePlace(state.rand.winner, state.filter.travelMode);
  });
  document.querySelector('[data-action="rand-detail"]')?.addEventListener('click', () => {
    if (state.rand.winner) {
      state.selectedPlace = state.rand.winner;
      state.detailMode = state.filter.travelMode;
      state.modal = 'detail';
      renderModal();
    }
  });
}

// --- Boot ---
async function boot() {
  applyTheme();
  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (state.theme === 'system') applyTheme();
    });
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  await loadChainBrands();
  renderApp();
  loadRestaurants();
  getOvertureMeta().then((m) => { state.overtureMeta = m; if (state.tab === 'settings') renderApp(); });
  // Silently try high-accuracy GPS so distances reflect user's real position without disturbing browsing
  requestGps(true);
}

boot();
