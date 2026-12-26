import { SEAL_PATH_D, TRAVEL_MODES } from './constants.js';
import { formatDistance, matchChainBrand } from './engine.js';

function loadCorsImage(url, timeoutMs = 3500) {
  return new Promise((resolve) => {
    if (!url || !url.startsWith('https://')) { resolve(null); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), timeoutMs);
    img.onload = () => { clearTimeout(timer); resolve(img); };
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.src = url;
  });
}

export async function generateShareCardBlob(place, modeId, accentHex, isDark, isEn, resolvedPhotoUrl = null) {
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const bg = isDark ? '#151518' : '#F7F3EA';
  const cardBg = isDark ? '#1F1F24' : '#FFFFFF';
  const text1 = isDark ? '#F4F2ED' : '#17171A';
  const text2 = isDark ? '#B3B0B8' : '#57555D';
  const trackBg = isDark ? '#2D2D35' : '#EFEAE0';

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const pad = 64;
  roundRect(ctx, pad, pad, W - pad * 2, H - pad * 2, 36);
  ctx.fillStyle = cardBg;
  ctx.fill();

  // Top 「餓」 seal stamp
  ctx.save();
  ctx.translate(108, 108);
  const scale = 88 / 52;
  ctx.scale(scale, scale);
  ctx.translate(-28, -28);
  ctx.fillStyle = accentHex;
  roundRect(ctx, 28, 28, 52, 52, 9);
  ctx.fill();
  ctx.fillStyle = '#FFFDF8';
  ctx.fill(new Path2D(SEAL_PATH_D));
  ctx.restore();

  ctx.fillStyle = text1;
  ctx.font = '700 40px "Noto Serif TC", Georgia, serif';
  ctx.fillText(isEn ? 'Ele Pick' : '《餓了》今日推薦', 224, 152);
  ctx.fillStyle = accentHex;
  ctx.font = '700 24px "Noto Sans TC", sans-serif';
  ctx.fillText(`${place.scoreBreakdown?.totalScore ?? 80} ${isEn ? 'pts' : '分'}`, 224, 190);

  // Hero visual band with REAL brand logo or cover photo (fallback to clean monogram)
  const heroX = 108;
  const heroY = 248;
  const heroW = W - 216;
  const heroH = 340;
  const brand = matchChainBrand(place.name);
  const candidateImgUrl = brand?.logoUrl || resolvedPhotoUrl || place.realPhotoUrl || null;
  const loadedImg = await loadCorsImage(candidateImgUrl);

  ctx.save();
  roundRect(ctx, heroX, heroY, heroW, heroH, 28);
  ctx.clip();
  if (loadedImg && brand?.logoUrl) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(heroX, heroY, heroW, heroH);
    const maxDim = 220;
    const ratio = Math.min(maxDim / loadedImg.width, maxDim / loadedImg.height);
    const dw = loadedImg.width * ratio;
    const dh = loadedImg.height * ratio;
    ctx.drawImage(loadedImg, heroX + (heroW - dw) / 2, heroY + (heroH - dh) / 2, dw, dh);
  } else if (loadedImg) {
    const coverRatio = Math.max(heroW / loadedImg.width, heroH / loadedImg.height);
    const dw = loadedImg.width * coverRatio;
    const dh = loadedImg.height * coverRatio;
    ctx.drawImage(loadedImg, heroX + (heroW - dw) / 2, heroY + (heroH - dh) / 2, dw, dh);
  } else {
    ctx.fillStyle = brand ? brand.bg : (isDark ? '#27272E' : '#EFEAE0');
    ctx.fillRect(heroX, heroY, heroW, heroH);
    ctx.fillStyle = brand ? brand.fg : accentHex;
    ctx.textAlign = 'center';
    ctx.font = '900 84px "Noto Serif TC", sans-serif';
    const badgeText = brand ? brand.monogram : (place.category || (isEn ? 'Food' : '美食')).slice(0, 4);
    ctx.fillText(badgeText, W / 2, heroY + heroH / 2 + 28);
    ctx.textAlign = 'left';
  }
  ctx.restore();

  // Venue name
  let y = 668;
  ctx.fillStyle = text1;
  ctx.font = '900 54px "Noto Sans TC", sans-serif';
  const titleLines = wrapText(ctx, place.name, W - 216, 2);
  for (const line of titleLines) {
    ctx.fillText(line, 108, y);
    y += 66;
  }

  const mode = TRAVEL_MODES[modeId] || TRAVEL_MODES.WALKING;
  const modeLbl = isEn ? mode.en : mode.zh;
  const metaParts = [
    place.category || '',
    place.rating ? `★ ${place.rating.toFixed(1)}` : '',
    `${modeLbl} ${place.travelMinutes} ${isEn ? 'min' : '分'} · ${formatDistance(place.distanceMeters)}`
  ].filter(Boolean);
  ctx.fillStyle = text2;
  ctx.font = '600 30px "Noto Sans TC", sans-serif';
  ctx.fillText(metaParts.join('  ·  '), 108, y + 12);
  y += 62;

  if (place.address) {
    ctx.fillStyle = text2;
    ctx.font = '500 24px "Noto Sans TC", sans-serif';
    const addrLines = wrapText(ctx, place.address, W - 216, 1);
    ctx.fillText(addrLines[0], 108, y);
    y += 48;
  }

  y = Math.max(y + 24, 900);
  const bd = place.scoreBreakdown || { timeScore: 80, ratingScore: 0, popularityScore: 50, budgetScore: 80, availabilityScore: 80 };
  const bars = [
    [isEn ? 'Time' : '距離時間', bd.timeScore, accentHex],
    [isEn ? 'Rating' : '網路評分', bd.ratingScore, '#D99B00'],
    [isEn ? 'Reviews' : '評論熱度', bd.popularityScore, '#3B82F6'],
    [isEn ? 'Budget' : '預算契合', bd.budgetScore, '#1F7A4D'],
    [isEn ? 'Status' : '營業狀態', bd.availabilityScore, '#C97A10']
  ];
  for (const [label, val, col] of bars) {
    ctx.fillStyle = text2;
    ctx.font = '600 24px "Noto Sans TC", sans-serif';
    ctx.fillText(label, 108, y);
    roundRect(ctx, 250, y - 18, W - 440, 18, 9);
    ctx.fillStyle = trackBg;
    ctx.fill();
    roundRect(ctx, 250, y - 18, Math.max(18, ((W - 440) * Math.max(0, Math.min(100, val))) / 100), 18, 9);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.fillStyle = text1;
    ctx.font = '700 24px "Noto Sans TC", sans-serif';
    ctx.fillText(String(val), W - 166, y);
    y += 48;
  }

  ctx.fillStyle = text2;
  ctx.font = '500 22px "Noto Sans TC", sans-serif';
  ctx.fillText(isEn ? 'ele · corner-ming.github.io/ele-releases/app' : '《餓了》· 今天吃什麼，交給命運', 108, H - 108);

  return new Promise((resolve) => {
    try {
      canvas.toBlob(resolve, 'image/png');
    } catch {
      resolve(null);
    }
  });
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrapText(ctx, text, maxW, maxLines) {
  const lines = [];
  let cur = '';
  for (const ch of String(text || '')) {
    const test = cur + ch;
    if (ctx.measureText(test).width > maxW && cur) {
      lines.push(cur);
      cur = ch;
      if (lines.length >= maxLines - 1) break;
    } else {
      cur = test;
    }
  }
  const remaining = String(text || '').slice(lines.join('').length);
  if (remaining) {
    let tail = remaining;
    while (tail.length > 1 && ctx.measureText(tail + '…').width > maxW) tail = tail.slice(0, -1);
    lines.push(tail === remaining ? tail : tail + '…');
  }
  return lines.length ? lines : [''];
}
