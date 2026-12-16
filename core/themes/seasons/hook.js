// 四季主题 (Seasons) runtime hook — 春夏秋冬四时意境 WebGL2 动态画布
// spring / light: 春樱微雨 · 嫩柳生烟
// summer / light: 荷风蝉鸣 · 晴空翠微
// autumn / dark:  霜林尽染 · 落叶流金
// winter / dark:  寒江飞雪 · 孤灯映月

var createLiveScene =
  ctx && typeof ctx.createLiveScene === 'function'
    ? ctx.createLiveScene
    : typeof agLiveScene === 'function'
      ? agLiveScene
      : null;

if (typeof createLiveScene !== 'function') {
  throw new Error('[agyprism] live scene engine missing in seasons theme hook ctx');
}

function resolveSeasonKey(mode) {
  if (mode === 'summer' || mode === 'autumn' || mode === 'winter' || mode === 'spring') return mode;
  if (mode === 'dark') return 'winter';
  return 'spring';
}

var SPRING_FRAGMENT = [
  'vec2 asp = vec2(uRes.x / max(uRes.y, 1.0), 1.0);',
  'vec2 uv = (vUv - 0.5) * asp;',
  'float t = uTime;',
  '// 温柔春晨天光与浅青柳烟底色',
  'vec3 skyTop = vec3(0.915, 0.962, 0.905);',
  'vec3 skyBot = vec3(0.978, 0.965, 0.945);',
  'float g = smoothstep(-0.55, 0.55, uv.y + 0.08 * sin(uv.x * 1.6 + t * 0.12));',
  'vec3 col = mix(skyBot, skyTop, g);',
  '// 远山春雾与柔光光晕',
  'float mist = fbm(uv * 2.1 + vec2(t * 0.03, -t * 0.015));',
  'col = mix(col, vec3(0.84, 0.93, 0.84), 0.28 * smoothstep(0.35, 0.82, mist));',
  'float hill = 0.08 * sin(uv.x * 2.4 + 0.6) + 0.04 * vn(uv * 3.5);',
  'float hillMask = smoothstep(hill - 0.22, hill - 0.42, uv.y);',
  'col = mix(col, vec3(0.79, 0.89, 0.78), hillMask * 0.48);',
  '// 鼠标微风扰动',
  'vec2 mp = (uMouse - 0.5) * asp;',
  'float mGlow = exp(-dot(uv - mp, uv - mp) * 5.5) * uAct;',
  'col += vec3(0.98, 0.85, 0.89) * mGlow * 0.14;',
  '// 飘落的樱花花瓣（双层景深）',
  'for (int layer = 0; layer < 2; layer++) {',
  '  float fl = float(layer);',
  '  float scale = mix(7.5, 12.5, fl);',
  '  vec2 p = uv * scale;',
  '  p.y += t * mix(0.42, 0.65, fl);',
  '  p.x -= t * mix(0.18, 0.30, fl) + 0.25 * sin(t * 0.5 + p.y * 0.6);',
  '  vec2 id = floor(p);',
  '  vec2 f = fract(p) - 0.5;',
  '  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {',
  '    vec2 cid = id + vec2(float(i), float(j));',
  '    float h = h12(cid + fl * 17.3);',
  '    if (h < 0.68) continue;',
  '    vec2 rnd = h22(cid * 1.9 + fl * 7.1) - 0.5;',
  '    vec2 dp = f - vec2(float(i), float(j)) - rnd * 0.62;',
  '    float ang = t * (0.9 + h) + h * 6.283;',
  '    float c = cos(ang), s = sin(ang);',
  '    dp = mat2(c, -s, s, c) * dp;',
  '    dp.x *= 1.55;',
  '    float d = length(dp);',
  '    float sz = mix(0.11, 0.075, fl) * (0.75 + 0.5 * h12(cid + 3.1));',
  '    float petal = 1.0 - smoothstep(sz * 0.45, sz, d);',
  '    vec3 pCol = mix(vec3(0.96, 0.72, 0.79), vec3(0.99, 0.87, 0.90), h12(cid + 9.4));',
  '    col = mix(col, pCol, petal * mix(0.72, 0.48, fl));',
  '  }',
  '}',
  'o = vec4(col, 1.0);'
].join('\n');

