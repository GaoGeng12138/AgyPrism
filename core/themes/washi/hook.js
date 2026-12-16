// 宣纸朱砂 (Washi) runtime hook — compiled into THEME_HOOKS["washi"] = function(ctx) { ... }
// Home, rendered live behind the UI by the shared scene engine (runtime/24-live-scene.js):
//   Dark  "古卷泼墨" — candlelit smoked silk with a soft warm luster, pine-soot ink diffusion, two layers of gold-powder
//         veins that drift in a slow loop and gather toward the hand, a weathered Song double vermilion border,
//         reverse-bleed calligraphy and carved collector seals.
//   Light "穿云" — an ink-wash landscape on sunlit Xuan; classical poems in vertical columns drift toward the viewer.
// Greeting: a cinnabar seal host attribute styled by base.css (the ink-plum composer crest is pure CSS in base.css).

const SEAL_ATTR = 'data-ag-washi-seal-host';

const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
const rootEl = safeCtx.root || (typeof document !== 'undefined' ? document.documentElement : null);
const doc = (rootEl && rootEl.ownerDocument) || (typeof document !== 'undefined' ? document : null);
const win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);
const isPlugin = Boolean(safeCtx.isPluginFrame) || Boolean(rootEl && typeof rootEl.getAttribute === 'function' && rootEl.getAttribute('data-ag-page-type') === 'plugin');

let sealHost = null;
let lastQuietKey = '';
let sceneApi = null;

function clearSealHost() {
  if (sealHost) {
    try { sealHost.removeAttribute(SEAL_ATTR); } catch (e) {}
    sealHost = null;
  }
  try {
    if (doc && typeof doc.querySelectorAll === 'function') {
      const stale = doc.querySelectorAll('[' + SEAL_ATTR + ']');
      for (let i = 0; i < stale.length; i++) {
        stale[i].removeAttribute(SEAL_ATTR);
      }
    }
  } catch (e) {}
}

function syncHeroSeal() {
  if (!isMounted() || isPlugin || !doc || doc.hidden) return;
  if (sealHost && !sealHost.isConnected) {
    sealHost = null;
  }
  try {
    const greeting = doc.querySelector('[data-testid="home-greeting"]');
    if (!greeting) {
      if (sealHost) clearSealHost();
      return;
    }
    const isHeading = typeof greeting.matches === 'function' && greeting.matches('h1, h2, h3, p, span');
    const childHeading = isHeading
      ? greeting
      : typeof greeting.querySelector === 'function'
        ? greeting.querySelector('h1, h2')
        : null;
    const target = childHeading || greeting;
    if (!target || sealHost === target) return;
    if (sealHost) {
      try { sealHost.removeAttribute(SEAL_ATTR); } catch (e) {}
    }
    target.setAttribute(SEAL_ATTR, '1');
    sealHost = target;
  } catch (e) {}
}

function isMounted() {
  return Boolean(sceneApi && sceneApi.isMounted());
}

function clearExtras() {
  lastQuietKey = '';
  clearSealHost();
  if (xuanFontTimer && win && typeof win.clearTimeout === 'function') {
    try { win.clearTimeout(xuanFontTimer); } catch (e) {}
  }
  xuanFontTimer = 0;
  if (xuanFont === 1) xuanFont = 0;
}

// ---- Live scene -------------------------------------------------------------------------------------------

// Organic handmade aged Xuan paper texture:
// R = tangled organic mulberry fibers (centered 128), G = aged tea-water foxing stains, B = antique cold-gold micro-flecks
function buildAgedXuanPaper(W, H, dpr, seed, kit) {
  const rng = kit.rng, mk = kit.canvas, cl = kit.cl;
  const rnd = rng(seed || 1122), u = H / 100;
  const c = mk(W, H);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = 'rgb(128,128,0)';
  g.fillRect(0, 0, W, H);
  g.lineCap = 'round';

  for (let i = 0; i < 40; i++) {
    const fx = rnd() * W, fy = rnd() * H, fr = (6 + rnd() * 22) * u;
    const isEdge = fx < W * 0.28 || fx > W * 0.78 || fy < H * 0.16 || fy > H * 0.84;
    const val = isEdge ? cl(168 + rnd() * 68) : cl(104 + rnd() * 48);
    const rg = g.createRadialGradient(fx, fy, 0, fx, fy, fr);
    rg.addColorStop(0.0, 'rgba(128,' + val + ',0,0.16)');
    rg.addColorStop(1.0, 'rgba(128,128,0,0.0)');
    g.fillStyle = rg;
    g.beginPath();
    g.arc(fx, fy, fr, 0, Math.PI * 2);
    g.fill();
  }

  const nFibers = Math.min(5400, Math.round((W * H) / (135 * dpr)));
  const buckets = [];
  for (let b = 0; b < 12; b++) buckets.push([]);
  for (let i = 0; i < nFibers; i++) {
    const x = rnd() * W, y = rnd() * H, an = rnd() * Math.PI * 2;
    const isLong = rnd() < 0.18;
    const len = isLong ? (2.2 + rnd() * 5.6) * u : (0.55 + rnd() * 2.0) * u;
    const bend = (rnd() - 0.5) * len * 0.68;
    const hi = rnd() < 0.52 ? 1 : 0;
    const mag = rnd();
    rnd(); // preserve deterministic PRNG sequence for mulberry fibers
    const lwR = rnd();
    const bi = hi * 6 + (mag < 0.5 ? 0 : 3) + (lwR < 0.34 ? 0 : lwR < 0.67 ? 1 : 2);
    const ca = Math.cos(an), sa = Math.sin(an);
    const ex = x + ca * len, ey = y + sa * len;
    buckets[bi].push(x, y, (x + ex) * 0.5 - sa * bend, (y + ey) * 0.5 + ca * bend, ex, ey);
  }
  const vVals = [92, 108, 148, 166];
  const lwVals = [Math.max(0.55, 0.36 * dpr), Math.max(0.55, 0.50 * dpr), Math.max(0.55, 0.66 * dpr)];
  for (let b = 0; b < 12; b++) {
    const pts = buckets[b];
    if (!pts.length) continue;
    const v = vVals[(b >= 6 ? 2 : 0) + ((b % 6) >= 3 ? 1 : 0)];
    g.strokeStyle = 'rgba(' + v + ',128,0,0.26)';
    g.lineWidth = lwVals[b % 3];
    g.beginPath();
    for (let k = 0; k < pts.length; k += 6) {
      g.moveTo(pts[k], pts[k + 1]);
      g.quadraticCurveTo(pts[k + 2], pts[k + 3], pts[k + 4], pts[k + 5]);
    }
    g.stroke();
  }
  return c;
}

