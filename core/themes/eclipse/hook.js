// 日蚀星穹 (Eclipse) runtime hook — compiled into THEME_HOOKS["eclipse"] = function(ctx) { ... }
// Home (Dark): "暗蚀深空 · 卡西尼光学" — bottomless obsidian cosmos with sub-pixel anti-aliased blackbody stars,
// rare 1st-magnitude hero stars with 4-point optical diffraction spikes, domain-warped diagonal galactic dust band
// and pitch-black absorption dust rifts, subtle cursor long-exposure telescope reveal, and a Cassini backlit gas
// giant with darker unlit hemisphere, molten-gold corona, optical limb glare star suppression, and fine A/B/C rings
// (Cassini & Encke divisions with warm forward-scattering).
// Home (Light): "镜湖破晓 · 乌尤尼观星" — pastel dawn sky over an Uyuni-style mirror salt lake, arching domain-warped
// Milky Way and sub-pixel stars, rising 3D ringed gas giant with live moon eclipse transit shadow, crepuscular god rays,
// three-tier atmospheric sunlit mountains, real-time rippled water reflections, hexagonal salt-crust perspective pattern,
// and a silhouetted stargazer with refracting telescope, fluttering scarf, and flickering lantern.
// Rendered in WebGL2 by runtime/24-live-scene.js.

var createLiveScene =
  ctx && typeof ctx.createLiveScene === 'function'
    ? ctx.createLiveScene
    : typeof agLiveScene === 'function'
      ? agLiveScene
      : null;
if (typeof createLiveScene !== 'function') {
  throw new Error('[agyprism] live scene engine missing in eclipse theme hook ctx');
}

var DARK_FRAGMENT = [
  'mat2 r2(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }',
  'const mat2 R031 = mat2(0.95233357, -0.30505864, 0.30505864, 0.95233357);',
  'float fbm3(vec2 p){',
  '  float a = 0.5, s = 0.0;',
  '  for(int i = 0; i < 3; i++){ s += a * vn(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }',
  '  return s + 0.046875;',
  '}',
  'float fbmQ(vec2 p){ return uQuality < 0.5 ? fbm3(p) : fbm(p); }',
  'vec3 starColor(float tp){',
  '  if(tp < 0.14) return vec3(0.62, 0.81, 1.00);',
  '  if(tp < 0.48) return vec3(0.95, 0.97, 1.00);',
  '  if(tp < 0.80) return vec3(1.00, 0.93, 0.82);',
  '  return vec3(1.00, 0.70, 0.46);',
  '}',
  'vec3 starSharp(vec2 p, float cell, float seed, float dens, float minSig, float maxSig, float magPow, float brightScale, float t){',
  '  vec2 g = p / cell, id = floor(g), f = g - id;',
  '  vec3 acc = vec3(0.0);',
  '  float px = 1.0 / max(uDpr, 0.25);',
  '  float hiTight = uDpr > 1.0 ? pow(1.0 / uDpr, 0.62) : 1.0;',
  '  float aaFloor = 0.40 * px;',
  '  float maxR = max(aaFloor, maxSig * hiTight) * 6.5;',
  '  float maxR2 = maxR * maxR;',
  '  for(int j = -1; j <= 1; j++) for(int i = -1; i <= 1; i++){',
  '    vec2 c = id + vec2(float(i), float(j));',
  '    if(h12(c + seed) > dens) continue;',
  '    vec2 dp = (f - vec2(float(i), float(j)) - (0.14 + 0.72 * h22(c + seed * 1.37))) * cell;',
  '    float d2 = dot(dp, dp);',
  '    if(d2 > maxR2) continue;',
  '    float b = pow(max(h12(c * 2.13 + seed * 0.71), 1e-5), magPow);',
  '    float sig0 = mix(minSig, maxSig, b) * hiTight;',
  '    float sig = max(aaFloor, sig0);',
  '    float eNorm = clamp(sqrt(sig0 / sig), 0.52, 1.0);',
  '    float core = exp(-d2 / (sig * sig));',
  '    float halo = exp(-d2 / ((sig * 2.5) * (sig * 2.5))) * (0.010 + 0.09 * b);',
  '    float twink = 0.92 + 0.08 * sin(t * (1.1 + 2.1 * h12(c + 5.1)) + h12(c) * 6.283);',
  '    acc += starColor(h12(c * 3.71 + seed)) * (core + halo) * (0.0028 + brightScale * b) * eNorm * twink;',
  '  }',
  '  return acc;',
  '}',
  'vec3 starHero(vec2 p, float cell, float seed, float dens, float t){',
  '  vec2 g = p / cell, id = floor(g), f = g - id;',
  '  vec3 acc = vec3(0.0);',
  '  float px = 1.0 / max(uDpr, 0.25);',
  '  float hiTight = uDpr > 1.0 ? pow(1.0 / uDpr, 0.55) : 1.0;',
  '  float coreSig0 = 0.38 * hiTight;',
  '  float coreSig = max(0.42 * px, coreSig0);',
  '  float coreNorm = clamp(sqrt(coreSig0 / coreSig), 0.58, 1.0);',
  '  float spSharp = clamp(3.1 / max(0.55 * px, hiTight), 1.9, 5.2);',
  '  float spBoost = uQuality > 2.5 ? 1.12 : 1.0;',
  '  for(int j = -1; j <= 1; j++) for(int i = -1; i <= 1; i++){',
  '    vec2 c = id + vec2(float(i), float(j));',
  '    if(h12(c + seed) > dens) continue;',
  '    vec2 dp = (f - vec2(float(i), float(j)) - (0.20 + 0.60 * h22(c + seed * 1.91))) * cell;',
  '    float d2 = dot(dp, dp);',
  '    if(d2 > 1800.0) continue;',
  '    float b = 0.40 + 0.60 * h12(c * 1.73 + seed);',
  '    float core = exp(-d2 / (coreSig * coreSig)) * 2.2 * b * coreNorm;',
  '    float bloom = exp(-d2 / (2.0 * 2.0)) * 0.11 * b;',
  '    if(uQuality >= 0.5) bloom += exp(-d2 / (6.5 * 6.5)) * 0.014 * b;',
  '    vec2 rd = R031 * dp;',
  '    float spL = 5.5 + 7.2 * b;',
  '    float spikes = (exp(-abs(rd.y) * spSharp - abs(rd.x) / (spL * 0.34)) + exp(-abs(rd.x) * spSharp - abs(rd.y) / (spL * 0.34))) * 0.26 * spBoost * b * exp(-d2 / (spL * spL * 1.5));',
  '    float twink = 0.90 + 0.10 * sin(t * 1.3 + h12(c * 4.3) * 6.283);',
  '    vec3 tint = starColor(h12(c * 5.17 + seed));',
  '    acc += (mix(tint, vec3(1.0), 0.74) * core + tint * (bloom + spikes)) * twink;',
  '  }',
  '  return acc;',
  '}',
  'void main(){',
  '  vec2 R = uRes / uDpr, P = agFragCoord() / uDpr, uv = vUv;',
  '  float asp = R.x / max(R.y, 1.0), t = uTime;',
  '  vec2 par = (uMouse - 0.5) * uAct;',
  '  vec3 col = mix(vec3(0.0004, 0.0007, 0.0018), vec3(0.0009, 0.0015, 0.0036), smoothstep(0.0, 1.0, uv.y * 0.55 + (1.0 - uv.x) * 0.45));',
  '  vec2 piv = vec2(0.2 * R.x, 2.4 * R.y);',
  '  vec2 Ps = piv + r2(t * 0.00024) * (P - piv) + par * 3.2;',
  '  vec2 pN = Ps / max(R.y, 1.0);',
  '  vec2 g0 = vec2(0.02 * asp, 0.22), g1 = vec2(0.92 * asp, 1.02);',
  '  vec2 gd = normalize(g1 - g0), gn = vec2(-gd.y, gd.x);',
  '  float along = dot(pN - g0, gd) / length(g1 - g0), across = dot(pN - g0, gn);',
  '  vec2 gCoord = vec2(along * 3.1, across * 3.8);',
  '  vec2 warp = vec2(fbmQ(gCoord * 1.45 + vec2(1.2, 3.4)), fbmQ(gCoord * 1.45 + vec2(5.7, 2.1))) - 0.5;',
  '  float gW = across + warp.y * 0.16;',
  '  float bandWide = exp(-gW * gW / (0.24 * 0.24)), bandCore = exp(-gW * gW / (0.095 * 0.095));',
  '  float cloud1 = fbmQ(gCoord * 1.85 + warp * 1.15), cloud2 = fbmQ(gCoord * 4.3 - warp * 0.85 + vec2(2.8, 7.1));',
  '  float starCloud = clamp(cloud1 * 0.62 + cloud2 * 0.48, 0.0, 1.0);',
  '  float darkRift = smoothstep(0.42, 0.69, fbmQ(vec2(along * 6.8 + warp.x * 1.5, gW * 13.5 + warp.y * 1.6) + vec2(4.1, 1.9))) * exp(-gW * gW / (0.072 * 0.072));',
  '  float curD = length((uv - uMouse) * vec2(asp, 1.0));',
  '  float gazeReveal = 1.0 + uAct * 0.65 * exp(-curD * curD / (0.20 * 0.20));',
  '  vec3 outerNeb = vec3(0.0085, 0.0170, 0.0420) * bandWide * (0.35 + 0.80 * cloud1);',
  '  vec3 coreNeb = mix(vec3(0.020, 0.032, 0.068), vec3(0.068, 0.045, 0.028), smoothstep(0.45, 0.84, cloud2)) * bandCore * starCloud;',
  '  vec2 lc = (uv - vec2(0.09, 0.44)) / vec2(0.21, 0.42);',
  '  float leftCosmic = exp(-dot(lc, lc));',
  '  vec3 leftGlow = vec3(0.0075, 0.0145, 0.0360) * leftCosmic * (0.45 + 0.70 * cloud1);',
  '  col += (outerNeb * 0.60 + coreNeb * 0.36 + leftGlow) * (1.0 - darkRift * 0.88) * gazeReveal;',
  '  vec2 cc = (uv - vec2(0.55, 0.52)) * vec2(asp * 0.9, 1.15);',
  '  float centerCalm = exp(-dot(cc, cc) * 4.4);',
  '  float dustOcc = 1.0 - darkRift * 0.90;',
  '  vec3 L = vec3(-0.7805, 0.4803, -0.4003);',
  '  if(uAct > 0.001){ L.xz = r2((uMouse.x - 0.5) * 0.35 * uAct) * L.xz; L.yz = r2((uMouse.y - 0.5) * 0.25 * uAct) * L.yz; }',
  // Anchor by the short side: the limb must stay clear of the centred greeting on narrow windows.
  '  float Rp = 0.55 * R.y * clamp(asp / 1.45, 0.72, 1.0);',
  '  vec2 C = vec2(max(0.95 * R.x, 0.76 * R.x + 0.104 * R.y), 0.03 * R.y) + par * 14.0;',
  '  vec2 q = (P - C) / Rp;',
  '  float rr = dot(q, q);',
  '  if(rr >= 0.985){',
  '    vec3 stars = vec3(0.0);',
  '    if(uQuality >= 0.5){',
  '      float dFine = uQuality < 1.5 ? 0.78 : (uQuality > 2.5 ? 1.12 : 1.0);',
  '      stars += starSharp(Ps, 5.5, 13.0, (0.010 + 0.20 * bandCore * starCloud) * dustOcc * dFine, 0.32, 0.42, 8.2, 0.60, t) * (1.0 - 0.40 * centerCalm) * gazeReveal;',
  '    }',
  '    float dMid = uQuality < 0.5 ? 1.12 : 1.0;',
  '    stars += starSharp(Ps + par * 2.2, 17.0, 39.0, 0.052 * dMid * (0.48 + 0.70 * bandWide) * dustOcc, 0.34, 0.48, 6.4, 1.25, t);',
  '    stars += starSharp(Ps + par * 4.0, 46.0, 77.0, 0.078 * dustOcc, 0.38, 0.54, 4.8, 1.90, t);',
  '    stars += starHero(Ps + par * 5.5, 104.0, 119.0, 0.14 * dustOcc, t);',
  '    col += stars;',
  '  }',
  '  if(rr < 7.0){',
  '    float rl = sqrt(rr), pz = sqrt(max(1.0 - rr, 0.0));',
  '    const vec3 nR = vec3(0.2079, 0.9775, 0.0350);',
  '    float rz = -(nR.x * q.x + nR.y * q.y) / nR.z;',
  '    vec3 rp = vec3(q, rz); float rd = length(rp);',
  '    float ringVis = 0.0, shR = 1.0;',
  '    if(rd > 1.45 && rd < 2.37){',
  '      float ring = smoothstep(1.46, 1.52, rd) * (1.0 - smoothstep(2.26, 2.36, rd)) * smoothstep(0.0, 0.024, abs(rd - 1.93)) * (0.78 + 0.22 * smoothstep(0.0, 0.012, abs(rd - 2.21))) * clamp(0.42 + 0.38 * vn(vec2(rd * 34.0, 1.3)) + 0.18 * sin(rd * 155.0) * 0.5 + 0.10, 0.14, 1.12);',
  '      ringVis = ring * (rr > 1.0 ? 1.0 : step(pz, rz));',
  '      if(ringVis > 0.001){',
  '        float rb = dot(rp, L), rc = dot(rp, rp) - 1.0, rdisc = rb * rb - rc;',
  '        shR = (rdisc > 0.0 && (-rb - sqrt(max(rdisc, 0.0))) > 0.0) ? 0.03 : 1.0;',
  '      }',
  '    }',
  '    vec2 qn = q / max(rl, 1e-4);',
  '    float dirLit = dot(qn, normalize(L.xy)), hgt = max(rl - 1.0, 0.0);',
  '    float glareArc = smoothstep(-0.35, 0.92, dirLit) * smoothstep(2.64, 2.15, rl);',
  '    col *= (1.0 - clamp(exp(-hgt * 4.0) * glareArc * 0.86 + exp(-hgt * 1.6) * glareArc * 0.34, 0.0, 0.90));',
  '    if(rr < 1.0){',
  '      float edge = 1.0 - smoothstep(0.993, 1.0, rl);',
  '      vec3 N = vec3(q, pz);',
  '      float dl = dot(N, L);',
  '      vec3 surf = vec3(0.62, 0.52, 0.38);',
  '      vec3 pc;',
  '      if(dl > -0.06){',
  '        float lat = asin(clamp(dot(N, nR), -1.0, 1.0));',
  '        const vec3 e1 = vec3(0.9781, -0.2080, 0.0);',
  '        vec3 e2 = cross(nR, e1);',
  '        float lon = atan(dot(N, e1), dot(N, e2));',
  '        float tw = uQuality < 0.5 ? fbm3(vec2(lon * 3.0 + t * 0.01, lat * 14.0)) * 1.45 : (fbm(vec2(lon * 3.0 + t * 0.01, lat * 14.0)) * 1.2 + fbm(vec2(lon * 9.0 - t * 0.02, lat * 40.0)) * 0.4);',
  '        float pBand = 0.5 + 0.5 * sin(lat * 22.0 + tw * 2.4);',
  '        surf = mix(vec3(0.44, 0.34, 0.22), vec3(0.84, 0.74, 0.56), pBand);',
  '        float pLit = smoothstep(-0.06, 0.30, dl) * (dl + 0.06);',
  '        float s = fract((t + 42.0) / 150.0);',
  '        vec2 qs = mix(vec2(-0.93, 0.20), vec2(-0.42, 0.78), s);',
  '        vec3 Ns = vec3(qs, sqrt(max(1.0 - dot(qs, qs), 0.0)));',
  '        float pShd = (1.0 - smoothstep(0.018, 0.030, length(N - Ns))) * sin(s * 3.14159);',
  '        float tr = -dot(N, nR) / dot(L, nR), hrd = length(N + L * tr);',
  '        float pRsh = tr > 0.0 ? smoothstep(1.48, 1.54, hrd) * (1.0 - smoothstep(2.24, 2.34, hrd)) * 0.62 : 0.0;',
  '        if(uQuality >= 0.5){',
  '          float fine = fbm(vec2(lon * 14.0 + t * 0.015 * sign(sin(lat * 11.0)), lat * 90.0));',
  '          surf *= (0.82 + 0.36 * fine);',
  '        }',
  '        surf = mix(surf, vec3(0.58, 0.64, 0.70), smoothstep(0.85, 1.2, abs(lat) * 1.6) * 0.52);',
  '        if(uQuality >= 0.5){',
  '          float stm = length(vec2((lon + 0.9) * 1.2, (lat + 0.32) * 4.0));',
  '          if(stm < 0.35){',
  '            float stmTex = uQuality < 1.5 ? 0.78 : (0.6 + 0.4 * fbm(vec2(lon, lat) * 30.0));',
  '            surf = mix(surf, vec3(0.72, 0.50, 0.35), (1.0 - smoothstep(0.0, 0.35, stm)) * stmTex);',
  '          }',
  '        }',
  '        pc = surf * pLit * vec3(1.0, 0.94, 0.84) * 2.05 * (1.0 - pShd * 0.93) * (1.0 - pRsh) * (0.65 + 0.35 * pow(max(pz, 1e-5), 0.35));',
  '      } else {',
  '        pc = vec3(0.0);',
  '      }',
  '      pc += surf * 0.0016 + vec3(0.0012, 0.0022, 0.0046) * (1.0 - pz);',
  '      if(dl > -0.30) pc += vec3(1.0, 0.82, 0.54) * pow(max(1.0 - pz, 1e-5), 3.2) * smoothstep(-0.30, 0.48, dl) * 0.36;',
  '      col = mix(col, pc, edge);',
  '    }',
  '    if(rl > 0.993 && dirLit > -0.42){',
  '      float fwd = 0.5 - 0.5 * L.z;',
  '      float rimTight = exp(-hgt * 52.0) * 0.66;',
  '      float rimAmt = (rimTight + exp(-hgt * 12.5) * 0.078 + exp(-hgt * 3.2) * 0.013) * smoothstep(-0.42, 0.92, dirLit) * (0.45 + 0.55 * fwd) * smoothstep(0.993, 1.0, rl);',
  '      col += mix(vec3(0.98, 0.68, 0.38), vec3(1.0, 0.89, 0.70), clamp(rimTight * 1.45, 0.0, 1.0)) * rimAmt;',
  '    }',
  '    if(ringVis > 0.001){',
  '      float ringWarm = (1.0 - smoothstep(1.48, 2.12, rd)) * smoothstep(-0.3, 0.8, dirLit);',
  '      col += mix(vec3(0.58, 0.69, 0.86), vec3(1.0, 0.84, 0.60), ringWarm * 0.70) * ringVis * shR * (0.056 + 0.042 * ringWarm);',
  '    }',
  '  }',
  '  col *= mix(0.76, 1.0, 1.0 - smoothstep(0.36, 1.42, length((uv - vec2(0.42, 0.52)) * vec2(asp, 1.0))));',
  '  o = vec4(outTm(col), 1.0);',
  '}'
].join('\n');

// Light-mode figure sprite metrics shared between buildLightScene() and LIGHT_FRAGMENT.
var FIG_W = 512;
var FIG_H = 360;
var FIG_OX = 155;
var FIG_OY = 330;
var FIG_S = 285;
var HY = 0.32;

function clampNum(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

function fillRoundedRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r);
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
  g.fill();
}