var SUMMER_FRAGMENT = [
  'vec2 asp = vec2(uRes.x / max(uRes.y, 1.0), 1.0);',
  'vec2 uv = (vUv - 0.5) * asp;',
  'float t = uTime;',
  '// 盛夏晴空与清透荷塘碧水底色',
  'vec3 cTop = vec3(0.885, 0.958, 0.968);',
  'vec3 cBot = vec3(0.825, 0.928, 0.915);',
  'vec3 col = mix(cBot, cTop, smoothstep(-0.5, 0.55, uv.y));',
  '// 阳光水波焦散（Caustics）涟漪',
  'vec2 q = uv * 2.8;',
  'float w1 = fbm(q + vec2(t * 0.08, t * 0.05));',
  'float w2 = fbm(q * 1.4 - vec2(t * 0.06, -t * 0.09) + w1 * 0.8);',
  'float caustic = pow(clamp(1.0 - abs(w1 - w2) * 3.4, 0.0, 1.0), 2.4);',
  'col += vec3(0.14, 0.24, 0.22) * caustic * 0.32;',
  '// 荷影与清风波纹',
  'float lily = smoothstep(0.32, 0.05, length(uv - vec2(0.38, -0.22)));',
  'col = mix(col, vec3(0.68, 0.87, 0.82), lily * 0.28);',
  'float lily2 = smoothstep(0.24, 0.04, length(uv - vec2(-0.42, 0.26)));',
  'col = mix(col, vec3(0.72, 0.89, 0.85), lily2 * 0.24);',
  '// 鼠标轻点水波纹',
  'vec2 mp = (uMouse - 0.5) * asp;',
  'float md = length(uv - mp);',
  'float ring = sin(md * 28.0 - t * 4.2) * exp(-md * 4.5) * uAct;',
  'col += vec3(0.22, 0.34, 0.38) * max(ring, 0.0) * 0.22;',
  '// 浮光微尘',
  'vec2 sp = uv * 9.0 + vec2(0.0, -t * 0.22);',
  'vec2 sid = floor(sp);',
  'vec2 sf = fract(sp) - 0.5;',
  'float sh = h12(sid + 4.7);',
  'if (sh > 0.72) {',
  '  vec2 dp = sf - (h22(sid + 1.3) - 0.5) * 0.5;',
  '  float glow = exp(-dot(dp, dp) * 42.0) * (0.5 + 0.5 * sin(t * 2.2 + sh * 12.0));',
  '  col += vec3(0.95, 0.99, 0.90) * glow * 0.35;',
  '}',
  'o = vec4(col, 1.0);'
].join('\n');

var AUTUMN_FRAGMENT = [
  'vec2 asp = vec2(uRes.x / max(uRes.y, 1.0), 1.0);',
  'vec2 uv = (vUv - 0.5) * asp;',
  'float t = uTime;',
  '// 秋暮紫檀深底与斜阳琥珀暖光',
  'vec3 bgDark = vec3(0.085, 0.058, 0.045);',
  'vec3 bgWarm = vec3(0.185, 0.102, 0.062);',
  'float sunBeam = exp(-length(uv - vec2(0.32, 0.28)) * 1.9);',
  'vec3 col = mix(bgDark, bgWarm, sunBeam * 0.85 + 0.15 * smoothstep(0.5, -0.5, uv.y));',
  'float haze = fbm(uv * 2.2 + vec2(t * 0.025, -t * 0.01));',
  'col += vec3(0.32, 0.14, 0.05) * smoothstep(0.4, 0.88, haze) * 0.35;',
  '// 鼠标暖光漫射',
  'vec2 mp = (uMouse - 0.5) * asp;',
  'float mGlow = exp(-dot(uv - mp, uv - mp) * 4.2) * uAct;',
  'col += vec3(0.92, 0.52, 0.22) * mGlow * 0.18;',
  '// 飘落的红枫与银杏金叶',
  'for (int layer = 0; layer < 2; layer++) {',
  '  float fl = float(layer);',
  '  float scale = mix(6.5, 11.0, fl);',
  '  vec2 p = uv * scale;',
  '  p.y += t * mix(0.35, 0.55, fl);',
  '  p.x -= t * mix(0.14, 0.24, fl) + 0.3 * sin(t * 0.45 + p.y * 0.5);',
  '  vec2 id = floor(p);',
  '  vec2 f = fract(p) - 0.5;',
  '  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {',
  '    vec2 cid = id + vec2(float(i), float(j));',
  '    float h = h12(cid + fl * 23.1);',
  '    if (h < 0.70) continue;',
  '    vec2 rnd = h22(cid * 1.7 + fl * 5.3) - 0.5;',
  '    vec2 dp = f - vec2(float(i), float(j)) - rnd * 0.6;',
  '    float ang = t * (0.75 + h) + h * 6.283;',
  '    float c = cos(ang), s = sin(ang);',
  '    dp = mat2(c, -s, s, c) * dp;',
  '    dp.x *= 1.35;',
  '    float d = length(dp);',
  '    float sz = mix(0.125, 0.08, fl) * (0.8 + 0.4 * h12(cid + 2.7));',
  '    float leaf = 1.0 - smoothstep(sz * 0.4, sz, d);',
  '    vec3 lCol = mix(vec3(0.88, 0.34, 0.18), vec3(0.95, 0.68, 0.24), h12(cid + 8.9));',
  '    col = mix(col, lCol, leaf * mix(0.82, 0.55, fl));',
  '  }',
  '}',
  'o = vec4(col, 1.0);'
].join('\n');

