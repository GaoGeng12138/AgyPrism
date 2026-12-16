// 印象厚涂 (Monolith) runtime hook — compiled into THEME_HOOKS["monolith"] = function(ctx) { ... }
// Light: sunlit Impressionist garden impasto around a crisp gallery-white clearing with per-pixel oil ridge lighting.
// Dark: jewel-toned 7-pigment nocturnal impasto around a deep Tuscan olive-ink clearing.
// Composer: mode-aware impasto rim strip exposed via ctx.setVar('--ag-composer-crest-strip', ...) across home and chat views.

var STRIP_W = 640;
var STRIP_H = 14;
var STRIP_DPR = 2;
var PARALLAX_MARGIN = 16;

var rootEl = (ctx && ctx.root) || (typeof document !== 'undefined' ? document.documentElement : null);
var doc = (rootEl && rootEl.ownerDocument) || (typeof document !== 'undefined' ? document : null);
var win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);
var toBlobUrl =
  ctx && typeof ctx.blobUrl === 'function'
    ? ctx.blobUrl
    : typeof agBlobUrl === 'function'
      ? agBlobUrl
      : null;

var stripStore = win ? (win.__agMonolithStrips = win.__agMonolithStrips || Object.create(null)) : Object.create(null);
if (ctx && typeof ctx.registerDisposer === 'function') {
  ctx.registerDisposer('monolith-strips', function (helpers) {
    var st = win && win.__agMonolithStrips;
    if (st && typeof st === 'object' && helpers && typeof helpers.revoke === 'function') {
      for (var k in st) {
        if (Object.prototype.hasOwnProperty.call(st, k)) helpers.revoke(st[k]);
      }
    }
    if (win) win.__agMonolithStrips = null;
  });
}
var appliedStripMode = '';
var stripPending = Object.create(null);
var stripBakeSeq = 0;
var currentStripMode = ctx && (ctx.mode === 'dark' || ctx.mode === 'light') ? ctx.mode : '';
var stripMounted = false;

var STRIP_PIGMENTS = {
  light: [
    [158, 0.56, 0.54],
    [204, 0.68, 0.58],
    [112, 0.54, 0.58],
    [46, 0.86, 0.66],
    [22, 0.82, 0.64],
    [344, 0.74, 0.65]
  ],
  dark: [
    [218, 0.62, 0.34],
    [186, 0.60, 0.32],
    [152, 0.54, 0.32],
    [43, 0.80, 0.48],
    [24, 0.72, 0.44],
    [340, 0.64, 0.44],
    [268, 0.50, 0.40]
  ]
};
var BRUSH_DRY = 0.50;