function drawStargazerBody(g, s, aimUp) {
  var TAU = Math.PI * 2;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  function seg(x0, y0, x1, y1, w) {
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
  }

  // Refracting telescope on 3-legged tripod with spreader tray, dew shield, finder scope, and diagonal eyepiece.
  var hx = s * 0.51;
  var hy = -s * 0.60;
  seg(hx, hy, s * 0.33, 0, s * 0.022);
  seg(hx, hy, s * 0.70, 0, s * 0.022);
  seg(hx, hy + s * 0.02, s * 0.54, -s * 0.01, s * 0.016);
  // Tripod leg rubber tips and accessory tray.
  g.beginPath();
  g.moveTo(s * 0.40, -s * 0.295);
  g.lineTo(s * 0.62, -s * 0.295);
  g.lineTo(s * 0.515, -s * 0.268);
  g.closePath();
  g.fill();
  g.fillRect(hx - s * 0.036, hy - s * 0.025, s * 0.072, s * 0.064);

  g.save();
  g.translate(hx, hy - s * 0.032);
  g.rotate(-aimUp);
  // Main optical tube + dew shield + collar ring + finder scope + focuser + 90-deg star diagonal.
  g.fillRect(-s * 0.22, -s * 0.031, s * 0.50, s * 0.062);
  g.fillRect(s * 0.26, -s * 0.043, s * 0.21, s * 0.086);
  g.fillRect(s * 0.245, -s * 0.046, s * 0.022, s * 0.092);
  g.fillRect(-s * 0.06, -s * 0.076, s * 0.165, s * 0.021);
  g.fillRect(-s * 0.015, -s * 0.056, s * 0.014, s * 0.030);
  g.fillRect(s * 0.068, -s * 0.056, s * 0.014, s * 0.030);
  g.fillRect(-s * 0.295, -s * 0.019, s * 0.085, s * 0.038);
  g.beginPath();
  g.arc(-s * 0.245, s * 0.024, s * 0.015, 0, TAU);
  g.fill();
  g.save();
  g.translate(-s * 0.29, 0);
  g.rotate(aimUp - 1.24);
  g.fillRect(0, -s * 0.014, s * 0.082, s * 0.028);
  g.fillRect(s * 0.074, -s * 0.019, s * 0.022, s * 0.038);
  g.restore();
  g.restore();

  // Far arm reaching out to steady the focuser.
  var ex = hx - Math.cos(aimUp) * s * 0.255;
  var ey = hy - s * 0.032 + Math.sin(aimUp) * s * 0.255;
  g.lineWidth = s * 0.040;
  g.beginPath();
  g.moveTo(s * 0.02, -s * 0.76);
  g.quadraticCurveTo(s * 0.14, -s * 0.58, ex, ey);
  g.stroke();

  // Field backpack + lashed sleeping-pad roll on top.
  fillRoundedRect(g, -s * 0.168, -s * 0.795, s * 0.106, s * 0.255, s * 0.030);
  g.beginPath();
  g.ellipse(-s * 0.115, -s * 0.816, s * 0.068, s * 0.028, -0.05, 0, TAU);
  g.fill();

  // Legs and hiking boots planted cleanly on the mirror surface.
  seg(-s * 0.035, -s * 0.44, -s * 0.060, -s * 0.030, s * 0.048);
  seg(s * 0.030, -s * 0.44, s * 0.072, -s * 0.030, s * 0.048);
  g.beginPath();
  g.ellipse(-s * 0.050, -s * 0.014, s * 0.052, s * 0.020, 0, 0, TAU);
  g.fill();
  g.beginPath();
  g.ellipse(s * 0.088, -s * 0.014, s * 0.052, s * 0.020, 0, 0, TAU);
  g.fill();

  // Tailored long windbreaker / field coat with wind-blown hem.
  g.beginPath();
  g.moveTo(-s * 0.086, -s * 0.805);
  g.lineTo(s * 0.070, -s * 0.805);
  g.quadraticCurveTo(s * 0.102, -s * 0.62, s * 0.096, -s * 0.52);
  g.quadraticCurveTo(s * 0.112, -s * 0.40, s * 0.124, -s * 0.30);
  g.quadraticCurveTo(0, -s * 0.272, -s * 0.174, -s * 0.312);
  g.quadraticCurveTo(-s * 0.122, -s * 0.42, -s * 0.106, -s * 0.54);
  g.quadraticCurveTo(-s * 0.102, -s * 0.70, -s * 0.086, -s * 0.805);
  g.closePath();
  g.fill();

  // Upturned head looking toward the rising planet + nose silhouette + knit beanie with cuff and pom-pom.
  g.beginPath();
  g.ellipse(s * 0.012, -s * 0.888, s * 0.070, s * 0.078, -0.26, 0, TAU);
  g.fill();
  g.beginPath();
  g.moveTo(s * 0.070, -s * 0.908);
  g.lineTo(s * 0.095, -s * 0.892);
  g.lineTo(s * 0.072, -s * 0.873);
  g.closePath();
  g.fill();
  g.beginPath();
  g.ellipse(-s * 0.005, -s * 0.938, s * 0.078, s * 0.054, -0.26, Math.PI, TAU);
  g.fill();
  g.beginPath();
  g.arc(-s * 0.032, -s * 0.996, s * 0.023, 0, TAU);
  g.fill();

  // Scarf wrap collar (the fluttering scarf tails are animated per-pixel in GLSL).
  g.beginPath();
  g.ellipse(-s * 0.005, -s * 0.808, s * 0.078, s * 0.030, -0.04, 0, TAU);
  g.fill();

  // Near arm holding the brass storm lantern.
  g.lineWidth = s * 0.042;
  g.beginPath();
  g.moveTo(s * 0.052, -s * 0.76);
  g.quadraticCurveTo(s * 0.112, -s * 0.63, s * 0.138, -s * 0.50);
  g.stroke();
  seg(s * 0.138, -s * 0.50, s * 0.144, -s * 0.468, s * 0.009);
  // Lantern hood, base, and side struts.
  g.beginPath();
  g.moveTo(s * 0.116, -s * 0.464);
  g.lineTo(s * 0.172, -s * 0.464);
  g.lineTo(s * 0.160, -s * 0.450);
  g.lineTo(s * 0.128, -s * 0.450);
  g.closePath();
  g.fill();
  g.fillRect(s * 0.119, -s * 0.384, s * 0.050, s * 0.013);
  g.fillRect(s * 0.120, -s * 0.452, s * 0.007, s * 0.070);
  g.fillRect(s * 0.161, -s * 0.452, s * 0.007, s * 0.070);
}

var CLOUD_BAKE_VS =
  '#version 300 es\nout vec2 vUv;\n' +
  'void main(){ vec2 p=vec2((gl_VertexID==1)?3.:-1.,(gl_VertexID==2)?3.:-1.); vUv=p*.5+.5; gl_Position=vec4(p,0.,1.); }';

var CLOUD_BAKE_FS = [
  '#version 300 es',
  'precision highp float;',
  'in vec2 vUv; out vec4 o;',
  'float h12(vec2 p){ vec3 p3=fract(vec3(p.xyx)*0.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }',
  'float vnPer(vec2 p, float px){',
  '  vec2 i=floor(p), f=p-i, u=f*f*(3.0-2.0*f);',
  '  float x0=mod(mod(i.x,px)+px,px), x1=mod(x0+1.0,px);',
  '  float a=h12(vec2(x0,i.y)), b=h12(vec2(x1,i.y)), c=h12(vec2(x0,i.y+1.0)), d=h12(vec2(x1,i.y+1.0));',
  '  return mix(mix(a,b,u.x),mix(c,d,u.x),u.y);',
  '}',
  'float fbmPer(vec2 p, float px){',
  '  float a=0.5, s=0.0, per=px; vec2 q=p;',
  '  for(int i=0;i<4;i++){ s+=a*vnPer(q,per); q=vec2(q.x*2.0,q.y*2.0+1.37); per*=2.0; a*=0.5; }',
  '  return s;',
  '}',
  'void main(){',
  '  float nx=vUv.x*6.0, ny=vUv.y*4.2-1.4;',
  '  float w0=fbmPer(vec2(nx*2.0,ny*1.6),12.0);',
  '  float v=fbmPer(vec2(nx+w0*0.6,ny),6.0);',
  '  o=vec4(v,v,v,1.0);',
  '}'
].join('\n');

var eclipseGpu = typeof WeakMap === 'function' ? new WeakMap() : null;

function eclipseFallbackCloudTex(gl) {
  var tex = null;
  try {
    tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  } catch (e) {
    if (tex) {
      try { gl.deleteTexture(tex); } catch (err) {}
    }
    tex = null;
  }
  return tex;
}

function eclipseWarmup(gl) {
  if (!eclipseGpu || !gl || typeof gl.createFramebuffer !== 'function') return null;
  var R = eclipseGpu.get(gl);
  if (R) return R;
  var ext = null;
  try { ext = typeof gl.getExtension === 'function' ? gl.getExtension('KHR_parallel_shader_compile') : null; } catch (e) {}
  try {
    var vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, CLOUD_BAKE_VS);
    gl.compileShader(vs);
    var fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, CLOUD_BAKE_FS);
    gl.compileShader(fs);
    var prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    R = { compiled: false, linkedOk: false, ext: ext, prog: prog, vs: vs, fs: fs, tex: null, w: 0, h: 0 };
    eclipseGpu.set(gl, R);
  } catch (e) {
    R = { compiled: true, linkedOk: false, ext: null, prog: null, vs: null, fs: null, tex: eclipseFallbackCloudTex(gl), w: 1, h: 1 };
    eclipseGpu.set(gl, R);
  }
  return R;
}

function eclipseCloudDims(quality) {
  var q = typeof quality === 'number' ? quality : 2;
  if (q <= 0) return [128, 32];
  if (q === 1) return [256, 64];
  if (q === 2) return [512, 128];
  return [1024, 256];
}