function drawSquareSeal(ctx, cx, cy, w, h, ch1, ch2, rnd, u, col, poly) {
  const sx = cx - w / 2, sy = cy - h / 2;
  const jr = function () { return (rnd() - 0.5) * 0.12 * u; };
  ctx.save();
  ctx.fillStyle = col;
  poly(ctx, [[sx + jr(), sy + jr()], [sx + w + jr(), sy + jr()], [sx + w + jr(), sy + h + jr()], [sx + jr(), sy + h + jr()]]);
  ctx.fill();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.strokeStyle = '#000';
  ctx.lineWidth = Math.max(0.65, 0.10 * u);
  const pad = 0.14 * u;
  poly(ctx, [[sx + pad, sy + pad], [sx + w - pad, sy + pad], [sx + w - pad, sy + h - pad], [sx + pad, sy + h - pad]]);
  ctx.stroke();
  ctx.fillStyle = '#000';
  ctx.font = 'bold ' + Math.round(w * 0.64) + 'px "Songti SC","STSong",serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(ch1, cx, sy + h * 0.31);
  ctx.fillText(ch2, cx, sy + h * 0.71);
  for (let k = 0; k < 26; k++) {
    ctx.beginPath();
    ctx.arc(sx + rnd() * w, sy + rnd() * h, (0.04 + rnd() * 0.12) * u, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawOvalLeadSeal(ctx, cx, cy, rx, ry, ch1, ch2, rnd, u, col) {
  ctx.save();
  ctx.strokeStyle = col;
  ctx.lineWidth = Math.max(0.9, 0.16 * u);
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = col;
  ctx.font = 'bold ' + Math.round(rx * 1.15) + 'px "Songti SC","STSong",serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(ch1, cx, cy - ry * 0.34);
  ctx.fillText(ch2, cx, cy + ry * 0.36);
  ctx.globalCompositeOperation = 'destination-out';
  for (let k = 0; k < 16; k++) {
    ctx.beginPath();
    ctx.arc(cx + (rnd() - 0.5) * rx * 2.1, cy + (rnd() - 0.5) * ry * 2.1, (0.05 + rnd() * 0.11) * u, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function woodblockLine(ctx, x0, y0, x1, y1, lw, alpha, seed, u, noise2) {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const segs = Math.max(12, Math.round(dist / Math.max(1, 0.9 * u)));
  ctx.save();
  ctx.lineCap = 'round';
  const isVert = Math.abs(x1 - x0) < Math.abs(y1 - y0);
  const buckets = [[], [], [], []];
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs, t1 = (i + 1) / segs;
    const n = noise2(i * 0.24, seed);
    if (n < 0.14) continue;
    const jit0 = (noise2(i * 0.48, seed + 5.1) - 0.5) * 0.16 * u;
    const jit1 = (noise2((i + 1) * 0.48, seed + 5.1) - 0.5) * 0.16 * u;
    const ax = x0 + (x1 - x0) * t0 + (isVert ? jit0 : 0);
    const ay = y0 + (y1 - y0) * t0 + (isVert ? 0 : jit0);
    const bx = x0 + (x1 - x0) * t1 + (isVert ? jit1 : 0);
    const by = y0 + (y1 - y0) * t1 + (isVert ? 0 : jit1);
    const bi = n < 0.35 ? 0 : n < 0.56 ? 1 : n < 0.78 ? 2 : 3;
    buckets[bi].push(ax, ay, bx, by);
  }
  const nMid = [0.25, 0.46, 0.67, 0.89];
  for (let b = 0; b < 4; b++) {
    const pts = buckets[b];
    if (!pts.length) continue;
    const nm = nMid[b];
    ctx.strokeStyle = 'rgba(255,0,0,' + (alpha * (0.55 + 0.45 * nm)).toFixed(3) + ')';
    ctx.lineWidth = lw * (0.76 + 0.44 * nm);
    ctx.beginPath();
    for (let k = 0; k < pts.length; k += 4) {
      ctx.moveTo(pts[k], pts[k + 1]);
      ctx.lineTo(pts[k + 2], pts[k + 3]);
    }
    ctx.stroke();
  }
  ctx.restore();
}

// Builds uPaper (fibers/foxing) and uOverlay (R=weathered double border, G=outer-margin reverse-bleed script, B=carved seals)
function buildScroll(rawW, rawH, dpr, mode, kit) {
  const rng = kit.rng, noise2 = kit.noise2, mk = kit.canvas, poly = kit.poly;
  const k = Math.min(1, Math.sqrt(2.4e6 / Math.max(1, rawW * rawH)));
  const W = Math.max(1, Math.round(rawW * k)), H = Math.max(1, Math.round(rawH * k));
  const safeDpr = Math.max(1, (dpr || 1) * k);
  const rnd = rng(1122), u = H / 100;
  const X = function (x) { return x * W; };
  const Y = function (y) { return y * H; };

  const paper = buildAgedXuanPaper(W, H, safeDpr, 1122, kit);
  const ov = mk(W, H), oc = ov.getContext('2d');
  const tmpG = mk(W, H), tgc = tmpG.getContext('2d');
  const sealL = mk(W, H), sc = sealL.getContext('2d');
  oc.fillStyle = '#000';
  oc.fillRect(0, 0, W, H);

  // Weathered Song double vermilion border drawn directly into R channel of ov.
  const mL = X(0.026), mR = X(0.974), mT = Y(0.068), mB = Y(0.944);
  const gap = Math.max(2.4, 0.52 * u);
  const thickW = Math.max(1.25, 0.24 * u), thinW = Math.max(0.7, 0.12 * u);

  woodblockLine(oc, mL, mT, mR, mT, thickW, 0.50, 1.1, u, noise2);
  woodblockLine(oc, mL, mB, mR, mB, thickW, 0.50, 2.2, u, noise2);
  woodblockLine(oc, mL, mT, mL, mB, thickW, 0.56, 3.3, u, noise2);
  woodblockLine(oc, mR, mT, mR, mB, thickW, 0.56, 4.4, u, noise2);
  woodblockLine(oc, mL + gap, mT + gap, mR - gap, mT + gap, thinW, 0.34, 5.5, u, noise2);
  woodblockLine(oc, mL + gap, mB - gap, mR - gap, mB - gap, thinW, 0.34, 6.6, u, noise2);
  woodblockLine(oc, mL + gap, mT + gap, mL + gap, mB - gap, thinW, 0.38, 7.7, u, noise2);
  woodblockLine(oc, mR - gap, mT + gap, mR - gap, mB - gap, thinW, 0.38, 8.8, u, noise2);

  // Spine divider tucked inside sidebar right edge + faint far-right column ticks (keeps center 100% open)
  const sx = X(0.194);
  woodblockLine(oc, sx, mT + gap, sx, mB - gap, thinW * 0.9, 0.28, 13.4, u, noise2);
  woodblockLine(oc, X(0.918), mT + gap, X(0.918), mB - gap, thinW * 0.85, 0.26, 15.2, u, noise2);
  woodblockLine(oc, X(0.864), mT + gap, X(0.864), mB - gap, thinW * 0.85, 0.16, 17.8, u, noise2);

  // Faint outer-margin vertical calligraphy bleeding softly from reverse side (透背墨影)
  const fs = Math.max(11, Math.round(2.35 * u));
  tgc.font = fs + 'px "Songti SC","STSong",serif';
  tgc.textAlign = 'center';
  tgc.textBaseline = 'top';
  const marginCols = [
    { x: 0.068, y: 0.14, txt: '清风徐来水波不兴白露横江水光接天', a: 0.42 },
    { x: 0.128, y: 0.18, txt: '浩浩乎如冯虚御风而不知其所止', a: 0.32 },
    { x: 0.946, y: 0.18, txt: '惟江上之清风与山间之明月取之无禁', a: 0.40 },
    { x: 0.892, y: 0.14, txt: '造物者之无尽藏也而吾与子之所共适', a: 0.26 }
  ];
  for (let ci = 0; ci < marginCols.length; ci++) {
    const col = marginCols[ci];
    const chars = Array.from(col.txt);
    for (let i = 0; i < chars.length; i++) {
      const cy = Y(col.y) + i * fs * 1.28;
      if (cy > mB - fs * 1.2) break;
      const n = 0.60 + 0.40 * noise2(col.x * 20, i * 0.65);
      tgc.fillStyle = 'rgba(0,255,0,' + (col.a * n).toFixed(3) + ')';
      tgc.fillText(chars[i], X(col.x), cy);
    }
  }

  // Hand-carved collector's cinnabar seals (引首椭圆印 + 左下/右下藏书方印)
  drawOvalLeadSeal(sc, X(0.946), Y(0.118), 0.95 * u, 1.85 * u, '墨', '缘', rnd, u, 'rgba(0,0,255,0.88)');
  drawSquareSeal(sc, X(0.082), Y(0.848), 2.35 * u, 4.10 * u, '宣', '和', rnd, u, 'rgba(0,0,255,0.92)', poly);
  drawSquareSeal(sc, X(0.892), Y(0.858), 2.10 * u, 3.65 * u, '墨', '韵', rnd, u, 'rgba(0,0,255,0.88)', poly);

  // Additive RGB channel pack (R=border, G=ghosted script cropped to outer margins, B=seals)
  oc.globalCompositeOperation = 'lighter';
  oc.save();
  oc.filter = 'blur(' + Math.max(0.7, 0.16 * u) + 'px)';
  const lwStrip = Math.min(W, Math.ceil(W * 0.20));
  const rxStrip = Math.max(0, Math.floor(W * 0.82));
  const rwStrip = W - rxStrip;
  oc.drawImage(tmpG, 0, 0, lwStrip, H, 0, 0, lwStrip, H);
  oc.drawImage(tmpG, rxStrip, 0, rwStrip, H, rxStrip, 0, rwStrip, H);
  oc.filter = 'none';
  oc.restore();
  oc.drawImage(sealL, 0, 0);
  oc.globalCompositeOperation = 'source-over';

  return { tex: { uPaper: paper, uOverlay: ov } };
}


var SCROLL_FRAGMENT = [
  'uniform sampler2D uPaper;',
  'uniform sampler2D uOverlay;',
  'float fbm6(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<6;i++){ s+=a*vn(p); p=mat2(1.62,1.18,-1.18,1.62)*p; a*=0.5; } return s; }',
  'mat2 r2(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }',
  'float sq(float x){ return x*x; }',
  'vec2 goldFacet(vec2 c){ vec3 N=normalize(vec3((h22(c)-0.5)*1.15,1.0)); float d1=max(dot(N,vec3(-0.1753,0.1444,0.9739)),0.0), d2=max(dot(N,vec3(0.2071,-0.1139,0.9717)),0.0); return vec2(smoothstep(0.42,0.92,pow(d1,5.5)*0.65+pow(d2,6.5)*0.35),smoothstep(0.72,0.97,max(pow(d1,10.0),pow(d2,11.0)*0.92))); }',
  '// Powder carried along dir. Two phases half a cycle apart cross-fade and each reseeds while invisible, so the drift never stretches the pattern. x: clump density, yz: facet glints, which pick one phase per pixel instead of blending so they keep their sparkle mid-fade.',
  'vec3 goldFlow(vec2 F, vec2 dir, float span, float t, float seed){',
  '  float ph=t*0.2+seed, a=fract(ph), b=fract(ph+0.5), w=1.0-abs(2.0*a-1.0);',
  '  vec2 sa=vec2(37.0,17.0)*mod(floor(ph),61.0), sb=vec2(29.0,53.0)*mod(floor(ph+0.5),61.0);',
  '  vec2 Fa=F-dir*(a-0.5)*span, Fb=F-dir*(b-0.5)*span;',
  '  float ca=vn(Fa*(0.08/uDpr)+sa), cb=vn(Fb*(0.08/uDpr)+sb);',
  '  float c=clamp((mix(cb,ca,w)-0.5)*inversesqrt(w*w+(1.0-w)*(1.0-w))+0.5,0.0,1.0);',
  '  float pick=step(h22(floor(F)+vec2(5.0,91.0)+seed*13.0).y,w);',
  '  return vec3(c,mix(goldFacet(floor(Fb)+sb*7.0),goldFacet(floor(Fa)+sa*7.0),pick));',
  '}',
  'vec3 goldRoll(vec3 c){ float m=max(c.r,max(c.g,c.b)); float k=0.78; if(m<=k) return c; float nm=k+(1.0-k)*(m-k)/((m-k)+(1.0-k)); return mix(c*(nm/m),vec3(nm,nm*0.90,nm*0.58),clamp((m-1.15)*0.34,0.0,0.40)); }',
  'void main(){',
  '  vec2 R=uRes/uDpr, P=agFragCoord()/uDpr, uv=vUv, px=1.0/uRes;',
  '  float asp=R.x/R.y, t=uTime;',
  '  vec3 pap=texture(uPaper,uv).rgb;',
  '  float fib=pap.r-0.5, fox=pap.g, goldDust=pap.b;',
  '  float fx=texture(uPaper,uv+vec2(px.x*1.4,0.0)).r-texture(uPaper,uv-vec2(px.x*1.4,0.0)).r;',
  '  float fy=texture(uPaper,uv+vec2(0.0,px.y*1.4)).r-texture(uPaper,uv-vec2(0.0,px.y*1.4)).r;',
  '  float deckle=(fbm(vec2(P.x*0.008,P.y*0.13))-0.5)*0.10;',
  '  float pulp=(vn(P*0.38)-0.5)*0.50+(vn(r2(0.77)*P*0.92)-0.5)*0.40;',
  '  vec3 Npap=normalize(vec3(-fx*1.4,-fy*1.4,1.0));',
  '  float flicker=0.975+0.025*sin(t*2.6)*sin(t*1.4+0.9);',
  '  vec2 amb=vec2(0.32+0.34*cos(t*0.032),0.58+0.22*sin(t*0.022));',
  '  vec2 lp=mix(amb,uMouse,uAct);',
  '  vec3 L=normalize(vec3((lp-uv)*vec2(asp,1.0),0.42));',
  '  vec3 H=normalize(L+vec3(0.0,0.0,1.0));',
  '  float ld=length((uv-lp)*vec2(asp,1.0));',
  '  float near=exp(-ld*ld/(0.32*0.32))*flicker;',
  '  vec2 curVec=(uv-uMouse)*vec2(asp,1.0);',
  '  vec2 curPush=curVec*exp(-dot(curVec,curVec)*9.0)*0.038*uAct;',
  '  vec2 p=(uv-vec2(0.34,0.48))*vec2(asp,1.0)*1.38-curPush;',
  '  float slow=524.0*0.0095;',
  '  vec2 q=vec2(fbm6(p+vec2(1.4,2.8)+vec2(slow*0.52,-slow*0.34)),fbm6(p+vec2(6.3,4.1)+vec2(-slow*0.40,slow*0.46)));',
  '  vec2 r=vec2(fbm6(p+1.82*q+vec2(2.7,8.9)+vec2(slow*0.26,slow*0.20)),fbm6(p+1.82*q+vec2(9.1,1.6)+vec2(-slow*0.24,-slow*0.28)));',
  '  vec2 cap=vec2(fib,pulp*0.25+deckle)*0.056;',
  '  float f=fbm6(p+2.12*r+cap);',
  '  float f2=fbm(p*1.65-1.32*q+vec2(3.5,6.2)+cap*1.4);',
  '  float centerR=length((uv-vec2(0.56,0.50))*vec2(asp*0.84,1.06));',
  '  float rimEnergy=smoothstep(0.14,0.84,centerR);',
  '  float leftFlow=exp(-sq((uv.x-0.12)/0.28));',
  '  vec2 rTop=(uv-vec2(0.90,0.20))*vec2(asp,1.0);',
  '  vec2 rBot=(uv-vec2(0.88,0.84))*vec2(asp,1.0);',
  '  float rightFlow=exp(-dot(rTop,rTop)*2.1)+exp(-dot(rBot,rBot)*2.2)*0.72;',
  '  float zoneRich=clamp(0.28+0.72*rimEnergy+0.48*leftFlow+0.36*rightFlow,0.0,1.28);',
  '  float wash1=smoothstep(0.26,0.70,f);',
  '  float waterEdge1=exp(-sq((f-0.43)/0.026));',
  '  float waterEdge2=exp(-sq((f-0.61)/0.020));',
  '  float capRing=clamp(waterEdge1*0.62+waterEdge2*0.46,0.0,0.88);',
  '  float darkCurl=smoothstep(0.52,0.82,f*0.62+(1.0-r.y)*0.48);',
  '  float vermPocket=smoothstep(0.54,0.84,q.y)*smoothstep(0.42,0.76,f2)*(0.20+0.95*leftFlow+0.55*rightFlow);',
  '  float gran=(vn(P*0.72+r*2.8)-0.5)*0.14+fib*0.20+deckle+pulp*0.07;',
  '  float bandF=smoothstep(0.36,0.65,f)*(1.0-smoothstep(0.52,0.79,f));',
  '  float bandF2=smoothstep(0.42,0.70,f2)*(1.0-smoothstep(0.56,0.84,f2));',
  '  float veinBreak=smoothstep(0.30,0.68,vn(p*4.6+r*2.2));',
  '  float rimScale=0.26+0.86*rimEnergy;',
  '  vec3 ov=texture(uOverlay,uv).rgb;',
  '  float ruleAmt=clamp(ov.r*(0.78+fib*0.48),0.0,1.0);',
  '  float ghostAmt=clamp(ov.g*(0.76+fib*0.45),0.0,1.0);',
  '  float sealAmt=clamp(ov.b*(0.86+fib*0.45),0.0,1.0);',
  '  vec3 col;',
  '  vec3 agedPaper=vec3(0.022,0.0175,0.0135);',
  '  vec3 parchmentHi=vec3(0.064,0.049,0.033);',
  '  vec3 teaInkWash=vec3(0.042,0.030,0.020);',
  '  vec3 denseInk=vec3(0.010,0.0088,0.0086);',
  '  vec3 charredInk=vec3(0.0028,0.0025,0.0026);',
  '  vec3 antiqueVerm=vec3(0.155,0.025,0.015);',
  '  col=mix(agedPaper,parchmentHi*0.62,smoothstep(0.24,0.78,q.x)*(0.55+0.45*zoneRich));',
  '  col=mix(col,vec3(0.032,0.021,0.012),clamp((fox-0.5)*1.45,0.0,0.58));',
  '  col=mix(col,mix(teaInkWash,denseInk,smoothstep(0.35,0.76,r.x))*(0.85+0.35*zoneRich),wash1*0.84);',
  '  col+=parchmentHi*waterEdge1*0.42*zoneRich;',
  '  col=mix(col,charredInk,darkCurl*0.76);',
  '  col*=(1.0-capRing*0.36);',
  '  col=mix(col,antiqueVerm*(0.72+0.48*near),clamp(vermPocket*0.74,0.0,0.68));',
  '  col*=(1.0+gran*0.72);',
  '  float wA=0.011*1.12*1.15, wB=0.0085*1.12*1.15;',
  '  // One 120 s loop moves the gold across the paper and back: the vein levels sweep through neighbouring contours (the',
  '  // spatial phase turns that into a travelling wave), the bands that allow gold slide over the washes, and the gaps',
  '  // circle. Every rate is a whole multiple of the loop, so the scene returns to where it started.',
  '  float loopT=uTime*0.05236;',
  '  float dA=r.x-(0.51+0.08*sin(loopT*2.0+5.0*f2)), dB=q.y-(0.49+0.06*sin(loopT+5.0*f+1.7));',
  '  float sA=0.08*sin(loopT+4.0*q.x), sB=0.08*cos(loopT+4.0*r.y);',
  '  float bandA=smoothstep(0.36+sA,0.65+sA,f)*(1.0-smoothstep(0.52+sA,0.79+sA,f));',
  '  float bandB=smoothstep(0.42+sB,0.70+sB,f2)*(1.0-smoothstep(0.56+sB,0.84+sB,f2));',
  '  float brk=smoothstep(0.30,0.68,vn(p*4.6+r*2.2+1.2*vec2(cos(loopT),sin(loopT))));',
  '  float envA=bandA*brk*rimScale, envB=bandB*brk*rimScale;',
  '  vec2 gA=vec2(dFdx(dA),dFdy(dA)), gB=vec2(dFdx(dB),dFdy(dB));',
  '  // The hand guides rather than stirs: within a soft reach each vein gathers its powder on the side facing the hand',
  '  // (the front more than the back) and the powder along it drifts toward the hand. No vein is moved.',
  '  vec2 toHand=uMouse*R-P; float hd=length(toHand);',
  '  float guide=uAct*exp(-sq(hd/220.0));',
  '  vec2 hDir=toHand/max(hd,1.0);',
  '  float leanA=1.0+0.55*guide*clamp(dA/wA*dot(normalize(gA+1e-9),hDir),-1.0,1.0);',
  '  float leanB=1.0+0.30*guide*clamp(dB/wB*dot(normalize(gB+1e-9),hDir),-1.0,1.0);',
  '  float pA=exp(-sq(dA/wA))*envA*leanA;',
  '  float pB=exp(-sq(dB/wB))*envB*leanB;',
  '  float lift=clamp(exp(-sq(dA/(wA*2.4)))*envA-pA*1.15,0.0,1.0)*0.22;',
  '  float goldMask=0.0;',
  '  if(pA+pB+lift>0.002){',
  '    float spreadA=clamp(sqrt(length(gA)*uDpr*5.0/wA),0.34,1.0);',
  '    float spreadB=clamp(sqrt(length(gB)*uDpr*4.0/wB),0.34,1.0);',
  '    vec2 F=agFragCoord();',
  '    vec2 tA=normalize(vec2(-gA.y,gA.x)+1e-7), tB=normalize(vec2(gB.y,-gB.x)+1e-7);',
  '    vec3 flA=goldFlow(F,tA,(36.0+30.0*dot(tA,hDir)*guide)*uDpr,uTime,0.0);',
  '    vec3 flB=goldFlow(F,tB,(14.0+12.0*dot(tB,hDir)*guide)*uDpr,uTime,0.37);',
  '    float grain=h22(floor(agFragCoord())).y;',
  '    const mat2 R073=mat2(0.7452,-0.6669,0.6669,0.7452);',
  '    float fineCloud=vn(P*1.15+r*2.0)*0.58+vn(R073*P*1.95)*0.42;',
  '    vec2 wv=(uv-vec2(0.28,0.42))*vec2(asp*0.70,0.95);',
  '    float shade=0.78+0.34*exp(-dot(wv,wv)*1.10);',
  '    vec3 backGold=vec3(0.54,0.33,0.052)*1.24;',
  '    vec3 bodyGold=vec3(1.04,0.69,0.115)*1.24;',
  '    vec3 dustGlint=vec3(1.46,1.08,0.320)*1.24;',
  '    vec3 topSpark=vec3(1.82,1.46,0.640)*1.24;',
  '    float backDensity=pB*spreadB*(0.5+flB.x);',
  '    float backMask=clamp(backDensity*(0.76+0.28*fineCloud)*0.66,0.0,0.70);',
  '    vec3 backCol=(mix(backGold*0.86,bodyGold*0.66,fineCloud*0.62+flB.y*0.38)+dustGlint*flB.z*0.10)*(0.76*shade);',
  '    col=mix(col,backCol,backMask);',
  '    col*=1.0-lift;',
  '    float midFacet=flA.y, hiCrystal=flA.z;',
  '    float frontDensity=clamp((pA*spreadA*0.96+pB*spreadB*0.12)*(0.5+flA.x),0.0,1.0);',
  '    float fringeDust=clamp(frontDensity*(0.76+0.34*midFacet)+smoothstep(0.08,0.45,frontDensity)*hiCrystal*0.28,0.0,1.0);',
  '    float frontMask=clamp(mix(fringeDust,frontDensity,smoothstep(0.45,0.88,frontDensity))*(0.62+0.48*grain)*0.90,0.0,0.86);',
  '    vec3 frontCol=mix(backGold*0.96,bodyGold*1.06,smoothstep(0.10,0.62,frontDensity))*(0.90*shade)+dustGlint*midFacet*(0.34+0.30*frontDensity)*shade+topSpark*hiCrystal*(0.38+0.46*frontDensity)*shade;',
  '    col=mix(col,frontCol,frontMask);',
  '    goldMask=clamp(frontMask*(0.45+0.55*frontDensity)*(1.0-max(ruleAmt*0.85,sealAmt*0.95)),0.0,1.0);',
  '  }',
  '  col=mix(col,col*0.38+vec3(0.003,0.0025,0.0025),ghostAmt*0.74);',
  '  vec3 ruleCol=vec3(0.34,0.055,0.030)*(0.76+0.45*near);',
  '  col=mix(col,ruleCol,ruleAmt*0.68);',
  '  col=mix(col,vec3(0.48,0.058,0.028)*(0.78+0.44*near),sealAmt*0.90);',
  '  if(goldMask>0.01){ float sheen=pow(max(dot(Npap,H),0.0),10.0); col+=(vec3(0.60,0.40,0.075)*(0.08+0.60*near)+vec3(0.94,0.72,0.22)*sheen*(0.06+0.26*near))*goldMask; }',
  '  col=goldRoll(col);',
  '  float papDiff=1.0+(dot(Npap,L)-L.z)*0.48;',
  '  vec2 hs=(H.xy-Npap.xy*H.z)/vec2(0.30,0.11);',
  '  float soak=0.45+0.55*smoothstep(0.004,0.040,dot(col,vec3(0.3333)));',
  '  float papSheen=exp(-dot(hs,hs))*0.020*(0.30+0.90*near)*soak*(1.0-clamp(goldMask*1.6,0.0,1.0));',
  '  col=col*papDiff*(0.92+0.36*near)+vec3(1.0,0.80,0.54)*papSheen;',
  '  col*=(1.0-0.22*exp(-centerR*centerR*3.8));',
  '  o=vec4(outLin(col),1.0);',
  '}'
].join('\n');

var SCROLL_STATIC_FRAGMENT = [
  'uniform sampler2D uPaper;',
  'uniform sampler2D uOverlay;',
  'float fbm6(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<6;i++){ s+=a*vn(p); p=mat2(1.62,1.18,-1.18,1.62)*p; a*=0.5; } return s; }',
  'mat2 r2(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }',
  'float sq(float x){ return x*x; }',
  'vec2 goldFacet(vec2 c){ vec3 N=normalize(vec3((h22(c)-0.5)*1.15,1.0)); float d1=max(dot(N,vec3(-0.1753,0.1444,0.9739)),0.0), d2=max(dot(N,vec3(0.2071,-0.1139,0.9717)),0.0); return vec2(smoothstep(0.42,0.92,pow(d1,5.5)*0.65+pow(d2,6.5)*0.35),smoothstep(0.72,0.97,max(pow(d1,10.0),pow(d2,11.0)*0.92))); }',
  '// Powder carried along dir. Two phases half a cycle apart cross-fade and each reseeds while invisible, so the drift never stretches the pattern. x: clump density, yz: facet glints, which pick one phase per pixel instead of blending so they keep their sparkle mid-fade.',
  'vec3 goldFlow(vec2 F, vec2 dir, float span, float t, float seed){',
  '  float ph=t*0.2+seed, a=fract(ph), b=fract(ph+0.5), w=1.0-abs(2.0*a-1.0);',
  '  vec2 sa=vec2(37.0,17.0)*mod(floor(ph),61.0), sb=vec2(29.0,53.0)*mod(floor(ph+0.5),61.0);',
  '  vec2 Fa=F-dir*(a-0.5)*span, Fb=F-dir*(b-0.5)*span;',
  '  float ca=vn(Fa*(0.08/uDpr)+sa), cb=vn(Fb*(0.08/uDpr)+sb);',
  '  float c=clamp((mix(cb,ca,w)-0.5)*inversesqrt(w*w+(1.0-w)*(1.0-w))+0.5,0.0,1.0);',
  '  float pick=step(h22(floor(F)+vec2(5.0,91.0)+seed*13.0).y,w);',
  '  return vec3(c,mix(goldFacet(floor(Fb)+sb*7.0),goldFacet(floor(Fa)+sa*7.0),pick));',
  '}',
  'void main(){',
  '  vec2 R=uRes/uDpr, P=agFragCoord()/uDpr, uv=vUv;',
  '  float asp=R.x/R.y, slow=uTime*0.0095;',
  '  vec3 pap=texture(uPaper,uv).rgb;',
  '  float fib=pap.r-0.5, fox=pap.g;',
  '  float deckle=(fbm(vec2(P.x*0.008,P.y*0.13))-0.5)*0.10;',
  '  float pulp=(vn(P*0.38)-0.5)*0.50+(vn(r2(0.77)*P*0.92)-0.5)*0.40;',
  '  vec2 p=(uv-vec2(0.34,0.48))*vec2(asp,1.0)*1.38;',
  '  vec2 q=vec2(fbm6(p+vec2(1.4,2.8)+vec2(slow*0.52,-slow*0.34)),fbm6(p+vec2(6.3,4.1)+vec2(-slow*0.40,slow*0.46)));',
  '  vec2 r=vec2(fbm6(p+1.82*q+vec2(2.7,8.9)+vec2(slow*0.26,slow*0.20)),fbm6(p+1.82*q+vec2(9.1,1.6)+vec2(-slow*0.24,-slow*0.28)));',
  '  vec2 cap=vec2(fib,pulp*0.25+deckle)*0.056;',
  '  float f=fbm6(p+2.12*r+cap);',
  '  float f2=fbm(p*1.65-1.32*q+vec2(3.5,6.2)+cap*1.4);',
  '  float centerR=length((uv-vec2(0.56,0.50))*vec2(asp*0.84,1.06));',
  '  float rimEnergy=smoothstep(0.14,0.84,centerR);',
  '  float leftFlow=exp(-sq((uv.x-0.12)/0.28));',
  '  vec2 rTop=(uv-vec2(0.90,0.20))*vec2(asp,1.0);',
  '  vec2 rBot=(uv-vec2(0.88,0.84))*vec2(asp,1.0);',
  '  float rightFlow=exp(-dot(rTop,rTop)*2.1)+exp(-dot(rBot,rBot)*2.2)*0.72;',
  '  float zoneRich=clamp(0.28+0.72*rimEnergy+0.48*leftFlow+0.36*rightFlow,0.0,1.28);',
  '  float wash1=smoothstep(0.26,0.70,f);',
  '  float waterEdge1=exp(-sq((f-0.43)/0.026));',
  '  float waterEdge2=exp(-sq((f-0.61)/0.020));',
  '  float capRing=clamp(waterEdge1*0.62+waterEdge2*0.46,0.0,0.88);',
  '  float darkCurl=smoothstep(0.52,0.82,f*0.62+(1.0-r.y)*0.48);',
  '  float vermPocket=smoothstep(0.54,0.84,q.y)*smoothstep(0.42,0.76,f2)*(0.20+0.95*leftFlow+0.55*rightFlow);',
  '  float gran=(vn(P*0.72+r*2.8)-0.5)*0.14+fib*0.20+deckle+pulp*0.07;',
  '  float bandF=smoothstep(0.36,0.65,f)*(1.0-smoothstep(0.52,0.79,f));',
  '  float bandF2=smoothstep(0.42,0.70,f2)*(1.0-smoothstep(0.56,0.84,f2));',
  '  float veinBreak=smoothstep(0.30,0.68,vn(p*4.6+r*2.2));',
  '  float rimScale=0.26+0.86*rimEnergy;',
  '  vec3 ov=texture(uOverlay,uv).rgb;',
  '  float ruleAmt=clamp(ov.r*(0.78+fib*0.48),0.0,1.0);',
  '  float ghostAmt=clamp(ov.g*(0.76+fib*0.45),0.0,1.0);',
  '  float sealAmt=clamp(ov.b*(0.86+fib*0.45),0.0,1.0);',
  '  vec3 col;',
  '  vec3 agedPaper=vec3(0.022,0.0175,0.0135);',
  '  vec3 parchmentHi=vec3(0.064,0.049,0.033);',
  '  vec3 teaInkWash=vec3(0.042,0.030,0.020);',
  '  vec3 denseInk=vec3(0.010,0.0088,0.0086);',
  '  vec3 charredInk=vec3(0.0028,0.0025,0.0026);',
  '  vec3 antiqueVerm=vec3(0.155,0.025,0.015);',
  '  col=mix(agedPaper,parchmentHi*0.62,smoothstep(0.24,0.78,q.x)*(0.55+0.45*zoneRich));',
  '  col=mix(col,vec3(0.032,0.021,0.012),clamp((fox-0.5)*1.45,0.0,0.58));',
  '  col=mix(col,mix(teaInkWash,denseInk,smoothstep(0.35,0.76,r.x))*(0.85+0.35*zoneRich),wash1*0.84);',
  '  col+=parchmentHi*waterEdge1*0.42*zoneRich;',
  '  col=mix(col,charredInk,darkCurl*0.76);',
  '  col*=(1.0-capRing*0.36);',
  '  col=mix(col,antiqueVerm*0.88,clamp(vermPocket*0.74,0.0,0.68));',
  '  col*=(1.0+gran*0.72);',
  '  float wA=0.011*1.12*1.15, wB=0.0085*1.12*1.15;',
  '  // One 120 s loop moves the gold across the paper and back: the vein levels sweep through neighbouring contours (the',
  '  // spatial phase turns that into a travelling wave), the bands that allow gold slide over the washes, and the gaps',
  '  // circle. Every rate is a whole multiple of the loop, so the scene returns to where it started.',
  '  float loopT=uTime*0.05236;',
  '  float dA=r.x-(0.51+0.08*sin(loopT*2.0+5.0*f2)), dB=q.y-(0.49+0.06*sin(loopT+5.0*f+1.7));',
  '  float sA=0.08*sin(loopT+4.0*q.x), sB=0.08*cos(loopT+4.0*r.y);',
  '  float bandA=smoothstep(0.36+sA,0.65+sA,f)*(1.0-smoothstep(0.52+sA,0.79+sA,f));',
  '  float bandB=smoothstep(0.42+sB,0.70+sB,f2)*(1.0-smoothstep(0.56+sB,0.84+sB,f2));',
  '  float brk=smoothstep(0.30,0.68,vn(p*4.6+r*2.2+1.2*vec2(cos(loopT),sin(loopT))));',
  '  float envA=bandA*brk*rimScale, envB=bandB*brk*rimScale;',
  '  vec2 gA=vec2(dFdx(dA),dFdy(dA)), gB=vec2(dFdx(dB),dFdy(dB));',
  '  // The hand guides rather than stirs: within a soft reach each vein gathers its powder on the side facing the hand',
  '  // (the front more than the back) and the powder along it drifts toward the hand. No vein is moved.',
  '  vec2 toHand=uMouse*R-P; float hd=length(toHand);',
  '  float guide=uAct*exp(-sq(hd/220.0));',
  '  vec2 hDir=toHand/max(hd,1.0);',
  '  float leanA=1.0+0.55*guide*clamp(dA/wA*dot(normalize(gA+1e-9),hDir),-1.0,1.0);',
  '  float leanB=1.0+0.30*guide*clamp(dB/wB*dot(normalize(gB+1e-9),hDir),-1.0,1.0);',
  '  float pA=exp(-sq(dA/wA))*envA*leanA;',
  '  float pB=exp(-sq(dB/wB))*envB*leanB;',
  '  float lift=clamp(exp(-sq(dA/(wA*2.4)))*envA-pA*1.15,0.0,1.0)*0.22;',
  '  float goldSpec=0.0;',
  '  if(pA+pB+lift>0.002){',
  '    float spreadA=clamp(sqrt(length(gA)*uDpr*5.0/wA),0.34,1.0);',
  '    float spreadB=clamp(sqrt(length(gB)*uDpr*4.0/wB),0.34,1.0);',
  '    vec2 F=agFragCoord();',
  '    vec2 tA=normalize(vec2(-gA.y,gA.x)+1e-7), tB=normalize(vec2(gB.y,-gB.x)+1e-7);',
  '    vec3 flA=goldFlow(F,tA,(36.0+30.0*dot(tA,hDir)*guide)*uDpr,uTime,0.0);',
  '    vec3 flB=goldFlow(F,tB,(14.0+12.0*dot(tB,hDir)*guide)*uDpr,uTime,0.37);',
  '    float grain=h22(floor(agFragCoord())).y;',
  '    const mat2 R073=mat2(0.7452,-0.6669,0.6669,0.7452);',
  '    float fineCloud=vn(P*1.15+r*2.0)*0.58+vn(R073*P*1.95)*0.42;',
  '    vec2 wv=(uv-vec2(0.28,0.42))*vec2(asp*0.70,0.95);',
  '    float shade=0.78+0.34*exp(-dot(wv,wv)*1.10);',
  '    vec3 backGold=vec3(0.54,0.33,0.052)*1.24;',
  '    vec3 bodyGold=vec3(1.04,0.69,0.115)*1.24;',
  '    vec3 dustGlint=vec3(1.46,1.08,0.320)*1.24;',
  '    vec3 topSpark=vec3(1.82,1.46,0.640)*1.24;',
  '    float backDensity=pB*spreadB*(0.5+flB.x);',
  '    float backMask=clamp(backDensity*(0.76+0.28*fineCloud)*0.66,0.0,0.70);',
  '    vec3 backCol=(mix(backGold*0.86,bodyGold*0.66,fineCloud*0.62+flB.y*0.38)+dustGlint*flB.z*0.10)*(0.76*shade);',
  '    col=mix(col,backCol,backMask);',
  '    col*=1.0-lift;',
  '    float midFacet=flA.y, hiCrystal=flA.z;',
  '    float frontDensity=clamp((pA*spreadA*0.96+pB*spreadB*0.12)*(0.5+flA.x),0.0,1.0);',
  '    float fringeDust=clamp(frontDensity*(0.76+0.34*midFacet)+smoothstep(0.08,0.45,frontDensity)*hiCrystal*0.28,0.0,1.0);',
  '    float frontMask=clamp(mix(fringeDust,frontDensity,smoothstep(0.45,0.88,frontDensity))*(0.62+0.48*grain)*0.90,0.0,0.86);',
  '    vec3 frontCol=mix(backGold*0.96,bodyGold*1.06,smoothstep(0.10,0.62,frontDensity))*(0.90*shade)+dustGlint*midFacet*(0.34+0.30*frontDensity)*shade+topSpark*hiCrystal*(0.38+0.46*frontDensity)*shade;',
  '    col=mix(col,frontCol,frontMask);',
  '    goldSpec=clamp(frontMask*(0.45+0.55*frontDensity)*(1.0-max(ruleAmt*0.85,sealAmt*0.95)),0.0,1.0);',
  '  }',
  '  col=mix(col,col*0.38+vec3(0.003,0.0025,0.0025),ghostAmt*0.74);',
  '  col=mix(col,vec3(0.34,0.055,0.030)*0.90,ruleAmt*0.68);',
  '  col=mix(col,vec3(0.48,0.058,0.028)*0.92,sealAmt*0.90);',
  '  o=vec4(col,goldSpec);',
  '}'
].join('\n');

var SCROLL_LIVE_FRAGMENT = [
  'uniform sampler2D uPaper;',
  'uniform sampler2D uStatic;',
  'vec3 goldRoll(vec3 c){ float m=max(c.r,max(c.g,c.b)); float k=0.78; if(m<=k) return c; float nm=k+(1.0-k)*(m-k)/((m-k)+(1.0-k)); return mix(c*(nm/m),vec3(nm,nm*0.90,nm*0.58),clamp((m-1.15)*0.34,0.0,0.40)); }',
  'void main(){',
  '  vec2 R=uRes/max(uDpr,1.0), uv=vUv, px=1.0/max(uRes,vec2(1.0));',
  '  float asp=R.x/max(R.y,1.0), t=uTime;',
  '  float flicker=0.975+0.025*sin(t*2.6)*sin(t*1.4+0.9);',
  '  vec2 amb=vec2(0.32+0.34*cos(t*0.032),0.58+0.22*sin(t*0.022));',
  '  vec2 lp=mix(amb,uMouse,uAct);',
  '  vec3 L=normalize(vec3((lp-uv)*vec2(asp,1.0),0.42));',
  '  vec3 H=normalize(L+vec3(0.0,0.0,1.0));',
  '  float ld=length((uv-lp)*vec2(asp,1.0));',
  '  float near=exp(-ld*ld/(0.32*0.32))*flicker;',
  '  vec2 curVec=(uv-uMouse)*vec2(asp,1.0);',
  '  vec2 curPush=curVec*exp(-dot(curVec,curVec)*9.0)*0.024*uAct;',
  '  vec2 sUv=clamp(uv-curPush,0.001,0.999);',
  '  vec4 st=texture(uStatic,sUv);',
  '  vec3 col=st.rgb;',
  '  float goldMask=st.a;',
  '  float fx=texture(uPaper,sUv+vec2(px.x*1.4,0.0)).r-texture(uPaper,sUv-vec2(px.x*1.4,0.0)).r;',
  '  float fy=texture(uPaper,sUv+vec2(0.0,px.y*1.4)).r-texture(uPaper,sUv-vec2(0.0,px.y*1.4)).r;',
  '  vec3 Npap=normalize(vec3(-fx*1.4,-fy*1.4,1.0));',
  '  if(goldMask>0.01){',
  '    float sheen=pow(max(dot(Npap,H),0.0),10.0);',
  '    col+=(vec3(0.60,0.40,0.075)*(0.08+0.60*near)+vec3(0.94,0.72,0.22)*sheen*(0.06+0.26*near))*goldMask;',
  '  }',
  '  col=goldRoll(col);',
  '  float papDiff=1.0+(dot(Npap,L)-L.z)*0.48;',
  '  vec2 hs=(H.xy-Npap.xy*H.z)/vec2(0.30,0.11);',
  '  float soak=0.45+0.55*smoothstep(0.004,0.040,dot(col,vec3(0.3333)));',
  '  float papSheen=exp(-dot(hs,hs))*0.020*(0.30+0.90*near)*soak*(1.0-clamp(goldMask*1.6,0.0,1.0));',
  '  col=col*papDiff*(0.92+0.36*near)+vec3(1.0,0.80,0.54)*papSheen;',
  '  float centerR=length((uv-vec2(0.56,0.50))*vec2(asp*0.84,1.06));',
  '  col*=(1.0-0.22*exp(-centerR*centerR*3.8));',
  '  o=vec4(outLin(col),1.0);',
  '}'
].join('\n');

// ---- Light scene: 穿云 -------------------------------------------------------------------------------------
// An ink-wash landscape on xuan paper. Classical poems hang in vertical columns to the right of the greeting and
// drift toward the viewer as if the camera slowly dollies forward, one poem at a time, each closed by its signature
// and seal.

var XUAN_HZN = 0.56;
var XUAN_FONT = '"AgWashiXing","Kaiti SC","STKaiti","KaiTi",serif';
var XUAN_POEMS = [
  ['王维', '空山新雨后天气晚来秋明月松间照清泉石上流竹喧归浣女莲动下渔舟随意春芳歇王孙自可留'],
  ['王维', '空山不见人但闻人语响返景入深林复照青苔上'],
  ['王维', '独坐幽篁里弹琴复长啸深林人不知明月来相照'],
  ['孟浩然', '春眠不觉晓处处闻啼鸟夜来风雨声花落知多少'],
  ['柳宗元', '千山鸟飞绝万径人踪灭孤舟蓑笠翁独钓寒江雪'],
  ['王之涣', '白日依山尽黄河入海流欲穷千里目更上一层楼'],
  ['杜甫', '两个黄鹂鸣翠柳一行白鹭上青天窗含西岭千秋雪门泊东吴万里船'],
  ['张继', '月落乌啼霜满天江枫渔火对愁眠姑苏城外寒山寺夜半钟声到客船'],
  ['苏轼', '横看成岭侧成峰远近高低各不同不识庐山真面目只缘身在此山中'],
  ['李白', '朝辞白帝彩云间千里江陵一日还两岸猿声啼不住轻舟已过万重山'],
  ['王维', '人闲桂花落夜静春山空月出惊山鸟时鸣春涧中'],
  ['贾岛', '松下问童子言师采药去只在此山中云深不知处'],
  ['杜牧', '远上寒山石径斜白云生处有人家停车坐爱枫林晚霜叶红于二月花'],
  ['李白', '日照香炉生紫烟遥看瀑布挂前川飞流直下三千尺疑是银河落九天'],
  ['王维', '渭城朝雨浥轻尘客舍青青柳色新劝君更尽一杯酒西出阳关无故人'],
  ['李白', '床前明月光疑是地上霜举头望明月低头思故乡'],
  ['陶渊明', '采菊东篱下悠然见南山山气日夕佳飞鸟相与还'],
  ['刘长卿', '日暮苍山远天寒白屋贫柴门闻犬吠风雪夜归人'],
  ['杜甫', '好雨知时节当春乃发生随风潜入夜润物细无声'],
  ['韦应物', '独怜幽草涧边生上有黄鹂深树鸣春潮带雨晚来急野渡无人舟自横']
];
var XUAN_SEALS = ['清风', '明月', '听雨', '闲云'];
var XUAN_LINES = XUAN_POEMS.map(function (p) {
  const s = Array.from(p[1]), n = s.length % 7 === 0 && s.length % 5 ? 7 : 5, ls = [];
  for (let i = 0; i < s.length; i += n) ls.push(s.slice(i, i + n));
  return { a: Array.from(p[0]), ls: ls };
});
// Each line leaves one beat after the previous one; the signature follows a little sooner and poems are separated
// by a longer rest. The dolly scales depth exponentially, so a poem's columns keep their proportions all the way in.
var XUAN_BEAT = 6.2;
var XUAN_QUEUE = (function () {
  const slots = [], starts = [];
  let t = 0;
  XUAN_LINES.forEach(function (p, pi) {
    let longest = 1;
    p.ls.forEach(function (l) { longest = Math.max(longest, l.length); });
    const cu = 0.095 * Math.min(1, 5.2 / longest);
    starts.push(t);
    p.ls.forEach(function (l) {
      slots.push({ t: t, l: l, pi: pi, cu: cu });
      t += XUAN_BEAT;
    });
    t -= XUAN_BEAT * 0.18;
    slots.push({ t: t, sig: p.a, pi: pi, cu: cu });
    t += XUAN_BEAT * 1.8;
  });
  return { slots: slots, period: t, starts: starts };
})();
var XUAN_DAY = Math.floor(Date.now() / 86400000);
var XUAN_MAXQ = 2048;
var XUAN_GL_NEEDS = [
  'createFramebuffer', 'bindFramebuffer', 'framebufferTexture2D', 'deleteFramebuffer', 'bufferSubData', 'enable',
  'disable', 'blendFunc', 'clear', 'clearColor', 'generateMipmap', 'getAttribLocation', 'uniform2f', 'uniform1f',
  'uniform1i', 'scissor'
];

var xuanFont = 0;
var xuanFontTimer = 0;
var xuanAtlas = (win && win.__agXuanAtlas) || null;
var xuanQuiet = [0.5, 0.36, 0.31, 0.065];
var xuanGpu = typeof WeakMap === 'function' ? new WeakMap() : null;
var xuanItemsScratch = [];
var xuanOccScratch = [];

function xuanSm(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function xuanHash(a, b) {
  const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

function xuanNoise1(x) {
  const i = Math.floor(x), f = x - i, a = xuanHash(i, 3.3), b = xuanHash(i + 1, 3.3);
  return a + (b - a) * f * f * (3 - 2 * f);
}

// Paper maps: R fibres (centred 128), G pulp clouds, B laid lines and chain lines, A broad cockling.
// Low-frequency pulp clouds (P) and broad cockling (K) render at 1/4 scale and upsample in the pack loop,
// cutting radial-gradient overdraw & readback memory by ~94%; fibre and laid strokes batch into style buckets.
function xuanPaper(w, h, dpr, kit) {
  const maxPx = (kit && kit.texMaxPixels) || 2.4e6;
  const texScale = (kit && kit.texScale) || 1;
  const edgeCap = 4096 / Math.max(1, w, h);
  const k = Math.min(1, texScale, edgeCap, Math.sqrt(maxPx / Math.max(1, w * h)));
  const pw = Math.max(1, Math.round(w * k)), ph = Math.max(1, Math.round(h * k)), s = Math.max(0.25, (dpr || 1) * k);
  const qw = Math.max(1, Math.round(pw * 0.25)), qh = Math.max(1, Math.round(ph * 0.25)), qs = s * 0.25;
  const hw = Math.max(1, Math.round(pw * 0.5)), hh = Math.max(1, Math.round(ph * 0.5)), hs = s * 0.5;
  const r = kit.rng(20261204);
  function layer(lw, lh) {
    const c = kit.canvas(lw, lh);
    return { c: c, g: c.getContext('2d') };
  }
  const F = layer(pw, ph), P = layer(hw, hh), Pq = layer(qw, qh), B = layer(pw, ph), K = layer(qw, qh);
  const f = F.g, p = P.g, pq = Pq.g, b = B.g, q = K.g;
  f.fillStyle = 'rgb(128,128,128)';
  f.fillRect(0, 0, pw, ph);
  f.lineCap = 'round';
  const n = Math.round(pw * ph / (520 * s * s));
  const fBuckets = [];
  for (let i = 0; i < 12; i++) fBuckets.push([]);
  for (let i = 0; i < n; i++) {
    const x = r() * pw, y = r() * ph, a = r() * 6.2832, long = r() < 0.12;
    const len = (long ? 26 + r() * 90 : 3 + r() * 15) * s, bend = (r() - 0.5) * len * 0.55;
    const bright = r() < 0.55 ? 1 : 0;
    const toneR = r(), alphaR = r(), lwR = r();
    const bi = bright * 6 + (toneR < 0.5 ? 0 : 3) + (lwR < 0.34 ? 0 : lwR < 0.67 ? 1 : 2);
    const ca = Math.cos(a), sa = Math.sin(a);
    const ex = x + ca * len, ey = y + sa * len;
    fBuckets[bi].push(x, y, (x + ex) * 0.5 - sa * bend, (y + ey) * 0.5 + ca * bend, ex, ey);
    void alphaR;
  }
  const fTone = [58, 86, 176, 212];
  const fLw = [0.55 * s, 0.78 * s, 1.0 * s];
  for (let bi = 0; bi < 12; bi++) {
    const pts = fBuckets[bi];
    if (!pts.length) continue;
    const v = fTone[(bi >= 6 ? 2 : 0) + ((bi % 6) >= 3 ? 1 : 0)];
    f.strokeStyle = 'rgba(' + v + ',' + v + ',' + v + ',0.46)';
    f.lineWidth = fLw[bi % 3];
    f.beginPath();
    for (let j = 0; j < pts.length; j += 6) {
      f.moveTo(pts[j], pts[j + 1]);
      f.quadraticCurveTo(pts[j + 2], pts[j + 3], pts[j + 4], pts[j + 5]);
    }
    f.stroke();
  }
  f.fillStyle = 'rgb(65,65,65)';
  f.beginPath();
  for (let i = 0; i < pw * ph / (30000 * s * s); i++) {
    r();
    const ex = r() * pw, ey = r() * ph, rx = (0.5 + r() * 1.3) * s, ry = (0.3 + r() * 0.5) * s, rot = r() * 3;
    f.moveTo(ex + rx, ey);
    f.ellipse(ex, ey, rx, ry, rot, 0, 6.3);
  }
  f.fill();

  pq.fillStyle = '#000';
  pq.fillRect(0, 0, qw, qh);
  for (let i = 0; i < 140; i++) {
    const x = r() * qw, y = r() * qh, rad = (30 + r() * 260) * qs, g = pq.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, 'rgba(255,255,255,' + (0.12 + r() * 0.28).toFixed(2) + ')');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    pq.fillStyle = g;
    pq.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  p.drawImage(Pq.c, 0, 0, hw, hh);
  const pDots = [[], [], []];
  for (let i = 0; i < pw * ph / (900 * s * s); i++) {
    const al = r(), dx = r() * hw, dy = r() * hh, dr = (1 + r() * 4) * hs;
    pDots[al < 0.34 ? 0 : al < 0.67 ? 1 : 2].push(dx, dy, dr);
  }
  const pAlphas = ['rgba(255,255,255,0.04)', 'rgba(255,255,255,0.09)', 'rgba(255,255,255,0.15)'];
  for (let bi = 0; bi < 3; bi++) {
    const pts = pDots[bi];
    if (!pts.length) continue;
    p.fillStyle = pAlphas[bi];
    p.beginPath();
    for (let j = 0; j < pts.length; j += 3) {
      p.moveTo(pts[j] + pts[j + 2], pts[j + 1]);
      p.arc(pts[j], pts[j + 1], pts[j + 2], 0, 6.3);
    }
    p.fill();
  }

  b.fillStyle = '#000';
  b.fillRect(0, 0, pw, ph);
  b.lineWidth = 0.9 * s;
  const bBuckets = [[], [], [], [], [], []];
  for (let y = 0; y < ph; y += 3.4 * s) {
    for (let x = 0; x < pw;) {
      const seg = (80 + r() * 260) * s;
      const al = r();
      const bi = Math.min(5, Math.floor(al * 6));
      bBuckets[bi].push(x, y + (r() - 0.5) * s, x + seg, y + (r() - 0.5) * s);
      x += seg;
    }
  }
  for (let bi = 0; bi < 6; bi++) {
    const pts = bBuckets[bi];
    if (!pts.length) continue;
    b.strokeStyle = 'rgba(255,255,255,' + (0.15 + ((bi + 0.5) / 6) * 0.55).toFixed(2) + ')';
    b.beginPath();
    for (let j = 0; j < pts.length; j += 4) {
      b.moveTo(pts[j], pts[j + 1]);
      b.lineTo(pts[j + 2], pts[j + 3]);
    }
    b.stroke();
  }
  b.lineWidth = 2.2 * s;
  b.strokeStyle = 'rgba(255,255,255,.45)';
  b.beginPath();
  for (let x = r() * 40 * s; x < pw; x += (42 + r() * 6) * s) {
    b.moveTo(x, 0);
    for (let y = 0; y <= ph; y += 60 * s) b.lineTo(x + Math.sin(y * 0.004 + x) * 1.2 * s, y);
  }
  b.stroke();

  q.fillStyle = 'rgb(128,128,128)';
  q.fillRect(0, 0, qw, qh);
  for (let i = 0; i < 70; i++) {
    const x = r() * qw, y = r() * qh, rad = (120 + r() * 380) * qs, up = r() < 0.5, g = q.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, up ? 'rgba(255,255,255,.3)' : 'rgba(0,0,0,.3)');
    g.addColorStop(1, up ? 'rgba(255,255,255,0)' : 'rgba(0,0,0,0)');
    q.fillStyle = g;
    q.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  return { pack: [F.c, P.c, B.c, K.c], w: pw, h: ph };
}

function xuanWashShape(g, pts, y0, y1, a0, a1, blur) {
  const gr = g.createLinearGradient(0, y0, 0, y1);
  gr.addColorStop(0, 'rgba(255,0,0,' + a0 + ')');
  gr.addColorStop(1, 'rgba(255,0,0,' + a1 + ')');
  g.save();
  g.filter = 'blur(' + blur.toFixed(2) + 'px)';
  g.fillStyle = gr;
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.closePath();
  g.fill();
  g.restore();
}

// Water below the horizon: a soft band where the far shore meets the water and a few faint horizontal strokes,
// dense in the distance and sparse up close. Ink density goes in R over opaque black so the upload needs no
// premultiplication.
function xuanWater(w, h, dpr, kit) {
  const safeDpr = Math.max(0.25, dpr || 1);
  const texScale = (kit && kit.texScale) || 1;
  const edgeCap = 2048 / Math.max(1, w, h);
  const ws = Math.min(0.6, 0.5 * texScale, edgeCap);
  const W = w / safeDpr, H = h / safeDpr, cw = Math.max(1, Math.round(w * ws)), ch = Math.max(1, Math.round(h * ws));
  const k = cw / W, c = kit.canvas(cw, ch), g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, cw, ch);
  g.setTransform(k, 0, 0, ch / H, 0, 0);
  g.globalCompositeOperation = 'lighter';
  const y0 = H * (XUAN_HZN - 0.005), y1 = H * (XUAN_HZN + 0.1);
  xuanWashShape(g, [[-20, y0], [W + 20, y0], [W + 20, y1], [-20, y1]], y0, y1, 0.06, 0, 10 * k);
  const r = kit.rng(41);
  for (let i = 0; i < 9; i++) {
    const d = Math.pow((i + 0.3 + r() * 0.5) / 9, 1.6), y = H * (XUAN_HZN + 0.025 + d * (0.96 - XUAN_HZN - 0.025));
    const L = W * (0.18 + 0.3 * d) * (0.7 + r() * 0.6), x = r() * (W - L * 0.6) - L * 0.2, th = 1.5 + d * 7;
    const pts = [];
    for (let j = 0; j <= 12; j++) {
      const u = j / 12;
      pts.push([x + L * u, y - th * Math.sin(Math.PI * u) * (0.6 + 0.4 * xuanNoise1(u * 4 + i))]);
    }
    for (let j = 12; j >= 0; j--) {
      const u = j / 12;
      pts.push([x + L * u, y + th * 0.6 * Math.sin(Math.PI * u)]);
    }
    xuanWashShape(g, pts, y - th, y + th, 0.05 * (1 - d * 0.4), 0.03, (2 + d * 3) * k);
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'source-over';
  return c;
}

function buildXuan(W, H, dpr, kit) {
  return { tex: { uPaper: xuanPaper(W, H, dpr, kit), uWash: xuanWater(W, H, dpr, kit) }, uni: { uHzn: XUAN_HZN } };
}

// The family is registered from bytes so no font request leaves the page; if it has not loaded in time, glyphs
// fall back to the system kaiti. A still scene (reduced motion) only redraws on sync, so ask for one.
function xuanLoadFont() {
  if (xuanFont) return;
  xuanFont = 1;
  function ready() {
    if (xuanFontTimer && win && typeof win.clearTimeout === 'function') {
      try { win.clearTimeout(xuanFontTimer); } catch (e) {}
    }
    xuanFontTimer = 0;
    if (xuanFont !== 1) return;
    xuanFont = 2;
    pushXuanAtlasToWorker();
    if (isMounted()) sceneApi.requestSync();
  }
  try {
    if (!win || typeof win.FontFace !== 'function' || !doc || !doc.fonts || typeof doc.fonts.forEach !== 'function' || typeof win.atob !== 'function') {
      xuanFont = 2;
      return;
    }
    let face = null;
    doc.fonts.forEach(function (f) { if (f.family === 'AgWashiXing') face = f; });
    if (!face) {
      const bin = win.atob(XUAN_FONT_WOFF2), bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      face = new win.FontFace('AgWashiXing', bytes.buffer);
      doc.fonts.add(face);
    }
    face.load().then(ready, ready);
    if (typeof win.setTimeout === 'function') xuanFontTimer = win.setTimeout(ready, 2500);
  } catch (e) {
    xuanFont = 2;
  }
}

// Glyph atlas: one 96 px cell per character, cut with a few dry-brush gaps (飞白), plus four relief seals.
function xuanBuildAtlas() {
  if (!doc) return null;
  const ATL = 2048, CELL = 96, PER = Math.floor(ATL / CELL);
  const c = doc.createElement('canvas');
  c.width = ATL;
  c.height = ATL;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  const rng = (function (seed) {
    let s = seed;
    return function () {
      s = s * 16807 % 2147483647;
      return s / 2147483647;
    };
  })(78);
  const ix = new Map(), uv = [], seals = [];
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  function put(draw) {
    const i = uv.length;
    if (i >= PER * PER) return -1;
    const cx = (i % PER) * CELL, cy = Math.floor(i / PER) * CELL;
    g.save();
    g.beginPath();
    g.rect(cx, cy, CELL, CELL);
    g.clip();
    g.translate(cx + CELL / 2, cy + CELL / 2);
    draw();
    g.restore();
    uv.push([(cx + 1) / ATL, (cy + 1) / ATL, (CELL - 2) / ATL]);
    return i;
  }
  const chars = new Set();
  XUAN_LINES.forEach(function (p) {
    p.a.forEach(function (ch) { chars.add(ch); });
    p.ls.forEach(function (l) { l.forEach(function (ch) { chars.add(ch); }); });
  });
  chars.forEach(function (ch) {
    const i = put(function () {
      g.rotate((rng() - 0.5) * 0.1);
      g.font = Math.round(CELL * 0.86) + 'px ' + XUAN_FONT;
      g.fillStyle = '#fff';
      g.fillText(ch, 0, CELL * 0.04);
      g.globalCompositeOperation = 'destination-out';
      g.lineCap = 'round';
      const a = -0.6 + (rng() - 0.5) * 0.5, ca = Math.cos(a), sa = Math.sin(a);
      for (let k = 0, n = 3 + Math.floor(rng() * 6); k < n; k++) {
        const o = (rng() - 0.5) * CELL * 0.8, s0 = (rng() - 0.5) * CELL * 0.6, L = CELL * (0.12 + rng() * 0.4);
        g.globalAlpha = 0.35 + rng() * 0.55;
        g.lineWidth = CELL * (0.006 + rng() * 0.014);
        g.beginPath();
        g.moveTo(ca * s0 - sa * o, sa * s0 + ca * o);
        g.lineTo(ca * (s0 + L) - sa * o, sa * (s0 + L) + ca * o);
        g.stroke();
      }
    });
    if (i >= 0) ix.set(ch, i);
  });
  XUAN_SEALS.forEach(function (t) {
    seals.push(put(function () {
      const q = CELL * 0.36;
      g.fillStyle = '#fff';
      g.fillRect(-q, -q, 2 * q, 2 * q);
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = '#000';
      g.font = Math.round(CELL * 0.31) + 'px ' + XUAN_FONT;
      g.fillText(t[0], 0, -q * 0.46);
      g.fillText(t[1], 0, q * 0.5);
      for (let j = 0; j < 40; j++) {
        g.globalAlpha = 0.3 + rng() * 0.7;
        g.beginPath();
        g.arc((rng() - 0.5) * 2 * q, (rng() - 0.5) * 2 * q, rng() * 2.2, 0, 6.3);
        g.fill();
      }
    }));
  });
  const built = { canvas: c, ix: ix, uv: uv, seals: seals };
  if (win) {
    win.__agXuanAtlas = built;
    if (safeCtx && typeof safeCtx.registerDisposer === 'function') {
      safeCtx.registerDisposer('washi-atlas', function (helpers) {
        if (win.__agXuanAtlas && helpers && typeof helpers.zeroCanvas === 'function') {
          helpers.zeroCanvas(win.__agXuanAtlas.canvas);
        }
        win.__agXuanAtlas = null;
      });
    }
  }
  return built;
}

// Lays the visible columns out as quads: x, y in CSS px, uv, then density, blur bias, seal flag, halo and how
// strongly the glyph yields to ridges in front of it. Returns the quad count.
function xuanColumns(buf, atlas, t, W, H, par, fade) {
  const f = 0.95 * Math.min(H, W * 0.78), hy = H * XUAN_HZN;
  const Zf = 13, Zn = 1.12, K = 0.05, X0 = 0.5, YT = -0.9, TOP = H * 0.19;
  const Q = xuanQuiet;
  // Columns come out of a vanishing point just right of the greeting, so by the time they are legible they are
  // clear of it; the nearest ones still have to stay on screen.
  const VX = Math.min(Math.max(0.6, Q[0] + Q[2] * 0.94 - X0 * f / (3.2 * W)), (W - 50 - X0 * f / 1.45) / W);
  const span = Math.log(Zf / Zn) / K;
  const tt = t + XUAN_QUEUE.starts[XUAN_DAY % XUAN_QUEUE.starts.length] + Math.log(Zf / 1.7) / K;
  const period = XUAN_QUEUE.period, slots = XUAN_QUEUE.slots;
  const items = xuanItemsScratch;
  items.length = 0;
  for (let c = Math.floor((tt - span) / period) - 1; c <= Math.floor(tt / period); c++) {
    for (let i = 0; i < slots.length; i++) {
      const a = tt - (c * period + slots[i].t);
      if (a >= 0 && a <= span) items.push([Zf * Math.exp(-K * a), slots[i]]);
    }
  }
  items.sort(function (A, B) { return A[0] - B[0]; });
  const occ = xuanOccScratch;
  occ.length = 0;
  let nq = 0;
  const CX = [-1, 1, 1, -1, 1, -1], CY = [-1, -1, 1, -1, 1, 1];
  function push(x, y, s, gi, dens, lod, seal, halo, rot, asp, yld) {
    const sy = s * asp;
    if (nq >= XUAN_MAXQ || gi < 0 || dens < 0.004 || s < 0.45) return;
    if (x < -s * 1.5 || x > W + s * 1.5 || y < -Math.abs(sy) * 1.5 || y > H + Math.abs(sy) * 1.5) return;
    const G = atlas.uv[gi];
    if (!G) return;
    const co = Math.cos(rot), si = Math.sin(rot);
    let o = nq * 54;
    for (let k = 0; k < 6; k++) {
      const a = CX[k] * s, b = CY[k] * sy;
      buf[o++] = x + a * co - b * si;
      buf[o++] = y + a * si + b * co;
      buf[o++] = G[0] + (CX[k] + 1) * 0.5 * G[2];
      buf[o++] = G[1] + (CY[k] + 1) * 0.5 * G[2];
      buf[o++] = dens;
      buf[o++] = lod;
      buf[o++] = seal;
      buf[o++] = halo;
      buf[o++] = yld;
    }
    nq++;
  }
  function glyph(ch) {
    const g = atlas.ix.get(ch);
    return g === undefined ? -1 : g;
  }
  function shadow(x, y) {
    let v = 1;
    for (let i = 0; i < occ.length; i++) {
      const o = occ[i], d = Math.min(x - o[0], o[2] - x, y - o[1], o[3] - y);
      if (d > -o[4]) v *= 1 - 0.92 * Math.min(1, Math.max(0, (d + o[4]) / (o[4] * 2)));
    }
    return v;
  }
  for (let n = 0; n < items.length; n++) {
    const Z = items[n][0], s = items[n][1], ln = s.l || s.sig;
    const S = s.cu * f / Z, x = W * VX + (X0 - par[0] * 0.08) * f / Z;
    const top = Math.max(TOP, hy + YT * f / Z) + (Math.sin(t * 0.2 + s.pi * 1.7) * 0.008 - par[1] * 0.04) * f / Z;
    // Near columns fade before they grow past the frame; far ones dissolve into the mist.
    const dens0 = 0.5 * Math.exp(-(Z - 1) / 3.4) * xuanSm(Zn, 1.45, Z) * (1 - xuanSm(Zf - 4, Zf, Z)) * fade;
    const lod = xuanSm(4, Zf, Z) * 1.1, yl = xuanSm(2, 4.5, Z);
    const cs = s.sig ? S * 0.72 : S, y0 = s.sig ? top + S * 1.14 * 1.1 : top;
    let oc = 1;
    if (occ.length) {
      let m = 0;
      for (let i = 0; i < ln.length; i++) m += shadow(x, y0 + (i + 0.5) * cs * 1.14);
      oc = Math.pow(m / ln.length, 2.5);
    }
    // A column near the greeting fades as a whole rather than being erased part-way down.
    const y1 = y0 + ln.length * cs * 1.14, qy = Q[1] * H;
    const qd = Math.hypot((x - Q[0] * W) / (Q[2] * W), (Math.min(y1, Math.max(y0, qy)) - qy) / (Q[3] * H));
    const dens = dens0 * oc * (0.12 + 0.88 * xuanSm(0.79, 0.94, qd)) * (s.sig ? 0.85 : 1);
    if (dens < 0.004) continue;
    for (let i = 0; i < ln.length; i++) {
      push(x + (xuanHash(i, s.pi) - 0.5) * cs * 0.08, y0 + (i + 0.5) * cs * 1.14, cs * 0.56, glyph(ln[i]), dens, lod, 0,
        s.sig ? 0.1 : Z < 2 ? 0.3 : 0.12, (xuanHash(i + 1, s.pi) - 0.5) * (s.sig ? 0.03 : 0.07), 1, yl);
    }
    if (s.sig) {
      push(x, y1 + cs * 0.75, cs * 0.5, atlas.seals[s.pi & 3], Math.min(1, dens * 2.6), lod, 1, 0, 0, 1, yl);
    } else {
      const wl = hy + 0.07 * f / Z;
      for (let i = 0; i < ln.length; i++) {
        const ry = 2 * wl - (y0 + (i + 0.5) * S * 1.14);
        if (ry < wl) continue;
        push(x + Math.sin(ry * 0.045 - t * 1.3) * S * 0.06, ry, S * 0.56, glyph(ln[i]),
          dens * 0.17 * (1 - xuanSm(0, H * 0.22, ry - wl)) * (0.65 + 0.35 * Math.sin(ry * 0.21 - t * 0.9)), lod + 1.5, 0, 0,
          (xuanHash(i + 1, s.pi) - 0.5) * 0.07, -1.06, yl);
      }
    }
    occ.push([x - cs * 0.7, y0 - cs * 0.6, x + cs * 0.7, y0 + (ln.length + (s.sig ? 1.6 : 0.4)) * cs * 1.14, cs * 0.4]);
  }
  return nq;
}

function xuanSyncQuiet(main) {
  if (!doc || !main || typeof main.getBoundingClientRect !== 'function') return;
  try {
    const greeting = doc.querySelector('[data-testid="home-greeting"], [data-testid="home-splash-content"]');
    if (!greeting) return;
    const target = greeting.matches('h1, h2, h3, p, span') ? greeting : greeting.querySelector('h1, h2') || greeting;
    const m = main.getBoundingClientRect();
    if (!m.width || !m.height) return;
    const vw = Math.max(1, (win && win.innerWidth) || m.width);
    const vh = Math.max(1, (win && win.innerHeight) || m.height);
    const qKey = Math.round(vw) + 'x' + Math.round(vh) + ':' + Math.round(m.left) + ':' + (target.textContent ? target.textContent.length : 0);
    if (qKey === lastQuietKey) return;
    let r = null;
    if (typeof doc.createRange === 'function') {
      const range = doc.createRange();
      range.selectNodeContents(target);
      r = range.getBoundingClientRect();
    }
    if (!r || !r.width) r = target.getBoundingClientRect();
    if (!r.width || !r.height) return;
    lastQuietKey = qKey;
    xuanQuiet = [
      (r.left + r.width / 2) / vw,
      (r.top + r.height / 2) / vh,
      (r.width / 2 + 24) / 0.79 / vw,
      (r.height / 2 + 25) / 0.79 / vh
    ];
    if (sceneApi && typeof sceneApi.postAux === 'function') {
      sceneApi.postAux('xuanQuiet', { payload: { kind: 'quiet', quiet: xuanQuiet.slice() } });
    }
  } catch (e) {}
}

// Compiles without asking for the result: on Windows ANGLE hands the land shader to the D3D compiler, which can
// take long enough that a status query right after linking froze the window. xuanLinked() collects it later.
function xuanCompile(gl, vs, fs) {
  function sh(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  }
  const p = gl.createProgram(), a = sh(gl.VERTEX_SHADER, vs), b = sh(gl.FRAGMENT_SHADER, fs);
  gl.attachShader(p, a);
  gl.attachShader(p, b);
  gl.linkProgram(p);
  return { p: p, a: a, b: b };
}

// True once the program has linked; false while the driver is still compiling (only when it can say so without
// blocking). Throws on a compile or link failure.
function xuanLinked(gl, job, ext) {
  if (!job.a) return true;
  if (ext && !gl.getProgramParameter(job.p, ext.COMPLETION_STATUS_KHR)) return false;
  const ok = gl.getProgramParameter(job.p, gl.LINK_STATUS);
  const log = ok ? '' : gl.getShaderInfoLog(job.b) || gl.getShaderInfoLog(job.a) || gl.getProgramInfoLog(job.p);
  gl.deleteShader(job.a);
  gl.deleteShader(job.b);
  job.a = job.b = null;
  if (!ok) throw new Error(log || 'program link failed');
  return true;
}

function xuanTexture(gl, t, w, h, src) {
  const tex = t || gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  if (src) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  } else {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  }
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

function xuanTarget(gl, fbo, tex) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
}

// Returns the GPU kit, false while its shaders are still compiling, or null when unsupported.
function xuanGpuFor(gl) {
  if (!xuanGpu) return null;
  let R = xuanGpu.get(gl);
  if (!R) {
    for (let i = 0; i < XUAN_GL_NEEDS.length; i++) if (typeof gl[XUAN_GL_NEEDS[i]] !== 'function') return null;
    let ext = null;
    try { ext = gl.getExtension('KHR_parallel_shader_compile'); } catch (e) {}
    let floatOk = false;
    if (gl.RGBA16F && gl.HALF_FLOAT && typeof gl.getExtension === 'function') {
      try { floatOk = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')); } catch (e) {}
    }
    R = {
      ready: false, ext: ext, useLut: floatOk, w: 0, h: 0, q: -1, lw: 0, lh: 0, fw: 0, fh: 0, landRow: 0, landEver: false, sleepTimer: 0,
      ridgeJob: floatOk ? xuanCompile(gl, XUAN_LAND_VERTEX, XUAN_RIDGE_FRAGMENT) : null,
      landJob: xuanCompile(gl, XUAN_LAND_VERTEX, floatOk ? XUAN_LAND_LUT_FRAGMENT : XUAN_LAND_FRAGMENT),
      spriteJob: xuanCompile(gl, XUAN_SPRITE_VERTEX, XUAN_SPRITE_FRAGMENT),
      ridge: null, land: null, sprite: null, ridgeTex: null, landTex: null, floatTex: null, atlasTex: null, atlasOf: null, textT0: 0
    };
    R.ridge = R.ridgeJob ? R.ridgeJob.p : null;
    R.land = R.landJob.p;
    R.sprite = R.spriteJob.p;
    xuanGpu.set(gl, R);
  }
  if (R.ready) return R;
  try {
    const ridgeOk = !R.ridgeJob || xuanLinked(gl, R.ridgeJob, R.ext);
    const landOk = xuanLinked(gl, R.landJob, R.ext);
    const spriteOk = xuanLinked(gl, R.spriteJob, R.ext);
    if (!ridgeOk || !landOk || !spriteOk) return false;
  } catch (e) {
    xuanRelease(gl);
    throw e;
  }
  R.ready = true;
  if (R.ridge) {
    R.ridgeU = {
      size: gl.getUniformLocation(R.ridge, 'uSize'),
      asp: gl.getUniformLocation(R.ridge, 'uAsp'),
      seed: gl.getUniformLocation(R.ridge, 'uSeed')
    };
    R.ridgeFbo = gl.createFramebuffer();
  }
  R.landU = {
    size: gl.getUniformLocation(R.land, 'uSize'),
    asp: gl.getUniformLocation(R.land, 'uAsp'),
    hy: gl.getUniformLocation(R.land, 'uHy'),
    seed: gl.getUniformLocation(R.land, 'uSeed'),
    layers: gl.getUniformLocation(R.land, 'uLayers'),
    ridge: gl.getUniformLocation(R.land, 'uRidge')
  };
  R.spriteU = {
    size: gl.getUniformLocation(R.sprite, 'uSize'),
    fbo: gl.getUniformLocation(R.sprite, 'uFbo'),
    atlas: gl.getUniformLocation(R.sprite, 'uAtlas'),
    land: gl.getUniformLocation(R.sprite, 'uLand')
  };
  R.emptyVao = gl.createVertexArray();
  R.quads = new Float32Array(XUAN_MAXQ * 54);
  R.vao = gl.createVertexArray();
  R.buf = gl.createBuffer();
  gl.bindVertexArray(R.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, R.buf);
  gl.bufferData(gl.ARRAY_BUFFER, R.quads.byteLength, gl.DYNAMIC_DRAW);
  [['aPos', 2, 0], ['aUv', 2, 8], ['aP', 4, 16], ['aY', 1, 32]].forEach(function (a) {
    const loc = gl.getAttribLocation(R.sprite, a[0]);
    if (loc < 0) return;
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, a[1], gl.FLOAT, false, 36, a[2]);
  });
  gl.bindVertexArray(null);
  R.landFbo = gl.createFramebuffer();
  R.floatFbo = gl.createFramebuffer();
  xuanGpu.set(gl, R);
  return R;
}

function xuanRelease(gl) {
  if (!xuanGpu || !gl) return;
  const R = xuanGpu.get(gl);
  if (!R) return;
  if (R.sleepTimer && win && typeof win.clearTimeout === 'function') {
    try { win.clearTimeout(R.sleepTimer); } catch (e) {}
    R.sleepTimer = 0;
  }
  xuanGpu.delete(gl);
  try {
    [R.ridgeTex, R.landTex, R.floatTex, R.atlasTex].forEach(function (t) { if (t) gl.deleteTexture(t); });
    [R.ridgeFbo, R.landFbo, R.floatFbo].forEach(function (f) { if (f) gl.deleteFramebuffer(f); });
    [R.vao, R.emptyVao].forEach(function (v) { if (v) gl.deleteVertexArray(v); });
    if (R.buf) gl.deleteBuffer(R.buf);
    [R.ridgeJob, R.landJob, R.spriteJob].forEach(function (j) {
      if (j && j.a) gl.deleteShader(j.a);
      if (j && j.b) gl.deleteShader(j.b);
    });
    if (R.ridge) gl.deleteProgram(R.ridge);
    if (R.land) gl.deleteProgram(R.land);
    if (R.sprite) gl.deleteProgram(R.sprite);
  } catch (e) {}
}

// Mountains are painted once per size into their own target; the poem columns are redrawn every frame into a
// second one. The main pass reads both as ink soaking into the paper. Returns false while the GPU side is not ready
// yet, so the engine keeps the previous frame (or nothing) instead of drawing a landscape without its mountains.
// The land target is capped at XUAN_LAND_BUDGET pixels (it is soft wash, and the main pass samples it filtered),
// and the first paint is spread over XUAN_LAND_STRIPS frames so no single GPU job stalls the window.
var XUAN_LAND_BUDGET = [1.6e6, 3.2e6, 6.4e6, 10.0e6];
var XUAN_LAND_SCALE = [0.72, 0.86, 1.0, 1.0];
var XUAN_FLOAT_SCALE = [0.65, 0.85, 1.0, 1.0];
var XUAN_LAND_STRIPS = 4;
// Rows (top-down, as a fraction of height) the land shader can mark: the tallest ridge, its bleed, and the
// reflection that dies out .12 below the horizon. Everything outside stays the cleared zero.
var XUAN_LAND_BAND = [XUAN_HZN - 0.31, XUAN_HZN + 0.16];

function xuanPaintLand(gl, R, all) {
  const y0 = Math.max(0, Math.floor((1 - XUAN_LAND_BAND[1]) * R.lh));
  const y1 = Math.min(R.lh, Math.ceil((1 - XUAN_LAND_BAND[0]) * R.lh));
  const step = Math.ceil((y1 - y0) / XUAN_LAND_STRIPS);
  if (R.landRow === 0 && R.useLut && R.ridge && R.ridgeTex) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, R.ridgeFbo);
    gl.viewport(0, 0, R.lw, 4);
    gl.useProgram(R.ridge);
    gl.uniform2f(R.ridgeU.size, R.lw, 4);
    gl.uniform1f(R.ridgeU.asp, R.lw / R.lh);
    gl.uniform1f(R.ridgeU.seed, 3);
    gl.bindVertexArray(R.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, R.landFbo);
  gl.viewport(0, 0, R.lw, R.lh);
  if (R.landRow === 0) {
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }
  gl.useProgram(R.land);
  gl.uniform2f(R.landU.size, R.lw, R.lh);
  gl.uniform1f(R.landU.asp, R.lw / R.lh);
  gl.uniform1f(R.landU.hy, XUAN_HZN);
  gl.uniform1f(R.landU.seed, 3);
  gl.uniform1i(R.landU.layers, 4);
  if (R.useLut && R.ridgeTex && R.landU.ridge !== null) {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, R.ridgeTex);
    gl.uniform1i(R.landU.ridge, 0);
  }
  gl.bindVertexArray(R.emptyVao);
  gl.enable(gl.SCISSOR_TEST);
  do {
    const top = y1 - R.landRow * step, bottom = Math.max(y0, top - step);
    if (top > bottom) {
      gl.scissor(0, bottom, R.lw, top - bottom);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    R.landRow++;
  } while (all && R.landRow < XUAN_LAND_STRIPS);
  gl.disable(gl.SCISSOR_TEST);
  if (R.landRow >= XUAN_LAND_STRIPS) {
    R.landRow = -1;
    R.landEver = true;
  }
}

// Keep light targets warm across quick dark/light toggles, then release large FBO textures after 45s in dark mode.
function xuanSleep(gl) {
  if (!xuanGpu || !gl || !win || typeof win.setTimeout !== 'function') return;
  const R = xuanGpu.get(gl);
  if (!R || R.sleepTimer || (!R.landTex && !R.floatTex && !R.ridgeTex)) return;
  R.sleepTimer = win.setTimeout(function () {
    R.sleepTimer = 0;
    if (xuanGpu.get(gl) !== R) return;
    try {
      if (R.ridgeTex) { gl.deleteTexture(R.ridgeTex); R.ridgeTex = null; }
      if (R.landTex) { gl.deleteTexture(R.landTex); R.landTex = null; }
      if (R.floatTex) { gl.deleteTexture(R.floatTex); R.floatTex = null; }
    } catch (e) {}
    R.w = R.h = R.lw = R.lh = R.fw = R.fh = 0;
    R.q = -1;
    R.landRow = 0;
  }, 45000);
}

function xuanPrepass(gl, frame) {
  if (frame.mode !== 'light') {
    xuanSleep(gl);
    return null;
  }
  const R = xuanGpuFor(gl);
  if (R === false) return false;
  if (!R) return null;
  if (R.sleepTimer && win && typeof win.clearTimeout === 'function') {
    try { win.clearTimeout(R.sleepTimer); } catch (e) {}
    R.sleepTimer = 0;
  }
  const w = frame.w, h = frame.h;
  const q = typeof frame.quality === 'number' ? Math.max(0, Math.min(3, Math.round(frame.quality))) : 2;
  if (R.w !== w || R.h !== h || R.q !== q || !R.landTex || !R.floatTex) {
    const budget = XUAN_LAND_BUDGET[q];
    const lScale = XUAN_LAND_SCALE[q];
    const fScale = XUAN_FLOAT_SCALE[q];
    const edgeCap = 4096 / Math.max(1, w, h);
    const k = Math.min(1, lScale, edgeCap, Math.sqrt(budget / Math.max(1, w * h)));
    R.w = w;
    R.h = h;
    R.q = q;
    R.lw = Math.max(1, Math.round(w * k));
    R.lh = Math.max(1, Math.round(h * k));
    R.fw = Math.max(1, Math.round(R.lw * fScale));
    R.fh = Math.max(1, Math.round(R.lh * fScale));
    if (R.useLut) {
      if (!R.ridgeTex) R.ridgeTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, R.ridgeTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, R.lw, 4, 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      xuanTarget(gl, R.ridgeFbo, R.ridgeTex);
    }
    R.landTex = xuanTexture(gl, R.landTex, R.lw, R.lh, null);
    xuanTarget(gl, R.landFbo, R.landTex);
    R.floatTex = xuanTexture(gl, R.floatTex, R.fw, R.fh, null);
    xuanTarget(gl, R.floatFbo, R.floatTex);
    R.landRow = 0;
  }
  // A resize repaints in one go so the scene never blanks; only the very first paint is spread out.
  if (R.landRow >= 0) xuanPaintLand(gl, R, frame.still || R.landEver);
  if (R.landRow >= 0) {
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return false;
  }
  // Clean chat fade-out: skips drifting foreground poetry when poetryAlpha reaches 0 so ink mountains frame chat cleanly.
  const pAlpha = typeof frame.poetryAlpha === 'number' ? frame.poetryAlpha : (frame.ambient ? 0 : 1);
  if (pAlpha <= 0.005) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, R.floatFbo);
    gl.viewport(0, 0, R.fw, R.fh);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindVertexArray(null);
    return { uLand: R.landTex, uFloat: R.floatTex };
  }
  xuanLoadFont();
  // Hold still-art capture until AgWashiXing resolves (or hits its 2.5s timeout) so side-art never caches poem-less.
  if (frame.still && xuanFont === 1) {
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return false;
  }
  if (xuanFont === 2 && !xuanAtlas) xuanAtlas = (win && win.__agXuanAtlas) || xuanBuildAtlas();
  if (xuanAtlas && R.atlasOf !== xuanAtlas) {
    R.atlasTex = xuanTexture(gl, R.atlasTex, 0, 0, xuanAtlas.canvas);
    R.atlasOf = xuanAtlas;
    R.textT0 = frame.time;
  }
  const safeDpr = Math.max(0.25, frame.dpr || 1);
  let n = 0;
  if (R.atlasOf) {
    if (frame.time < R.textT0) R.textT0 = frame.time;
    const fade = (frame.still ? 1 : xuanSm(0, 1.6, frame.time - R.textT0)) * pAlpha;
    const mx = frame.mouse ? Math.max(-0.5, Math.min(0.5, frame.mouse.x - 0.5)) : 0;
    const my = frame.mouse ? Math.max(-0.5, Math.min(0.5, 0.5 - frame.mouse.y)) : 0;
    n = xuanColumns(R.quads, R.atlasOf, frame.time, w / safeDpr, h / safeDpr, [mx, my], fade);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, R.floatFbo);
  gl.viewport(0, 0, R.fw, R.fh);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  if (n) {
    gl.useProgram(R.sprite);
    gl.bindVertexArray(R.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, R.buf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, R.quads, 0, n * 54);
    gl.uniform2f(R.spriteU.size, w / safeDpr, h / safeDpr);
    gl.uniform2f(R.spriteU.fbo, R.fw, R.fh);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, R.atlasTex);
    gl.uniform1i(R.spriteU.atlas, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, R.landTex);
    gl.uniform1i(R.spriteU.land, 1);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.drawArrays(gl.TRIANGLES, 0, n * 6);
    gl.disable(gl.BLEND);
  }
  gl.bindVertexArray(null);
  return { uLand: R.landTex, uFloat: R.floatTex };
}

var XUAN_STATIC_FRAGMENT = [
  'uniform sampler2D uPaper;',
  'float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }',
  'void main(){',
  '  vec2 T=vec2(vUv.x,1.-vUv.y), px=1./vec2(textureSize(uPaper,0));',
  '  float asp=uRes.x/uRes.y;',
  '  vec4 F=texture(uPaper,vUv);',
  '  float pulp=F.g;',
  '  float fx=texture(uPaper,vUv+vec2(px.x,0.)).r-texture(uPaper,vUv-vec2(px.x,0.)).r;',
  '  float fy=texture(uPaper,vUv-vec2(0.,px.y)).r-texture(uPaper,vUv+vec2(0.,px.y)).r;',
  '  vec2 q=px*8.;',
  '  float cx=texture(uPaper,vUv+vec2(q.x,0.)).a-texture(uPaper,vUv-vec2(q.x,0.)).a;',
  '  float cy=texture(uPaper,vUv-vec2(0.,q.y)).a-texture(uPaper,vUv+vec2(0.,q.y)).a;',
  '  float dx=(T.x-.618)*asp, dy=T.y-.46;',
  '  float tx=sign(dx)*(.04*exp(-abs(dx)/.006)+.02*exp(-abs(dx)/.06));',
  '  float ty=sign(dy)*(.02*exp(-abs(dy)/.006)+.008*exp(-abs(dy)/.05));',
  '  vec3 N=normalize(vec3(-fx*1.8-cx*3.-tx,-fy*1.8-cy*3.-ty,1.));',
  '  vec2 sunP=vec2(.2333,-.4116), A=vec2(asp,1.), sv=(sunP-T)*A;',
  '  float sd=length(sv), rd=sd/length((vec2(.5)-sunP)*A);',
  '  float elv=.885;',
  '  vec3 L=normalize(vec3(sv/max(sd,1e-4)*(1.-elv*.55),elv));',
  '  float ndl=clamp(max(dot(N,L),0.)/max(L.z,.06),0.,2.2);',
  '  float r3=rd*1.08; r3=r3*r3*r3;',
  '  float sw=1.45/(1.+r3), Ls=sw*.95;',
  '  float gold=0., gph=0.;',
  '  for(int k=0;k<2;k++){',
  '    vec2 g=vec2(T.x*asp,T.y)*(k==0?105.:34.), gi=floor(g);',
  '    float h=h21(gi+float(k)*31.7);',
  '    if(h<(k==0?.008:.022)*(.15+1.8*pulp*pulp)){',
  '      float h2=h21(gi+7.1), h3=h21(gi+13.9), an=h2*6.283;',
  '      vec2 gq=fract(g)-.5-(vec2(h2,h3)-.5)*.4;',
  '      gq=mat2(cos(an),-sin(an),sin(an),cos(an))*gq;',
  '      float sz=k==0?.16+.16*h3:.08+.12*h3;',
  '      float ang=atan(gq.y,gq.x);',
  '      float d=max(abs(gq.x)/sz,abs(gq.y)/(sz*(.45+.5*h2)))+.1*sin(ang*3.+h*40.)+.07*sin(ang*7.+h2*25.);',
  '      float m=1.-smoothstep(.72,1.,d);',
  '      if(m>gold){ gold=m; gph=h2; }',
  '    }',
  '  }',
  '  o=vec4(1.+N.x*.2-N.y*.35, Ls*ndl+sw*.14, gold, gph);',
  '}'
].join('\n');

var XUAN_LIVE_FRAGMENT = [
  'uniform sampler2D uPaper;',
  'uniform sampler2D uWash;',
  'uniform sampler2D uLand;',
  'uniform sampler2D uFloat;',
  'uniform sampler2D uStatic;',
  'uniform float uHzn;',
  'float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }',
  'float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }',
  'float motes(vec2 P, float t, float sc, float spd){',
  '  vec2 p=P*sc+vec2(sin(t*.031)*.6,t*.035*spd), ip=floor(p);',
  '  float acc=0.;',
  '  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){',
  '    vec2 c=ip+vec2(i,j); float h=h21(c);',
  '    if(h>.32) continue;',
  '    float h2=h21(c+17.3), h3=h21(c+41.7);',
  '    vec2 pos=c+.5+.42*vec2(sin(t*spd*(.35+h2)+h*40.),cos(t*spd*(.3+h3)+h2*30.));',
  '    float r=.05+.06*h3;',
  '    vec2 dp=p-pos; float d2=dot(dp,dp);',
  '    if(d2>=r*r) continue;',
  '    float tw=.45+.55*sin(t*(.8+h2*1.6)+h3*20.);',
  '    if(tw>0.) acc+=(1.-smoothstep(0.,r,sqrt(d2)))*tw;',
  '  }',
  '  return acc;',
  '}',
  'float cloudBelt(vec2 T, float asp){',
  '  float y=uHzn-T.y;',
  '  float b0=(y-.018)/.024, b1=(y-.058)/.034, b2=(y-.115)/.032;',
  '  float band=.85*exp(-b0*b0)+.62*exp(-b1*b1)+.18*exp(-b2*b2);',
  '  if(band<.002) return 0.;',
  '  float x=T.x*asp;',
  '  vec2 q=vec2(x*1.5-uTime*.011,y*15.);',
  '  float n=.5*n2(q)+.27*n2(q*2.3+vec2(-uTime*.017,4.1))+.15*n2(q*5.1+vec2(uTime*.006,9.3))+.08*n2(q*11.);',
  '  return clamp(smoothstep(.40,.66,n)*band*.78,0.,.58);',
  '}',
  'vec3 shoulder(vec3 c){ vec3 k=vec3(.9); return mix(c,k+(1.-k)*(1.-exp(-(c-k)/(1.-k))),step(k,c)); }',
  'void main(){',
  '  vec2 T=vec2(vUv.x,1.-vUv.y);',
  '  float asp=uRes.x/uRes.y;',
  '  vec4 F=texture(uPaper,vUv);',
  '  vec4 ST=texture(uStatic,vUv);',
  '  float fib=F.r-.5, pulp=F.g, laid=F.b;',
  '  float dx=(T.x-.618)*asp, dy=T.y-.46;',
  '  float cloud=1.-.4*smoothstep(.58,.8,.5+.5*sin(uTime*.021)*sin(uTime*.0077+2.));',
  '  float sun=.151*cloud;',
  '  vec3 sunC=vec3(1.,.953,.879), amb=vec3(.955,.948,.935);',
  '  vec2 sunP=vec2(.2333,-.4116), A=vec2(asp,1.), sv=(sunP-T)*A;',
  '  float sd=length(sv), rd=sd/length((vec2(.5)-sunP)*A);',
  '  float r3=rd*1.08; r3=r3*r3*r3;',
  '  float sw=1.45/(1.+r3), Ls=sw*.95;',
  '  vec3 paper=mix(vec3(.962,.944,.898),vec3(.935,.912,.862),clamp(pulp*.9,0.,1.));',
  '  paper*=1.+fib*.06;',
  '  paper*=1.-laid*.05*(.35+.65*Ls);',
  '  paper*=1.-.008*exp(-abs(dx)/.0011)-.005*exp(-abs(dy)/.0011);',
  '  float wash=texture(uWash,vUv).r;',
  '  vec4 LD=texture(uLand,vUv), FF=texture(uFloat,vUv);',
  '  float cl=cloudBelt(T,asp);',
  '  vec4 FL=FF*(1.-cl*.6)+vec4(LD.r,0.,LD.b,0.)*(1.-cl);',
  '  float absorb=.74+.5*pulp+fib*.9;',
  '  float ink=(1.-exp(-(wash+FL.r)*2.6))*absorb;',
  '  float gold=ST.b, gph=ST.a;',
  '  if(gold>.001) paper=mix(paper,vec3(.74,.6,.36)*(.92+fib*.5),gold*.5);',
  '  vec3 alb=mix(paper,paper*vec3(.925,.9,.855),clamp(FL.b*1.1,0.,1.));',
  '  alb=mix(alb,mix(vec3(.105,.098,.094),vec3(.12,.155,.19),LD.g*clamp(LD.r*4.,0.,1.)*(1.-clamp(FF.r*4.,0.,1.))),clamp(ink,0.,.93));',
  '  alb=mix(alb,vec3(.74,.18,.11)*(.94+fib*.3),clamp(FL.g*1.2,0.,1.)*clamp(.75+pulp*.35+fib*1.4,0.,1.));',
  '  vec3 col=alb*amb*ST.r;',
  '  col+=alb*sunC*sun*ST.g;',
  '  float air=exp(-rd*1.45);',
  '  col+=sunC*sun*(.634*(air*.1+exp(-sd*3.2)*.3));',
  '  float moteGain=sun*cloud*(air*.8+.35*sw)*1.12;',
  '  if(moteGain>.012){',
  '    vec2 P=vec2(T.x*asp,T.y);',
  '    float mo=motes(P,uTime,13.,.55)+.65*motes(P+3.7,uTime,24.,.8);',
  '    col+=sunC*mo*moteGain;',
  '  }',
  '  if(gold>.001){',
  '    float gk=gold*(1.-clamp(ink*1.3,0.,1.));',
  '    col+=vec3(1.,.86,.56)*gk*Ls*sun*(.5+4.*cloud*pow(.5+.5*sin(uTime*(.6+gph*1.4)+gph*60.),8.));',
  '  }',
  '  col*=1.-.07*smoothstep(.35,1.1,length((T-.5)*vec2(asp*.8,1.)));',
  '  o=vec4(shoulder(col)+dith(),1.);',
  '}'
].join('\n');

var XUAN_FRAGMENT = [
  'uniform sampler2D uPaper;',
  'uniform sampler2D uWash;',
  'uniform sampler2D uLand;',
  'uniform sampler2D uFloat;',
  'uniform float uHzn;',
  'float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }',
  'float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }',
  'float motes(vec2 P, float t, float sc, float spd){',
  '  vec2 p=P*sc+vec2(sin(t*.031)*.6,t*.035*spd), ip=floor(p);',
  '  float acc=0.;',
  '  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){',
  '    vec2 c=ip+vec2(i,j); float h=h21(c);',
  '    if(h>.32) continue;',
  '    float h2=h21(c+17.3), h3=h21(c+41.7);',
  '    vec2 pos=c+.5+.42*vec2(sin(t*spd*(.35+h2)+h*40.),cos(t*spd*(.3+h3)+h2*30.));',
  '    float r=.05+.06*h3;',
  '    vec2 dp=p-pos; float d2=dot(dp,dp);',
  '    if(d2>=r*r) continue;',
  '    float tw=.45+.55*sin(t*(.8+h2*1.6)+h3*20.);',
  '    if(tw>0.) acc+=(1.-smoothstep(0.,r,sqrt(d2)))*tw;',
  '  }',
  '  return acc;',
  '}',
  '// Cloud belts are left-white bands drifting along the mountainsides; T.y runs top to bottom.',
  'float cloudBelt(vec2 T, float asp){',
  '  float y=uHzn-T.y;',
  '  float b0=(y-.018)/.024, b1=(y-.058)/.034, b2=(y-.115)/.032;',
  '  float band=.85*exp(-b0*b0)+.62*exp(-b1*b1)+.18*exp(-b2*b2);',
  '  if(band<.002) return 0.;',
  '  float x=T.x*asp;',
  '  vec2 q=vec2(x*1.5-uTime*.011,y*15.);',
  '  float n=.5*n2(q)+.27*n2(q*2.3+vec2(-uTime*.017,4.1))+.15*n2(q*5.1+vec2(uTime*.006,9.3))+.08*n2(q*11.);',
  '  return clamp(smoothstep(.40,.66,n)*band*.78,0.,.58);',
  '}',
  'vec3 shoulder(vec3 c){ vec3 k=vec3(.9); return mix(c,k+(1.-k)*(1.-exp(-(c-k)/(1.-k))),step(k,c)); }',
  'void main(){',
  '  vec2 T=vec2(vUv.x,1.-vUv.y), px=1./vec2(textureSize(uPaper,0));',
  '  float asp=uRes.x/uRes.y;',
  '  vec4 F=texture(uPaper,vUv);',
  '  float fib=F.r-.5, pulp=F.g, laid=F.b;',
  '  float fx=texture(uPaper,vUv+vec2(px.x,0.)).r-texture(uPaper,vUv-vec2(px.x,0.)).r;',
  '  float fy=texture(uPaper,vUv-vec2(0.,px.y)).r-texture(uPaper,vUv+vec2(0.,px.y)).r;',
  '  vec2 q=px*8.;',
  '  float cx=texture(uPaper,vUv+vec2(q.x,0.)).a-texture(uPaper,vUv-vec2(q.x,0.)).a;',
  '  float cy=texture(uPaper,vUv-vec2(0.,q.y)).a-texture(uPaper,vUv+vec2(0.,q.y)).a;',
  '  float dx=(T.x-.618)*asp, dy=T.y-.46;',
  '  float tx=sign(dx)*(.04*exp(-abs(dx)/.006)+.02*exp(-abs(dx)/.06));',
  '  float ty=sign(dy)*(.02*exp(-abs(dy)/.006)+.008*exp(-abs(dy)/.05));',
  '  vec3 N=normalize(vec3(-fx*1.8-cx*3.-tx,-fy*1.8-cy*3.-ty,1.));',
  '  // Fixed mid-morning sun just off the top-left edge; passing cloud dims it slowly.',
  '  float cloud=1.-.4*smoothstep(.58,.8,.5+.5*sin(uTime*.021)*sin(uTime*.0077+2.));',
  '  float sun=.151*cloud;',
  '  vec3 sunC=vec3(1.,.953,.879), amb=vec3(.955,.948,.935);',
  '  vec2 sunP=vec2(.2333,-.4116), A=vec2(asp,1.), sv=(sunP-T)*A;',
  '  float sd=length(sv), rd=sd/length((vec2(.5)-sunP)*A);',
  '  float elv=.885;',
  '  vec3 L=normalize(vec3(sv/max(sd,1e-4)*(1.-elv*.55),elv));',
  '  float ndl=clamp(max(dot(N,L),0.)/max(L.z,.06),0.,2.2);',
  '  float sw=1.45/(1.+pow(rd*1.08,3.)), Ls=sw*.95;',
  '  vec3 paper=mix(vec3(.962,.944,.898),vec3(.935,.912,.862),clamp(pulp*.9,0.,1.));',
  '  paper*=1.+fib*.06;',
  '  paper*=1.-laid*.05*(.35+.65*Ls);',
  '  paper*=1.-.008*exp(-abs(dx)/.0011)-.005*exp(-abs(dy)/.0011);',
  '  float wash=texture(uWash,vUv).r;',
  '  vec4 LD=texture(uLand,vUv), FF=texture(uFloat,vUv);',
  '  float cl=cloudBelt(T,asp);',
  '  vec4 FL=FF*(1.-cl*.6)+vec4(LD.r,0.,LD.b,0.)*(1.-cl);',
  '  float absorb=.74+.5*pulp+fib*.9;',
  '  float ink=(1.-exp(-(wash+FL.r)*2.6))*absorb;',
  '  float gold=0., gph=0.;',
  '  for(int k=0;k<2;k++){',
  '    vec2 g=vec2(T.x*asp,T.y)*(k==0?105.:34.), gi=floor(g);',
  '    float h=h21(gi+float(k)*31.7);',
  '    if(h<(k==0?.008:.022)*(.15+1.8*pulp*pulp)){',
  '      float h2=h21(gi+7.1), h3=h21(gi+13.9), an=h2*6.283;',
  '      vec2 gq=fract(g)-.5-(vec2(h2,h3)-.5)*.4;',
  '      gq=mat2(cos(an),-sin(an),sin(an),cos(an))*gq;',
  '      float sz=k==0?.16+.16*h3:.08+.12*h3;',
  '      float d=max(abs(gq.x)/sz,abs(gq.y)/(sz*(.45+.5*h2)))+.1*sin(atan(gq.y,gq.x)*3.+h*40.)+.07*sin(atan(gq.y,gq.x)*7.+h2*25.);',
  '      float m=1.-smoothstep(.72,1.,d);',
  '      if(m>gold){ gold=m; gph=h2; }',
  '    }',
  '  }',
  '  paper=mix(paper,vec3(.74,.6,.36)*(.92+fib*.5),gold*.5);',
  '  vec3 alb=mix(paper,paper*vec3(.925,.9,.855),clamp(FL.b*1.1,0.,1.));',
  '  // Far ridges carry a little indigo; text stays pure ink.',
  '  alb=mix(alb,mix(vec3(.105,.098,.094),vec3(.12,.155,.19),LD.g*clamp(LD.r*4.,0.,1.)*(1.-clamp(FF.r*4.,0.,1.))),clamp(ink,0.,.93));',
  '  alb=mix(alb,vec3(.74,.18,.11)*(.94+fib*.3),clamp(FL.g*1.2,0.,1.)*clamp(.75+pulp*.35+fib*1.4,0.,1.));',
  '  vec3 col=alb*amb*(1.+N.x*.2-N.y*.35);',
  '  col+=alb*sunC*sun*(Ls*ndl+sw*.14);',
  '  float air=exp(-rd*1.45);',
  '  col+=sunC*sun*(.634*(air*.1+exp(-sd*3.2)*.3));',
  '  float moteGain=sun*cloud*(air*.8+.35*sw)*1.12;',
  '  if(moteGain>.012){',
  '    vec2 P=vec2(T.x*asp,T.y);',
  '    float mo=motes(P,uTime,13.,.55)+.65*motes(P+3.7,uTime,24.,.8);',
  '    col+=sunC*mo*moteGain;',
  '  }',
  '  float gk=gold*(1.-clamp(ink*1.3,0.,1.));',
  '  col+=vec3(1.,.86,.56)*gk*Ls*sun*(.5+4.*cloud*pow(.5+.5*sin(uTime*(.6+gph*1.4)+gph*60.),8.));',
  '  col*=1.-.07*smoothstep(.35,1.1,length((T-.5)*vec2(asp*.8,1.)));',
  '  o=vec4(shoulder(col)+dith(),1.);',
  '}'
].join('\n');

var XUAN_LAND_VERTEX = [
  '#version 300 es',
  'void main(){ vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2)); gl_Position=vec4(p*2.-1.,0.,1.); }'
].join('\n');

var XUAN_RIDGE_FRAGMENT = [
  '#version 300 es',
  'precision highp float;',
  'out vec4 o;',
  'uniform vec2 uSize; uniform float uAsp, uSeed;',
  'float hs(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }',
  'float ns(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);',
  '  return mix(mix(hs(i), hs(i + vec2(1, 0)), f.x), mix(hs(i + vec2(0, 1)), hs(i + vec2(1, 1)), f.x), f.y); }',
  'float fb3(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 3; i++) { s += a * ns(p); p = p * 2.03 + vec2(5.1, 1.3); a *= .5; } return s / .875; }',
  'const float AMP[4] = float[4](.075, .105, .15, .25);',
  'float env(float x, int k){',
  '  float s = float(k) * 7.31 + uSeed, u = x / uAsp;',
  '  if (k == 3) { float du = (u - .24) / .135; return min(1., exp(-du * du) + .38 * (1. - smoothstep(.0, .20, u)) + .78 * smoothstep(.78, 1.02, u)); }',
  '  float g = smoothstep(.32, .64, fb3(vec2(x * (k == 0 ? .8 : 1.25) + s, s)));',
  '  return k == 0 ? max(g, .35) : g * (1. - .85 * exp(-pow((u - .6) / .15, 2.)));',
  '}',
  'float ridge(float x, int k){',
  '  float s = float(k) * 7.31 + uSeed;',
  '  float r1 = 1. - abs(2. * fb3(vec2(x * (1.8 + float(k) * .4) + s * 1.3, s + 3.)) - 1.);',
  '  float r2 = 1. - abs(2. * fb3(vec2(x * (4.6 + float(k) * .9) + s * 2.1, s + 8.)) - 1.);',
  '  return env(x, k) * (pow(r1, 2.) * .6 + pow(r2, 3.) * .32 * (.4 + .6 * r1) + fb3(vec2(x * 8. + s, s + 5.)) * .1);',
  '}',
  'void main(){',
  '  int k = clamp(int(floor(gl_FragCoord.y)), 0, 3);',
  '  float fk = float(k), x = (gl_FragCoord.x / uSize.x) * uAsp;',
  '  float h = ridge(x, k);',
  '  float sl = (ridge(x + .004, k) - ridge(x - .004, k)) / .008 * AMP[k];',
  '  float clump = smoothstep(.45, .72, fb3(vec2(x * 10., fk * 3. + 1.)));',
  '  float fogN = fb3(vec2(x * 5., fk * 2.));',
  '  o = vec4(h, sl, clump, fogN);',
  '}'
].join('\n');

var XUAN_LAND_LUT_FRAGMENT = [
  '#version 300 es',
  'precision highp float;',
  'out vec4 o;',
  'uniform vec2 uSize; uniform float uAsp, uHy, uSeed;',
  'uniform int uLayers;',
  'uniform sampler2D uRidge;',
  'float hs(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }',
  'float ns(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);',
  '  return mix(mix(hs(i), hs(i + vec2(1, 0)), f.x), mix(hs(i + vec2(0, 1)), hs(i + vec2(1, 1)), f.x), f.y); }',
  'float fb(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a * ns(p); p = p * 2.02 + vec2(1.7, 9.2); a *= .5; } return s / .97; }',
  'float fb3(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 3; i++) { s += a * ns(p); p = p * 2.03 + vec2(5.1, 1.3); a *= .5; } return s / .875; }',
  'const float AMP[4] = float[4](.075, .105, .15, .25);',
  'const float TONE[4] = float[4](.19, .3, .45, .66);',
  'const float RIMK[4] = float[4](.3, .45, .62, .72);',
  'const float QING[4] = float[4](1., .65, .25, 0.);',
  'const float BASE[4] = float[4](-.003, 0., .004, .014);',
  'vec3 layers(vec2 P, float px){',
  '  float ink = 0., halo = 0., cover = 0., qing = 0.;',
  '  float u = clamp(P.x / uAsp, 0., 1.);',
  '  for (int k = 0; k < uLayers; k++) {',
  '    int i = 3 - k;',
  '    float x = P.x, base = uHy + BASE[i], amp = AMP[i];',
  '    if (P.y < base - amp * 1.02 - px * 14. || P.y > base + .02) continue;',
  '    float fi = float(i);',
  '    vec4 rd = texture(uRidge, vec2(u, (fi + .5) * .25));',
  '    float h = rd.r;',
  '    if (h < .004) continue;',
  '    float ry = base - amp * h;',
  '    if (P.y < ry - px * 14.) continue;',
  '    float dY = P.y - ry, dpx = dY / px, d = clamp(dY / max(base - ry, 1e-3), 0., 1.);',
  '    float sl = rd.g;',
  '    float shade = .5 + .5 * tanh(-sl * 3.);',
  '    float ow = 1. - cover;',
  '    float nf = ns(vec2(x * 60., fi + 1.)), fiber = .45 + .55 * fb3(P * 420. + fi * 7.);',
  '    float bleed = dpx < 0. ? exp(dpx / (.9 + 2.4 * nf)) * fiber * RIMK[i] * .3 : 0.;',
  '    float inside = smoothstep(-.8, .8, dpx) * ow;',
  '    float wet = smoothstep(.15, .75, ns(vec2(x * 22., fi + 4.)));',
  '    float rim = exp(-max(dpx, 0.) / (.9 + 4.5 * ns(vec2(x * 45., fi)))) * (.22 + .78 * wet) * RIMK[i];',
  '    float w = d + .42 * (fb3(vec2(x * 5. + fi, dY * 14.)) - .5) + .16 * (fb3(vec2(x * 19., dY * 40. + 3.)) - .5);',
  '    float wash = 0., edge = 0.;',
  '    for (int j = 0; j < 3; j++) {',
  '      float th = .15 + .25 * float(j) + .1 * (ns(vec2(x * 3. + float(j) * 5.3, fi)) - .5);',
  '      float cov = j == 0 ? 1. : smoothstep(.3, .58, fb3(vec2(x * 3.6 + float(j) * 7.7, fi + float(j))));',
  '      wash += .3 * cov * smoothstep(th + .035, th - .02, w);',
  '      edge += .2 * cov * exp(-abs(w - th - .005) / .011);',
  '    }',
  '    float yun = .68 + .64 * fb3(P * vec2(15., 24.) + fi * 3.1);',
  '    float body = (wash * (.42 + .72 * shade) + edge * (.45 + .55 * shade)) * yun + pow(1. - d, 2.2) * .12;',
  '    float xs = x - dY * sl * .8;',
  '    float clump = rd.b;',
  '    float dry = smoothstep(.32, .62, ns(vec2(xs * 1500., P.y * 240.)));',
  '    float cun = smoothstep(.55, .85, fb(vec2(xs * 300., dY * 5. + fi * 3.))) * exp(-d * 3.) * smoothstep(.35, .85, shade) * clump * dry;',
  '    float fog = 1. - smoothstep(.25, 1., d + (rd.a - .5) * .5);',
  '    float m = TONE[i] * (rim * .8 + body * .78 + cun * .65) * fog;',
  '    if (i == 1 || i == 2) {',
  '      float cw = .006 + .003 * fi, ci = floor(x / cw), hv = hs(vec2(ci, fi * 3.1));',
  '      float cx = (ci + .2 + .6 * hs(vec2(ci, 7.7))) * cw;',
  '      float rh = texture(uRidge, vec2(clamp(cx / uAsp, 0., 1.), (fi + .5) * .25)).r;',
  '      if (hv < .2 + .25 * smoothstep(.4, .9, ns(vec2(cx * 9., fi))) && rh > .25) {',
  '        float cy = base - amp * rh + px * (1.5 + hv * 5.), r = 1. + hv * 2.6;',
  '        vec2 q = vec2((x - cx) / px, (P.y - cy) / px * .75);',
  '        m += TONE[i] * .9 * (1. - smoothstep(r * .5, r, length(q)));',
  '      }',
  '    }',
  '    float mm = m * inside + TONE[i] * bleed * ow;',
  '    ink += mm; qing += mm * QING[i];',
  '    halo += TONE[i] * wash * fog * .55 * inside;',
  '    cover = max(cover, smoothstep(-.8, 2., dpx));',
  '  }',
  '  return vec3(ink, halo, qing);',
  '}',
  'void main(){',
  '  vec2 T = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) / uSize, P = vec2(T.x * uAsp, T.y);',
  '  float px = 1. / uSize.y;',
  '  P += (vec2(fb3(P * 140.), fb3(P * 140. + 11.)) - .5) * px * 3.;',
  '  float dw = P.y - uHy;',
  '  int passes = dw > 0. && dw < .12 ? 2 : 1;',
  '  float rip = (ns(vec2(P.x * 30., P.y * uSize.y * .12)) - .5) * px * (2. + dw * 500.);',
  '  vec3 L = vec3(0.);',
  '  for (int pass = 0; pass < passes; pass++) {',
  '    vec3 R = layers(pass == 0 ? P : vec2(P.x + rip, uHy - dw * 1.1), px);',
  '    if (pass == 0) {',
  '      L = R;',
  '    } else {',
  '      float brk = .6 + .4 * smoothstep(.25, .75, ns(vec2(P.x * 1.5, P.y * uSize.y * .03)));',
  '      float rk = brk * (1. - smoothstep(0., .12, dw)), ri = (R.x * .1 + R.y * .3) * rk;',
  '      L += vec3(ri, R.y * .4 * rk, ri * R.z / max(R.x, 1e-3));',
  '    }',
  '  }',
  '  L.x = L.x / (1. + L.x * 1.1);',
  '  o = vec4(clamp(L.x, 0., 1.), clamp(L.z / max(L.x, 1e-3), 0., 1.), clamp(L.y, 0., 1.), 1.);',
  '}'
].join('\n');

var XUAN_LAND_FRAGMENT = [
  '#version 300 es',
  'precision highp float;',
  'out vec4 o;',
  'uniform vec2 uSize; uniform float uAsp, uHy, uSeed;',
  '// Always 4. A bound the compiler cannot see keeps the D3D backend of ANGLE from unrolling the ridge layers (and the',
  '// reflection pass around them) into one enormous program: unrolled, the cold compile ran for over a minute.',
  'uniform int uLayers;',
  'float hs(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }',
  'float ns(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);',
  '  return mix(mix(hs(i), hs(i + vec2(1, 0)), f.x), mix(hs(i + vec2(0, 1)), hs(i + vec2(1, 1)), f.x), f.y); }',
  'float fb(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a * ns(p); p = p * 2.02 + vec2(1.7, 9.2); a *= .5; } return s / .97; }',
  'float fb3(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 3; i++) { s += a * ns(p); p = p * 2.03 + vec2(5.1, 1.3); a *= .5; } return s / .875; }',
  'const float AMP[4] = float[4](.075, .105, .15, .25);',
  'const float TONE[4] = float[4](.19, .3, .45, .66);',
  'const float RIMK[4] = float[4](.3, .45, .62, .72);',
  'const float QING[4] = float[4](1., .65, .25, 0.);',
  'const float BASE[4] = float[4](-.003, 0., .004, .014);',
  'float env(float x, int k){',
  '  float s = float(k) * 7.31 + uSeed, u = x / uAsp;',
  '  if (k == 3) { float du = (u - .24) / .135; return min(1., exp(-du * du) + .38 * (1. - smoothstep(.0, .20, u)) + .78 * smoothstep(.78, 1.02, u)); }',
  '  float g = smoothstep(.32, .64, fb3(vec2(x * (k == 0 ? .8 : 1.25) + s, s)));',
  '  return k == 0 ? max(g, .35) : g * (1. - .85 * exp(-pow((u - .6) / .15, 2.)));',
  '}',
  'float ridge(float x, int k){',
  '  float s = float(k) * 7.31 + uSeed;',
  '  float r1 = 1. - abs(2. * fb3(vec2(x * (1.8 + float(k) * .4) + s * 1.3, s + 3.)) - 1.);',
  '  float r2 = 1. - abs(2. * fb3(vec2(x * (4.6 + float(k) * .9) + s * 2.1, s + 8.)) - 1.);',
  '  return env(x, k) * (pow(r1, 2.) * .6 + pow(r2, 3.) * .32 * (.4 + .6 * r1) + fb3(vec2(x * 8. + s, s + 5.)) * .1);',
  '}',
  'vec3 layers(vec2 P, float px){',
  '  float ink = 0., halo = 0., cover = 0., qing = 0.;',
  '  for (int k = 0; k < uLayers; k++) {',
  '    int i = 3 - k;',
  '    float x = P.x, base = uHy + BASE[i], amp = AMP[i];',
  '    // ridge() never exceeds 1.02, so rows outside the band it can reach skip the noise entirely.',
  '    if (P.y < base - amp * 1.02 - px * 14. || P.y > base + .02) continue;',
  '    float h = ridge(x, i);',
  '    if (h < .004) continue;',
  '    float ry = base - amp * h;',
  '    if (P.y < ry - px * 14.) continue;',
  '    float dY = P.y - ry, dpx = dY / px, d = clamp(dY / max(base - ry, 1e-3), 0., 1.);',
  '    float sl = (ridge(x + .004, i) - ridge(x - .004, i)) / .008 * amp;',
  '    float shade = .5 + .5 * tanh(-sl * 3.);',
  '    float fi = float(i), ow = 1. - cover;',
  '    float nf = ns(vec2(x * 60., fi + 1.)), fiber = .45 + .55 * fb3(P * 420. + fi * 7.);',
  '    float bleed = dpx < 0. ? exp(dpx / (.9 + 2.4 * nf)) * fiber * RIMK[i] * .3 : 0.;',
  '    float inside = smoothstep(-.8, .8, dpx) * ow;',
  '    float wet = smoothstep(.15, .75, ns(vec2(x * 22., fi + 4.)));',
  '    float rim = exp(-max(dpx, 0.) / (.9 + 4.5 * ns(vec2(x * 45., fi)))) * (.22 + .78 * wet) * RIMK[i];',
  '    float w = d + .42 * (fb3(vec2(x * 5. + fi, dY * 14.)) - .5) + .16 * (fb3(vec2(x * 19., dY * 40. + 3.)) - .5);',
  '    float wash = 0., edge = 0.;',
  '    for (int j = 0; j < 3; j++) {',
  '      float th = .15 + .25 * float(j) + .1 * (ns(vec2(x * 3. + float(j) * 5.3, fi)) - .5);',
  '      float cov = j == 0 ? 1. : smoothstep(.3, .58, fb3(vec2(x * 3.6 + float(j) * 7.7, fi + float(j))));',
  '      wash += .3 * cov * smoothstep(th + .035, th - .02, w);',
  '      edge += .2 * cov * exp(-abs(w - th - .005) / .011);',
  '    }',
  '    float yun = .68 + .64 * fb3(P * vec2(15., 24.) + fi * 3.1);',
  '    float body = (wash * (.42 + .72 * shade) + edge * (.45 + .55 * shade)) * yun + pow(1. - d, 2.2) * .12;',
  '    float xs = x - dY * sl * .8;',
  '    float clump = smoothstep(.45, .72, fb3(vec2(x * 10., fi * 3. + 1.)));',
  '    float dry = smoothstep(.32, .62, ns(vec2(xs * 1500., P.y * 240.)));',
  '    float cun = smoothstep(.55, .85, fb(vec2(xs * 300., dY * 5. + fi * 3.))) * exp(-d * 3.) * smoothstep(.35, .85, shade) * clump * dry;',
  '    float fog = 1. - smoothstep(.25, 1., d + (fb3(vec2(x * 5., fi * 2.)) - .5) * .5);',
  '    float m = TONE[i] * (rim * .8 + body * .78 + cun * .65) * fog;',
  '    if (i == 1 || i == 2) {',
  '      float cw = .006 + .003 * float(i), ci = floor(x / cw), hv = hs(vec2(ci, float(i) * 3.1));',
  '      float cx = (ci + .2 + .6 * hs(vec2(ci, 7.7))) * cw, rh = ridge(cx, i);',
  '      if (hv < .2 + .25 * smoothstep(.4, .9, ns(vec2(cx * 9., float(i)))) && rh > .25) {',
  '        float cy = base - amp * rh + px * (1.5 + hv * 5.), r = 1. + hv * 2.6;',
  '        vec2 q = vec2((x - cx) / px, (P.y - cy) / px * .75);',
  '        m += TONE[i] * .9 * (1. - smoothstep(r * .5, r, length(q)));',
  '      }',
  '    }',
  '    float mm = m * inside + TONE[i] * bleed * ow;',
  '    ink += mm; qing += mm * QING[i];',
  '    halo += TONE[i] * wash * fog * .55 * inside;',
  '    cover = max(cover, smoothstep(-.8, 2., dpx));',
  '  }',
  '  return vec3(ink, halo, qing);',
  '}',
  'void main(){',
  '  vec2 T = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) / uSize, P = vec2(T.x * uAsp, T.y);',
  '  float px = 1. / uSize.y;',
  '  P += (vec2(fb3(P * 140.), fb3(P * 140. + 11.)) - .5) * px * 3.;',
  '  // Pass 0 is the land itself, pass 1 its reflection; one layers() call site in a loop the compiler cannot',
  '  // unroll. The reflection weight reaches zero .12 below the horizon, so rows past that skip the second pass.',
  '  float dw = P.y - uHy;',
  '  int passes = dw > 0. && dw < .12 ? 2 : 1;',
  '  float rip = (ns(vec2(P.x * 30., P.y * uSize.y * .12)) - .5) * px * (2. + dw * 500.);',
  '  vec3 L = vec3(0.);',
  '  for (int pass = 0; pass < passes; pass++) {',
  '    vec3 R = layers(pass == 0 ? P : vec2(P.x + rip, uHy - dw * 1.1), px);',
  '    if (pass == 0) {',
  '      L = R;',
  '    } else {',
  '      float brk = .6 + .4 * smoothstep(.25, .75, ns(vec2(P.x * 1.5, P.y * uSize.y * .03)));',
  '      float rk = brk * (1. - smoothstep(0., .12, dw)), ri = (R.x * .1 + R.y * .3) * rk;',
  '      L += vec3(ri, R.y * .4 * rk, ri * R.z / max(R.x, 1e-3));',
  '    }',
  '  }',
  '  L.x = L.x / (1. + L.x * 1.1);',
  '  o = vec4(clamp(L.x, 0., 1.), clamp(L.z / max(L.x, 1e-3), 0., 1.), clamp(L.y, 0., 1.), 1.);',
  '}'
].join('\n');

var XUAN_SPRITE_VERTEX = [
  '#version 300 es',
  'in vec2 aPos; in vec2 aUv; in vec4 aP; in float aY;',
  'out vec2 vUv; out vec4 vP; out float vY;',
  'uniform vec2 uSize;',
  'void main(){ vUv=aUv; vP=aP; vY=aY; gl_Position=vec4(aPos.x/uSize.x*2.-1.,1.-aPos.y/uSize.y*2.,0.,1.); }'
].join('\n');

var XUAN_SPRITE_FRAGMENT = [
  '#version 300 es',
  'precision highp float;',
  'in vec2 vUv; in vec4 vP; in float vY; out vec4 o;',
  'uniform sampler2D uAtlas; uniform sampler2D uLand; uniform vec2 uFbo;',
  'void main(){',
  '  float b=min(vP.y,4.), a=texture(uAtlas,vUv,b).a, h=texture(uAtlas,vUv,b+2.2).a, d=vP.x;',
  '  // Distant columns sink behind the ridges instead of floating over them.',
  '  if(vY>0.) d*=1.-vY*smoothstep(.025,.16,texture(uLand,gl_FragCoord.xy/uFbo).r);',
  '  o=vec4(a*d*(1.-vP.z),a*d*vP.z,h*d*vP.w*(1.-vP.z),1.);',
  '}'
].join('\n');

// Subset of Zhi Mang Xing covering the poems, signatures and seals above.
// Copyright 2018 The Zhi Mang Xing Project Authors (https://github.com/googlefonts/zhimangxing).
// Licensed under the SIL Open Font License 1.1 (https://openfontlicense.org).
var XUAN_FONT_WOFF2 = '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';

const createLiveScene =
  ctx && typeof ctx.createLiveScene === 'function'
    ? ctx.createLiveScene
    : typeof agLiveScene === 'function'
      ? agLiveScene
      : null;
if (typeof createLiveScene !== 'function') {
  throw new Error('[agyprism] live scene engine missing in washi theme hook ctx');
}

// Self-contained Worker prepass for Washi Light ("穿云"): renders mountain FBO (uLand) and drifting poetry (uFloat)
// completely off the main thread so conversation switching, scrolling, and resizing incur zero main-thread GL work.
function xuanWorkerPrepass() {
  var cfg = null;
  var atlasMeta = null;
  var quiet = [0.5, 0.36, 0.31, 0.065];
  var R = null;
  var itemsScratch = [];
  var occScratch = [];
  var LAND_BUDGET = [1.6e6, 3.2e6, 6.4e6, 10.0e6];
  var LAND_SCALE = [0.72, 0.86, 1.0, 1.0];
  var FLOAT_SCALE = [0.65, 0.85, 1.0, 1.0];
  var LAND_STRIPS = 4;
  var MAXQ = 2048;

  function sm(a, b, x) {
    var t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  }
  function hash(a, b) {
    var v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
    return v - Math.floor(v);
  }
  function compile(gl, vs, fs) {
    function sh(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    }
    var p = gl.createProgram(), a = sh(gl.VERTEX_SHADER, vs), b = sh(gl.FRAGMENT_SHADER, fs);
    gl.attachShader(p, a);
    gl.attachShader(p, b);
    gl.linkProgram(p);
    return { p: p, a: a, b: b };
  }
  function linked(gl, job, ext) {
    if (job.failed) throw new Error(job.failLog || 'washi prepass link failed');
    if (!job.a) return true;
    if (ext && !gl.getProgramParameter(job.p, ext.COMPLETION_STATUS_KHR)) return false;
    var ok = gl.getProgramParameter(job.p, gl.LINK_STATUS);
    var log = ok ? '' : gl.getShaderInfoLog(job.b) || gl.getShaderInfoLog(job.a) || gl.getProgramInfoLog(job.p);
    gl.deleteShader(job.a);
    gl.deleteShader(job.b);
    job.a = job.b = null;
    if (!ok) {
      job.failed = true;
      job.failLog = log || 'washi prepass link failed';
      throw new Error(job.failLog);
    }
    return true;
  }
  function makeTex(gl, t, w, h, src) {
    var tex = t || gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (src) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }
  function bindTarget(gl, fbo, tex) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  }
  function ensureGpu(gl) {
    if (!cfg) return false;
    if (!R) {
      var ext = null;
      try { ext = gl.getExtension('KHR_parallel_shader_compile'); } catch (e) {}
      var floatOk = false;
      if (gl.RGBA16F && gl.HALF_FLOAT && typeof gl.getExtension === 'function') {
        try { floatOk = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')); } catch (e) {}
      }
      R = {
        ready: false, ext: ext, useLut: floatOk, w: 0, h: 0, q: -1, lw: 0, lh: 0, fw: 0, fh: 0, landRow: 0, landEver: false,
        ridgeJob: floatOk ? compile(gl, cfg.landVs, cfg.ridgeFs) : null,
        landJob: compile(gl, cfg.landVs, floatOk ? cfg.landLutFs : cfg.landFs),
        spriteJob: compile(gl, cfg.spriteVs, cfg.spriteFs),
        ridge: null, land: null, sprite: null, ridgeTex: null, landTex: null, floatTex: null, atlasTex: null, textT0: -1
      };
      R.ridge = R.ridgeJob ? R.ridgeJob.p : null;
      R.land = R.landJob.p;
      R.sprite = R.spriteJob.p;
    }
    if (R.ready) return R;
    var rOk = !R.ridgeJob || linked(gl, R.ridgeJob, R.ext);
    var lOk = linked(gl, R.landJob, R.ext);
    var sOk = linked(gl, R.spriteJob, R.ext);
    if (!rOk || !lOk || !sOk) return false;
    R.ready = true;
    if (R.ridge) {
      R.ridgeU = { size: gl.getUniformLocation(R.ridge, 'uSize'), asp: gl.getUniformLocation(R.ridge, 'uAsp'), seed: gl.getUniformLocation(R.ridge, 'uSeed') };
      R.ridgeFbo = gl.createFramebuffer();
    }
    R.landU = {
      size: gl.getUniformLocation(R.land, 'uSize'), asp: gl.getUniformLocation(R.land, 'uAsp'), hy: gl.getUniformLocation(R.land, 'uHy'),
      seed: gl.getUniformLocation(R.land, 'uSeed'), layers: gl.getUniformLocation(R.land, 'uLayers'), ridge: gl.getUniformLocation(R.land, 'uRidge')
    };
    R.spriteU = {
      size: gl.getUniformLocation(R.sprite, 'uSize'), fbo: gl.getUniformLocation(R.sprite, 'uFbo'),
      atlas: gl.getUniformLocation(R.sprite, 'uAtlas'), land: gl.getUniformLocation(R.sprite, 'uLand')
    };
    R.emptyVao = gl.createVertexArray();
    R.quads = new Float32Array(MAXQ * 54);
    R.vao = gl.createVertexArray();
    R.buf = gl.createBuffer();
    gl.bindVertexArray(R.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, R.buf);
    gl.bufferData(gl.ARRAY_BUFFER, R.quads.byteLength, gl.DYNAMIC_DRAW);
    var attrs = [['aPos', 2, 0], ['aUv', 2, 8], ['aP', 4, 16], ['aY', 1, 32]];
    for (var i = 0; i < attrs.length; i++) {
      var loc = gl.getAttribLocation(R.sprite, attrs[i][0]);
      if (loc >= 0) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, attrs[i][1], gl.FLOAT, false, 36, attrs[i][2]);
      }
    }
    gl.bindVertexArray(null);
    R.landFbo = gl.createFramebuffer();
    R.floatFbo = gl.createFramebuffer();
    return R;
  }
  function paintLand(gl, R, all) {
    var hzn = cfg.hzn;
    var y0 = Math.max(0, Math.floor((1 - (hzn + 0.16)) * R.lh));
    var y1 = Math.min(R.lh, Math.ceil((1 - (hzn - 0.31)) * R.lh));
    var step = Math.ceil((y1 - y0) / LAND_STRIPS);
    if (R.landRow === 0 && R.useLut && R.ridge && R.ridgeTex) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, R.ridgeFbo);
      gl.viewport(0, 0, R.lw, 4);
      gl.useProgram(R.ridge);
      gl.uniform2f(R.ridgeU.size, R.lw, 4);
      gl.uniform1f(R.ridgeU.asp, R.lw / R.lh);
      gl.uniform1f(R.ridgeU.seed, 3);
      gl.bindVertexArray(R.emptyVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, R.landFbo);
    gl.viewport(0, 0, R.lw, R.lh);
    if (R.landRow === 0) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    gl.useProgram(R.land);
    gl.uniform2f(R.landU.size, R.lw, R.lh);
    gl.uniform1f(R.landU.asp, R.lw / R.lh);
    gl.uniform1f(R.landU.hy, hzn);
    gl.uniform1f(R.landU.seed, 3);
    gl.uniform1i(R.landU.layers, 4);
    if (R.useLut && R.ridgeTex && R.landU.ridge !== null) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, R.ridgeTex);
      gl.uniform1i(R.landU.ridge, 0);
    }
    gl.bindVertexArray(R.emptyVao);
    gl.enable(gl.SCISSOR_TEST);
    do {
      var top = y1 - R.landRow * step, bottom = Math.max(y0, top - step);
      if (top > bottom) {
        gl.scissor(0, bottom, R.lw, top - bottom);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      R.landRow++;
    } while (all && R.landRow < LAND_STRIPS);
    gl.disable(gl.SCISSOR_TEST);
    if (R.landRow >= LAND_STRIPS) { R.landRow = -1; R.landEver = true; }
  }
  function layoutColumns(buf, meta, t, W, H, par, fade) {
    var f = 0.95 * Math.min(H, W * 0.78), hy = H * cfg.hzn;
    var Zf = 13, Zn = 1.12, K = 0.05, X0 = 0.5, YT = -0.9, TOP = H * 0.19;
    var Q = quiet;
    var VX = Math.min(Math.max(0.6, Q[0] + Q[2] * 0.94 - X0 * f / (3.2 * W)), (W - 50 - X0 * f / 1.45) / W);
    var span = Math.log(Zf / Zn) / K;
    var q = cfg.queue;
    var tt = t + q.starts[cfg.day % q.starts.length] + Math.log(Zf / 1.7) / K;
    var period = q.period, slots = q.slots;
    itemsScratch.length = 0;
    for (var c = Math.floor((tt - span) / period) - 1; c <= Math.floor(tt / period); c++) {
      for (var i = 0; i < slots.length; i++) {
        var a = tt - (c * period + slots[i].t);
        if (a >= 0 && a <= span) itemsScratch.push([Zf * Math.exp(-K * a), slots[i]]);
      }
    }
    itemsScratch.sort(function (A, B) { return A[0] - B[0]; });
    occScratch.length = 0;
    var nq = 0;
    var CX = [-1, 1, 1, -1, 1, -1], CY = [-1, -1, 1, -1, 1, 1];
    function push(x, y, s, gi, dens, lod, seal, halo, rot, asp, yld) {
      var sy = s * asp;
      if (nq >= MAXQ || gi < 0 || dens < 0.004 || s < 0.45) return;
      if (x < -s * 1.5 || x > W + s * 1.5 || y < -Math.abs(sy) * 1.5 || y > H + Math.abs(sy) * 1.5) return;
      var G = meta.uv[gi];
      if (!G) return;
      var co = Math.cos(rot), si = Math.sin(rot);
      var o = nq * 54;
      for (var k = 0; k < 6; k++) {
        var a = CX[k] * s, b = CY[k] * sy;
        buf[o++] = x + a * co - b * si;
        buf[o++] = y + a * si + b * co;
        buf[o++] = G[0] + (CX[k] + 1) * 0.5 * G[2];
        buf[o++] = G[1] + (CY[k] + 1) * 0.5 * G[2];
        buf[o++] = dens; buf[o++] = lod; buf[o++] = seal; buf[o++] = halo; buf[o++] = yld;
      }
      nq++;
    }
    function glyph(ch) {
      var g = meta.ix[ch];
      return g === undefined ? -1 : g;
    }
    function shadow(x, y) {
      var v = 1;
      for (var i = 0; i < occScratch.length; i++) {
        var o = occScratch[i], d = Math.min(x - o[0], o[2] - x, y - o[1], o[3] - y);
        if (d > -o[4]) v *= 1 - 0.92 * Math.min(1, Math.max(0, (d + o[4]) / (o[4] * 2)));
      }
      return v;
    }
    for (var n = 0; n < itemsScratch.length; n++) {
      var Z = itemsScratch[n][0], s = itemsScratch[n][1], ln = s.l || s.sig;
      var S = s.cu * f / Z, x = W * VX + (X0 - par[0] * 0.08) * f / Z;
      var top = Math.max(TOP, hy + YT * f / Z) + (Math.sin(t * 0.2 + s.pi * 1.7) * 0.008 - par[1] * 0.04) * f / Z;
      var dens0 = 0.5 * Math.exp(-(Z - 1) / 3.4) * sm(Zn, 1.45, Z) * (1 - sm(Zf - 4, Zf, Z)) * fade;
      var lod = sm(4, Zf, Z) * 1.1, yl = sm(2, 4.5, Z);
      var cs = s.sig ? S * 0.72 : S, y0 = s.sig ? top + S * 1.14 * 1.1 : top;
      var oc = 1;
      if (occScratch.length) {
        var m = 0;
        for (var j = 0; j < ln.length; j++) m += shadow(x, y0 + (j + 0.5) * cs * 1.14);
        oc = Math.pow(m / ln.length, 2.5);
      }
      var y1 = y0 + ln.length * cs * 1.14, qy = Q[1] * H;
      var qd = Math.hypot((x - Q[0] * W) / (Q[2] * W), (Math.min(y1, Math.max(y0, qy)) - qy) / (Q[3] * H));
      var dens = dens0 * oc * (0.12 + 0.88 * sm(0.79, 0.94, qd)) * (s.sig ? 0.85 : 1);
      if (dens < 0.004) continue;
      for (var ji = 0; ji < ln.length; ji++) {
        push(x + (hash(ji, s.pi) - 0.5) * cs * 0.08, y0 + (ji + 0.5) * cs * 1.14, cs * 0.56, glyph(ln[ji]), dens, lod, 0,
          s.sig ? 0.1 : Z < 2 ? 0.3 : 0.12, (hash(ji + 1, s.pi) - 0.5) * (s.sig ? 0.03 : 0.07), 1, yl);
      }
      if (s.sig) {
        push(x, y1 + cs * 0.75, cs * 0.5, meta.seals[s.pi & 3], Math.min(1, dens * 2.6), lod, 1, 0, 0, 1, yl);
      } else {
        var wl = hy + 0.07 * f / Z;
        for (var ri = 0; ri < ln.length; ri++) {
          var ry = 2 * wl - (y0 + (ri + 0.5) * S * 1.14);
          if (ry < wl) continue;
          push(x + Math.sin(ry * 0.045 - t * 1.3) * S * 0.06, ry, S * 0.56, glyph(ln[ri]),
            dens * 0.17 * (1 - sm(0, H * 0.22, ry - wl)) * (0.65 + 0.35 * Math.sin(ry * 0.21 - t * 0.9)), lod + 1.5, 0, 0,
            (hash(ri + 1, s.pi) - 0.5) * 0.07, -1.06, yl);
        }
      }
      occScratch.push([x - cs * 0.7, y0 - cs * 0.6, x + cs * 0.7, y0 + (ln.length + (s.sig ? 1.6 : 0.4)) * cs * 1.14, cs * 0.4]);
    }
    return nq;
  }

  return {
    onAux: function (gl, data) {
      if (!data || typeof data !== 'object') return;
      if (data.kind === 'config') {
        cfg = data;
      } else if (data.kind === 'quiet' && Array.isArray(data.quiet) && data.quiet.length === 4) {
        quiet = data.quiet;
      } else if (data.kind === 'atlas' && data.bitmap) {
        var ixMap = Object.create(null);
        if (Array.isArray(data.ix)) {
          for (var i = 0; i < data.ix.length; i++) ixMap[data.ix[i][0]] = data.ix[i][1];
        }
        atlasMeta = { uv: data.uv || [], ix: ixMap, seals: data.seals || [] };
        if (gl) {
          var t = makeTex(gl, R ? R.atlasTex : null, 0, 0, data.bitmap);
          if (R) { R.atlasTex = t; R.textT0 = -1; }
          else { atlasMeta.pendingTex = t; }
        }
      }
    },
    warmup: function (gl, mode) {
      if (mode === 'light') ensureGpu(gl);
    },
    run: function (gl, frame) {
      if (frame.mode !== 'light') return null;
      var g = ensureGpu(gl);
      if (g === false || !g) return false;
      if (atlasMeta && atlasMeta.pendingTex && !g.atlasTex) {
        g.atlasTex = atlasMeta.pendingTex;
        atlasMeta.pendingTex = null;
        g.textT0 = frame.time;
      }
      var w = frame.w, h = frame.h;
      var q = typeof frame.quality === 'number' ? Math.max(0, Math.min(3, Math.round(frame.quality))) : 2;
      if (g.w !== w || g.h !== h || g.q !== q || !g.landTex || !g.floatTex) {
        var budget = LAND_BUDGET[q], lScale = LAND_SCALE[q], fScale = FLOAT_SCALE[q];
        var edgeCap = 4096 / Math.max(1, w, h);
        var k = Math.min(1, lScale, edgeCap, Math.sqrt(budget / Math.max(1, w * h)));
        g.w = w; g.h = h; g.q = q;
        g.lw = Math.max(1, Math.round(w * k));
        g.lh = Math.max(1, Math.round(h * k));
        g.fw = Math.max(1, Math.round(g.lw * fScale));
        g.fh = Math.max(1, Math.round(g.lh * fScale));
        if (g.useLut) {
          if (!g.ridgeTex) g.ridgeTex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, g.ridgeTex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, g.lw, 4, 0, gl.RGBA, gl.HALF_FLOAT, null);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          bindTarget(gl, g.ridgeFbo, g.ridgeTex);
        }
        g.landTex = makeTex(gl, g.landTex, g.lw, g.lh, null);
        bindTarget(gl, g.landFbo, g.landTex);
        g.floatTex = makeTex(gl, g.floatTex, g.fw, g.fh, null);
        bindTarget(gl, g.floatFbo, g.floatTex);
        g.landRow = 0;
      }
      if (g.landRow >= 0) paintLand(gl, g, frame.still || g.landEver);
      if (g.landRow >= 0) {
        gl.bindVertexArray(null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return false;
      }
      var pAlpha = typeof frame.poetryAlpha === 'number' ? frame.poetryAlpha : 1;
      gl.bindFramebuffer(gl.FRAMEBUFFER, g.floatFbo);
      gl.viewport(0, 0, g.fw, g.fh);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (pAlpha > 0.005 && atlasMeta && g.atlasTex) {
        if (g.textT0 < 0 || frame.time < g.textT0) g.textT0 = frame.time;
        var safeDpr = Math.max(0.25, frame.dpr || 1);
        var fade = (frame.still ? 1 : sm(0, 1.6, frame.time - g.textT0)) * pAlpha;
        var mx = frame.mouse ? Math.max(-0.5, Math.min(0.5, frame.mouse.x - 0.5)) : 0;
        var my = frame.mouse ? Math.max(-0.5, Math.min(0.5, 0.5 - frame.mouse.y)) : 0;
        var n = layoutColumns(g.quads, atlasMeta, frame.time, w / safeDpr, h / safeDpr, [mx, my], fade);
        if (n) {
          gl.useProgram(g.sprite);
          gl.bindVertexArray(g.vao);
          gl.bindBuffer(gl.ARRAY_BUFFER, g.buf);
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, g.quads, 0, n * 54);
          gl.uniform2f(g.spriteU.size, w / safeDpr, h / safeDpr);
          gl.uniform2f(g.spriteU.fbo, g.fw, g.fh);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, g.atlasTex);
          gl.uniform1i(g.spriteU.atlas, 0);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, g.landTex);
          gl.uniform1i(g.spriteU.land, 1);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.ONE, gl.ONE);
          gl.drawArrays(gl.TRIANGLES, 0, n * 6);
          gl.disable(gl.BLEND);
        }
      }
      gl.bindVertexArray(null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { uLand: g.landTex, uFloat: g.floatTex };
    },
    release: function (gl) {
      if (!R || !gl) return;
      try {
        var ts = [R.ridgeTex, R.landTex, R.floatTex, R.atlasTex];
        for (var i = 0; i < ts.length; i++) if (ts[i]) gl.deleteTexture(ts[i]);
        var fs = [R.ridgeFbo, R.landFbo, R.floatFbo];
        for (var j = 0; j < fs.length; j++) if (fs[j]) gl.deleteFramebuffer(fs[j]);
        if (R.vao) gl.deleteVertexArray(R.vao);
        if (R.emptyVao) gl.deleteVertexArray(R.emptyVao);
        if (R.buf) gl.deleteBuffer(R.buf);
        if (R.ridge) gl.deleteProgram(R.ridge);
        if (R.land) gl.deleteProgram(R.land);
        if (R.sprite) gl.deleteProgram(R.sprite);
      } catch (e) {}
      R = null;
    }
  };
}