function mulberry32(seed) {
  var a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function hsla(h, s, l, a) {
  return 'hsla(' + (((h % 360) + 360) % 360).toFixed(1) + ',' + (clamp(s, 0, 1) * 100).toFixed(1) + '%,' + (clamp(l, 0, 1) * 100).toFixed(1) + '%,' + a.toFixed(3) + ')';
}

function paintStripBristle(g, rnd, u, x, y, ang, len, wid, col, alpha, lift) {
  var dry = BRUSH_DRY;
  var nb = Math.max(6, Math.round(wid / (0.42 * u))), ca = Math.cos(ang), sa = Math.sin(ang), nx = -sa, ny = ca, curv = (rnd() - 0.5) * 0.30;
  var H0 = col.h + (rnd() - 0.5) * 8, S0 = col.s + (rnd() - 0.5) * 0.06, L0 = col.l + (rnd() - 0.5) * 0.05 + lift;
  var K = 5;
  var segs = [[], [], [], [], []];
  for (var bi = 0; bi < nb; bi++) {
    var t = (bi / (nb - 1) - 0.5) * wid + (rnd() - 0.5) * wid / nb * 0.5;
    var edge = Math.abs(bi / (nb - 1) - 0.5) * 2;
    var l0 = rnd() * 0.14 * len, l1 = len * (0.64 + rnd() * 0.36) * (1 - edge * 0.18);
    var dr = dry * (0.5 + rnd() * 0.7);
    for (var k = 0; k < K; k++) {
      var q = k / K;
      if (k > 1 && rnd() < dr * 0.40 * q) continue;
      var dst = segs[k];
      for (var m = 0; m <= 3; m++) {
        var s = l0 + (l1 - l0) * (q + (1 / K) * m / 3 * 1.04), r = s / len, bend = curv * r * r * len;
        dst.push(x + ca * s + nx * (t + bend), y + sa * s + ny * (t + bend));
      }
    }
  }
  g.lineWidth = (wid / nb) * 1.38 * (1 - dry * 0.26);
  for (var k = 0; k < K; k++) {
    var arr = segs[k];
    if (!arr.length) continue;
    var q = k / K;
    g.strokeStyle = hsla(H0 + (k - 2) * 0.9, S0, L0 + (k === 0 ? 0.025 : k === 4 ? -0.025 : 0), alpha * (1 - Math.pow(q, 1.6) * dry * 0.72) * 0.92);
    g.beginPath();
    for (var i = 0; i < arr.length; i += 8) {
      g.moveTo(arr[i], arr[i + 1]);
      g.lineTo(arr[i + 2], arr[i + 3]);
      g.lineTo(arr[i + 4], arr[i + 5]);
      g.lineTo(arr[i + 6], arr[i + 7]);
    }
    g.stroke();
  }
}

function applyImpastoStrip(url, mode) {
  if (!url) {
    clearImpastoStrip();
    return;
  }
  if (appliedStripMode === mode) return;
  var resolved = typeof toBlobUrl === 'function' ? toBlobUrl(url, win) : url;
  if (ctx && typeof ctx.setVar === 'function') {
    ctx.setVar('--ag-composer-crest-strip', 'url("' + resolved + '")');
  } else if (rootEl && rootEl.style && typeof rootEl.style.setProperty === 'function') {
    rootEl.style.setProperty('--ag-composer-crest-strip', 'url("' + resolved + '")');
  }
  appliedStripMode = mode;
}

function resolveCurrentMode() {
  if (currentStripMode === 'dark' || currentStripMode === 'light') return currentStripMode;
  if (rootEl && typeof rootEl.getAttribute === 'function') {
    var attrMode = rootEl.getAttribute('data-ag-theme-mode');
    if (attrMode === 'dark' || attrMode === 'light') return attrMode;
  }
  var bodyEl = (ctx && ctx.body) || (doc && doc.body) || null;
  if (bodyEl && bodyEl.classList && typeof bodyEl.classList.contains === 'function') {
    if (bodyEl.classList.contains('dark') || bodyEl.classList.contains('theme-dark')) return 'dark';
    if (bodyEl.classList.contains('light') || bodyEl.classList.contains('theme-light')) return 'light';
  }
  return 'light';
}

function clearImpastoStrip() {
  stripMounted = false;
  appliedStripMode = '';
  stripPending = Object.create(null);
  if (ctx && typeof ctx.removeVar === 'function') {
    ctx.removeVar('--ag-composer-crest-strip');
  } else if (rootEl && rootEl.style && typeof rootEl.style.removeProperty === 'function') {
    rootEl.style.removeProperty('--ag-composer-crest-strip');
  }
}

function ensureImpastoStrip(mode) {
  var targetMode = mode === 'dark' ? 'dark' : 'light';
  currentStripMode = targetMode;
  var cached = stripStore[targetMode];
  if (cached) {
    applyImpastoStrip(cached, targetMode);
    return;
  }
  if (stripPending[targetMode]) return;
  var token = ++stripBakeSeq;
  stripPending[targetMode] = token;
  bakeImpastoStripAsync(targetMode, function (url, bakedMode) {
    if (stripPending[targetMode] === token) delete stripPending[targetMode];
    if (!url || bakedMode !== targetMode) return;
    if (win && win.__agMonolithStrips !== stripStore) {
      if (url.indexOf('blob:') === 0 && win.URL && typeof win.URL.revokeObjectURL === 'function') {
        try { win.URL.revokeObjectURL(url); } catch (e) {}
      }
      return;
    }
    stripStore[targetMode] = url;
    var sceneStatus = scene && typeof scene.getStatus === 'function' ? scene.getStatus() : null;
    var isMounted = sceneStatus
      ? Boolean(sceneStatus.mounted)
      : Boolean(rootEl && rootEl.getAttribute('data-ag-theme') === 'monolith');
    if (stripMounted && isMounted && resolveCurrentMode() === targetMode) {
      applyImpastoStrip(url, targetMode);
    }
  });
}

function bakeImpastoStripAsync(themeMode, done) {
  var modeKey = themeMode === 'dark' ? 'dark' : 'light';
  if (!doc || typeof doc.createElement !== 'function') { done('', modeKey); return; }
  // Per-call offscreen canvas prevents concurrent light/dark toBlob() races from poisoning stripStore
  var canvas = doc.createElement('canvas');
  if (!canvas || typeof canvas.getContext !== 'function') {
    done('', modeKey);
    return;
  }
  var g = canvas.getContext('2d');
  if (!g) { done('', modeKey); return; }

  canvas.width = STRIP_W * STRIP_DPR;
  canvas.height = STRIP_H * STRIP_DPR;
  g.setTransform(STRIP_DPR, 0, 0, STRIP_DPR, 0, 0);
  g.lineCap = 'round';
  g.lineJoin = 'round';

  var isDark = modeKey === 'dark';
  var pigments = isDark ? STRIP_PIGMENTS.dark : STRIP_PIGMENTS.light;
  var rand = mulberry32(isDark ? 0xD89B424E : 0xD8486B2E);
  var n = pigments.length, k, i;

  function pigAt(t) {
    var p = pigments[clamp(Math.floor(t * n), 0, n - 1)];
    return { h: p[0], s: p[1], l: p[2] };
  }

  var ground = g.createLinearGradient(0, 0, STRIP_W, 0);
  for (k = 0; k < n; k++) {
    var gp = pigments[k];
    ground.addColorStop((k + 0.5) / n, hsla(gp[0], gp[1] * 0.92, gp[2] - 0.05, 1));
  }
  g.fillStyle = ground;
  g.fillRect(0, 0, STRIP_W, STRIP_H);

  for (i = 0; i < 72; i++) {
    var t = i / 71;
    paintStripBristle(g, rand, 1.4, -14 + t * (STRIP_W + 20) + (rand() - 0.5) * 10, STRIP_H * (0.3 + rand() * 0.4), (rand() - 0.5) * 0.12,
      26 + rand() * 30, 9 + rand() * 6, pigAt(clamp(t + (rand() - 0.5) * 0.06, 0, 0.999)), 0.95, 0);
  }
  for (i = 0; i < 40; i++) {
    var u = rand();
    paintStripBristle(g, rand, 1.4, u * STRIP_W - 8, STRIP_H * (0.2 + rand() * 0.6), (rand() - 0.5) * 0.16,
      12 + rand() * 14, 4 + rand() * 3, pigAt(clamp(u + (rand() - 0.5) * 0.05, 0, 0.999)), 0.97, rand() < 0.32 ? 0.09 : 0.03);
  }

  function finish(url) {
    try { canvas.width = 0; canvas.height = 0; } catch (e) {}
    done(url, modeKey);
  }

  try {
    if (typeof canvas.toBlob === 'function' && win && win.URL && typeof win.URL.createObjectURL === 'function') {
      canvas.toBlob(function (blob) {
        if (blob && blob.size > 0) {
          try { finish(win.URL.createObjectURL(blob)); return; } catch (e) {}
        }
        try { finish(typeof canvas.toDataURL === 'function' ? canvas.toDataURL('image/png') || '' : ''); } catch (e) { finish(''); }
      }, 'image/png');
      return;
    }
    finish(typeof canvas.toDataURL === 'function' ? canvas.toDataURL('image/png') || '' : '');
  } catch (e) {
    finish('');
  }
}

// ---- Live scene: sculpted Impressionist oil painting + per-pixel impasto heightmap -----------------------
// Light and Dark use independent pigment systems (sunlit garden vs. nocturne river reflections) baked into
// paired colour and relief canvases so the shader can light raised paint ridges per pixel.

var QUALITY_PIXEL_BUDGETS = [1.2e6, 2.4e6, 4.8e6, 8.5e6];
var QUALITY_STROKE_DENSITY = [0.72, 0.88, 1.0, 1.15];
var QUALITY_BASE_GRID = [
  [27, 17],
  [30, 19],
  [32, 20],
  [34, 22]
];
var QUALITY_STROKE_SCALE = [1.10, 1.04, 1.0, 0.95];
var QUALITY_BRISTLE_STEP = [0.45, 0.41, 0.38, 0.33];
// Slightly right-weighted clearing stays natural full-bleed while balancing the 0..0.16 sidebar crop
// so cool emerald/cerulean impasto still frames the main pane's left edge around the centered greeting.
var CLEAR_CX = 0.54;
var CLEAR_CY = 0.48;
var CLEAR_RX = 0.315;
var CLEAR_RY = 0.29;

function buildPainting(rawW, rawH, dpr, mode, kit) {
  var isDark = mode === 'dark';
  var r = kit.rng(isDark ? 20283 : 20261);
  var noise2 = kit.noise2;
  var cl = kit.cl;
  var q = kit && typeof kit.quality === 'number' ? clamp(Math.round(kit.quality), 0, 3) : 2;
  var maxTexPx = kit && typeof kit.texMaxPixels === 'number' && kit.texMaxPixels > 0 ? kit.texMaxPixels : 6.4e6;
  var pixelBudget = Math.min(QUALITY_PIXEL_BUDGETS[q], maxTexPx);
  var pScale = Math.min(1, Math.sqrt(pixelBudget / Math.max(1, rawW * rawH)));
  var W = Math.max(1, Math.round(rawW * pScale));
  var H = Math.max(1, Math.round(rawH * pScale));
  var texDpr = Math.max(0.5, (dpr || 1) * pScale);
  var M = Math.max(8, Math.round(PARALLAX_MARGIN * texDpr));
  var CW = W + 2 * M, CH = H + 2 * M;
  var u = Math.max(2, H / 100);
  var reliefStep = Math.max(1.0, (1.9 - q * 0.12) * texDpr);
  var strokeDensity = QUALITY_STROKE_DENSITY[q];
  var gridCols = QUALITY_BASE_GRID[q][0];
  var gridRows = QUALITY_BASE_GRID[q][1];
  var baseCount = gridCols * gridRows;
  var strokeScale = QUALITY_STROKE_SCALE[q];
  var bristleStep = QUALITY_BRISTLE_STEP[q];
  var minBristles = q === 0 ? 6 : 7;

  var colorCv = kit.canvas(CW, CH), cg = colorCv.getContext('2d');
  var heightCv = kit.canvas(CW, CH), hg = heightCv.getContext('2d');
  cg.lineCap = 'round'; cg.lineJoin = 'round';
  hg.lineCap = 'round'; hg.lineJoin = 'round';

  // Sweeping directional currents wrap organically around the greeting clearing.
  function flowAngle(nx, ny) {
    var dx = nx - CLEAR_CX, dy = ny - CLEAR_CY;
    var dist = Math.hypot(dx, dy);
    var swirl = Math.atan2(dy, dx) + Math.PI * 0.5;
    var wave = -0.34 + 0.38 * Math.sin(nx * 5.2 + ny * 2.8) + (noise2(nx * 4.4 + 2.1, ny * 4.4 + 1.3) - 0.5) * 0.55;
    var mixSwirl = clamp((dist - 0.14) / 0.36, 0, 1) * 0.48;
    return wave * (1 - mixSwirl) + (swirl * 0.42 - 0.25) * mixSwirl;
  }

  function centerCalm(nx, ny) {
    var dx = (nx - CLEAR_CX) / CLEAR_RX, dy = (ny - CLEAR_CY) / CLEAR_RY;
    return Math.exp(-(dx * dx + dy * dy));
  }

  function paintOilStroke(x, y, ang, len, wid, h, s, l, alpha, thick) {
    var nb = Math.max(minBristles, Math.round(wid / (bristleStep * u)));
    var ca = Math.cos(ang), sa = Math.sin(ang), nx = -sa, ny = ca;
    var curv = (r() - 0.5) * 0.36;
    var H0 = h + (r() - 0.5) * 9;
    var S0 = clamp(s + (r() - 0.5) * 0.08, 0, 1);
    var L0 = clamp(l + (r() - 0.5) * 0.06, 0.04, 0.98);

    hg.save();
    hg.translate(x + ca * len * 0.5, y + sa * len * 0.5);
    hg.rotate(ang);
    var hGrad = hg.createRadialGradient(0, -wid * 0.1, wid * 0.05, 0, 0, Math.max(len, wid) * 0.65);
    var peak = cl(clamp(thick * 225, 40, 250));
    var mid = cl(peak * 0.55);
    hGrad.addColorStop(0, 'rgba(' + peak + ',' + peak + ',' + peak + ',' + (alpha * 0.72).toFixed(2) + ')');
    hGrad.addColorStop(0.75, 'rgba(' + mid + ',' + mid + ',' + mid + ',' + (alpha * 0.35).toFixed(2) + ')');
    hGrad.addColorStop(1, 'rgba(0,0,0,0)');
    hg.fillStyle = hGrad;
    hg.beginPath();
    hg.ellipse(0, 0, len * 0.54, wid * 0.54, 0, 0, Math.PI * 2);
    hg.fill();
    hg.restore();

    var cBuckets = [[], [], []];
    var hEven = [], hOdd = [];
    var baseLw = (wid / nb) * 1.50;
    for (var bi = 0; bi < nb; bi++) {
      var frac = bi / (nb - 1) - 0.5;
      var edge = Math.abs(frac) * 2;
      var t = frac * wid + (r() - 0.5) * (wid / nb) * 0.45;
      var l0 = r() * 0.12 * len;
      var l1 = len * (0.68 + r() * 0.32) * (1 - edge * 0.16);
      var cDst = cBuckets[bi % 3];
      var hDst = (bi & 1) === 0 ? hEven : hOdd;
      for (var m = 0; m <= 4; m++) {
        var sr = m / 4;
        var dist = l0 + (l1 - l0) * sr;
        var bend = curv * sr * sr * len;
        var px = x + ca * dist + nx * (t + bend);
        var py = y + sa * dist + ny * (t + bend);
        cDst.push(px, py);
        hDst.push(px, py);
      }
    }
    var cToneD = [0.038, 0.0, -0.032];
    var cHueD = [2.4, 0.0, -2.4];
    var cLwMul = [0.96, 1.04, 1.0];
    for (var cb = 0; cb < 3; cb++) {
      var carr = cBuckets[cb];
      if (!carr.length) continue;
      cg.lineWidth = baseLw * cLwMul[cb];
      cg.strokeStyle = hsla(H0 + cHueD[cb], S0, clamp(L0 + cToneD[cb], 0.04, 0.98), alpha * 0.91);
      cg.beginPath();
      for (var ck = 0; ck < carr.length; ck += 10) {
        cg.moveTo(carr[ck], carr[ck + 1]);
        cg.lineTo(carr[ck + 2], carr[ck + 3]);
        cg.lineTo(carr[ck + 4], carr[ck + 5]);
        cg.lineTo(carr[ck + 6], carr[ck + 7]);
        cg.lineTo(carr[ck + 8], carr[ck + 9]);
      }
      cg.stroke();
    }
    hg.lineWidth = baseLw * 0.72;
    for (var hp = 0; hp < 2; hp++) {
      var arr = hp === 0 ? hEven : hOdd;
      if (!arr.length) continue;
      var hVal = cl(clamp(thick * (160 + (hp === 0 ? 85 : 20)), 30, 255));
      hg.strokeStyle = 'rgba(' + hVal + ',' + hVal + ',' + hVal + ',' + (alpha * 0.62).toFixed(2) + ')';
      hg.beginPath();
      for (var k = 0; k < arr.length; k += 10) {
        hg.moveTo(arr[k], arr[k + 1]);
        hg.lineTo(arr[k + 2], arr[k + 3]);
        hg.lineTo(arr[k + 4], arr[k + 5]);
        hg.lineTo(arr[k + 6], arr[k + 7]);
        hg.lineTo(arr[k + 8], arr[k + 9]);
      }
      hg.stroke();
    }
  }

  cg.translate(M, M);
  hg.translate(M, M);

  var i, nx, ny, c, pg, ang, len, wid;

  if (!isDark) {
    // Light: vibrant sunlit Impressionist garden framing a crisp gallery-white clearing
    var bgL = cg.createRadialGradient(W * CLEAR_CX, H * CLEAR_CY, W * 0.06, W * CLEAR_CX, H * CLEAR_CY, W * 0.72);
    bgL.addColorStop(0, '#FFFFFF');
    bgL.addColorStop(0.45, '#F6F9F8');
    bgL.addColorStop(1, '#D8ECE6');
    cg.fillStyle = bgL; cg.fillRect(-M, -M, CW, CH);
    hg.fillStyle = '#181818'; hg.fillRect(-M, -M, CW, CH);

    function pickSunlitPigment(px, py, calmVal) {
      var n = noise2(px * 2.9 + 1.4, py * 2.9 + 3.2) * 0.72 + noise2(px * 6.5 + 8.1, py * 6.5 + 2.4) * 0.28;
      if (calmVal > 0.34 && r() < clamp((calmVal - 0.22) / 0.52, 0, 1)) {
        var k = clamp((calmVal - 0.22) / 0.68, 0, 1);
        var tintH = px > CLEAR_CX ? 42 : 168;
        return { h: 160 * k + tintH * (1 - k), s: 0.06 + 0.14 * (1 - k), l: 0.93 + 0.055 * k, thick: 0.45 };
      }
      var zone = (px * 0.62 - py * 0.38 + (n - 0.5) * 0.72);
      if (zone < -0.14) return { h: 158 + (r() - 0.5) * 18, s: 0.56, l: 0.54, thick: 0.85 };
      if (zone < 0.06)  return { h: 204 + (r() - 0.5) * 16, s: 0.68, l: 0.58, thick: 0.82 };
      if (zone < 0.22)  return { h: 112 + (r() - 0.5) * 24, s: 0.54, l: 0.58, thick: 0.88 };
      if (zone < 0.38)  return { h: 46 + (r() - 0.5) * 12,  s: 0.86, l: 0.68, thick: 0.95 };
      if (zone < 0.54)  return { h: 22 + (r() - 0.5) * 14,  s: 0.82, l: 0.66, thick: 0.96 };
      return { h: 344 + (r() - 0.5) * 16, s: 0.74, l: 0.67, thick: 0.94 };
    }

    var midCountL = Math.round(380 * strokeDensity);
    var hiCountL = Math.round(190 * strokeDensity);
    for (i = 0; i < baseCount; i++) {
      nx = -0.04 + ((i % gridCols) + r()) / gridCols * 1.08;
      ny = -0.04 + (Math.floor(i / gridCols) + r()) / gridRows * 1.08;
      c = centerCalm(nx, ny);
      pg = pickSunlitPigment(nx, ny, c);
      ang = flowAngle(nx, ny) + (r() - 0.5) * 0.24;
      len = (10 + r() * 11) * u * strokeScale;
      wid = (3.8 + r() * 3.8) * u * strokeScale;
      paintOilStroke(nx * W - Math.cos(ang) * len * 0.5, ny * H - Math.sin(ang) * len * 0.5, ang, len, wid, pg.h, pg.s, pg.l, 0.92, pg.thick);
    }
    for (i = 0; i < midCountL; i++) {
      nx = -0.02 + r() * 1.04; ny = -0.02 + r() * 1.04;
      c = centerCalm(nx, ny);
      if (c > 0.66 && r() < 0.75) continue;
      pg = pickSunlitPigment(nx, ny, c);
      ang = flowAngle(nx, ny) + (r() - 0.5) * 0.42;
      len = (5.5 + r() * 7.5) * u * strokeScale;
      wid = (2.1 + r() * 2.6) * u * strokeScale;
      paintOilStroke(nx * W - Math.cos(ang) * len * 0.5, ny * H - Math.sin(ang) * len * 0.5, ang, len, wid, pg.h, pg.s, pg.l + (r() < 0.32 ? 0.08 : -0.03), 0.94, pg.thick * 1.12);
    }
    for (i = 0; i < hiCountL; i++) {
      nx = r(); ny = r();
      c = centerCalm(nx, ny);
      if (c > 0.52) continue;
      ang = flowAngle(nx, ny) + (r() - 0.5) * 0.35;
      len = (3.2 + r() * 4.8) * u;
      wid = (1.3 + r() * 1.8) * u;
      var isSun = r() < 0.58;
      var hlH = isSun ? (48 + (r() - 0.5) * 14) : (r() < 0.5 ? 348 : 178);
      paintOilStroke(nx * W - Math.cos(ang) * len * 0.5, ny * H - Math.sin(ang) * len * 0.5, ang, len, wid, hlH, isSun ? 0.88 : 0.72, isSun ? 0.84 : 0.76, 0.96, 1.35);
    }
  } else {
    // Dark: jewel-toned 7-pigment nocturnal impasto surrounding a calm Tuscan olive-ink clearing
    var bgD = cg.createRadialGradient(W * CLEAR_CX, H * CLEAR_CY, W * 0.06, W * CLEAR_CX, H * CLEAR_CY, W * 0.74);
    bgD.addColorStop(0, '#101511');
    bgD.addColorStop(0.50, '#0C1214');
    bgD.addColorStop(1, '#0A0F16');
    cg.fillStyle = bgD; cg.fillRect(-M, -M, CW, CH);
    hg.fillStyle = '#141414'; hg.fillRect(-M, -M, CW, CH);

    function pickJewelNocturne(px, py, calmVal) {
      var n = noise2(px * 2.9 + 2.4, py * 2.9 + 1.9) * 0.72 + noise2(px * 6.5 + 7.1, py * 6.5 + 3.8) * 0.28;
      if (calmVal > 0.30 && r() < clamp((calmVal - 0.19) / 0.48, 0, 1)) {
        var k = clamp((calmVal - 0.19) / 0.68, 0, 1);
        return { h: 136 + (r() - 0.5) * 14, s: 0.22 - 0.06 * k, l: 0.135 - 0.045 * k, thick: 0.42 };
      }
      var zone = (px * 0.64 - py * 0.36 + (n - 0.5) * 0.76);
      if (zone < -0.18) return { h: 152 + (r() - 0.5) * 18, s: 0.56, l: 0.27, thick: 0.86 };
      if (zone < -0.02) return { h: 186 + (r() - 0.5) * 16, s: 0.62, l: 0.29, thick: 0.86 };
      if (zone < 0.14)  return { h: 218 + (r() - 0.5) * 16, s: 0.64, l: 0.30, thick: 0.86 };
      if (zone < 0.28)  return { h: 268 + (r() - 0.5) * 18, s: 0.52, l: 0.31, thick: 0.88 };
      if (zone < 0.42)  return { h: 340 + (r() - 0.5) * 16, s: 0.66, l: 0.36, thick: 0.94 };
      if (zone < 0.56)  return { h: 24 + (r() - 0.5) * 14,  s: 0.74, l: 0.39, thick: 0.96 };
      return { h: 43 + (r() - 0.5) * 12, s: 0.82, l: 0.44, thick: 1.00 };
    }

    var midCountD = Math.round(390 * strokeDensity);
    var hiCountD = Math.round(190 * strokeDensity);
    for (i = 0; i < baseCount; i++) {
      nx = -0.04 + ((i % gridCols) + r()) / gridCols * 1.08;
      ny = -0.04 + (Math.floor(i / gridCols) + r()) / gridRows * 1.08;
      c = centerCalm(nx, ny);
      pg = pickJewelNocturne(nx, ny, c);
      ang = flowAngle(nx, ny) + (r() - 0.5) * 0.24;
      len = (10 + r() * 12) * u * strokeScale;
      wid = (3.8 + r() * 3.8) * u * strokeScale;
      paintOilStroke(nx * W - Math.cos(ang) * len * 0.5, ny * H - Math.sin(ang) * len * 0.5, ang, len, wid, pg.h, pg.s, pg.l, 0.94, pg.thick);
    }
    for (i = 0; i < midCountD; i++) {
      nx = -0.02 + r() * 1.04; ny = -0.02 + r() * 1.04;
      c = centerCalm(nx, ny);
      if (c > 0.64 && r() < 0.76) continue;
      pg = pickJewelNocturne(nx, ny, c);
      ang = flowAngle(nx, ny) + (r() - 0.5) * 0.38;
      len = (5.5 + r() * 7.5) * u * strokeScale;
      wid = (2.0 + r() * 2.5) * u * strokeScale;
      paintOilStroke(nx * W - Math.cos(ang) * len * 0.5, ny * H - Math.sin(ang) * len * 0.5, ang, len, wid, pg.h, pg.s, pg.l + (r() < 0.34 ? 0.07 : -0.025), 0.95, pg.thick * 1.15);
    }
    for (i = 0; i < hiCountD; i++) {
      nx = r(); ny = r();
      c = centerCalm(nx, ny);
      if (c > 0.48) continue;
      pg = pickJewelNocturne(nx, ny, c);
      ang = flowAngle(nx, ny) + (r() - 0.5) * 0.30;
      len = (3.0 + r() * 4.8) * u;
      wid = (1.2 + r() * 1.7) * u;
      var isGold = r() < 0.35;
      var hiH = isGold ? (44 + (r() - 0.5) * 14) : pg.h;
      var hiS = isGold ? 0.86 : clamp(pg.s + 0.08, 0, 0.92);
      var hiL = isGold ? 0.62 : clamp(pg.l + 0.16, 0.34, 0.66);
      paintOilStroke(nx * W - Math.cos(ang) * len * 0.5, ny * H - Math.sin(ang) * len * 0.5, ang, len, wid, hiH, hiS, hiL, 0.96, 1.38);
    }
  }

  return { tex: { uPaint: colorCv, uRelief: heightCv }, uni: { uMarginX: M / CW, uMarginY: M / CH, uPxX: reliefStep / CW, uPxY: reliefStep / CH } };
}

var PAINTING_FRAGMENT = [
  'uniform sampler2D uPaint;',
  'uniform sampler2D uRelief;',
  'uniform float uMarginX;',
  'uniform float uMarginY;',
  'uniform float uPxX;',
  'uniform float uPxY;',
  'vec2 layerUv(float k){ vec2 off=(uMouse-0.5)*k*uDpr*uAct/max(uRes,vec2(1.0)); vec2 m=vec2(uMarginX,uMarginY); return clamp(m+vUv*(1.0-2.0*m)+off,0.002,0.998); }',
  'void main(){',
  '  vec2 R=uRes/max(uDpr,0.5);',
  '  float asp=R.x/max(R.y,1.0);',
  '  float qNorm=clamp(uQuality/3.0,0.0,1.0);',
  '  vec2 px=vec2(uPxX,uPxY);',
  '  vec2 uv=layerUv(12.0);',
  '  vec3 paint=texture(uPaint,uv).rgb;',
  '  float hC=texture(uRelief,uv).r;',
  '  float hL=texture(uRelief,uv-vec2(px.x,0.0)).r;',
  '  float hR=texture(uRelief,uv+vec2(px.x,0.0)).r;',
  '  float hD=texture(uRelief,uv-vec2(0.0,px.y)).r;',
  '  float hU=texture(uRelief,uv+vec2(0.0,px.y)).r;',
  '  float gx=hL-hR;',
  '  float gy=hD-hU;',
  '  float lap=hC-0.25*(hL+hR+hD+hU);',
  '  if(uQuality>=2.5){',
  '    float hTL=texture(uRelief,uv+vec2(-px.x,px.y)).r;',
  '    float hTR=texture(uRelief,uv+vec2(px.x,px.y)).r;',
  '    float hBL=texture(uRelief,uv+vec2(-px.x,-px.y)).r;',
  '    float hBR=texture(uRelief,uv+vec2(px.x,-px.y)).r;',
  '    gx=gx*0.5+0.25*((hTL+hBL)-(hTR+hBR));',
  '    gy=gy*0.5+0.25*((hBL+hBR)-(hTL+hTR));',
  '    lap=hC-(0.15*(hL+hR+hD+hU)+0.10*(hTL+hTR+hBL+hBR));',
  '  }',
  '  vec2 scr=agFragCoord()/max(uDpr,1.0);',
  '  float toothFade=mix(0.68,1.0,clamp((uDpr-0.5)*2.0,0.0,1.0));',
  '  float weave=sin(scr.x*1.45)*sin(scr.y*1.45);',
  '  if(uQuality>=1.5){',
  '    float hiWeave=smoothstep(1.15,1.65,uDpr);',
  '    weave+=hiWeave*0.22*(sin(scr.x*2.9+0.7)*0.5+sin(scr.y*2.9+1.9)*0.5);',
  '  }',
  '  float tooth=weave*(uDark>0.5?0.011:0.015)*toothFade;',
  '  float nGain=mix(2.35,2.85,qNorm);',
  '  vec3 N=normalize(vec3(gx*nGain,gy*nGain,1.0));',
  '  vec2 lightPos=mix(vec2(0.28,0.78),uMouse,uAct*0.75);',
  '  vec3 L=normalize(vec3((lightPos-vUv)*vec2(asp,1.0),0.72));',
  '  vec3 H=normalize(L+vec3(0.0,0.0,1.0));',
  '  float diff=dot(N,L);',
  '  float ndh=max(dot(N,H),1e-5);',
  '  float spec=pow(ndh,mix(18.0,28.0,qNorm))*smoothstep(0.18,0.85,hC);',
  '  if(uQuality>=1.5){',
  '    spec+=pow(ndh,56.0)*smoothstep(0.48,0.92,hC)*0.32*smoothstep(1.0,3.0,uQuality);',
  '  }',
  '  float groove=clamp(lap*0.42,-0.06,0.07)*qNorm;',
  '  float ridgeLight=clamp((diff-0.65)*0.45,-0.14,0.18)+groove;',
  '  vec3 lin=pow(max(paint,vec3(1e-5)),vec3(2.2));',
  '  if(uDark>0.5){',
  '    float curDist=length((vUv-uMouse)*vec2(asp,1.0));',
  '    float spot=1.0+uAct*0.24*exp(-curDist*curDist/(0.28*0.28));',
  '    lin=lin*(1.0+ridgeLight*1.35+tooth)*spot;',
  '    lin+=vec3(0.98,0.82,0.54)*spec*0.14*spot;',
  '  }else{',
  '    lin=lin*(1.0+ridgeLight*0.92+tooth);',
  '    lin+=vec3(1.0,0.97,0.88)*spec*0.16;',
  '  }',
  '  o=vec4(outLin(lin),1.0);',
  '}'
].join('\n');

var createLiveScene =
  ctx && typeof ctx.createLiveScene === 'function'
    ? ctx.createLiveScene
    : typeof agLiveScene === 'function'
      ? agLiveScene
      : null;
if (typeof createLiveScene !== 'function') {
  throw new Error('[agyprism] live scene engine missing in monolith theme hook ctx');
}

var scene = createLiveScene(ctx, {
  id: 'monolith',
  staticIdle: true,
  canonicalSize: { w: 1920, h: 1080 },
  framing: { minAspect: 1.45, maxAspect: 2.1, focalX: CLEAR_CX, focalY: CLEAR_CY },
  fragment: function () { return PAINTING_FRAGMENT; },
  build: buildPainting,
  onSync: function (info) {
    if (info && (info.mode === 'dark' || info.mode === 'light')) {
      currentStripMode = info.mode;
    }
    if (info.plugin) {
      clearImpastoStrip();
      return;
    }
    stripMounted = true;
    if (!info.hole) ensureImpastoStrip(resolveCurrentMode());
  },
  onMode: function (mode) {
    currentStripMode = mode === 'dark' ? 'dark' : 'light';
  },
  onUnmount: function () {
    stripMounted = false;
    clearImpastoStrip();
  }
});

return scene;