function eclipseGpuFor(gl, quality) {
  var R = eclipseWarmup(gl);
  if (!R) return null;
  if (!R.compiled) {
    if (R.ext && !gl.getProgramParameter(R.prog, R.ext.COMPLETION_STATUS_KHR)) return false;
    try {
      R.linkedOk = Boolean(gl.getProgramParameter(R.prog, gl.LINK_STATUS));
      if (R.vs) gl.deleteShader(R.vs);
      if (R.fs) gl.deleteShader(R.fs);
      R.vs = R.fs = null;
      if (!R.linkedOk) {
        if (R.prog) gl.deleteProgram(R.prog);
        R.prog = null;
      }
    } catch (e) {
      try { if (R.vs) gl.deleteShader(R.vs); } catch (err) {}
      try { if (R.fs) gl.deleteShader(R.fs); } catch (err) {}
      try { if (R.prog) gl.deleteProgram(R.prog); } catch (err) {}
      R.vs = R.fs = R.prog = null;
      R.linkedOk = false;
    }
    R.compiled = true;
  }
  var dims = eclipseCloudDims(quality);
  var W = dims[0];
  var H = dims[1];
  if (R.tex && R.w === W && R.h === H) return R;
  if (!R.linkedOk || !R.prog) {
    if (!R.tex) R.tex = eclipseFallbackCloudTex(gl);
    R.w = W;
    R.h = H;
    return R;
  }
  var tex = null;
  var fbo = null;
  var vao = null;
  try {
    tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (typeof gl.checkFramebufferStatus !== 'function' || gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
      vao = gl.createVertexArray();
      gl.viewport(0, 0, W, H);
      gl.useProgram(R.prog);
      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
      gl.deleteVertexArray(vao);
      vao = null;
    } else {
      gl.deleteTexture(tex);
      tex = null;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    fbo = null;
  } catch (e) {
    if (vao) { try { gl.deleteVertexArray(vao); } catch (err) {} }
    if (fbo) {
      try { gl.bindFramebuffer(gl.FRAMEBUFFER, null); } catch (err) {}
      try { gl.deleteFramebuffer(fbo); } catch (err) {}
    }
    if (tex) {
      try { gl.deleteTexture(tex); } catch (err) {}
      tex = null;
    }
  }
  if (tex) {
    if (R.tex) { try { gl.deleteTexture(R.tex); } catch (e) {} }
    R.tex = tex;
  } else if (!R.tex) {
    R.tex = eclipseFallbackCloudTex(gl);
  }
  R.w = W;
  R.h = H;
  return R;
}

function eclipsePrepass(gl, frame) {
  if (!eclipseGpu || !gl || frame.mode !== 'light' || frame.offscreen || typeof gl.createFramebuffer !== 'function') return null;
  var R = eclipseGpuFor(gl, frame.quality);
  if (R === false) return false;
  return R && R.tex ? { uCloud: R.tex } : null;
}

function eclipseRelease(gl) {
  if (!eclipseGpu || !gl) return;
  var R = eclipseGpu.get(gl);
  if (!R) return;
  eclipseGpu.delete(gl);
  try { if (R.vs) gl.deleteShader(R.vs); } catch (e) {}
  try { if (R.fs) gl.deleteShader(R.fs); } catch (e) {}
  try { if (R.prog) gl.deleteProgram(R.prog); } catch (e) {}
  if (R.tex) {
    try { gl.deleteTexture(R.tex); } catch (e) {}
  }
}

function buildLightScene(cw, ch, dpr, mode, kit) {
  if (mode === 'dark') return {};
  var W = cw / Math.max(dpr, 0.25);
  var H = ch / Math.max(dpr, 0.25);
  var asp = W / Math.max(H, 1);
  var Rp = Math.min(0.250, 0.192 * asp);
  var Pcx = Math.max(0.845 * asp, 0.50 * asp + Rp * 1.44);
  var Pcy = HY + Rp * 0.52;
  var FS = 0.098 * Math.min(asp / 1.3, 1.0);
  var Fx = 0.255 * asp;
  var Fy = HY - 0.068;
  var aimUp = clampNum(
    Math.atan2((Pcy + Rp * 0.36) - (Fy + 0.63 * FS), (Pcx - Rp * 0.10) - (Fx + 0.51 * FS)),
    0.10,
    0.66
  );

  var q = kit && typeof kit.quality === 'number' ? kit.quality : 2;
  var texScale = kit && typeof kit.texScale === 'number' && kit.texScale > 0 ? kit.texScale : 1;
  var texMaxPx = kit && typeof kit.texMaxPixels === 'number' && kit.texMaxPixels > 0 ? kit.texMaxPixels : 6400000;
  var figMul = q <= 0 ? 0.75 : q === 1 ? 1.0 : q === 2 ? 1.5 : 2.0;
  var figScale = figMul * (q <= 1 ? clampNum(texScale / (q <= 0 ? 0.72 : 0.86), 0.6, 1.25) : clampNum(texScale, 0.75, 1.25));
  var fw = Math.max(256, Math.round(FIG_W * figScale));
  var fh = Math.max(180, Math.round(FIG_H * figScale));
  if (fw * fh > texMaxPx) {
    var cap = Math.sqrt(texMaxPx / (fw * fh));
    fw = Math.max(128, Math.round(fw * cap));
    fh = Math.max(90, Math.round(fh * cap));
  }

  var cv = kit.canvas(fw, fh);
  var g = cv.getContext('2d');
  var s = FIG_S;
  g.clearRect(0, 0, fw, fh);
  g.save();
  g.scale(fw / FIG_W, fh / FIG_H);
  g.translate(FIG_OX, FIG_OY);

  // Dawn sunrise rim light along the entire left-facing contour via offset silhouette occlusion.
  g.fillStyle = '#FAC59A';
  g.strokeStyle = '#FAC59A';
  drawStargazerBody(g, s, aimUp);

  g.globalCompositeOperation = 'source-atop';
  var rim = Math.max(2.6, s * 0.019);
  g.save();
  g.translate(rim, rim * 0.22);
  g.fillStyle = '#2B2F4B';
  g.strokeStyle = '#2B2F4B';
  drawStargazerBody(g, s, aimUp);
  g.restore();

  // Cool dawn sky fill across upper surfaces (beanie, backpack roll, shoulder, upper optical tube).
  var topGr = g.createLinearGradient(0, -s * 1.04, 0, -s * 0.52);
  topGr.addColorStop(0, 'rgba(196, 206, 250, 0.36)');
  topGr.addColorStop(1, 'rgba(196, 206, 250, 0)');
  g.fillStyle = topGr;
  g.fillRect(-s * 0.55, -s * 1.12, s * 1.9, s * 0.62);

  // Warm ambient skylight bounce near boots & tripod feet from the bright lake surface.
  var botGr = g.createLinearGradient(0, 0, 0, -s * 0.26);
  botGr.addColorStop(0, 'rgba(246, 212, 194, 0.20)');
  botGr.addColorStop(1, 'rgba(246, 212, 194, 0)');
  g.fillStyle = botGr;
  g.fillRect(-s * 0.4, -s * 0.26, s * 1.5, s * 0.28);

  // Subtle objective glass specular glint and warm amber lantern glass pane.
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = '#FFDF9C';
  g.fillRect(s * 0.127, -s * 0.450, s * 0.034, s * 0.066);

  var lx = s * 0.51 + Math.cos(aimUp) * s * 0.47;
  var ly = -s * 0.632 - Math.sin(aimUp) * s * 0.47;
  g.fillStyle = 'rgba(255, 242, 222, 0.96)';
  g.beginPath();
  g.arc(lx, ly, Math.max(2.2, s * 0.011), 0, Math.PI * 2);
  g.fill();

  g.restore();
  return { tex: { uFig: cv } };
}

var LIGHT_FRAGMENT = [
  'uniform sampler2D uFig;',
  'const float HY = 0.32;',
  'const float PI = 3.14159265;',
  'mat2 r2(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }',
  'vec3 srgb2lin(vec3 c){ return pow(max(c, vec3(0.0)), vec3(2.2)); }',
  'float fbm3(vec2 p){',
  '  float a = 0.5, s = 0.0;',
  '  for(int i = 0; i < 3; i++){ s += a * vn(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }',
  '  return s + 0.046875;',
  '}',
  'float fbmQ(vec2 p){ return uQuality < 0.5 ? fbm3(p) : fbm(p); }',

  // Sub-pixel stars matching dark mode optics, calibrated for twilight-to-dawn sky.
  'vec3 dawnStarColor(float tp){',
  '  if(tp < 0.18) return vec3(0.80, 0.90, 1.00);',
  '  if(tp < 0.72) return vec3(1.00, 0.99, 1.00);',
  '  return vec3(1.00, 0.92, 0.78);',
  '}',
  'vec3 dawnStars(vec2 p, float cell, float seed, float dens, float magPow, float bright, float t){',
  '  vec2 g = p / cell, id = floor(g), f = g - id;',
  '  vec3 acc = vec3(0.0);',
  '  float px = 1.0 / max(uDpr, 0.25);',
  '  float hiTight = uDpr > 1.0 ? pow(1.0 / uDpr, 0.55) : 1.0;',
  '  float aaFloor = 0.46 * px;',
  '  float maxR = max(aaFloor, 0.92 * hiTight) * 7.5;',
  '  float maxR2 = maxR * maxR;',
  '  for(int j = -1; j <= 1; j++) for(int i = -1; i <= 1; i++){',
  '    vec2 c = id + vec2(float(i), float(j));',
  '    if(h12(c + seed) > dens) continue;',
  '    vec2 dp = (f - vec2(float(i), float(j)) - (0.14 + 0.72 * h22(c + seed * 1.37))) * cell;',
  '    float d2 = dot(dp, dp);',
  '    if(d2 > maxR2) continue;',
  '    float b = pow(max(h12(c * 2.13 + seed * 0.71), 1e-5), magPow);',
  '    float sig0 = mix(0.46, 0.88, b) * hiTight;',
  '    float sig = max(aaFloor, sig0);',
  '    float eNorm = clamp(sqrt(sig0 / sig), 0.52, 1.0);',
  '    float core = exp(-d2 / (sig * sig));',
  '    float halo = exp(-d2 / ((sig * 3.0) * (sig * 3.0))) * (0.08 + 0.26 * b);',
  '    float tw = 0.72 + 0.28 * sin(t * (0.9 + 1.8 * h12(c + 4.3)) + h12(c) * 6.283);',
  '    acc += dawnStarColor(h12(c * 3.71 + seed)) * (core + halo) * bright * (0.22 + 0.78 * b) * eNorm * tw;',
  '  }',
  '  return acc;',
  '}',
  'vec3 dawnHeroStars(vec2 p, float cell, float seed, float dens, float t){',
  '  vec2 g = p / cell, id = floor(g), f = g - id;',
  '  vec3 acc = vec3(0.0);',
  '  float px = 1.0 / max(uDpr, 0.25);',
  '  float hiTight = uDpr > 1.0 ? pow(1.0 / uDpr, 0.50) : 1.0;',
  '  float coreSig0 = 0.85 * hiTight;',
  '  float coreSig = max(0.50 * px, coreSig0);',
  '  float coreNorm = clamp(sqrt(coreSig0 / coreSig), 0.60, 1.0);',
  '  float spSharp = clamp(2.1 / max(0.55 * px, hiTight), 1.4, 3.6);',
  '  for(int j = -1; j <= 1; j++) for(int i = -1; i <= 1; i++){',
  '    vec2 c = id + vec2(float(i), float(j));',
  '    if(h12(c + seed) > dens) continue;',
  '    vec2 dp = (f - vec2(float(i), float(j)) - (0.20 + 0.60 * h22(c + seed * 1.91))) * cell;',
  '    float d2 = dot(dp, dp);',
  '    if(d2 > 2200.0) continue;',
  '    float b = 0.48 + 0.52 * h12(c * 1.73 + seed);',
  '    float core = exp(-d2 / (coreSig * coreSig)) * 1.25 * b * coreNorm;',
  '    float bloom = exp(-d2 / (4.0 * 4.0)) * 0.24 * b;',
  '    float spL = 7.5 + 9.0 * b;',
  '    float spikes = (exp(-abs(dp.y) * spSharp - abs(dp.x) / (spL * 0.44)) + exp(-abs(dp.x) * spSharp - abs(dp.y) / (spL * 0.44))) * 0.44 * b * exp(-d2 / (spL * spL * 1.6));',
  '    float tw = 0.76 + 0.24 * sin(t * 1.2 + h12(c * 4.3) * 6.283);',
  '    acc += dawnStarColor(h12(c * 5.17 + seed)) * (core + bloom + spikes) * tw;',
  '  }',
  '  return acc;',
  '}',

  // Periodic shooting meteor in the upper twilight sky.
  'float evalMeteor(vec2 pN, float asp, float t){',
  '  float per = 7.8;',
  '  float cyc = floor((t + 5.8) / per);',
  '  float lt = fract((t + 5.8) / per) * per;',
  '  float dur = 0.88;',
  '  if(lt > dur) return 0.0;',
  '  float p = lt / dur;',
  '  float sx = (0.18 + 0.56 * h12(vec2(cyc, 1.7))) * asp;',
  '  float sy = 0.74 + 0.20 * h12(vec2(cyc, 3.1));',
  '  float dir = h12(vec2(cyc, 5.3)) < 0.5 ? 1.0 : -1.0;',
  '  vec2 vel = vec2(dir * 0.42, -0.24);',
  '  vec2 vdir = normalize(vel);',
  '  vec2 head = vec2(sx, sy) + vel * lt;',
  '  float tailL = (0.12 + 0.07 * h12(vec2(cyc, 7.9))) * min(1.0, p * 2.6 + 0.08);',
  '  vec2 d = pN - head;',
  '  float along = dot(d, -vdir);',
  '  float perp = length(d + vdir * clamp(along, 0.0, tailL));',
  '  float env = sin(p * PI);',
  '  float tailFade = smoothstep(tailL, 0.0, clamp(along, 0.0, tailL)) * step(-0.002, along) * step(along, tailL);',
  '  float streak = exp(-perp * perp / (0.0016 * 0.0016)) * tailFade;',
  '  float hd = exp(-dot(d, d) / (0.0048 * 0.0048)) * 1.45;',
  '  return (streak * 0.72 + hd) * env;',
  '}',

  // Crisp multi-octave ridged alpine silhouette profile (sharp mountain crests instead of smooth hills).
  'float ridged1(float x, float ph){',
  '  float a = 0.55, s = 0.0, f = 1.0;',
  '  int oct = uQuality < 0.5 ? 3 : (uQuality < 1.5 ? 4 : 5);',
  '  for(int i = 0; i < 5; i++){',
  '    if(i >= oct) break;',
  '    float v = vn(vec2(x * f + ph * (1.0 + float(i) * 0.7), ph * 0.53 + float(i) * 3.1));',
  '    float r = 1.0 - abs(v * 2.0 - 1.0);',
  '    s += r * r * a;',
  '    f *= 2.12; a *= 0.47;',
  '  }',
  '  return s + 0.025 * float(5 - oct);',
  '}',
  'float ridgeHeight(float x, float asp, float amp, float vc, float vs, float ph){',
  '  float xn = x / max(asp, 0.01);',
  '  float env = 0.22 + 0.78 * min(1.0, abs(xn - vc) * vs);',
  '  float macro = 0.55 + 0.45 * (0.62 * sin(x * 2.3 + ph) + 0.38 * sin(x * 5.7 - ph * 1.3));',
  '  float crag = ridged1(x * 2.15, ph);',
  '  return HY + amp * env * (0.28 + 0.44 * macro + 0.58 * crag);',
  '}',

  // Complete upper-hemisphere scene: dawn sky, god rays, arching Milky Way, stars, 3D planet + moon eclipse, clouds, 3 ridges.
  'vec3 evalUpper(vec2 uv, vec2 R, float asp, float t, float parX, vec2 par, bool isRefl){',
  '  float skyT = clamp((uv.y - HY) / (1.0 - HY), 0.0, 1.0);',
  '  vec2 pN = vec2(uv.x * asp, uv.y);',
  // 1. Dawn sky vertical gradient (richer twilight periwinkle zenith -> pale orchid -> warm peach horizon).
  '  vec3 cHor  = srgb2lin(vec3(0.985, 0.902, 0.808));',
  '  vec3 cLow  = srgb2lin(vec3(0.952, 0.822, 0.778));',
  '  vec3 cMid  = srgb2lin(vec3(0.848, 0.802, 0.896));',
  '  vec3 cUp   = srgb2lin(vec3(0.678, 0.684, 0.848));',
  '  vec3 cZen  = srgb2lin(vec3(0.495, 0.552, 0.778));',
  '  vec3 col = mix(cHor, cLow, smoothstep(0.0, 0.16, skyT));',
  '  col = mix(col, cMid, smoothstep(0.14, 0.42, skyT));',
  '  col = mix(col, cUp,  smoothstep(0.38, 0.72, skyT));',
  '  col = mix(col, cZen, smoothstep(0.68, 1.00, skyT));',

  // Broad warm sunrise radiance centered just clear of the left sidebar so crest, god rays & water glitter stay visible.
  '  vec2 sunN = vec2((0.195 + parX * 0.010) * asp, HY - 0.012);',
  '  float dSun = length((pN - vec2(sunN.x, HY)) * vec2(0.82, 1.25));',
  '  col += srgb2lin(vec3(1.0, 0.82, 0.64)) * (0.17 * exp(-dSun * dSun / (0.44 * 0.44)) + 0.09 * exp(-dSun / 0.28));',

  // 2. Arching galactic Milky Way with domain-warped star clouds & filamentous absorption dust rifts.
  '  vec2 pSky = vec2(pN.x - parX * 0.008 * asp, pN.y);',
  '  float sArch = (pSky.x - 0.49 * asp) / (0.60 * asp);',
  '  float archY = 0.865 - 0.41 * sArch * sArch - 0.050 * sArch;',
  '  float dArchDx = (-0.82 * sArch - 0.050) / (0.60 * asp);',
  '  float across = (pSky.y - archY) / sqrt(1.0 + dArchDx * dArchDx);',
  '  vec2 gCoord = vec2(sArch * 2.5, across * 5.2);',
  '  vec2 gWarp = vec2(fbmQ(gCoord * 1.35 + vec2(1.4, 3.1)), fbmQ(gCoord * 1.35 + vec2(5.2, 2.3))) - 0.5;',
  '  float gW = across + gWarp.y * 0.095;',
  '  float bandWide = exp(-gW * gW / (0.130 * 0.130));',
  '  float bandCore = exp(-gW * gW / (0.058 * 0.058));',
  '  float cl1 = fbmQ(gCoord * 1.9 + gWarp * 1.2);',
  '  float cl2 = fbmQ(gCoord * 4.4 - gWarp * 0.85 + vec2(2.7, 6.4));',
  '  float starCloud = clamp(cl1 * 0.58 + cl2 * 0.52, 0.0, 1.0);',
  '  float mwMask = smoothstep(0.03, 0.32, skyT) * exp(-max(abs(sArch) - 1.18, 0.0) * 2.5);',
  '  float sagCore = exp(-pow((sArch + 0.48) / 0.24, 2.0));',
  '  vec3 mwTint = mix(vec3(0.96, 0.94, 1.00), vec3(1.00, 0.88, 0.76), clamp(0.30 + sagCore * 0.65, 0.0, 1.0));',
  '  float riftNoise = fbmQ(vec2(sArch * 6.4 + gWarp.x * 1.6, gW * 18.0 + gWarp.y * 1.8) + vec2(3.9, 1.4));',
  '  float darkRift = smoothstep(0.42, 0.70, riftNoise) * exp(-gW * gW / (0.044 * 0.044)) * mwMask;',
  // Soft pocket right behind center greeting text so dark ink stays high-contrast.
  '  vec2 gc = (uv - vec2(0.50, 0.60)) * vec2(asp * 0.95, 1.35);',
  '  float greetCalm = 1.0 - 0.34 * exp(-dot(gc, gc) * 4.8);',
  '  col += mwTint * (bandWide * (0.085 + 0.11 * cl1) + bandCore * starCloud * (0.15 + 0.12 * sagCore)) * mwMask * greetCalm;',
  '  col = mix(col, col * srgb2lin(vec3(0.58, 0.57, 0.78)), darkRift * 0.44 * greetCalm);',

  // 3. Crepuscular dawn god rays fanning up from behind the left ridge.
  '  vec2 vSun = pN - sunN;',
  '  float rDist = length(vSun);',
  '  float rAng = atan(vSun.y, vSun.x);',
  '  float rayWave = 0.5 + 0.5 * sin(rAng * 19.0 + 0.6 + sin(t * 0.18 + rAng * 4.0) * 0.35);',
  '  float rayFine = vn(vec2(rAng * 9.5 + 3.2, t * 0.04));',
  '  float rayAmt = pow(rayWave * 0.58 + rayFine * 0.42, 2.2) * smoothstep(0.02, 0.26, rAng) * smoothstep(PI - 0.05, PI * 0.32, rAng) * exp(-rDist * 1.15);',
  '  col += srgb2lin(vec3(1.0, 0.90, 0.76)) * rayAmt * 0.13;',

  // 4. Crisp twilight stars & shooting meteors (sparkling across upper sky and Milky Way).
  '  float starVis = smoothstep(0.08, 0.72, skyT) * (1.0 - darkRift * 0.55);',
  '  vec2 Psky = vec2((uv.x - parX * 0.008) * R.x, uv.y * R.y);',
  '  if(!isRefl && uQuality >= 0.5){',
  '    float dFine = uQuality < 1.5 ? 0.72 : 1.0;',
  '    col += dawnStars(Psky, 11.0, 17.0, (0.045 + 0.24 * bandCore * starCloud) * starVis * dFine, 4.2, 0.85, t) * greetCalm;',
  '  }',
  '  col += dawnStars(Psky, 28.0, 53.0, 0.11 * (0.55 + 0.70 * bandWide) * starVis, 3.0, 1.05, t) * greetCalm;',
  '  if(!isRefl || uQuality >= 0.5){',
  '    col += dawnHeroStars(Psky, 92.0, 97.0, 0.20 * starVis, t) * greetCalm;',
  '    col += vec3(1.0, 0.97, 0.92) * evalMeteor(pSky, asp, t) * smoothstep(0.10, 0.45, skyT);',
  '  }',

  // 5. Rising 3D ringed gas giant + orbiting moon & live eclipse transit shadow.
  '  float Rp = min(0.250, 0.192 * asp);',
  '  vec2 Pc = vec2(max(0.845 * asp, 0.50 * asp + Rp * 1.44) + parX * 0.018 * asp, HY + Rp * 0.52);',
  '  vec2 q = (pN - Pc) / Rp;',
  '  float rr = dot(q, q), rl = sqrt(rr), pz = sqrt(max(1.0 - rr, 0.0));',
  '  vec3 L = normalize(vec3(-0.78, -0.14, 0.61));',
  '  L.xz = r2(par.x * 0.18) * L.xz; L.yz = r2(par.y * 0.12) * L.yz;',
  '  vec3 nR = normalize(vec3(-0.295, 0.955, 0.265));',
  '  vec3 e1 = normalize(vec3(nR.y, -nR.x, 0.0));',
  '  vec3 e2 = -cross(nR, e1);',

  // Inner orbiting moon elevated slightly above the ring plane so both moon and crisp eclipse shadow shine on the sunlit face.
  '  float mPhi = 1.78 + t * 0.010;',
  '  vec3 moonP = (cos(mPhi) * e1 + sin(mPhi) * e2) * 1.38 + nR * 0.25;',
  '  float rMoon = 0.062;',
  '  vec2 mq = (q - moonP.xy) / rMoon;',
  '  float mrr = dot(mq, mq);',
  '  float mEdge = 1.0 - smoothstep(0.90, 1.0, sqrt(mrr));',
  '  bool moonFront = moonP.z > 0.0;',

  // Ring plane ray intersection + A/B/C divisions + Encke gap + planet shadow on back rings.
  '  float rz = -(nR.x * q.x + nR.y * q.y) / nR.z;',
  '  vec3 rp = vec3(q, rz);',
  '  float rd = length(rp);',
  '  float cRing = smoothstep(1.18, 1.22, rd) * (1.0 - smoothstep(1.30, 1.32, rd)) * 0.34;',
  '  float bRing = smoothstep(1.31, 1.33, rd) * (1.0 - smoothstep(1.60, 1.62, rd)) * 0.95;',
  '  float aRing = smoothstep(1.66, 1.68, rd) * (1.0 - smoothstep(1.93, 1.95, rd)) * 0.78 * (0.20 + 0.80 * smoothstep(0.0, 0.012, abs(rd - 1.86)));',
  '  float fRing = exp(-pow((rd - 1.995) / 0.009, 2.0)) * 0.38;',
  '  float rBands = 0.54 + 0.30 * vn(vec2(rd * 46.0, 2.7)) + 0.18 * sin(rd * 195.0) * 0.5;',
  '  float ringD = clamp((cRing + bRing + aRing + fRing) * rBands, 0.0, 1.0);',
  '  float rb = dot(rp, L), rc = dot(rp, rp) - 1.0, rdisc = rb * rb - rc;',
  '  float shBack = (rdisc > 0.0 && (-rb - sqrt(max(rdisc, 0.0))) > 0.0) ? smoothstep(0.045, -0.02, rdisc) : 1.0;',
  '  shBack = mix(0.22, 1.0, shBack);',
  '  float fwdRing = smoothstep(1.1, -1.6, q.x);',
  '  float ringTintVar = 0.5 + 0.5 * sin(rd * 64.0 + 1.2);',
  '  vec3 rDust = mix(srgb2lin(vec3(0.62, 0.52, 0.58)), srgb2lin(vec3(0.84, 0.70, 0.64)), ringTintVar);',
  '  vec3 ringColLit = mix(rDust, srgb2lin(vec3(0.99, 0.93, 0.84)), 0.16 + 0.26 * fwdRing);',
  '  vec3 ringColShd = mix(col, srgb2lin(vec3(0.40, 0.39, 0.62)), 0.74);',
  '  vec3 ringCol = mix(ringColShd, ringColLit, shBack);',

  // Render back half of rings (behind planet) and back moon if behind planet.
  '  float ringBack = ringD * (rr < 1.0 ? 0.0 : step(rz, 0.0));',
  '  col = mix(col, ringCol, ringBack * 0.84);',
  '  if(!moonFront && mrr < 1.0 && rr >= 1.0){',
  '    vec3 mN = vec3(mq, sqrt(max(1.0 - mrr, 0.0)));',
  '    float mLit = smoothstep(-0.18, 0.62, dot(mN, L));',
  '    vec3 mCol = mix(mix(col, srgb2lin(vec3(0.56, 0.55, 0.74)), 0.55), srgb2lin(vec3(1.00, 0.98, 0.95)), mLit);',
  '    col = mix(col, mCol, mEdge);',
  '  }',

  // Atmospheric outer limb halo behind the planet edge.
  '  vec2 qn = q / max(rl, 1e-4);',
  '  float dirLit = dot(qn, normalize(L.xy));',
  '  float hgt = max(rl - 1.0, 0.0);',
  '  col += srgb2lin(vec3(1.0, 0.89, 0.78)) * exp(-hgt * 24.0) * smoothstep(-0.25, 0.95, dirLit) * smoothstep(0.992, 1.002, rl) * 0.32;',

  // Planet 3D sphere with FBM zonal bands, storm oval, ring shadow, and moon eclipse umbra/penumbra.
  '  if(rr < 1.0){',
  '    float pEdge = 1.0 - smoothstep(0.992, 1.0, rl);',
  '    vec3 N = vec3(q, pz);',
  '    float lat = asin(clamp(dot(N, nR), -1.0, 1.0));',
  '    float lon = atan(dot(N, e1), dot(N, e2));',
  '    float tw = uQuality < 0.5 ? fbm3(vec2(lon * 2.8 + t * 0.006, lat * 11.0)) * 1.40 : (fbm(vec2(lon * 2.8 + t * 0.006, lat * 11.0)) * 1.15 + fbm(vec2(lon * 8.5 - t * 0.012, lat * 34.0)) * 0.35);',
  '    float b1 = 0.5 + 0.5 * sin(lat * 18.0 + tw * 2.1);',
  '    float b2 = 0.5 + 0.5 * cos(lat * 31.0 - tw * 1.4 + 0.9);',
  '    vec3 cCream = srgb2lin(vec3(0.970, 0.925, 0.865));',
  '    vec3 cPeach = srgb2lin(vec3(0.905, 0.785, 0.700));',
  '    vec3 cLilac = srgb2lin(vec3(0.735, 0.715, 0.835));',
  '    vec3 cRose  = srgb2lin(vec3(0.830, 0.680, 0.650));',
  '    vec3 surf = mix(cPeach, cCream, b1);',
  '    surf = mix(surf, cLilac, smoothstep(0.52, 0.92, b2) * 0.44);',
  '    surf = mix(surf, cRose, smoothstep(0.62, 0.95, 1.0 - b1) * 0.28);',
  '    if(uQuality >= 0.5 && (!isRefl || uQuality >= 2.5)){',
  '      float fine = fbm(vec2(lon * 13.0 + t * 0.009 * sign(sin(lat * 9.0)), lat * 68.0));',
  '      surf *= (0.89 + 0.22 * fine);',
  '    }',
  '    surf = mix(surf, srgb2lin(vec3(0.69, 0.70, 0.84)), smoothstep(0.82, 1.25, abs(lat) * 1.55) * 0.46);',
  '    if(uQuality >= 0.5 && !isRefl){',
  '      float stm = length(vec2((lon - 0.55) * 1.35, (lat + 0.34) * 4.2));',
  '      if(stm < 0.30){',
  '        float stmTex = uQuality < 1.5 ? 0.74 : (0.55 + 0.45 * fbm(vec2(lon, lat) * 24.0));',
  '        surf = mix(surf, srgb2lin(vec3(0.86, 0.64, 0.59)), (1.0 - smoothstep(0.0, 0.30, stm)) * stmTex);',
  '      }',
  '    }',

  // Ring shadow cast onto the planet cloud bands.
  '    float tr = -dot(N, nR) / dot(L, nR);',
  '    float hrd = length(N + L * tr);',
  '    float rShd = tr > 0.0 ? smoothstep(1.30, 1.34, hrd) * (1.0 - smoothstep(1.91, 1.96, hrd)) * smoothstep(0.0, 0.025, abs(hrd - 1.64)) * 0.34 : 0.0;',

  // Moon eclipse transit shadow (crisp dark umbra + soft penumbra cast onto sunlit clouds).
  '    vec3 dm = moonP - N;',
  '    float ms = dot(dm, L);',
  '    float mPerp = length(dm - L * max(ms, 0.0));',
  '    float mEcl = (1.0 - smoothstep(rMoon * 0.58, rMoon * 1.36, mPerp)) * smoothstep(0.0, 0.08, ms);',

  // Daytime aerial-perspective planetary lighting: warm dawn sunlit side, sky-tinted lavender-indigo shadow side.
  '    float dl = dot(N, L);',
  '    float lit = smoothstep(-0.22, 0.72, dl);',
  '    float limbDark = 0.74 + 0.26 * pow(max(pz, 1e-5), 0.38);',
  '    vec3 litCol = surf * limbDark * srgb2lin(vec3(1.0, 0.96, 0.90)) * (1.0 - rShd) * (1.0 - mEcl * 0.74);',
  '    vec3 shdCol = mix(col * 0.90, surf * srgb2lin(vec3(0.52, 0.50, 0.74)), 0.65) * (1.0 - mEcl * 0.50);',
  '    vec3 pc = mix(shdCol, litCol, lit);',
  // Warm peach atmospheric Rayleigh scatter on sunlit limb + cool indigo bounce on shadow limb.
  '    float fres = pow(max(1.0 - pz, 1e-5), 3.0);',
  '    pc += srgb2lin(vec3(1.00, 0.84, 0.70)) * fres * smoothstep(-0.20, 0.78, dl) * 0.38;',
  '    pc += srgb2lin(vec3(0.70, 0.75, 0.96)) * fres * smoothstep(0.25, -0.55, dl) * 0.18;',
  // Subtle foreground Earth atmospheric haze over the lower portion of the planet near the horizon.
  '    float pHaze = exp(-max(uv.y - HY, 0.0) / 0.13) * 0.32;',
  '    pc = mix(pc, col, pHaze);',
  '    col = mix(col, pc, pEdge);',
  '  }',

  // Render front half of rings (in front of planet) and front orbiting moon.
  '  float ringFront = ringD * (rr < 1.0 ? step(pz, rz) : step(0.0, rz));',
  '  float rHaze = exp(-max(uv.y - HY, 0.0) / 0.13) * 0.16;',
  '  col = mix(col, mix(ringCol, col, rHaze), ringFront * 0.88);',
  '  if(moonFront && mrr < 1.0){',
  '    vec3 mN = vec3(mq, sqrt(max(1.0 - mrr, 0.0)));',
  '    float mLit = smoothstep(-0.22, 0.62, dot(mN, L));',
  '    vec3 mCol = mix(srgb2lin(vec3(0.54, 0.53, 0.72)), srgb2lin(vec3(1.00, 0.98, 0.95)), mLit);',
  '    mCol += srgb2lin(vec3(1.0, 0.89, 0.76)) * pow(max(1.0 - mN.z, 1e-5), 2.4) * smoothstep(-0.1, 0.8, dot(mN, L)) * 0.30;',
  '    col = mix(col, mCol, mEdge);',
  '  }',

  // 6. Drifting rose-gold dawn clouds above the horizon.
  '  float clBand = exp(-pow((skyT - 0.16) / 0.13, 2.0));',
  '  if(clBand > 0.01){',
  '    vec2 cUv = vec2((pN.x - parX * 0.028 * asp) * 1.45 - t * 0.0085, (skyT - 0.16) * 8.5);',
  '    float clN = fbmQ(cUv + vec2(fbmQ(cUv * 1.6) * 0.6, 0.0));',
  '    float clMask = smoothstep(0.50, 0.82, clN) * clBand * 0.34;',
  '    vec3 clCol = mix(srgb2lin(vec3(0.99, 0.85, 0.79)), srgb2lin(vec3(1.00, 0.93, 0.87)), smoothstep(0.45, 0.12, dSun));',
  '    col = mix(col, clCol, clMask);',
  '  }',

  // Horizon golden sunrise crest + horizontal dawn band glow behind the ridges.
  '  float hMist = exp(-max(uv.y - HY, 0.0) / 0.052);',
  '  col = mix(col, srgb2lin(vec3(0.99, 0.915, 0.845)), hMist * 0.30);',
  '  float sunCrest = exp(-pow((pN.x - sunN.x) / 0.14, 2.0) - pow(max(uv.y - HY, 0.0) / 0.075, 2.0));',
  '  col += srgb2lin(vec3(1.0, 0.92, 0.80)) * sunCrest * 0.24;',
  '  float horLine = exp(-pow((pN.x - sunN.x) / (0.28 * asp), 2.0) - pow((uv.y - HY) / 0.005, 2.0));',
  '  col += srgb2lin(vec3(1.0, 0.95, 0.86)) * horLine * 0.36;',

  // 7. Three atmospheric perspective alpine mountain ridges with crisp sunlit rim lighting.
  '  float rPx = 1.35 / max(uRes.y, 1.0);',
  // Far ridge (hazy lavender-rose alpine peaks).
  '  float x1 = pN.x - parX * 0.036 * asp;',
  '  float h1 = ridgeHeight(x1, asp, 0.105, 0.56, 1.9, 1.4);',
  '  float m1 = 1.0 - smoothstep(h1 - rPx, h1 + rPx, uv.y);',
  '  if(m1 > 0.001){',
  '    float f1 = clamp((uv.y - HY) / max(h1 - HY, 0.001), 0.0, 1.0);',
  '    vec3 mc1 = mix(srgb2lin(vec3(0.92, 0.84, 0.83)), srgb2lin(vec3(0.76, 0.74, 0.86)), f1);',
  '    float sunF1 = exp(-pow((pN.x - sunN.x) / (0.32 * asp), 2.0));',
  '    mc1 = mix(mc1, srgb2lin(vec3(0.96, 0.83, 0.74)), sunF1 * 0.42);',
  '    float rim1 = exp(-max(h1 - uv.y, 0.0) / 0.0022) * (0.14 + 0.86 * sunF1);',
  '    mc1 += srgb2lin(vec3(1.0, 0.90, 0.78)) * rim1 * 0.52;',
  '    col = mix(col, mc1, m1);',
  '  }',
  // Mid ridge (soft periwinkle slate).
  '  float x2 = pN.x - parX * 0.052 * asp;',
  '  float h2 = ridgeHeight(x2, asp, 0.072, 0.52, 2.2, 4.9);',
  '  float m2 = 1.0 - smoothstep(h2 - rPx, h2 + rPx, uv.y);',
  '  if(m2 > 0.001){',
  '    float f2 = clamp((uv.y - HY) / max(h2 - HY, 0.001), 0.0, 1.0);',
  '    vec3 mc2 = mix(srgb2lin(vec3(0.81, 0.78, 0.88)), srgb2lin(vec3(0.62, 0.63, 0.79)), f2);',
  '    float sunF2 = exp(-pow((pN.x - sunN.x) / (0.28 * asp), 2.0));',
  '    mc2 = mix(mc2, srgb2lin(vec3(0.89, 0.78, 0.74)), sunF2 * 0.30);',
  '    float rim2 = exp(-max(h2 - uv.y, 0.0) / 0.0018) * (0.12 + 0.88 * sunF2);',
  '    mc2 += srgb2lin(vec3(1.0, 0.89, 0.76)) * rim2 * 0.46;',
  '    col = mix(col, mc2, m2);',
  '  }',
  // Near ridge (crisp twilight slate foothills).
  '  float x3 = pN.x - parX * 0.068 * asp;',
  '  float h3 = ridgeHeight(x3, asp, 0.050, 0.48, 2.5, 9.1);',
  '  float m3 = 1.0 - smoothstep(h3 - rPx, h3 + rPx, uv.y);',
  '  if(m3 > 0.001){',
  '    float f3 = clamp((uv.y - HY) / max(h3 - HY, 0.001), 0.0, 1.0);',
  '    vec3 mc3 = mix(srgb2lin(vec3(0.68, 0.67, 0.81)), srgb2lin(vec3(0.48, 0.50, 0.69)), f3);',
  '    float sunF3 = exp(-pow((pN.x - sunN.x) / (0.26 * asp), 2.0));',
  '    mc3 = mix(mc3, srgb2lin(vec3(0.76, 0.69, 0.71)), sunF3 * 0.22);',
  '    float rim3 = exp(-max(h3 - uv.y, 0.0) / 0.0015) * (0.10 + 0.90 * sunF3);',
  '    mc3 += srgb2lin(vec3(1.0, 0.88, 0.74)) * rim3 * 0.40;',
  '    col = mix(col, mc3, m3);',
  '  }',

  // Crisp bright shoreline mist gleam right at HY.
  '  col = mix(col, srgb2lin(vec3(1.0, 0.96, 0.92)), exp(-abs(uv.y - HY) / 0.0015) * 0.44);',
  '  return col;',
  '}',

  // Animated fluttering two-tail scarf arcing cleanly above and past the sleeping-pad roll.
  'vec4 evalScarf(vec2 f, float t, float fl){',
  '  vec4 outS = vec4(0.0);',
  '  vec3 bodyCol = srgb2lin(vec3(0.17, 0.19, 0.30));',
  '  vec3 rimCol  = srgb2lin(vec3(0.98, 0.77, 0.60));',
  '  for(int k = 0; k < 2; k++){',
  '    float len = k == 0 ? 0.29 : 0.215;',
  '    float ph = k == 0 ? 0.0 : 1.15;',
  '    float w0 = k == 0 ? 0.017 : 0.014;',
  '    float u = clamp((-0.030 - f.x) / len, 0.0, 1.0);',
  '    if(f.x > -0.022 || f.x < -0.040 - len) continue;',
  '    float arch = sin(u * PI) * (k == 0 ? 0.048 : 0.028) - u * u * (k == 0 ? 0.055 : 0.095);',
  '    float wave = (sin(t * 2.9 + ph - u * 4.4) * 0.024 + sin(t * 5.2 + ph - u * 7.5) * 0.008) * u * u;',
  '    float cy = (k == 0 ? 0.818 : 0.802) + arch + wave;',
  '    float dy = f.y - cy;',
  '    float halfW = w0 * (1.0 - 0.38 * u) * smoothstep(1.0, 0.88, u);',
  '    float cov = 1.0 - smoothstep(halfW - 0.004, halfW + 0.004, abs(dy));',
  '    float topRim = smoothstep(0.0, halfW, dy) * cov;',
  '    vec3 c = mix(bodyCol, rimCol, topRim * 0.65);',
  '    float lDist = length(f - vec2(0.144, 0.417));',
  '    c += srgb2lin(vec3(1.0, 0.74, 0.42)) * exp(-lDist * 4.2) * 0.16 * fl;',
  '    outS.rgb = mix(outS.rgb, c, cov * (1.0 - outS.a * 0.3));',
  '    outS.a = max(outS.a, cov);',
  '  }',
  '  return outS;',
  '}',

  // Sample & illuminate the stargazer + telescope + fluttering scarf + live lantern at figure-local coord f.
  'vec4 evalFigureAt(vec2 f, float t, float fl){',
  // Gentle breeze flutter on the lower-left coat hem.
  '  float hemMask = smoothstep(0.56, 0.30, f.y) * smoothstep(0.06, -0.14, f.x) * smoothstep(0.24, 0.32, f.y);',
  '  vec2 fw = f + vec2(sin(t * 2.5 - f.y * 10.0) * 0.011 * hemMask, 0.0);',
  '  vec2 uvF = vec2((155.0 + fw.x * 285.0) / 512.0, (30.0 + fw.y * 285.0) / 360.0);',
  '  vec4 fig = vec4(0.0);',
  '  if(uvF.x > 0.002 && uvF.x < 0.998 && uvF.y > 0.002 && uvF.y < 0.998){',
  '    vec4 tx = texture(uFig, uvF);',
  '    if(tx.a > 0.002){',
  '      vec3 lin = srgb2lin(tx.rgb / tx.a);',
  // Real-time flickering warm lantern light falling onto coat, leg, hand, and tripod.
  '      vec2 lampP = vec2(0.144, 0.417);',
  '      float dl = length(f - lampP);',
  '      lin += srgb2lin(vec3(1.00, 0.72, 0.38)) * (0.48 * exp(-dl * dl / (0.14 * 0.14)) + 0.18 * exp(-dl / 0.24)) * fl;',
  '      fig = vec4(lin, tx.a);',
  '    }',
  '  }',
  '  vec4 sc = evalScarf(f, t, fl);',
  '  vec3 merged = mix(sc.rgb, fig.rgb, fig.a);',
  '  float alpha = clamp(fig.a + sc.a * (1.0 - fig.a), 0.0, 1.0);',
  // Bright flickering lantern flame core inside the lantern cage.
  '  vec2 dfL = (f - vec2(0.144, 0.417)) * vec2(1.4, 0.85);',
  '  float flame = exp(-dot(dfL, dfL) / (0.015 * 0.015 * (0.9 + 0.12 * fl)));',
  '  merged = mix(merged, srgb2lin(vec3(1.0, 0.98, 0.88)) * 1.4, clamp(flame, 0.0, 1.0));',
  '  alpha = max(alpha, clamp(flame, 0.0, 1.0));',
  '  return vec4(merged, alpha);',
  '}',

  // Organic Voronoi salt-crust polygon ridges projected in true perspective onto the flat Uyuni lake bed.
  'float saltCrust(vec2 pN, float asp, float d){',
  '  float Z = 1.40 / max(d + 0.022, 0.022);',
  '  vec2 gp = vec2((pN.x - 0.5 * asp) * Z * 0.78, Z * 0.62);',
  '  vec2 id = floor(gp), fr = fract(gp);',
  '  float d1 = 8.0, d2 = 8.0;',
  '  for(int j = -1; j <= 1; j++) for(int i = -1; i <= 1; i++){',
  '    vec2 nb = vec2(float(i), float(j));',
  '    vec2 pt = nb + 0.16 + 0.68 * h22(id + nb + 11.3) - fr;',
  '    float dist = length(pt);',
  '    if(dist < d1){ d2 = d1; d1 = dist; } else if(dist < d2){ d2 = dist; }',
  '  }',
  '  float w = 0.032 * (1.0 + Z * 0.055);',
  '  return (1.0 - smoothstep(w * 0.35, w, d2 - d1)) * smoothstep(0.06, 0.82, d);',
  '}',

  'void main(){',
  '  vec2 R = uRes / max(uDpr, 0.25);',
  '  float asp = R.x / max(R.y, 1.0), t = uTime;',
  '  vec2 uv = vUv, pN = vec2(uv.x * asp, uv.y);',
  '  vec2 par = (uMouse - 0.5) * uAct;',
  '  float parX = par.x;',

  // Stargazer anchor and live lantern flicker shared between upright and reflected passes.
  '  float FS = 0.098 * min(asp / 1.3, 1.0);',
  '  vec2 F = vec2((0.255 + parX * 0.082) * asp, HY - 0.068);',
  '  float fl = 0.84 + 0.16 * sin(t * 8.7) * sin(t * 4.9 + 1.1);',

  '  vec3 col;',
  '  if(uv.y >= HY){',
  '    col = evalUpper(uv, R, asp, t, parX, par, false);',
  '  } else {',
  '    float d = (HY - uv.y) / HY;',
  // Expanding concentric ripples around the stargazer feet (perturb both reflection and surface highlight).
  '    float ripHL = 0.0, ripSH = 0.0, ripPert = 0.0;',
  '    for(int k = 0; k < 3; k++){',
  '      if(k == 2 && uQuality < 0.5) break;',
  '      float cy = fract(t / 7.5 + float(k) / (uQuality < 0.5 ? 2.0 : 3.0));',
  '      float rx = 0.012 + cy * 0.25 * asp;',
  '      vec2 dr = vec2((pN.x - F.x) / rx, (pN.y - F.y) / (rx * 0.115));',
  '      float rl = length(dr);',
  '      float fade = (1.0 - cy) * (1.0 - cy);',
  '      float ringW = 0.022 / max(rx, 0.04);',
  '      ripHL += exp(-pow((rl - 1.0) / ringW, 2.0)) * fade;',
  '      ripSH += exp(-pow((rl - 1.015) / (ringW * 1.2), 2.0)) * fade;',
  '      ripPert += sin((rl - 1.0) * 18.0) * exp(-pow((rl - 1.0) / (ringW * 2.5), 2.0)) * fade * 0.0014;',
  '    }',

  // Multi-frequency perspective water ripple distortion for exact mirror reflection.
  '    float ripX = (sin(d * 62.0 - t * 1.35) * (0.0002 + d * 0.0020) + (uQuality < 0.5 ? 0.0 : sin(d * 21.0 + pN.x * 12.0 + t * 0.72) * d * 0.0013)) + ripPert;',
  '    float ripY = cos(d * 44.0 - t * 1.05 + pN.x * 7.0) * d * 0.0015;',
  '    vec2 uvR = vec2(clamp(uv.x + ripX, 0.001, 0.999), clamp(HY + (HY - uv.y) + ripY, HY + 0.0005, 0.999));',
  '    col = evalUpper(uvR, R, asp, t, parX, par, true);',

  // Fresnel water tint: luminous dawn sheen near shore, softly deeper periwinkle-indigo toward bottom.
  '    col = mix(col, srgb2lin(vec3(0.98, 0.93, 0.90)), exp(-d * 7.5) * 0.18);',
  '    col = mix(col, srgb2lin(vec3(0.32, 0.35, 0.56)), smoothstep(0.14, 1.0, d) * 0.30);',

  // Uyuni hexagonal/Voronoi salt-crust pattern visible softly beneath the thin mirror sheet.
  '    float sc = saltCrust(pN, asp, d);',
  '    col = mix(col, col * 0.90, sc * 0.25);',
  '    col = mix(col, srgb2lin(vec3(1.0, 0.98, 0.97)), sc * 0.34);',

  // Low drifting shore mist wisps hugging the water near HY.
  '    float mistBand = exp(-pow((d - 0.12) / 0.11, 2.0));',
  '    float mistN = fbmQ(vec2(pN.x * 2.2 - t * 0.012, d * 12.0));',
  '    col = mix(col, srgb2lin(vec3(1.0, 0.97, 0.95)), smoothstep(0.46, 0.78, mistN) * mistBand * 0.20);',

  // Rising sun warm reflection column + dancing golden glitter dashes on the water.
  '    float sunRx = (0.195 + parX * 0.036) * asp;',
  '    float sColW = 0.032 + d * 0.095;',
  '    float sCol = exp(-pow((pN.x - sunRx) / sColW, 2.0)) * (1.0 - d * 0.55);',
  '    col += srgb2lin(vec3(1.00, 0.90, 0.76)) * sCol * 0.16;',
  '    if(uQuality >= 0.5){',
  '      float gEnv = exp(-pow((pN.x - sunRx) / (0.04 + d * 0.13), 2.0)) * (0.25 + 0.75 * (1.0 - d));',
  '      vec2 gCell = vec2((pN.x - sunRx) * 48.0, d * 120.0);',
  '      vec2 gid = floor(gCell), gfr = fract(gCell) - 0.5;',
  '      float gSpark = pow(max(0.0, sin(t * (1.6 + 2.4 * h12(gid)) + h12(gid + 3.1) * 6.283)), 7.0);',
  '      float gShape = exp(-gfr.x * gfr.x * 16.0 - gfr.y * gfr.y * 42.0);',
  '      float gAmt = uQuality < 1.5 ? 0.45 : 0.55;',
  '      col += srgb2lin(vec3(1.0, 0.97, 0.90)) * gSpark * gShape * gEnv * gAmt;',
  '      if(uQuality >= 2.5){',
  '        vec2 gCell2 = vec2((pN.x - sunRx) * 92.0, d * 210.0);',
  '        vec2 gid2 = floor(gCell2), gfr2 = fract(gCell2) - 0.5;',
  '        float gSpark2 = pow(max(0.0, sin(t * (2.2 + 3.1 * h12(gid2 + 9.7)) + h12(gid2 + 13.4) * 6.283)), 9.0);',
  '        float gShape2 = exp(-gfr2.x * gfr2.x * 20.0 - gfr2.y * gfr2.y * 54.0);',
  '        col += srgb2lin(vec3(1.0, 0.98, 0.92)) * gSpark2 * gShape2 * gEnv * 0.32;',
  '      }',
  '    }',

  // Warm lantern light pool on the water surface + shimmering reflected golden lantern column.
  '    vec2 lp = vec2(F.x + FS * 0.144, F.y);',
  '    vec2 dPool = (pN - vec2(lp.x + FS * 0.05, lp.y)) / vec2(FS * 1.45, FS * 0.12);',
  '    col += srgb2lin(vec3(1.00, 0.76, 0.44)) * exp(-dot(dPool, dPool)) * 0.20 * fl;',
  '    if(pN.y < F.y){',
  '      float ld = (F.y - pN.y) / max(FS, 0.001);',
  '      float colGl = exp(-pow((pN.x - (lp.x + ripX * asp)) / (FS * (0.045 + ld * 0.035)), 2.0)) * exp(-ld * 0.95);',
  '      col += srgb2lin(vec3(1.00, 0.78, 0.46)) * colGl * 0.30 * fl;',
  '    }',

  // Rippled mirror reflection of the stargazer, fluttering scarf, telescope, and lantern.
  '    if(pN.y < F.y + FS * 0.04 && pN.y > F.y - FS * 1.15){',
  '      vec2 fRefl = vec2((pN.x - F.x + ripX * asp * 0.85) / FS, (F.y - pN.y) / FS);',
  '      vec4 refFig = evalFigureAt(fRefl, t, fl);',
  '      float rFade = 0.54 * smoothstep(1.12, 0.0, fRefl.y);',
  '      col = mix(col, refFig.rgb, refFig.a * rFade);',
  '      vec2 dRL = (fRefl - vec2(0.144, 0.417));',
  '      col += srgb2lin(vec3(1.00, 0.76, 0.44)) * exp(-dot(dRL, dRL) / (0.20 * 0.20)) * 0.18 * fl;',
  '    }',

  // Apply dual-tone concentric ripple highlights & subtle dark trough.
  '    col = mix(col, col * 0.78, clamp(ripSH * 0.42, 0.0, 0.42));',
  '    col += srgb2lin(vec3(1.0, 0.98, 0.95)) * clamp(ripHL * 0.46, 0.0, 0.50);',
  '  }',

  // Soft contact shadows right under boots and all three tripod feet.
  '  vec2 fLoc = (pN - F) / FS;',
  '  float shFeet = exp(-dot((fLoc - vec2(0.02, -0.004)) / vec2(0.15, 0.015), (fLoc - vec2(0.02, -0.004)) / vec2(0.15, 0.015)));',
  '  shFeet += exp(-dot((fLoc - vec2(0.33, -0.004)) / vec2(0.036, 0.012), (fLoc - vec2(0.33, -0.004)) / vec2(0.036, 0.012)));',
  '  shFeet += exp(-dot((fLoc - vec2(0.70, -0.004)) / vec2(0.036, 0.012), (fLoc - vec2(0.70, -0.004)) / vec2(0.036, 0.012)));',
  '  shFeet += exp(-dot((fLoc - vec2(0.54, 0.006)) / vec2(0.030, 0.010), (fLoc - vec2(0.54, 0.006)) / vec2(0.030, 0.010)));',
  '  col = mix(col, col * 0.62, clamp(shFeet * 0.38, 0.0, 0.38));',

  // Upright stargazer + refractor telescope + fluttering scarf + warm lantern halo.
  '  if(fLoc.x > -0.58 && fLoc.x < 1.28 && fLoc.y > -0.10 && fLoc.y < 1.18){',
  '    vec4 fig = evalFigureAt(fLoc, t, fl);',
  '    col = mix(col, fig.rgb, fig.a);',
  '  }',
  '  vec2 dLamp = fLoc - vec2(0.144, 0.417);',
  '  float lHalo = (0.48 * exp(-dot(dLamp, dLamp) / (0.14 * 0.14)) + 0.16 * exp(-dot(dLamp, dLamp) / (0.44 * 0.44))) * fl;',
  '  col += srgb2lin(vec3(1.00, 0.80, 0.50)) * lHalo;',

  // Gentle cinematic peripheral vignette focusing attention cleanly on the greeting & horizon story.
  '  float vig = smoothstep(0.56, 1.48, length((uv - vec2(0.50, 0.47)) * vec2(asp * 0.86, 1.05)));',
  '  col = mix(col, col * srgb2lin(vec3(0.74, 0.74, 0.88)), vig * 0.28);',
  '  o = vec4(outLin(col), 1.0);',
  '}'
].join('\n');

var DARK_STATIC_FRAGMENT = [
  'float fbm3(vec2 p){',
  '  float a = 0.5, s = 0.0;',
  '  for(int i = 0; i < 3; i++){ s += a * vn(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }',
  '  return s + 0.046875;',
  '}',
  'float fbmQ(vec2 p){ return uQuality < 0.5 ? fbm3(p) : fbm(p); }',
  'vec3 starColor(float tp){',
  '  if(tp < 0.14) return vec3(0.62, 0.81, 1.00);',
  '  if(tp < 0.48) return vec3(0.95, 0.97, 1.00);',
  '  if(tp < 0.80) return vec3(1.00, 0.93, 0.82);',
  '  return vec3(1.00, 0.70, 0.46);',
  '}',
  'vec3 starSharp(vec2 p, float cell, float seed, float dens, float minSig, float maxSig, float magPow, float brightScale){',
  '  vec2 g = p / cell, id = floor(g), f = g - id;',
  '  vec3 acc = vec3(0.0);',
  '  float px = 1.0 / max(uDpr, 0.25);',
  '  float hiTight = uDpr > 1.0 ? pow(1.0 / uDpr, 0.62) : 1.0;',
  '  float aaFloor = 0.40 * px;',
  '  float maxR = max(aaFloor, maxSig * hiTight) * 6.5;',
  '  float maxR2 = maxR * maxR;',
  '  for(int j = -1; j <= 1; j++) for(int i = -1; i <= 1; i++){',
  '    vec2 c = id + vec2(float(i), float(j));',
  '    if(h12(c + seed) > dens) continue;',
  '    vec2 dp = (f - vec2(float(i), float(j)) - (0.14 + 0.72 * h22(c + seed * 1.37))) * cell;',
  '    float d2 = dot(dp, dp);',
  '    if(d2 > maxR2) continue;',
  '    float b = pow(max(h12(c * 2.13 + seed * 0.71), 1e-5), magPow);',
  '    float sig0 = mix(minSig, maxSig, b) * hiTight;',
  '    float sig = max(aaFloor, sig0);',
  '    float eNorm = clamp(sqrt(sig0 / sig), 0.52, 1.0);',
  '    float core = exp(-d2 / (sig * sig));',
  '    float halo = exp(-d2 / ((sig * 2.5) * (sig * 2.5))) * (0.010 + 0.09 * b);',
  '    acc += starColor(h12(c * 3.71 + seed)) * (core + halo) * (0.0028 + brightScale * b) * eNorm;',
  '  }',
  '  return acc;',
  '}',
  'void main(){',
  '  vec2 R = uRes / max(uDpr, 0.25), P = agFragCoord() / max(uDpr, 0.25), uv = vUv;',
  '  float asp = R.x / max(R.y, 1.0);',
  '  vec3 col = mix(vec3(0.0004, 0.0007, 0.0018), vec3(0.0009, 0.0015, 0.0036), smoothstep(0.0, 1.0, uv.y * 0.55 + (1.0 - uv.x) * 0.45));',
  '  vec2 pN = P / max(R.y, 1.0);',
  '  vec2 g0 = vec2(0.02 * asp, 0.22), g1 = vec2(0.92 * asp, 1.02);',
  '  vec2 gd = normalize(g1 - g0), gn = vec2(-gd.y, gd.x);',
  '  float along = dot(pN - g0, gd) / length(g1 - g0), across = dot(pN - g0, gn);',
  '  vec2 gCoord = vec2(along * 3.1, across * 3.8);',
  '  vec2 warp = vec2(fbmQ(gCoord * 1.45 + vec2(1.2, 3.4)), fbmQ(gCoord * 1.45 + vec2(5.7, 2.1))) - 0.5;',
  '  float gW = across + warp.y * 0.16;',
  '  float bandWide = exp(-gW * gW / (0.24 * 0.24)), bandCore = exp(-gW * gW / (0.095 * 0.095));',
  '  float cloud1 = fbmQ(gCoord * 1.85 + warp * 1.15), cloud2 = fbmQ(gCoord * 4.3 - warp * 0.85 + vec2(2.8, 7.1));',
  '  float starCloud = clamp(cloud1 * 0.62 + cloud2 * 0.48, 0.0, 1.0);',
  '  float darkRift = smoothstep(0.42, 0.69, fbmQ(vec2(along * 6.8 + warp.x * 1.5, gW * 13.5 + warp.y * 1.6) + vec2(4.1, 1.9))) * exp(-gW * gW / (0.072 * 0.072));',
  '  vec3 outerNeb = vec3(0.0085, 0.0170, 0.0420) * bandWide * (0.35 + 0.80 * cloud1);',
  '  vec3 coreNeb = mix(vec3(0.020, 0.032, 0.068), vec3(0.068, 0.045, 0.028), smoothstep(0.45, 0.84, cloud2)) * bandCore * starCloud;',
  '  vec2 lc = (uv - vec2(0.09, 0.44)) / vec2(0.21, 0.42);',
  '  vec3 leftGlow = vec3(0.0075, 0.0145, 0.0360) * exp(-dot(lc, lc)) * (0.45 + 0.70 * cloud1);',
  '  float dustOcc = 1.0 - darkRift * 0.90;',
  '  col += (outerNeb * 0.60 + coreNeb * 0.36 + leftGlow) * (1.0 - darkRift * 0.88);',
  '  vec2 cc = (uv - vec2(0.55, 0.52)) * vec2(asp * 0.9, 1.15);',
  '  float centerCalm = exp(-dot(cc, cc) * 4.4);',
  '  vec3 stars = vec3(0.0);',
  '  if(uQuality >= 0.5){',
  '    float dFine = uQuality < 1.5 ? 0.78 : 1.0;',
  '    stars += starSharp(P, 5.5, 13.0, (0.010 + 0.20 * bandCore * starCloud) * dustOcc * dFine, 0.32, 0.42, 8.2, 0.60) * (1.0 - 0.40 * centerCalm);',
  '  }',
  '  float dMid = uQuality < 0.5 ? 1.12 : 1.0;',
  '  stars += starSharp(P, 17.0, 39.0, 0.052 * dMid * (0.48 + 0.70 * bandWide) * dustOcc, 0.34, 0.48, 6.4, 1.25);',
  '  stars += starSharp(P, 46.0, 77.0, 0.078 * dustOcc, 0.38, 0.54, 4.8, 1.90);',
  '  col += stars;',
  '  o = vec4(col, dustOcc);',
  '}'
].join('\n');

var DARK_LIVE_FRAGMENT = [
  'uniform sampler2D uStatic;',
  'mat2 r2(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }',
  'float fbm3(vec2 p){',
  '  float a = 0.5, s = 0.0;',
  '  for(int i = 0; i < 3; i++){ s += a * vn(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }',
  '  return s + 0.046875;',
  '}',
  'vec3 starColor(float tp){',
  '  if(tp < 0.14) return vec3(0.62, 0.81, 1.00);',
  '  if(tp < 0.48) return vec3(0.95, 0.97, 1.00);',
  '  if(tp < 0.80) return vec3(1.00, 0.93, 0.82);',
  '  return vec3(1.00, 0.70, 0.46);',
  '}',
  'const mat2 R031 = mat2(0.95233357, -0.30505864, 0.30505864, 0.95233357);',
  'vec3 starHero(vec2 p, float cell, float seed, float dens, float t){',
  '  vec2 g = p / cell, id = floor(g), f = g - id;',
  '  vec3 acc = vec3(0.0);',
  '  float px = 1.0 / max(uDpr, 0.25);',
  '  float hiTight = uDpr > 1.0 ? pow(1.0 / uDpr, 0.55) : 1.0;',
  '  float coreSig0 = 0.38 * hiTight;',
  '  float coreSig = max(0.42 * px, coreSig0);',
  '  float coreNorm = clamp(sqrt(coreSig0 / coreSig), 0.58, 1.0);',
  '  float spSharp = clamp(3.1 / max(0.55 * px, hiTight), 1.9, 5.2);',
  '  for(int j = -1; j <= 1; j++) for(int i = -1; i <= 1; i++){',
  '    vec2 c = id + vec2(float(i), float(j));',
  '    if(h12(c + seed) > dens) continue;',
  '    vec2 dp = (f - vec2(float(i), float(j)) - (0.20 + 0.60 * h22(c + seed * 1.91))) * cell;',
  '    float d2 = dot(dp, dp);',
  '    if(d2 > 1800.0) continue;',
  '    float b = 0.40 + 0.60 * h12(c * 1.73 + seed);',
  '    float core = exp(-d2 / (coreSig * coreSig)) * 2.2 * b * coreNorm;',
  '    float bloom = exp(-d2 / (2.0 * 2.0)) * 0.11 * b;',
  '    if(uQuality >= 0.5) bloom += exp(-d2 / (6.5 * 6.5)) * 0.014 * b;',
  '    vec2 rd = R031 * dp;',
  '    float spL = 5.5 + 7.2 * b;',
  '    float spikes = (exp(-abs(rd.y) * spSharp - abs(rd.x) / (spL * 0.34)) + exp(-abs(rd.x) * spSharp - abs(rd.y) / (spL * 0.34))) * 0.26 * b * exp(-d2 / (spL * spL * 1.5));',
  '    float twink = 0.90 + 0.10 * sin(t * 1.3 + h12(c * 4.3) * 6.283);',
  '    vec3 tint = starColor(h12(c * 5.17 + seed));',
  '    acc += (mix(tint, vec3(1.0), 0.74) * core + tint * (bloom + spikes)) * twink;',
  '  }',
  '  return acc;',
  '}',
  'void main(){',
  '  vec2 R = uRes / max(uDpr, 0.25), P = agFragCoord() / max(uDpr, 0.25), uv = vUv;',
  '  float asp = R.x / max(R.y, 1.0), t = uTime;',
  '  vec2 par = (uMouse - 0.5) * uAct;',
  '  vec2 sUv = uv + par * (3.2 / max(R, vec2(1.0)));',
  '  vec4 st = texture(uStatic, sUv);',
  '  vec3 col = st.rgb;',
  '  float dustOcc = st.a;',
  '  if(uAct > 0.001){',
  '    float curD = length((uv - uMouse) * vec2(asp, 1.0));',
  '    col *= 1.0 + uAct * 0.58 * exp(-curD * curD / (0.20 * 0.20));',
  '  }',
  '  vec3 L = vec3(-0.7805, 0.4803, -0.4003);',
  '  if(uAct > 0.001){ L.xz = r2((uMouse.x - 0.5) * 0.35 * uAct) * L.xz; L.yz = r2((uMouse.y - 0.5) * 0.25 * uAct) * L.yz; }',
  '  float Rp = 0.55 * R.y * clamp(asp / 1.45, 0.72, 1.0);',
  '  vec2 C = vec2(max(0.95 * R.x, 0.76 * R.x + 0.104 * R.y), 0.03 * R.y) + par * 14.0;',
  '  vec2 q = (P - C) / Rp;',
  '  float rr = dot(q, q);',
  '  if(rr >= 0.985){',
  '    vec2 piv = vec2(0.2 * R.x, 2.4 * R.y);',
  '    vec2 Ps = piv + r2(t * 0.00024) * (P - piv) + par * 5.5;',
  '    col += starHero(Ps, 104.0, 119.0, 0.14 * dustOcc, t);',
  '  }',
  '  if(rr < 7.0){',
  '    float rl = sqrt(rr), pz = sqrt(max(1.0 - rr, 0.0));',
  '    const vec3 nR = vec3(0.2079, 0.9775, 0.0350);',
  '    float rz = -(nR.x * q.x + nR.y * q.y) / nR.z;',
  '    vec3 rp = vec3(q, rz); float rd = length(rp);',
  '    float ringVis = 0.0, shR = 1.0;',
  '    if(rd > 1.45 && rd < 2.37){',
  '      float ring = smoothstep(1.46, 1.52, rd) * (1.0 - smoothstep(2.26, 2.36, rd)) * smoothstep(0.0, 0.024, abs(rd - 1.93)) * (0.78 + 0.22 * smoothstep(0.0, 0.012, abs(rd - 2.21))) * clamp(0.42 + 0.38 * vn(vec2(rd * 34.0, 1.3)) + 0.18 * sin(rd * 155.0) * 0.5 + 0.10, 0.14, 1.12);',
  '      ringVis = ring * (rr > 1.0 ? 1.0 : step(pz, rz));',
  '      if(ringVis > 0.001){',
  '        float rb = dot(rp, L), rc = dot(rp, rp) - 1.0, rdisc = rb * rb - rc;',
  '        shR = (rdisc > 0.0 && (-rb - sqrt(max(rdisc, 0.0))) > 0.0) ? 0.03 : 1.0;',
  '      }',
  '    }',
  '    vec2 qn = q / max(rl, 1e-4);',
  '    float dirLit = dot(qn, normalize(L.xy)), hgt = max(rl - 1.0, 0.0);',
  '    float glareArc = smoothstep(-0.35, 0.92, dirLit) * smoothstep(2.64, 2.15, rl);',
  '    col *= (1.0 - clamp(exp(-hgt * 4.0) * glareArc * 0.86 + exp(-hgt * 1.6) * glareArc * 0.34, 0.0, 0.90));',
  '    if(rr < 1.0){',
  '      float edge = 1.0 - smoothstep(0.993, 1.0, rl);',
  '      vec3 N = vec3(q, pz);',
  '      float dl = dot(N, L);',
  '      vec3 surf = vec3(0.62, 0.52, 0.38);',
  '      vec3 pc;',
  '      if(dl > -0.06){',
  '        float lat = asin(clamp(dot(N, nR), -1.0, 1.0));',
  '        const vec3 e1 = vec3(0.9781, -0.2080, 0.0);',
  '        vec3 e2 = cross(nR, e1);',
  '        float lon = atan(dot(N, e1), dot(N, e2));',
  '        float tw = uQuality < 0.5 ? fbm3(vec2(lon * 3.0 + t * 0.01, lat * 14.0)) * 1.45 : (fbm(vec2(lon * 3.0 + t * 0.01, lat * 14.0)) * 1.2 + fbm(vec2(lon * 9.0 - t * 0.02, lat * 40.0)) * 0.4);',
  '        float pBand = 0.5 + 0.5 * sin(lat * 22.0 + tw * 2.4);',
  '        surf = mix(vec3(0.44, 0.34, 0.22), vec3(0.84, 0.74, 0.56), pBand);',
  '        float pLit = smoothstep(-0.06, 0.30, dl) * (dl + 0.06);',
  '        float s = fract((t + 42.0) / 150.0);',
  '        vec2 qs = mix(vec2(-0.93, 0.20), vec2(-0.42, 0.78), s);',
  '        vec3 Ns = vec3(qs, sqrt(max(1.0 - dot(qs, qs), 0.0)));',
  '        float pShd = (1.0 - smoothstep(0.018, 0.030, length(N - Ns))) * sin(s * 3.14159);',
  '        float tr = -dot(N, nR) / dot(L, nR), hrd = length(N + L * tr);',
  '        float pRsh = tr > 0.0 ? smoothstep(1.48, 1.54, hrd) * (1.0 - smoothstep(2.24, 2.34, hrd)) * 0.62 : 0.0;',
  '        if(uQuality >= 0.5){',
  '          float fine = fbm(vec2(lon * 14.0 + t * 0.015 * sign(sin(lat * 11.0)), lat * 90.0));',
  '          surf *= (0.82 + 0.36 * fine);',
  '        }',
  '        surf = mix(surf, vec3(0.58, 0.64, 0.70), smoothstep(0.85, 1.2, abs(lat) * 1.6) * 0.52);',
  '        if(uQuality >= 0.5){',
  '          float stm = length(vec2((lon + 0.9) * 1.2, (lat + 0.32) * 4.0));',
  '          if(stm < 0.35){',
  '            float stmTex = uQuality < 1.5 ? 0.78 : (0.6 + 0.4 * fbm(vec2(lon, lat) * 30.0));',
  '            surf = mix(surf, vec3(0.72, 0.50, 0.35), (1.0 - smoothstep(0.0, 0.35, stm)) * stmTex);',
  '          }',
  '        }',
  '        pc = surf * pLit * vec3(1.0, 0.94, 0.84) * 2.05 * (1.0 - pShd * 0.93) * (1.0 - pRsh) * (0.65 + 0.35 * pow(max(pz, 1e-5), 0.35));',
  '      } else {',
  '        pc = vec3(0.0);',
  '      }',
  '      pc += surf * 0.0016 + vec3(0.0012, 0.0022, 0.0046) * (1.0 - pz);',
  '      if(dl > -0.30) pc += vec3(1.0, 0.82, 0.54) * pow(max(1.0 - pz, 1e-5), 3.2) * smoothstep(-0.30, 0.48, dl) * 0.36;',
  '      col = mix(col, pc, edge);',
  '    }',
  '    if(rl > 0.993 && dirLit > -0.42){',
  '      float fwd = 0.5 - 0.5 * L.z;',
  '      float rimTight = exp(-hgt * 52.0) * 0.66;',
  '      float rimAmt = (rimTight + exp(-hgt * 12.5) * 0.078 + exp(-hgt * 3.2) * 0.013) * smoothstep(-0.42, 0.92, dirLit) * (0.45 + 0.55 * fwd) * smoothstep(0.993, 1.0, rl);',
  '      col += mix(vec3(0.98, 0.68, 0.38), vec3(1.0, 0.89, 0.70), clamp(rimTight * 1.45, 0.0, 1.0)) * rimAmt;',
  '    }',
  '    if(ringVis > 0.001){',
  '      float ringWarm = (1.0 - smoothstep(1.48, 2.12, rd)) * smoothstep(-0.3, 0.8, dirLit);',
  '      col += mix(vec3(0.58, 0.69, 0.86), vec3(1.0, 0.84, 0.60), ringWarm * 0.70) * ringVis * shR * (0.056 + 0.042 * ringWarm);',
  '    }',
  '  }',
  '  col *= mix(0.76, 1.0, 1.0 - smoothstep(0.36, 1.42, length((uv - vec2(0.42, 0.52)) * vec2(asp, 1.0))));',
  '  o = vec4(outTm(col), 1.0);',
  '}'
].join('\n');

var LIGHT_STATIC_FRAGMENT = [
  'const float HY = 0.32;',
  'vec3 srgb2lin(vec3 c){ return pow(max(c, vec3(0.0)), vec3(2.2)); }',
  'float fbm3(vec2 p){',
  '  float a = 0.5, s = 0.0;',
  '  for(int i = 0; i < 3; i++){ s += a * vn(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }',
  '  return s + 0.046875;',
  '}',
  'float fbmQ(vec2 p){ return uQuality < 0.5 ? fbm3(p) : fbm(p); }',
  'vec3 dawnStarColor(float tp){',
  '  if(tp < 0.18) return vec3(0.80, 0.90, 1.00);',
  '  if(tp < 0.72) return vec3(1.00, 0.99, 1.00);',
  '  return vec3(1.00, 0.92, 0.78);',
  '}',
  'vec3 dawnStars(vec2 p, float cell, float seed, float dens, float magPow, float bright){',
  '  vec2 g = p / cell, id = floor(g), f = g - id;',
  '  vec3 acc = vec3(0.0);',
  '  float px = 1.0 / max(uDpr, 0.25);',
  '  float hiTight = uDpr > 1.0 ? pow(1.0 / uDpr, 0.55) : 1.0;',
  '  float aaFloor = 0.46 * px;',
  '  float maxR = max(aaFloor, 0.92 * hiTight) * 7.5;',
  '  float maxR2 = maxR * maxR;',
  '  for(int j = -1; j <= 1; j++) for(int i = -1; i <= 1; i++){',
  '    vec2 c = id + vec2(float(i), float(j));',
  '    if(h12(c + seed) > dens) continue;',
  '    vec2 dp = (f - vec2(float(i), float(j)) - (0.14 + 0.72 * h22(c + seed * 1.37))) * cell;',
  '    float d2 = dot(dp, dp);',
  '    if(d2 > maxR2) continue;',
  '    float b = pow(max(h12(c * 2.13 + seed * 0.71), 1e-5), magPow);',
  '    float sig0 = mix(0.46, 0.88, b) * hiTight;',
  '    float sig = max(aaFloor, sig0);',
  '    float eNorm = clamp(sqrt(sig0 / sig), 0.52, 1.0);',
  '    float core = exp(-d2 / (sig * sig));',
  '    float halo = exp(-d2 / ((sig * 3.0) * (sig * 3.0))) * (0.08 + 0.26 * b);',
  '    acc += dawnStarColor(h12(c * 3.71 + seed)) * (core + halo) * bright * (0.22 + 0.78 * b) * eNorm;',
  '  }',
  '  return acc;',
  '}',
  'float ridged1(float x, float ph){',
  '  float a = 0.55, s = 0.0, f = 1.0;',
  '  int oct = uQuality < 0.5 ? 3 : (uQuality < 1.5 ? 4 : 5);',
  '  for(int i = 0; i < 5; i++){',
  '    if(i >= oct) break;',
  '    float v = vn(vec2(x * f + ph * (1.0 + float(i) * 0.7), ph * 0.53 + float(i) * 3.1));',
  '    float r = 1.0 - abs(v * 2.0 - 1.0);',
  '    s += r * r * a;',
  '    f *= 2.12; a *= 0.47;',
  '  }',
  '  return s + 0.025 * float(5 - oct);',
  '}',
  'float ridgeHeight(float x, float asp, float amp, float vc, float vs, float ph){',
  '  float xn = x / max(asp, 0.01);',
  '  float env = 0.22 + 0.78 * min(1.0, abs(xn - vc) * vs);',
  '  float macro = 0.55 + 0.45 * (0.62 * sin(x * 2.3 + ph) + 0.38 * sin(x * 5.7 - ph * 1.3));',
  '  float crag = ridged1(x * 2.15, ph);',
  '  return HY + amp * env * (0.28 + 0.44 * macro + 0.58 * crag);',
  '}',
  'float saltCrust(vec2 pN, float asp, float d){',
  '  float Z = 1.40 / max(d + 0.022, 0.022);',
  '  vec2 gp = vec2((pN.x - 0.5 * asp) * Z * 0.78, Z * 0.62);',
  '  vec2 id = floor(gp), fr = fract(gp);',
  '  float d1 = 8.0, d2 = 8.0;',
  '  for(int j = -1; j <= 1; j++) for(int i = -1; i <= 1; i++){',
  '    vec2 nb = vec2(float(i), float(j));',
  '    vec2 pt = nb + 0.16 + 0.68 * h22(id + nb + 11.3) - fr;',
  '    float dist = length(pt);',
  '    if(dist < d1){ d2 = d1; d1 = dist; } else if(dist < d2){ d2 = dist; }',
  '  }',
  '  float w = 0.032 * (1.0 + Z * 0.055);',
  '  return (1.0 - smoothstep(w * 0.35, w, d2 - d1)) * smoothstep(0.06, 0.82, d);',
  '}',
  'void main(){',
  '  vec2 R = uRes / max(uDpr, 0.25);',
  '  float asp = R.x / max(R.y, 1.0);',
  '  vec2 uv = vUv, pN = vec2(uv.x * asp, uv.y);',
  '  if(uv.y < HY){',
  '    float d = (HY - uv.y) / HY;',
  '    float sc = saltCrust(pN, asp, d);',
  '    float mistN = fbmQ(vec2(pN.x * 2.2, d * 12.0));',
  '    o = vec4(sc, mistN, 0.0, 0.0);',
  '    return;',
  '  }',
  '  float skyT = clamp((uv.y - HY) / (1.0 - HY), 0.0, 1.0);',
  '  vec3 cHor  = srgb2lin(vec3(0.985, 0.902, 0.808));',
  '  vec3 cLow  = srgb2lin(vec3(0.952, 0.822, 0.778));',
  '  vec3 cMid  = srgb2lin(vec3(0.848, 0.802, 0.896));',
  '  vec3 cUp   = srgb2lin(vec3(0.678, 0.684, 0.848));',
  '  vec3 cZen  = srgb2lin(vec3(0.495, 0.552, 0.778));',
  '  vec3 col = mix(cHor, cLow, smoothstep(0.0, 0.16, skyT));',
  '  col = mix(col, cMid, smoothstep(0.14, 0.42, skyT));',
  '  col = mix(col, cUp,  smoothstep(0.38, 0.72, skyT));',
  '  col = mix(col, cZen, smoothstep(0.68, 1.00, skyT));',
  '  vec2 sunN = vec2(0.195 * asp, HY - 0.012);',
  '  float dSun = length((pN - vec2(sunN.x, HY)) * vec2(0.82, 1.25));',
  '  col += srgb2lin(vec3(1.0, 0.82, 0.64)) * (0.17 * exp(-dSun * dSun / (0.44 * 0.44)) + 0.09 * exp(-dSun / 0.28));',
  '  float sArch = (pN.x - 0.49 * asp) / (0.60 * asp);',
  '  float archY = 0.865 - 0.41 * sArch * sArch - 0.050 * sArch;',
  '  float dArchDx = (-0.82 * sArch - 0.050) / (0.60 * asp);',
  '  float across = (pN.y - archY) / sqrt(1.0 + dArchDx * dArchDx);',
  '  vec2 gCoord = vec2(sArch * 2.5, across * 5.2);',
  '  vec2 gWarp = vec2(fbmQ(gCoord * 1.35 + vec2(1.4, 3.1)), fbmQ(gCoord * 1.35 + vec2(5.2, 2.3))) - 0.5;',
  '  float gW = across + gWarp.y * 0.095;',
  '  float bandWide = exp(-gW * gW / (0.130 * 0.130));',
  '  float bandCore = exp(-gW * gW / (0.058 * 0.058));',
  '  float cl1 = fbmQ(gCoord * 1.9 + gWarp * 1.2);',
  '  float cl2 = fbmQ(gCoord * 4.4 - gWarp * 0.85 + vec2(2.7, 6.4));',
  '  float starCloud = clamp(cl1 * 0.58 + cl2 * 0.52, 0.0, 1.0);',
  '  float mwMask = smoothstep(0.03, 0.32, skyT) * exp(-max(abs(sArch) - 1.18, 0.0) * 2.5);',
  '  float sagCore = exp(-pow((sArch + 0.48) / 0.24, 2.0));',
  '  vec3 mwTint = mix(vec3(0.96, 0.94, 1.00), vec3(1.00, 0.88, 0.76), clamp(0.30 + sagCore * 0.65, 0.0, 1.0));',
  '  float riftNoise = fbmQ(vec2(sArch * 6.4 + gWarp.x * 1.6, gW * 18.0 + gWarp.y * 1.8) + vec2(3.9, 1.4));',
  '  float darkRift = smoothstep(0.42, 0.70, riftNoise) * exp(-gW * gW / (0.044 * 0.044)) * mwMask;',
  '  vec2 gc = (uv - vec2(0.50, 0.60)) * vec2(asp * 0.95, 1.35);',
  '  float greetCalm = 1.0 - 0.34 * exp(-dot(gc, gc) * 4.8);',
  '  col += mwTint * (bandWide * (0.085 + 0.11 * cl1) + bandCore * starCloud * (0.15 + 0.12 * sagCore)) * mwMask * greetCalm;',
  '  col = mix(col, col * srgb2lin(vec3(0.58, 0.57, 0.78)), darkRift * 0.44 * greetCalm);',
  '  float starVis = smoothstep(0.08, 0.72, skyT) * (1.0 - darkRift * 0.55);',
  '  vec2 Psky = uv * R;',
  '  if(uQuality >= 0.5){',
  '    float dFine = uQuality < 1.5 ? 0.72 : 1.0;',
  '    col += dawnStars(Psky, 11.0, 17.0, (0.045 + 0.24 * bandCore * starCloud) * starVis * dFine, 4.2, 0.85) * greetCalm;',
  '  }',
  '  if(uQuality < 2.5){',
  '    col += dawnStars(Psky, 28.0, 53.0, 0.11 * (0.55 + 0.70 * bandWide) * starVis, 3.0, 1.05) * greetCalm;',
  '  }',
  '  vec3 skyCol = col;',
  '  float mOcc = 0.0;',
  '  if(uv.y < HY + 0.16){',
  '    float rPx = 1.35 / max(uRes.y, 1.0);',
  '    float h1 = ridgeHeight(pN.x, asp, 0.105, 0.56, 1.9, 1.4);',
  '    float m1 = 1.0 - smoothstep(h1 - rPx, h1 + rPx, uv.y);',
  '    float h2 = ridgeHeight(pN.x, asp, 0.072, 0.52, 2.2, 4.9);',
  '    float m2 = 1.0 - smoothstep(h2 - rPx, h2 + rPx, uv.y);',
  '    float h3 = ridgeHeight(pN.x, asp, 0.050, 0.48, 2.5, 9.1);',
  '    float m3 = 1.0 - smoothstep(h3 - rPx, h3 + rPx, uv.y);',
  '    mOcc = clamp(max(m1, max(m2, m3)), 0.0, 1.0);',
  '    if(mOcc > 0.001){',
  '      vec3 mCol = skyCol;',
  '      float hMist = exp(-max(uv.y - HY, 0.0) / 0.052);',
  '      mCol = mix(mCol, srgb2lin(vec3(0.99, 0.915, 0.845)), hMist * 0.30);',
  '      float sunCrest = exp(-pow((pN.x - sunN.x) / 0.14, 2.0) - pow(max(uv.y - HY, 0.0) / 0.075, 2.0));',
  '      mCol += srgb2lin(vec3(1.0, 0.92, 0.80)) * sunCrest * 0.24;',
  '      float horLine = exp(-pow((pN.x - sunN.x) / (0.28 * asp), 2.0) - pow((uv.y - HY) / 0.005, 2.0));',
  '      mCol += srgb2lin(vec3(1.0, 0.95, 0.86)) * horLine * 0.36;',
  '      if(m1 > 0.001){',
  '        float f1 = clamp((uv.y - HY) / max(h1 - HY, 0.001), 0.0, 1.0);',
  '        vec3 mc1 = mix(srgb2lin(vec3(0.92, 0.84, 0.83)), srgb2lin(vec3(0.76, 0.74, 0.86)), f1);',
  '        float sunF1 = exp(-pow((pN.x - sunN.x) / (0.32 * asp), 2.0));',
  '        mc1 = mix(mc1, srgb2lin(vec3(0.96, 0.83, 0.74)), sunF1 * 0.42);',
  '        float rim1 = exp(-max(h1 - uv.y, 0.0) / 0.0022) * (0.14 + 0.86 * sunF1);',
  '        mc1 += srgb2lin(vec3(1.0, 0.90, 0.78)) * rim1 * 0.52;',
  '        mCol = mix(mCol, mc1, m1);',
  '      }',
  '      if(m2 > 0.001){',
  '        float f2 = clamp((uv.y - HY) / max(h2 - HY, 0.001), 0.0, 1.0);',
  '        vec3 mc2 = mix(srgb2lin(vec3(0.81, 0.78, 0.88)), srgb2lin(vec3(0.62, 0.63, 0.79)), f2);',
  '        float sunF2 = exp(-pow((pN.x - sunN.x) / (0.28 * asp), 2.0));',
  '        mc2 = mix(mc2, srgb2lin(vec3(0.89, 0.78, 0.74)), sunF2 * 0.30);',
  '        float rim2 = exp(-max(h2 - uv.y, 0.0) / 0.0018) * (0.12 + 0.88 * sunF2);',
  '        mc2 += srgb2lin(vec3(1.0, 0.89, 0.76)) * rim2 * 0.46;',
  '        mCol = mix(mCol, mc2, m2);',
  '      }',
  '      if(m3 > 0.001){',
  '        float f3 = clamp((uv.y - HY) / max(h3 - HY, 0.001), 0.0, 1.0);',
  '        vec3 mc3 = mix(srgb2lin(vec3(0.68, 0.67, 0.81)), srgb2lin(vec3(0.48, 0.50, 0.69)), f3);',
  '        float sunF3 = exp(-pow((pN.x - sunN.x) / (0.26 * asp), 2.0));',
  '        mc3 = mix(mc3, srgb2lin(vec3(0.76, 0.69, 0.71)), sunF3 * 0.22);',
  '        float rim3 = exp(-max(h3 - uv.y, 0.0) / 0.0015) * (0.10 + 0.90 * sunF3);',
  '        mc3 += srgb2lin(vec3(1.0, 0.88, 0.74)) * rim3 * 0.40;',
  '        mCol = mix(mCol, mc3, m3);',
  '      }',
  '      col = mCol;',
  '    }',
  '  }',
  '  o = vec4(col, mOcc);',
  '}'
].join('\n');

var LIGHT_LIVE_FRAGMENT = [
  'uniform sampler2D uFig;',
  'uniform sampler2D uCloud;',
  'uniform sampler2D uStatic;',
  'const float HY = 0.32;',
  'const float PI = 3.14159265;',
  'const vec3 L_HOR_GLOW = vec3(1.0000, 0.9141, 0.8325);',
  'const vec3 L_RAY_COL  = vec3(1.0000, 0.7931, 0.5466);',
  'const vec3 L_RDUST_A  = vec3(0.3496, 0.2371, 0.3019);',
  'const vec3 L_RDUST_B  = vec3(0.6817, 0.4563, 0.3752);',
  'const vec3 L_RLIT_HI  = vec3(0.9781, 0.8524, 0.6817);',
  'const vec3 L_RSHD_B   = vec3(0.1332, 0.1259, 0.3496);',
  'const vec3 L_MOON_SHD = vec3(0.2793, 0.2683, 0.5155);',
  'const vec3 L_MOON_SHF = vec3(0.2577, 0.2473, 0.4854);',
  'const vec3 L_MOON_LIT = vec3(1.0000, 0.9565, 0.8933);',
  'const vec3 L_RIM_WARM = vec3(1.0000, 0.7738, 0.5787);',
  'const vec3 L_RIM_MOON = vec3(1.0000, 0.7738, 0.5466);',
  'const vec3 L_SURF_A   = vec3(0.8029, 0.5869, 0.4563);',
  'const vec3 L_SURF_B   = vec3(0.9351, 0.8423, 0.7270);',
  'const vec3 L_SURF_C   = vec3(0.5078, 0.4780, 0.6728);',
  'const vec3 L_SURF_D   = vec3(0.6639, 0.4281, 0.3882);',
  'const vec3 L_POLAR    = vec3(0.4421, 0.4563, 0.6817);',
  'const vec3 L_STORM    = vec3(0.7178, 0.3752, 0.3135);',
  'const vec3 L_PLIT_C   = vec3(1.0000, 0.9141, 0.7931);',
  'const vec3 L_PSHD_C   = vec3(0.2371, 0.2176, 0.5155);',
  'const vec3 L_FRES_W   = vec3(1.0000, 0.6817, 0.4563);',
  'const vec3 L_FRES_C   = vec3(0.4563, 0.5309, 0.9141);',
  'const vec3 L_CL_A     = vec3(0.9781, 0.6996, 0.5952);',
  'const vec3 L_CL_B     = vec3(1.0000, 0.8524, 0.7363);',
  'const vec3 L_HMIST    = vec3(0.9781, 0.8224, 0.6906);',
  'const vec3 L_SUN_CR   = vec3(1.0000, 0.8325, 0.6119);',
  'const vec3 L_HOR_LN   = vec3(1.0000, 0.8933, 0.7178);',
  'const vec3 L_SCARF_B  = vec3(0.0203, 0.0259, 0.0707);',
  'const vec3 L_SCARF_R  = vec3(0.9565, 0.5625, 0.3253);',
  'const vec3 L_LAMP_S   = vec3(1.0000, 0.5155, 0.1483);',
  'const vec3 L_LAMP_F   = vec3(1.0000, 0.4854, 0.1189);',
  'const vec3 L_FLAME    = vec3(1.0000, 0.9565, 0.7550);',
  'const vec3 L_LK_SHORE = vec3(0.9565, 0.8524, 0.7931);',
  'const vec3 L_LK_DEEP  = vec3(0.0815, 0.0993, 0.2793);',
  'const vec3 L_SALT_HI  = vec3(1.0000, 0.9565, 0.9351);',
  'const vec3 L_MIST_LK  = vec3(1.0000, 0.9351, 0.8933);',
  'const vec3 L_GLIT_C   = vec3(1.0000, 0.9351, 0.7931);',
  'const vec3 L_POOL_C   = vec3(1.0000, 0.5466, 0.1642);',
  'const vec3 L_LNCOL_C  = vec3(1.0000, 0.5787, 0.1810);',
  'const vec3 L_RIP_HI   = vec3(1.0000, 0.9565, 0.8933);',
  'const vec3 L_LHALO_C  = vec3(1.0000, 0.6119, 0.2176);',
  'const vec3 L_VIG_C    = vec3(0.5155, 0.5155, 0.7550);',
  'mat2 r2(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }',
  'vec3 srgb2lin(vec3 c){ return pow(max(c, vec3(0.0)), vec3(2.2)); }',
  'float fbm3(vec2 p){',
  '  float a = 0.5, s = 0.0;',
  '  for(int i = 0; i < 3; i++){ s += a * vn(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }',
  '  return s + 0.046875;',
  '}',
  'vec3 dawnStarColor(float tp){',
  '  if(tp < 0.18) return vec3(0.80, 0.90, 1.00);',
  '  if(tp < 0.72) return vec3(1.00, 0.99, 1.00);',
  '  return vec3(1.00, 0.92, 0.78);',
  '}',
  'vec3 dawnStars(vec2 p, float cell, float seed, float dens, float magPow, float bright, float t){',
  '  vec2 g = p / cell, id = floor(g), f = g - id;',
  '  vec3 acc = vec3(0.0);',
  '  float px = 1.0 / max(uDpr, 0.25);',
  '  float hiTight = uDpr > 1.0 ? pow(1.0 / uDpr, 0.55) : 1.0;',
  '  float aaFloor = 0.46 * px;',
  '  float maxR = max(aaFloor, 0.92 * hiTight) * 7.5;',
  '  float maxR2 = maxR * maxR;',
  '  for(int j = -1; j <= 1; j++) for(int i = -1; i <= 1; i++){',
  '    vec2 c = id + vec2(float(i), float(j));',
  '    if(h12(c + seed) > dens) continue;',
  '    vec2 dp = (f - vec2(float(i), float(j)) - (0.14 + 0.72 * h22(c + seed * 1.37))) * cell;',
  '    float d2 = dot(dp, dp);',
  '    if(d2 > maxR2) continue;',
  '    float b = pow(max(h12(c * 2.13 + seed * 0.71), 1e-5), magPow);',
  '    float sig0 = mix(0.46, 0.88, b) * hiTight;',
  '    float sig = max(aaFloor, sig0);',
  '    float eNorm = clamp(sqrt(sig0 / sig), 0.52, 1.0);',
  '    float core = exp(-d2 / (sig * sig));',
  '    float halo = exp(-d2 / ((sig * 3.0) * (sig * 3.0))) * (0.08 + 0.26 * b);',
  '    float tw = 0.72 + 0.28 * sin(t * (0.9 + 1.8 * h12(c + 4.3)) + h12(c) * 6.283);',
  '    acc += dawnStarColor(h12(c * 3.71 + seed)) * (core + halo) * bright * (0.22 + 0.78 * b) * eNorm * tw;',
  '  }',
  '  return acc;',
  '}',
  'vec3 dawnHeroStars(vec2 p, float cell, float seed, float dens, float t){',
  '  vec2 g = p / cell, id = floor(g), f = g - id;',
  '  vec3 acc = vec3(0.0);',
  '  float px = 1.0 / max(uDpr, 0.25);',
  '  float hiTight = uDpr > 1.0 ? pow(1.0 / uDpr, 0.50) : 1.0;',
  '  float coreSig0 = 0.85 * hiTight;',
  '  float coreSig = max(0.50 * px, coreSig0);',
  '  float coreNorm = clamp(sqrt(coreSig0 / coreSig), 0.60, 1.0);',
  '  float spSharp = clamp(2.1 / max(0.55 * px, hiTight), 1.4, 3.6);',
  '  for(int j = -1; j <= 1; j++) for(int i = -1; i <= 1; i++){',
  '    vec2 c = id + vec2(float(i), float(j));',
  '    if(h12(c + seed) > dens) continue;',
  '    vec2 dp = (f - vec2(float(i), float(j)) - (0.20 + 0.60 * h22(c + seed * 1.91))) * cell;',
  '    float d2 = dot(dp, dp);',
  '    if(d2 > 2200.0) continue;',
  '    float b = 0.48 + 0.52 * h12(c * 1.73 + seed);',
  '    float core = exp(-d2 / (coreSig * coreSig)) * 1.25 * b * coreNorm;',
  '    float bloom = exp(-d2 / (4.0 * 4.0)) * 0.24 * b;',
  '    float spL = 7.5 + 9.0 * b;',
  '    float spikes = (exp(-abs(dp.y) * spSharp - abs(dp.x) / (spL * 0.44)) + exp(-abs(dp.x) * spSharp - abs(dp.y) / (spL * 0.44))) * 0.44 * b * exp(-d2 / (spL * spL * 1.6));',
  '    float tw = 0.76 + 0.24 * sin(t * 1.2 + h12(c * 4.3) * 6.283);',
  '    acc += dawnStarColor(h12(c * 5.17 + seed)) * (core + bloom + spikes) * tw;',
  '  }',
  '  return acc;',
  '}',
  'float evalMeteor(vec2 pN, float asp, float t){',
  '  float per = 7.8;',
  '  float cyc = floor((t + 5.8) / per);',
  '  float lt = fract((t + 5.8) / per) * per;',
  '  float dur = 0.88;',
  '  if(lt > dur) return 0.0;',
  '  float p = lt / dur;',
  '  float sx = (0.18 + 0.56 * h12(vec2(cyc, 1.7))) * asp;',
  '  float sy = 0.74 + 0.20 * h12(vec2(cyc, 3.1));',
  '  float dir = h12(vec2(cyc, 5.3)) < 0.5 ? 1.0 : -1.0;',
  '  vec2 vel = vec2(dir * 0.42, -0.24);',
  '  vec2 vdir = normalize(vel);',
  '  vec2 head = vec2(sx, sy) + vel * lt;',
  '  float tailL = (0.12 + 0.07 * h12(vec2(cyc, 7.9))) * min(1.0, p * 2.6 + 0.08);',
  '  vec2 d = pN - head;',
  '  float along = dot(d, -vdir);',
  '  float perp = length(d + vdir * clamp(along, 0.0, tailL));',
  '  float env = sin(p * PI);',
  '  float tailFade = smoothstep(tailL, 0.0, clamp(along, 0.0, tailL)) * step(-0.002, along) * step(along, tailL);',
  '  float streak = exp(-perp * perp / (0.0016 * 0.0016)) * tailFade;',
  '  float hd = exp(-dot(d, d) / (0.0048 * 0.0048)) * 1.45;',
  '  return (streak * 0.72 + hd) * env;',
  '}',
  'vec3 evalDynamicSky(vec2 uv, vec2 R, float asp, float t, float parX, vec2 par, bool isLake){',
  '  float stTexY = max(float(textureSize(uStatic, 0).y), 1.0);',
  '  float hySkyMin = max(HY + 0.001, HY + 1.5 / stTexY);',
  '  vec2 sUv = vec2(clamp(uv.x - parX * 0.008, 0.001, 0.999), clamp(uv.y, hySkyMin, 0.999));',
  '  vec4 st = texture(uStatic, sUv);',
  '  vec3 col = st.rgb;',
  '  float skyMask = 1.0 - st.a;',
  '  if(skyMask < 0.002){',
  '    return mix(col, L_HOR_GLOW, exp(-abs(uv.y - HY) / 0.0015) * 0.44);',
  '  }',
  '  float skyT = clamp((uv.y - HY) / (1.0 - HY), 0.0, 1.0);',
  '  vec2 pN = vec2(uv.x * asp, uv.y);',
  '  vec2 sunN = vec2((0.195 + parX * 0.010) * asp, HY - 0.012);',
  '  vec2 vSun = pN - sunN;',
  '  float rDist = length(vSun);',
  '  float rAng = atan(vSun.y, vSun.x);',
  '  float rayWave = 0.5 + 0.5 * sin(rAng * 19.0 + 0.6 + sin(t * 0.18 + rAng * 4.0) * 0.35);',
  '  float rayFine = vn(vec2(rAng * 9.5 + 3.2, t * 0.04));',
  '  float rayAmt = pow(rayWave * 0.58 + rayFine * 0.42, 2.2) * smoothstep(0.02, 0.26, rAng) * smoothstep(PI - 0.05, PI * 0.32, rAng) * exp(-rDist * 1.15);',
  '  vec3 skyCol = col + L_RAY_COL * rayAmt * 0.13;',
  '  float Rp = min(0.250, 0.192 * asp);',
  '  vec2 Pc = vec2(max(0.845 * asp, 0.50 * asp + Rp * 1.44) + parX * 0.018 * asp, HY + Rp * 0.52);',
  '  vec2 q = (pN - Pc) / Rp;',
  '  float rr = dot(q, q);',
  '  if(skyT > 0.08 && rr >= 0.99 && (!isLake || uQuality >= 0.5)){',
  '    vec2 gc = (uv - vec2(0.50, 0.60)) * vec2(asp * 0.95, 1.35);',
  '    float greetCalm = 1.0 - 0.34 * exp(-dot(gc, gc) * 4.8);',
  '    vec2 Psky = vec2((uv.x - parX * 0.008) * R.x, uv.y * R.y);',
  '    float starVis = smoothstep(0.08, 0.72, skyT);',
  '    if(uQuality >= 2.5){',
  '      float sA = (pN.x - parX * 0.008 * asp - 0.49 * asp) / (0.60 * asp);',
  '      float aY = 0.865 - 0.41 * sA * sA - 0.050 * sA;',
  '      float ac = pN.y - aY;',
  '      float bW = exp(-ac * ac / (0.145 * 0.145));',
  '      skyCol += dawnStars(Psky, 28.0, 53.0, 0.11 * (0.55 + 0.70 * bW) * starVis, 3.0, 1.05, t) * greetCalm;',
  '    }',
  '    skyCol += dawnHeroStars(Psky, 92.0, 97.0, 0.20 * starVis, t) * greetCalm;',
  '    skyCol += vec3(1.0, 0.97, 0.92) * evalMeteor(vec2(pN.x - parX * 0.008 * asp, pN.y), asp, t) * smoothstep(0.10, 0.45, skyT);',
  '  }',
  '  if(rr < 5.0){',
  '    float rl = sqrt(rr), pz = sqrt(max(1.0 - rr, 0.0));',
  '    vec3 L = normalize(vec3(-0.78, -0.14, 0.61));',
  '    L.xz = r2(par.x * 0.18) * L.xz; L.yz = r2(par.y * 0.12) * L.yz;',
  '    vec3 nR = normalize(vec3(-0.295, 0.955, 0.265));',
  '    vec3 e1 = normalize(vec3(nR.y, -nR.x, 0.0));',
  '    vec3 e2 = -cross(nR, e1);',
  '    float mPhi = 1.78 + t * 0.010;',
  '    vec3 moonP = (cos(mPhi) * e1 + sin(mPhi) * e2) * 1.38 + nR * 0.25;',
  '    float rMoon = 0.062;',
  '    vec2 mq = (q - moonP.xy) / rMoon;',
  '    float mrr = dot(mq, mq);',
  '    float mEdge = 1.0 - smoothstep(0.90, 1.0, sqrt(mrr));',
  '    bool moonFront = moonP.z > 0.0;',
  '    float rz = -(nR.x * q.x + nR.y * q.y) / nR.z;',
  '    vec3 rp = vec3(q, rz);',
  '    float rd = length(rp);',
  '    float cRing = smoothstep(1.18, 1.22, rd) * (1.0 - smoothstep(1.30, 1.32, rd)) * 0.34;',
  '    float bRing = smoothstep(1.31, 1.33, rd) * (1.0 - smoothstep(1.60, 1.62, rd)) * 0.95;',
  '    float aRing = smoothstep(1.66, 1.68, rd) * (1.0 - smoothstep(1.93, 1.95, rd)) * 0.78 * (0.20 + 0.80 * smoothstep(0.0, 0.012, abs(rd - 1.86)));',
  '    float fRing = exp(-pow((rd - 1.995) / 0.009, 2.0)) * 0.38;',
  '    float rBands = 0.54 + 0.30 * vn(vec2(rd * 46.0, 2.7)) + 0.18 * sin(rd * 195.0) * 0.5;',
  '    float ringD = clamp((cRing + bRing + aRing + fRing) * rBands, 0.0, 1.0);',
  '    float rb = dot(rp, L), rc = dot(rp, rp) - 1.0, rdisc = rb * rb - rc;',
  '    float shBack = (rdisc > 0.0 && (-rb - sqrt(max(rdisc, 0.0))) > 0.0) ? smoothstep(0.045, -0.02, rdisc) : 1.0;',
  '    shBack = mix(0.22, 1.0, shBack);',
  '    float fwdRing = smoothstep(1.1, -1.6, q.x);',
  '    float ringTintVar = 0.5 + 0.5 * sin(rd * 64.0 + 1.2);',
  '    vec3 rDust = mix(L_RDUST_A, L_RDUST_B, ringTintVar);',
  '    vec3 ringColLit = mix(rDust, L_RLIT_HI, 0.16 + 0.26 * fwdRing);',
  '    vec3 ringColShd = mix(skyCol, L_RSHD_B, 0.74);',
  '    vec3 ringCol = mix(ringColShd, ringColLit, shBack);',
  '    float ringBack = ringD * (rr < 1.0 ? 0.0 : step(rz, 0.0));',
  '    skyCol = mix(skyCol, ringCol, ringBack * 0.84);',
  '    if(!moonFront && mrr < 1.0 && rr >= 1.0){',
  '      vec3 mN = vec3(mq, sqrt(max(1.0 - mrr, 0.0)));',
  '      float mLit = smoothstep(-0.18, 0.62, dot(mN, L));',
  '      vec3 mCol = mix(mix(skyCol, L_MOON_SHD, 0.55), L_MOON_LIT, mLit);',
  '      skyCol = mix(skyCol, mCol, mEdge);',
  '    }',
  '    vec2 qn = q / max(rl, 1e-4);',
  '    float dirLit = dot(qn, normalize(L.xy)), hgt = max(rl - 1.0, 0.0);',
  '    skyCol += L_RIM_WARM * exp(-hgt * 24.0) * smoothstep(-0.25, 0.95, dirLit) * smoothstep(0.992, 1.002, rl) * 0.32;',
  '    if(rr < 1.0){',
  '      float pEdge = 1.0 - smoothstep(0.992, 1.0, rl);',
  '      vec3 N = vec3(q, pz);',
  '      float lat = asin(clamp(dot(N, nR), -1.0, 1.0));',
  '      float lon = atan(dot(N, e1), dot(N, e2));',
  '      float tw = uQuality < 0.5 ? fbm3(vec2(lon * 2.8 + t * 0.006, lat * 11.0)) * 1.40 : (fbm(vec2(lon * 2.8 + t * 0.006, lat * 11.0)) * 1.15 + fbm(vec2(lon * 8.5 - t * 0.012, lat * 34.0)) * 0.35);',
  '      float b1 = 0.5 + 0.5 * sin(lat * 18.0 + tw * 2.1);',
  '      float b2 = 0.5 + 0.5 * cos(lat * 31.0 - tw * 1.4 + 0.9);',
  '      vec3 surf = mix(L_SURF_A, L_SURF_B, b1);',
  '      surf = mix(surf, L_SURF_C, smoothstep(0.52, 0.92, b2) * 0.44);',
  '      surf = mix(surf, L_SURF_D, smoothstep(0.62, 0.95, 1.0 - b1) * 0.28);',
  '      if(uQuality >= 0.5 && (!isLake || uQuality >= 2.5)){',
  '        float fine = fbm(vec2(lon * 13.0 + t * 0.009 * sign(sin(lat * 9.0)), lat * 68.0));',
  '        surf *= (0.89 + 0.22 * fine);',
  '      }',
  '      surf = mix(surf, L_POLAR, smoothstep(0.82, 1.25, abs(lat) * 1.55) * 0.46);',
  '      if(uQuality >= 0.5 && !isLake){',
  '        float stm = length(vec2((lon - 0.55) * 1.35, (lat + 0.34) * 4.2));',
  '        if(stm < 0.30){',
  '          float stmTex = uQuality < 1.5 ? 0.74 : (0.55 + 0.45 * fbm(vec2(lon, lat) * 24.0));',
  '          surf = mix(surf, L_STORM, (1.0 - smoothstep(0.0, 0.30, stm)) * stmTex);',
  '        }',
  '      }',
  '      float tr = -dot(N, nR) / dot(L, nR), hrd = length(N + L * tr);',
  '      float rShd = tr > 0.0 ? smoothstep(1.30, 1.34, hrd) * (1.0 - smoothstep(1.91, 1.96, hrd)) * smoothstep(0.0, 0.025, abs(hrd - 1.64)) * 0.34 : 0.0;',
  '      vec3 dm = moonP - N;',
  '      float ms = dot(dm, L);',
  '      float mPerp = length(dm - L * max(ms, 0.0));',
  '      float mEcl = (1.0 - smoothstep(rMoon * 0.58, rMoon * 1.36, mPerp)) * smoothstep(0.0, 0.08, ms);',
  '      float dl = dot(N, L);',
  '      float lit = smoothstep(-0.22, 0.72, dl);',
  '      float limbDark = 0.74 + 0.26 * pow(max(pz, 1e-5), 0.38);',
  '      vec3 litCol = surf * limbDark * L_PLIT_C * (1.0 - rShd) * (1.0 - mEcl * 0.74);',
  '      vec3 shdCol = mix(skyCol * 0.90, surf * L_PSHD_C, 0.65) * (1.0 - mEcl * 0.50);',
  '      vec3 pc = mix(shdCol, litCol, lit);',
  '      float fres = pow(max(1.0 - pz, 1e-5), 3.0);',
  '      pc += L_FRES_W * fres * smoothstep(-0.20, 0.78, dl) * 0.38;',
  '      pc += L_FRES_C * fres * smoothstep(0.25, -0.55, dl) * 0.18;',
  '      pc = mix(pc, skyCol, exp(-max(uv.y - HY, 0.0) / 0.13) * 0.32);',
  '      skyCol = mix(skyCol, pc, pEdge);',
  '    }',
  '    float ringFront = ringD * (rr < 1.0 ? step(pz, rz) : step(0.0, rz));',
  '    skyCol = mix(skyCol, mix(ringCol, skyCol, exp(-max(uv.y - HY, 0.0) / 0.13) * 0.16), ringFront * 0.88);',
  '    if(moonFront && mrr < 1.0){',
  '      vec3 mN = vec3(mq, sqrt(max(1.0 - mrr, 0.0)));',
  '      float mLit = smoothstep(-0.22, 0.62, dot(mN, L));',
  '      vec3 mCol = mix(L_MOON_SHF, L_MOON_LIT, mLit);',
  '      mCol += L_RIM_MOON * pow(max(1.0 - mN.z, 1e-5), 2.4) * smoothstep(-0.1, 0.8, dot(mN, L)) * 0.30;',
  '      skyCol = mix(skyCol, mCol, mEdge);',
  '    }',
  '  }',
  '  float clBand = exp(-pow((skyT - 0.16) / 0.13, 2.0));',
  '  if(clBand > 0.01){',
  '    vec2 cUv = vec2(((pN.x - parX * 0.028 * asp) * 1.45 - t * 0.0085) / 6.0, clamp(((skyT - 0.16) * 8.5 + 1.4) / 4.2, 0.01, 0.99));',
  '    float clN = texture(uCloud, cUv).r;',
  '    float dSun = length((pN - vec2(sunN.x, HY)) * vec2(0.82, 1.25));',
  '    vec3 clCol = mix(L_CL_A, L_CL_B, smoothstep(0.45, 0.12, dSun));',
  '    skyCol = mix(skyCol, clCol, smoothstep(0.44, 0.78, clN) * clBand * 0.34);',
  '  }',
  '  float hMist = exp(-max(uv.y - HY, 0.0) / 0.052);',
  '  skyCol = mix(skyCol, L_HMIST, hMist * 0.30);',
  '  float sunCrest = exp(-pow((pN.x - sunN.x) / 0.14, 2.0) - pow(max(uv.y - HY, 0.0) / 0.075, 2.0));',
  '  skyCol += L_SUN_CR * sunCrest * 0.24;',
  '  float horLine = exp(-pow((pN.x - sunN.x) / (0.28 * asp), 2.0) - pow((uv.y - HY) / 0.005, 2.0));',
  '  skyCol += L_HOR_LN * horLine * 0.36;',
  '  vec3 outCol = mix(col, skyCol, skyMask);',
  '  return mix(outCol, L_HOR_GLOW, exp(-abs(uv.y - HY) / 0.0015) * 0.44);',
  '}',
  'vec4 evalScarf(vec2 f, float t, float fl){',
  '  vec4 outS = vec4(0.0);',
  '  for(int k = 0; k < 2; k++){',
  '    float len = k == 0 ? 0.29 : 0.215;',
  '    float ph = k == 0 ? 0.0 : 1.15;',
  '    float w0 = k == 0 ? 0.017 : 0.014;',
  '    float u = clamp((-0.030 - f.x) / len, 0.0, 1.0);',
  '    if(f.x > -0.022 || f.x < -0.040 - len) continue;',
  '    float arch = sin(u * PI) * (k == 0 ? 0.048 : 0.028) - u * u * (k == 0 ? 0.055 : 0.095);',
  '    float wave = (sin(t * 2.9 + ph - u * 4.4) * 0.024 + sin(t * 5.2 + ph - u * 7.5) * 0.008) * u * u;',
  '    float cy = (k == 0 ? 0.818 : 0.802) + arch + wave;',
  '    float dy = f.y - cy;',
  '    float halfW = w0 * (1.0 - 0.38 * u) * smoothstep(1.0, 0.88, u);',
  '    float cov = 1.0 - smoothstep(halfW - 0.004, halfW + 0.004, abs(dy));',
  '    float topRim = smoothstep(0.0, halfW, dy) * cov;',
  '    vec3 c = mix(L_SCARF_B, L_SCARF_R, topRim * 0.65);',
  '    float lDist = length(f - vec2(0.144, 0.417));',
  '    c += L_LAMP_S * exp(-lDist * 4.2) * 0.16 * fl;',
  '    outS.rgb = mix(outS.rgb, c, cov * (1.0 - outS.a * 0.3));',
  '    outS.a = max(outS.a, cov);',
  '  }',
  '  return outS;',
  '}',
  'vec4 evalFigureAt(vec2 f, float t, float fl){',
  '  float hemMask = smoothstep(0.56, 0.30, f.y) * smoothstep(0.06, -0.14, f.x) * smoothstep(0.24, 0.32, f.y);',
  '  vec2 fw = f + vec2(sin(t * 2.5 - f.y * 10.0) * 0.011 * hemMask, 0.0);',
  '  vec2 uvF = vec2((155.0 + fw.x * 285.0) / 512.0, (30.0 + fw.y * 285.0) / 360.0);',
  '  vec4 fig = vec4(0.0);',
  '  if(uvF.x > 0.002 && uvF.x < 0.998 && uvF.y > 0.002 && uvF.y < 0.998){',
  '    vec4 tx = texture(uFig, uvF);',
  '    if(tx.a > 0.002){',
  '      vec3 lin = srgb2lin(tx.rgb / tx.a);',
  '      vec2 lampP = vec2(0.144, 0.417);',
  '      float dl = length(f - lampP);',
  '      lin += L_LAMP_F * (0.48 * exp(-dl * dl / (0.14 * 0.14)) + 0.18 * exp(-dl / 0.24)) * fl;',
  '      fig = vec4(lin, tx.a);',
  '    }',
  '  }',
  '  vec4 sc = evalScarf(f, t, fl);',
  '  vec3 merged = mix(sc.rgb, fig.rgb, fig.a);',
  '  float alpha = clamp(fig.a + sc.a * (1.0 - fig.a), 0.0, 1.0);',
  '  vec2 dfL = (f - vec2(0.144, 0.417)) * vec2(1.4, 0.85);',
  '  float flame = exp(-dot(dfL, dfL) / (0.015 * 0.015 * (0.9 + 0.12 * fl)));',
  '  merged = mix(merged, L_FLAME * 1.4, clamp(flame, 0.0, 1.0));',
  '  alpha = max(alpha, clamp(flame, 0.0, 1.0));',
  '  return vec4(merged, alpha);',
  '}',
  'void main(){',
  '  vec2 R = uRes / max(uDpr, 0.25);',
  '  float asp = R.x / max(R.y, 1.0), t = uTime;',
  '  vec2 uv = vUv, pN = vec2(uv.x * asp, uv.y);',
  '  vec2 par = (uMouse - 0.5) * uAct;',
  '  float parX = par.x;',
  '  float FS = 0.098 * min(asp / 1.3, 1.0);',
  '  vec2 F = vec2((0.255 + parX * 0.082) * asp, HY - 0.068);',
  '  float fl = 0.84 + 0.16 * sin(t * 8.7) * sin(t * 4.9 + 1.1);',
  '  bool isLake = uv.y < HY;',
  '  float d = 0.0, ripHL = 0.0, ripSH = 0.0, ripX = 0.0;',
  '  vec2 skySampleUv = uv;',
  '  if(isLake){',
  '    d = (HY - uv.y) / HY;',
  '    float ripPert = 0.0;',
  '    for(int k = 0; k < 3; k++){',
  '      if(k == 2 && uQuality < 0.5) break;',
  '      float cy = fract(t / 7.5 + float(k) / (uQuality < 0.5 ? 2.0 : 3.0));',
  '      float rx = 0.012 + cy * 0.25 * asp;',
  '      vec2 dr = vec2((pN.x - F.x) / rx, (pN.y - F.y) / (rx * 0.115));',
  '      float rl = length(dr);',
  '      float ringW = 0.022 / max(rx, 0.04);',
  '      if(abs(rl - 1.0) > ringW * 7.5) continue;',
  '      float fade = (1.0 - cy) * (1.0 - cy);',
  '      float r0 = (rl - 1.0) / ringW;',
  '      float r1 = (rl - 1.015) / (ringW * 1.2);',
  '      float r2p = (rl - 1.0) / (ringW * 2.5);',
  '      ripHL += exp(-r0 * r0) * fade;',
  '      ripSH += exp(-r1 * r1) * fade;',
  '      ripPert += sin((rl - 1.0) * 18.0) * exp(-r2p * r2p) * fade * 0.0014;',
  '    }',
  '    ripX = (sin(d * 62.0 - t * 1.35) * (0.0002 + d * 0.0020) + (uQuality < 0.5 ? 0.0 : sin(d * 21.0 + pN.x * 12.0 + t * 0.72) * d * 0.0013)) + ripPert;',
  '    float ripY = cos(d * 44.0 - t * 1.05 + pN.x * 7.0) * d * 0.0015;',
  '    skySampleUv = vec2(clamp(uv.x + ripX, 0.001, 0.999), clamp(HY + (HY - uv.y) + ripY, HY + 0.0005, 0.999));',
  '  }',
  '  vec3 col = evalDynamicSky(skySampleUv, R, asp, t, parX, par, isLake);',
  '  if(isLake){',
  '    col = mix(col, L_LK_SHORE, exp(-d * 7.5) * 0.18);',
  '    col = mix(col, L_LK_DEEP, smoothstep(0.14, 1.0, d) * 0.30);',
  '    float stTexY = max(float(textureSize(uStatic, 0).y), 1.0);',
  '    float hyLakeMax = min(HY - 0.002, HY - 1.5 / stTexY);',
  '    vec2 lakePre = texture(uStatic, vec2(uv.x, min(uv.y, hyLakeMax))).rg;',
  '    float sc = lakePre.r;',
  '    col = mix(col, col * 0.90, sc * 0.25);',
  '    col = mix(col, L_SALT_HI, sc * 0.34);',
  '    float mistBand = exp(-pow((d - 0.12) / 0.11, 2.0));',
  '    col = mix(col, L_MIST_LK, smoothstep(0.46, 0.78, lakePre.g) * mistBand * 0.20);',
  '    float sunRx = (0.195 + parX * 0.036) * asp;',
  '    float dSunX = abs(pN.x - sunRx);',
  '    float sColW = 0.032 + d * 0.095;',
  '    if(dSunX < sColW * 3.2){',
  '      float sCol = exp(-pow(dSunX / sColW, 2.0)) * (1.0 - d * 0.55);',
  '      col += L_RAY_COL * sCol * 0.16;',
  '    }',
  '    float gW = 0.04 + d * 0.13;',
  '    if(uQuality >= 0.5 && dSunX < gW * 3.0){',
  '      float gEnv = exp(-pow(dSunX / gW, 2.0)) * (0.25 + 0.75 * (1.0 - d));',
  '      vec2 gCell = vec2((pN.x - sunRx) * 48.0, d * 120.0);',
  '      vec2 gid = floor(gCell), gfr = fract(gCell) - 0.5;',
  '      float gSpark = pow(max(0.0, sin(t * (1.6 + 2.4 * h12(gid)) + h12(gid + 3.1) * 6.283)), 7.0);',
  '      float gShape = exp(-gfr.x * gfr.x * 16.0 - gfr.y * gfr.y * 42.0);',
  '      float gAmt = uQuality < 1.5 ? 0.45 : 0.55;',
  '      col += L_GLIT_C * gSpark * gShape * gEnv * gAmt;',
  '      if(uQuality >= 2.5){',
  '        vec2 gCell2 = vec2((pN.x - sunRx) * 92.0, d * 210.0);',
  '        vec2 gid2 = floor(gCell2), gfr2 = fract(gCell2) - 0.5;',
  '        float gSpark2 = pow(max(0.0, sin(t * (2.2 + 3.1 * h12(gid2 + 9.7)) + h12(gid2 + 13.4) * 6.283)), 9.0);',
  '        float gShape2 = exp(-gfr2.x * gfr2.x * 20.0 - gfr2.y * gfr2.y * 54.0);',
  '        col += L_GLIT_C * gSpark2 * gShape2 * gEnv * 0.32;',
  '      }',
  '    }',
  '    vec2 lp = vec2(F.x + FS * 0.144, F.y);',
  '    vec2 dPool = (pN - vec2(lp.x + FS * 0.05, lp.y)) / vec2(FS * 1.45, FS * 0.12);',
  '    float dPool2 = dot(dPool, dPool);',
  '    if(dPool2 < 9.0) col += L_POOL_C * exp(-dPool2) * 0.20 * fl;',
  '    if(pN.y < F.y){',
  '      float ld = (F.y - pN.y) / max(FS, 0.001);',
  '      float glX = abs(pN.x - (lp.x + ripX * asp)) / (FS * (0.045 + ld * 0.035));',
  '      if(glX < 3.5){',
  '        float colGl = exp(-glX * glX) * exp(-ld * 0.95);',
  '        col += L_LNCOL_C * colGl * 0.30 * fl;',
  '      }',
  '    }',
  '    if(pN.y < F.y + FS * 0.04 && pN.y > F.y - FS * 1.15 && abs(pN.x - F.x) < FS * 1.5){',
  '      vec2 fRefl = vec2((pN.x - F.x + ripX * asp * 0.85) / FS, (F.y - pN.y) / FS);',
  '      vec4 refFig = evalFigureAt(fRefl, t, fl);',
  '      float rFade = 0.54 * smoothstep(1.12, 0.0, fRefl.y);',
  '      col = mix(col, refFig.rgb, refFig.a * rFade);',
  '      vec2 dRL = (fRefl - vec2(0.144, 0.417));',
  '      col += L_POOL_C * exp(-dot(dRL, dRL) / (0.20 * 0.20)) * 0.18 * fl;',
  '    }',
  '    col = mix(col, col * 0.78, clamp(ripSH * 0.42, 0.0, 0.42));',
  '    col += L_RIP_HI * clamp(ripHL * 0.46, 0.0, 0.50);',
  '  }',
  '  vec2 fLoc = (pN - F) / FS;',
  '  if(fLoc.x > -0.60 && fLoc.x < 0.90 && abs(fLoc.y) < 0.08){',
  '    float shFeet = exp(-dot((fLoc - vec2(0.02, -0.004)) / vec2(0.15, 0.015), (fLoc - vec2(0.02, -0.004)) / vec2(0.15, 0.015)));',
  '    shFeet += exp(-dot((fLoc - vec2(0.33, -0.004)) / vec2(0.036, 0.012), (fLoc - vec2(0.33, -0.004)) / vec2(0.036, 0.012)));',
  '    shFeet += exp(-dot((fLoc - vec2(0.70, -0.004)) / vec2(0.036, 0.012), (fLoc - vec2(0.70, -0.004)) / vec2(0.036, 0.012)));',
  '    shFeet += exp(-dot((fLoc - vec2(0.54, 0.006)) / vec2(0.030, 0.010), (fLoc - vec2(0.54, 0.006)) / vec2(0.030, 0.010)));',
  '    col = mix(col, col * 0.62, clamp(shFeet * 0.38, 0.0, 0.38));',
  '  }',
  '  if(fLoc.x > -0.58 && fLoc.x < 1.28 && fLoc.y > -0.10 && fLoc.y < 1.18){',
  '    vec4 fig = evalFigureAt(fLoc, t, fl);',
  '    col = mix(col, fig.rgb, fig.a);',
  '  }',
  '  vec2 dLamp = fLoc - vec2(0.144, 0.417);',
  '  float dLamp2 = dot(dLamp, dLamp);',
  '  if(dLamp2 < 1.8){',
  '    float lHalo = (0.48 * exp(-dLamp2 / (0.14 * 0.14)) + 0.16 * exp(-dLamp2 / (0.44 * 0.44))) * fl;',
  '    col += L_LHALO_C * lHalo;',
  '  }',
  '  float vig = smoothstep(0.56, 1.48, length((uv - vec2(0.50, 0.47)) * vec2(asp * 0.86, 1.05)));',
  '  col = mix(col, col * L_VIG_C, vig * 0.28);',
  '  o = vec4(outLin(col), 1.0);',
  '}'
].join('\n');

return createLiveScene(ctx, {
  id: 'eclipse',
  premultiplyAlpha: true,
  idleMs: 100,
  staticScale: 1.0,
  canonicalSize: { w: 1920, h: 1080 },
  framing: { minAspect: 1.25, maxAspect: 2.15, focalX: 0.52, focalY: 0.44 },
  gpuBakes: function (mode, q) {
    if (mode !== 'light') return null;
    var dims = eclipseCloudDims(q);
    return [{ name: 'uCloud', frag: CLOUD_BAKE_FS, w: dims[0], h: dims[1], repeatX: true, repeatY: false }];
  },
  warmup: function (gl, mode) {
    if (mode === 'light') eclipseWarmup(gl);
  },
  fragment: function (mode) {
    return mode === 'dark' ? DARK_FRAGMENT : LIGHT_FRAGMENT;
  },
  staticFragment: function (mode, q) {
    var lvl = typeof q === 'number' ? q : 2;
    if (mode === 'dark') return lvl >= 3 ? '' : DARK_STATIC_FRAGMENT;
    return LIGHT_STATIC_FRAGMENT;
  },
  liveFragment: function (mode, q) {
    var lvl = typeof q === 'number' ? q : 2;
    if (mode === 'dark') return lvl >= 3 ? '' : DARK_LIVE_FRAGMENT;
    return LIGHT_LIVE_FRAGMENT;
  },
  prepass: eclipsePrepass,
  release: eclipseRelease,
  build: buildLightScene
});