let xuanConfigPushed = false;
let xuanAtlasPushed = false;

function pushXuanConfigToWorker() {
  if (xuanConfigPushed || !sceneApi || typeof sceneApi.postAux !== 'function') return;
  xuanConfigPushed = true;
  sceneApi.postAux('xuanConfig', {
    payload: {
      kind: 'config',
      landVs: XUAN_LAND_VERTEX,
      ridgeFs: XUAN_RIDGE_FRAGMENT,
      landLutFs: XUAN_LAND_LUT_FRAGMENT,
      landFs: XUAN_LAND_FRAGMENT,
      spriteVs: XUAN_SPRITE_VERTEX,
      spriteFs: XUAN_SPRITE_FRAGMENT,
      hzn: XUAN_HZN,
      day: XUAN_DAY,
      queue: XUAN_QUEUE
    }
  });
}

function pushXuanAtlasToWorker() {
  if (xuanAtlasPushed || xuanFont !== 2 || !sceneApi || typeof sceneApi.postAux !== 'function') return;
  if (!xuanAtlas) xuanAtlas = (win && win.__agXuanAtlas) || xuanBuildAtlas();
  if (!xuanAtlas || !xuanAtlas.canvas) return;
  xuanAtlasPushed = true;
  sceneApi.postAux('xuanAtlas', {
    source: xuanAtlas.canvas,
    bitmapOpts: { imageOrientation: 'none', premultiplyAlpha: 'none' },
    payload: {
      kind: 'atlas',
      uv: xuanAtlas.uv,
      ix: Array.from(xuanAtlas.ix.entries()),
      seals: xuanAtlas.seals
    }
  });
}