var WINTER_FRAGMENT = [
  'vec2 asp = vec2(uRes.x / max(uRes.y, 1.0), 1.0);',
  'vec2 uv = (vUv - 0.5) * asp;',
  'float t = uTime;',
  '// 寒夜墨蓝天穹与冷月清辉',
  'vec3 skyTop = vec3(0.042, 0.062, 0.098);',
  'vec3 skyBot = vec3(0.088, 0.125, 0.188);',
  'vec3 col = mix(skyBot, skyTop, smoothstep(-0.45, 0.55, uv.y));',
  'vec2 moonPos = vec2(0.38, 0.26);',
  'float moonD = length(uv - moonPos);',
  'col += vec3(0.45, 0.65, 0.92) * exp(-moonD * 3.0) * 0.28;',
  'col += vec3(0.86, 0.92, 1.00) * (1.0 - smoothstep(0.048, 0.056, moonD)) * 0.65;',
  '// 远山雪岭剪影',
  'float ridge = -0.20 + 0.07 * sin(uv.x * 2.8 + 1.1) + 0.04 * fbm(vec2(uv.x * 3.5, 1.0));',
  'float ridgeMask = smoothstep(ridge + 0.015, ridge - 0.015, uv.y);',
  'col = mix(col, vec3(0.11, 0.155, 0.23), ridgeMask * 0.78);',
  '// 鼠标冷辉微光',
  'vec2 mp = (uMouse - 0.5) * asp;',
  'float mGlow = exp(-dot(uv - mp, uv - mp) * 4.8) * uAct;',
  'col += vec3(0.50, 0.74, 0.98) * mGlow * 0.16;',
  '// 轻盈飘落的雪花（三层景深）',
  'for (int layer = 0; layer < 3; layer++) {',
  '  float fl = float(layer);',
  '  float scale = 8.0 + fl * 5.0;',
  '  vec2 p = uv * scale;',
  '  p.y += t * (0.45 + fl * 0.25);',
  '  p.x += sin(t * 0.6 + p.y * 0.5 + fl) * 0.35;',
  '  vec2 id = floor(p);',
  '  vec2 f = fract(p) - 0.5;',
  '  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {',
  '    vec2 cid = id + vec2(float(i), float(j));',
  '    float h = h12(cid + fl * 31.7);',
  '    if (h < 0.62) continue;',
  '    vec2 rnd = h22(cid * 2.1 + fl * 4.3) - 0.5;',
  '    vec2 dp = f - vec2(float(i), float(j)) - rnd * 0.6;',
  '    float d = length(dp);',
  '    float sz = (0.095 - fl * 0.022) * (0.7 + 0.6 * h12(cid + 5.9));',
  '    float flake = exp(-dot(dp, dp) / (sz * sz));',
  '    col += vec3(0.84, 0.92, 1.00) * flake * (0.72 - fl * 0.16);',
  '  }',
  '}',
  'o = vec4(col, 1.0);'
].join('\n');

var FRAGMENTS = {
  spring: SPRING_FRAGMENT,
  summer: SUMMER_FRAGMENT,
  autumn: AUTUMN_FRAGMENT,
  winter: WINTER_FRAGMENT
};

return createLiveScene(ctx, {
  id: 'seasons',
  fragment: function (mode) {
    return FRAGMENTS[resolveSeasonKey(mode)] || SPRING_FRAGMENT;
  }
});