return createLiveScene(ctx, {
  id: 'washi',
  artTime: 524,
  idleMs: function (mode, q) { return mode === 'dark' && q > 0 ? 66 : 100; },
  staticScale: 1.0,
  canonicalSize: { w: 1920, h: 1080 },
  framing: { minAspect: 1.25, maxAspect: 2.1, focalX: 0.5, focalY: 0.5 },
  workerPrepass: xuanWorkerPrepass,
  warmup: function (gl, mode) { if (mode === 'light') xuanGpuFor(gl); },
  fragment: function (mode) { return mode === 'light' ? XUAN_FRAGMENT : SCROLL_FRAGMENT; },
  staticFragment: function (mode, q) {
    if (mode === 'light') return XUAN_STATIC_FRAGMENT;
    return q === 0 ? SCROLL_STATIC_FRAGMENT : '';
  },
  liveFragment: function (mode, q) {
    if (mode === 'light') return XUAN_LIVE_FRAGMENT;
    return q === 0 ? SCROLL_LIVE_FRAGMENT : '';
  },
  build: function (W, H, dpr, mode, kit) {
    return mode === 'light' ? buildXuan(W, H, dpr, kit) : buildScroll(W, H, dpr, mode, kit);
  },
  prepass: xuanPrepass,
  release: xuanRelease,
  onSync: function (info, api) {
    sceneApi = api;
    if (info.plugin) return;
    if (info.mode === 'light') {
      pushXuanConfigToWorker();
      xuanLoadFont();
      pushXuanAtlasToWorker();
      if (info.home) xuanSyncQuiet(info.main);
    }
    syncHeroSeal();
  },
  onMode: function (nextMode, api) {
    sceneApi = api;
    if (nextMode === 'light') {
      pushXuanConfigToWorker();
      xuanLoadFont();
      pushXuanAtlasToWorker();
    }
  },
  onUnmount: function () {
    xuanConfigPushed = false;
    xuanAtlasPushed = false;
    clearExtras();
  }
});
