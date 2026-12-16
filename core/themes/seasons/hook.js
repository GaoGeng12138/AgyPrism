// 四季流转 (Seasons) runtime hook — compiled into THEME_HOOKS["seasons"] = function(ctx) { ... }
// 1:1 移植自「四季流转 · 岁时浮生」WebGL 电影级动态主题：
//   - Layer 1: 5 阶 Domain-Warped FBM 体积星云与暗云 + S 型四季丝绸极光能量带 + 远景真实星辰 + 光标辉光 + 暗角与胶片颗粒
//   - Layer 2: 紧贴 S 型星河的顺流闪烁微尘
//   - Layer 3: 三层电影景深粒子（远景散景 Bokeh -> 中景精雕樱花/萤火/嫩叶/金红枫/银杏/冰晶雪花 -> 近景大粒子）
//   - Layer 4: 左下角逆光剪影樱花枝（全景/春）+ 右上角棱面折射大冰晶雪花（全景/冬）
//   支持 5 种变体：all（全景流转）、spring（春·樱风）、summer（夏·萤火）、autumn（秋·霜枫）、winter（冬·霰雪），
//   以及 light（破晓曦光浅色模式）。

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
  if (mode === 'all' || mode === 'spring' || mode === 'summer' || mode === 'autumn' || mode === 'winter' || mode === 'light') {
    return mode;
  }
  return 'all';
}

// ============================================================================
// PART 1: 高精离屏精灵图集烘焙工厂 (4x2 Atlas, 1024x512, 每格 256x256)
//   Row 0 (GLSL v: 0.5..1.0): [0] sakuraFull, [1] sakuraPetal, [2] emeraldLeaf, [3] snowflake
//   Row 1 (GLSL v: 0.0..0.5): [0] mapleGold,  [1] mapleRed,    [2] ginkgo,      [3] bokeh
// ============================================================================

function drawSakuraFull(ctx, r) {
  var rad = r * 0.78;
  ctx.shadowColor = 'rgba(255, 130, 175, 0.55)';
  ctx.shadowBlur = r * 0.2;
  for (var i = 0; i < 5; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI * 2) / 5);
    var g = ctx.createLinearGradient(0, 0, 0, -rad);
    g.addColorStop(0.0, '#c23b6f');
    g.addColorStop(0.24, '#f28eb2');
    g.addColorStop(0.68, '#ffd9e7');
    g.addColorStop(1.0, '#fffafc');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-rad * 0.56, -rad * 0.30, -rad * 0.52, -rad * 0.90, -rad * 0.11, -rad);
    ctx.lineTo(0, -rad * 0.83);
    ctx.lineTo(rad * 0.11, -rad);
    ctx.bezierCurveTo(rad * 0.52, -rad * 0.90, rad * 0.56, -rad * 0.30, 0, 0);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = Math.max(1.0, r * 0.012);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(219, 80, 130, 0.25)';
    ctx.lineWidth = Math.max(0.8, r * 0.010);
    ctx.beginPath();
    ctx.moveTo(0, -rad * 0.12);
    ctx.lineTo(0, -rad * 0.65);
    ctx.stroke();
    ctx.restore();
  }
  ctx.shadowBlur = 0;
  var cg = ctx.createRadialGradient(0, 0, 0, 0, 0, rad * 0.36);
  cg.addColorStop(0, '#881337');
  cg.addColorStop(0.55, 'rgba(225, 29, 72, 0.5)');
  cg.addColorStop(1, 'rgba(225, 29, 72, 0)');
  ctx.fillStyle = cg;
  ctx.beginPath();
  ctx.arc(0, 0, rad * 0.36, 0, Math.PI * 2);
  ctx.fill();

  for (var j = 0; j < 13; j++) {
    var a = (j / 13) * Math.PI * 2 + 0.15;
    var l = rad * (0.24 + (j % 2) * 0.11);
    ctx.strokeStyle = 'rgba(255, 238, 244, 0.85)';
    ctx.lineWidth = Math.max(0.9, r * 0.011);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * l, Math.sin(a) * l);
    ctx.stroke();

    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(Math.cos(a) * l, Math.sin(a) * l, Math.max(1.8, r * 0.024), 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawSakuraPetal(ctx, r) {
  var s = r * 0.70;
  var g = ctx.createLinearGradient(-s * 0.5, -s, s * 0.5, s);
  g.addColorStop(0, '#fff7fa');
  g.addColorStop(0.45, '#ffc2d7');
  g.addColorStop(1, '#db5285');
  ctx.fillStyle = g;
  ctx.shadowColor = 'rgba(255, 145, 185, 0.5)';
  ctx.shadowBlur = r * 0.16;
  ctx.beginPath();
  ctx.moveTo(0, s * 0.85);
  ctx.bezierCurveTo(-s * 0.65, s * 0.25, -s * 0.58, -s * 0.75, -s * 0.12, -s * 0.92);
  ctx.lineTo(0, -s * 0.66);
  ctx.lineTo(s * 0.12, -s * 0.92);
  ctx.bezierCurveTo(s * 0.58, -s * 0.75, s * 0.65, s * 0.25, 0, s * 0.85);
  ctx.closePath();
  ctx.fill();
}

function drawEmeraldLeaf(ctx, r) {
  var len = r * 0.78;
  var wid = r * 0.34;
  var g = ctx.createLinearGradient(-len, 0, len, 0);
  g.addColorStop(0.0, '#064e3b');
  g.addColorStop(0.45, '#10b981');
  g.addColorStop(0.85, '#6ee7b7');
  g.addColorStop(1.0, '#ecfdf5');
  ctx.fillStyle = g;
  ctx.shadowColor = 'rgba(52, 211, 153, 0.5)';
  ctx.shadowBlur = r * 0.16;
  ctx.beginPath();
  ctx.moveTo(-len, 0);
  ctx.bezierCurveTo(-len * 0.3, -wid, len * 0.45, -wid * 0.95, len, 0);
  ctx.bezierCurveTo(len * 0.45, wid * 0.95, -len * 0.3, wid, -len, 0);
  ctx.closePath();
  ctx.fill();

  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,255,255,0.48)';
  ctx.lineWidth = Math.max(1.0, r * 0.018);
  ctx.beginPath();
  ctx.moveTo(-len * 0.88, 0);
  ctx.lineTo(len * 0.88, 0);
  ctx.stroke();
}

function drawMapleSprite(ctx, r, variant) {
  var s = r * 0.064;
  var g = ctx.createRadialGradient(0, -1.5 * s, 1 * s, 0, 0, 12.5 * s);
  if (variant === 0) {
    g.addColorStop(0.0, '#fef08a');
    g.addColorStop(0.32, '#f59e0b');
    g.addColorStop(0.72, '#dc2626');
    g.addColorStop(1.0, '#7f1d1d');
  } else {
    g.addColorStop(0.0, '#fde68a');
    g.addColorStop(0.45, '#ea580c');
    g.addColorStop(0.85, '#b91c1c');
    g.addColorStop(1.0, '#5c1414');
  }
  ctx.fillStyle = g;
  ctx.shadowColor = 'rgba(245, 158, 11, 0.48)';
  ctx.shadowBlur = r * 0.18;

  ctx.beginPath();
  ctx.moveTo(0, -12.6 * s);
  ctx.lineTo(2.0 * s, -6.1 * s);
  ctx.lineTo(4.4 * s, -7.4 * s);
  ctx.lineTo(3.5 * s, -4.1 * s);
  ctx.lineTo(11.0 * s, -6.6 * s);
  ctx.lineTo(7.4 * s, -1.7 * s);
  ctx.lineTo(9.9 * s, -0.1 * s);
  ctx.lineTo(5.6 * s, 1.7 * s);
  ctx.lineTo(9.1 * s, 4.7 * s);
  ctx.lineTo(3.1 * s, 4.8 * s);
  ctx.lineTo(1.8 * s, 7.6 * s);
  ctx.lineTo(0.45 * s, 5.4 * s);
  ctx.lineTo(0.45 * s, 11.4 * s);
  ctx.lineTo(-0.45 * s, 11.4 * s);
  ctx.lineTo(-0.45 * s, 5.4 * s);
  ctx.lineTo(-1.8 * s, 7.6 * s);
  ctx.lineTo(-3.1 * s, 4.8 * s);
  ctx.lineTo(-9.1 * s, 4.7 * s);
  ctx.lineTo(-5.6 * s, 1.7 * s);
  ctx.lineTo(-9.9 * s, -0.1 * s);
  ctx.lineTo(-7.4 * s, -1.7 * s);
  ctx.lineTo(-11.0 * s, -6.6 * s);
  ctx.lineTo(-3.5 * s, -4.1 * s);
  ctx.lineTo(-4.4 * s, -7.4 * s);
  ctx.lineTo(-2.0 * s, -6.1 * s);
  ctx.closePath();
  ctx.fill();

  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(254, 240, 138, 0.38)';
  ctx.lineWidth = Math.max(0.9, r * 0.011);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 237, 213, 0.50)';
  ctx.lineWidth = Math.max(1.0, r * 0.012);
  ctx.beginPath();
  ctx.moveTo(0, 5.2 * s); ctx.lineTo(0, -10.5 * s);
  ctx.moveTo(0, 4.0 * s); ctx.lineTo(8.8 * s, -5.0 * s);
  ctx.moveTo(0, 4.0 * s); ctx.lineTo(-8.8 * s, -5.0 * s);
  ctx.moveTo(0, 4.6 * s); ctx.lineTo(7.0 * s, 3.4 * s);
  ctx.moveTo(0, 4.6 * s); ctx.lineTo(-7.0 * s, 3.4 * s);
  ctx.stroke();
}

function drawGinkgoSprite(ctx, r) {
  var s = r * 0.70;
  var g = ctx.createRadialGradient(0, s * 0.5, 2, 0, -s * 0.2, s * 1.3);
  g.addColorStop(0, '#b45309');
  g.addColorStop(0.55, '#f59e0b');
  g.addColorStop(0.88, '#fde047');
  g.addColorStop(1, '#fef9c3');
  ctx.fillStyle = g;
  ctx.shadowColor = 'rgba(251, 191, 36, 0.5)';
  ctx.shadowBlur = r * 0.16;
  ctx.beginPath();
  ctx.moveTo(0, s * 0.7);
  ctx.quadraticCurveTo(-s * 1.0, 0, -s * 0.74, -s * 0.78);
  ctx.quadraticCurveTo(-s * 0.3, -s * 0.96, -s * 0.08, -s * 0.52);
  ctx.lineTo(0, -s * 0.32);
  ctx.lineTo(s * 0.08, -s * 0.52);
  ctx.quadraticCurveTo(s * 0.3, -s * 0.96, s * 0.74, -s * 0.78);
  ctx.quadraticCurveTo(s * 1.0, 0, 0, s * 0.7);
  ctx.closePath();
  ctx.fill();
}

function drawSnowflakeSprite(ctx, r) {
  var rad = r * 0.78;
  ctx.strokeStyle = '#e8f6ff';
  ctx.fillStyle = 'rgba(186, 230, 253, 0.22)';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = 'rgba(125, 211, 252, 0.92)';
  ctx.shadowBlur = r * 0.18;

  ctx.lineWidth = Math.max(1.8, r * 0.022);
  ctx.beginPath();
  for (var i = 0; i < 6; i++) {
    var a = (i * Math.PI) / 3;
    var x = Math.cos(a) * rad * 0.24;
    var y = Math.sin(a) * rad * 0.24;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  var forks = [
    { y: -rad * 0.42, len: rad * 0.27 },
    { y: -rad * 0.65, len: rad * 0.31 },
    { y: -rad * 0.84, len: rad * 0.17 }
  ];

  for (var k = 0; k < 6; k++) {
    ctx.save();
    ctx.rotate((k * Math.PI) / 3);

    ctx.lineWidth = Math.max(2.0, r * 0.026);
    ctx.beginPath();
    ctx.moveTo(0, -rad * 0.24);
    ctx.lineTo(0, -rad);
    ctx.stroke();

    ctx.lineWidth = Math.max(1.4, r * 0.018);
    for (var fi = 0; fi < forks.length; fi++) {
      var f = forks[fi];
      ctx.beginPath();
      ctx.moveTo(0, f.y); ctx.lineTo(-f.len * 0.72, f.y - f.len * 0.68);
      ctx.moveTo(0, f.y); ctx.lineTo(f.len * 0.72, f.y - f.len * 0.68);
      ctx.stroke();
    }

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, -rad, Math.max(2.2, r * 0.030), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawBokehSprite(ctx, r) {
  var g = ctx.createRadialGradient(0, 0, r * 0.08, 0, 0, r * 0.88);
  g.addColorStop(0.0, 'rgba(255,255,255,0.28)');
  g.addColorStop(0.68, 'rgba(255,255,255,0.18)');
  g.addColorStop(0.86, 'rgba(255,255,255,0.42)');
  g.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2);
  ctx.fill();
}

function buildSpriteAtlasCanvas(kit) {
  var cell = 256;
  var cv = kit.canvas(cell * 4, cell * 2);
  var g = cv.getContext('2d');
  g.clearRect(0, 0, cv.width, cv.height);

  function paintCell(col, row, fn) {
    g.save();
    g.beginPath();
    g.rect(col * cell, row * cell, cell, cell);
    g.clip();
    g.translate(col * cell + cell * 0.5, row * cell + cell * 0.5);
    fn(g, cell * 0.46);
    g.restore();
  }

  // Row 0 (GLSL v: 0.5..1.0)
  paintCell(0, 0, drawSakuraFull);
  paintCell(1, 0, drawSakuraPetal);
  paintCell(2, 0, drawEmeraldLeaf);
  paintCell(3, 0, drawSnowflakeSprite);

  // Row 1 (GLSL v: 0.0..0.5)
  paintCell(0, 1, function (c, r) { drawMapleSprite(c, r, 0); });
  paintCell(1, 1, function (c, r) { drawMapleSprite(c, r, 1); });
  paintCell(2, 1, drawGinkgoSprite);
  paintCell(3, 1, drawBokehSprite);

  return cv;
}

// 左下角逆光剪影樱花枝前景贴图（独立小尺寸画布，仅覆盖左下 40% x 55% 区域）
function buildHeroBranchCanvas(kit, isLight) {
  var W = 640;
  var H = 540;
  var cv = kit.canvas(W, H);
  var g = cv.getContext('2d');
  g.clearRect(0, 0, W, H);

  // 深褐暗影枝干
  g.strokeStyle = isLight ? 'rgba(92, 54, 68, 0.78)' : 'rgba(66, 40, 52, 0.88)';
  g.lineWidth = 6.5;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(-12, H * 0.94);
  g.quadraticCurveTo(W * 0.28, H * 0.66, W * 0.62, H * 0.28);
  g.stroke();

  // 次级小枝
  g.lineWidth = 3.6;
  g.beginPath();
  g.moveTo(W * 0.24, H * 0.68);
  g.quadraticCurveTo(W * 0.38, H * 0.62, W * 0.50, H * 0.48);
  g.stroke();

  g.lineWidth = 2.8;
  g.beginPath();
  g.moveTo(W * 0.14, H * 0.79);
  g.quadraticCurveTo(W * 0.18, H * 0.62, W * 0.26, H * 0.48);
  g.stroke();

  // 盛开主视觉樱花簇
  var blossoms = [
    { x: W * 0.26, y: H * 0.50, r: 58, rot: 0.20 },
    { x: W * 0.16, y: H * 0.72, r: 46, rot: 0.90 },
    { x: W * 0.54, y: H * 0.26, r: 36, rot: -0.35 },
    { x: W * 0.44, y: H * 0.47, r: 30, rot: 0.55 }
  ];
  for (var i = 0; i < blossoms.length; i++) {
    var b = blossoms[i];
    g.save();
    g.translate(b.x, b.y);
    g.rotate(b.rot);
    drawSakuraFull(g, b.r);
    g.restore();
  }

  return cv;
}

// ============================================================================
// PART 2: WebGL2 GLSL 体积星云 + 四季丝绸极光 + 三层电影景深粒子合成着色器
// ============================================================================

function makeSeasonsFragment(seasonKey) {
  var isAll = seasonKey === 'all' || seasonKey === 'light';
  var isLight = seasonKey === 'light';
  var wSp = seasonKey === 'spring' ? '1.0' : '0.0';
  var wSu = seasonKey === 'summer' ? '1.0' : '0.0';
  var wAu = seasonKey === 'autumn' ? '1.0' : '0.0';
  var wWi = seasonKey === 'winter' ? '1.0' : '0.0';
  var uAllStr = isAll ? '1.0' : '0.0';
  var uLightStr = isLight ? '1.0' : '0.0';
  var singleSeasonId =
    seasonKey === 'spring' ? '0' : seasonKey === 'summer' ? '1' : seasonKey === 'autumn' ? '2' : seasonKey === 'winter' ? '3' : '-1';

  return [
    'uniform sampler2D uAtlas;',
    'uniform sampler2D uBranch;',
    'const vec4 SEASON_W = vec4(' + wSp + ', ' + wSu + ', ' + wAu + ', ' + wWi + ');',
    'const float ALL_MODE = ' + uAllStr + ';',
    'const float LIGHT_MODE = ' + uLightStr + ';',
    'const int SINGLE_SEASON = ' + singleSeasonId + ';',

    // 复刻原 HTML 的高质量 2D 哈希、平滑噪声与 5 阶 FBM
    'float shHash(vec2 p){',
    '  p = fract(p * vec2(123.34, 456.21));',
    '  p += dot(p, p + 45.32);',
    '  return fract(p.x * p.y);',
    '}',
    'float shNoise(vec2 p){',
    '  vec2 i = floor(p);',
    '  vec2 f = fract(p);',
    '  vec2 u = f * f * (3.0 - 2.0 * f);',
    '  float a = shHash(i);',
    '  float b = shHash(i + vec2(1.0, 0.0));',
    '  float c = shHash(i + vec2(0.0, 1.0));',
    '  float d = shHash(i + vec2(1.0, 1.0));',
    '  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);',
    '}',
    'float shFbm(vec2 p){',
    '  float v = 0.0;',
    '  float amp = 0.5;',
    '  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);',
    '  int oct = uQuality < 0.5 ? 3 : 5;',
    '  for(int i = 0; i < 5; i++){',
    '    if(i >= oct) break;',
    '    v += amp * shNoise(p);',
    '    p = rot * p * 2.03 + vec2(17.1, 31.7);',
    '    amp *= 0.5;',
    '  }',
    '  return v;',
    '}',

    // S 型四季星河主曲线（0..1 空间，y=0 底部，y=1 顶部）
    'float ribbonCurveY(float x, float t){',
    '  float inv = 1.0 - x;',
    '  float bez = inv*inv*inv*0.08 + 3.0*inv*inv*x*0.72 + 3.0*inv*x*x*0.27 + x*x*x*0.93;',
    '  float wave = sin(x * 7.5 - t * 0.55) * 0.018 + cos(x * 11.0 + t * 0.35) * 0.008;',
    '  return bez + wave;',
    '}',

    'void getSeasonColors(float x, out vec3 primaryCol, out vec3 secondaryCol, out vec3 darkTint){',
    '  vec3 sp1 = vec3(0.96, 0.52, 0.70); vec3 sp2 = vec3(1.00, 0.82, 0.89); vec3 spD = vec3(0.11, 0.05, 0.09);',
    '  vec3 su1 = vec3(0.16, 0.84, 0.64); vec3 su2 = vec3(0.74, 0.98, 0.72); vec3 suD = vec3(0.03, 0.10, 0.10);',
    '  vec3 au1 = vec3(0.95, 0.56, 0.18); vec3 au2 = vec3(1.00, 0.85, 0.45); vec3 auD = vec3(0.11, 0.06, 0.03);',
    '  vec3 wi1 = vec3(0.45, 0.78, 1.00); vec3 wi2 = vec3(0.88, 0.96, 1.00); vec3 wiD = vec3(0.04, 0.08, 0.14);',

    '  vec3 pan1 = mix(sp1, su1, smoothstep(0.14, 0.38, x));',
    '  pan1 = mix(pan1, au1, smoothstep(0.42, 0.68, x));',
    '  pan1 = mix(pan1, wi1, smoothstep(0.70, 0.92, x));',

    '  vec3 pan2 = mix(sp2, su2, smoothstep(0.14, 0.38, x));',
    '  pan2 = mix(pan2, au2, smoothstep(0.42, 0.68, x));',
    '  pan2 = mix(pan2, wi2, smoothstep(0.70, 0.92, x));',

    '  vec3 panD = mix(spD, suD, smoothstep(0.15, 0.40, x));',
    '  panD = mix(panD, auD, smoothstep(0.45, 0.70, x));',
    '  panD = mix(panD, wiD, smoothstep(0.72, 0.92, x));',

    '  vec3 single1 = sp1 * SEASON_W.x + su1 * SEASON_W.y + au1 * SEASON_W.z + wi1 * SEASON_W.w;',
    '  vec3 single2 = sp2 * SEASON_W.x + su2 * SEASON_W.y + au2 * SEASON_W.z + wi2 * SEASON_W.w;',
    '  vec3 singleD = spD * SEASON_W.x + suD * SEASON_W.y + auD * SEASON_W.z + wiD * SEASON_W.w;',

    '  primaryCol   = mix(single1, pan1, ALL_MODE);',
    '  secondaryCol = mix(single2, pan2, ALL_MODE);',
    '  darkTint     = mix(singleD, panD, ALL_MODE);',
    '}',

    // 采样 4x2 精灵图集（col: 0..3, rowTop: 0=顶行, 1=底行）
    'vec4 sampleAtlas(vec2 localUv, float col, float rowTop){',
    '  if(localUv.x < 0.0 || localUv.x > 1.0 || localUv.y < 0.0 || localUv.y > 1.0) return vec4(0.0);',
    '  vec2 padUv = clamp(localUv, vec2(0.015), vec2(0.985));',
    '  float u = (col + padUv.x) * 0.25;',
    '  float v = (rowTop < 0.5 ? 0.5 : 0.0) + padUv.y * 0.5;',
    '  return texture(uAtlas, vec2(u, v));',
    '}',

    'int resolveSeasonId(float x){',
    '  if(SINGLE_SEASON >= 0) return SINGLE_SEASON;',
    '  if(x < 0.26) return 0;',
    '  if(x < 0.50) return 1;',
    '  if(x < 0.75) return 2;',
    '  return 3;',
    '}',

    'vec3 seasonTintColor(int sid){',
    '  if(sid == 0) return vec3(1.00, 0.65, 0.78);',
    '  if(sid == 1) return vec3(0.37, 0.95, 0.73);',
    '  if(sid == 2) return vec3(0.98, 0.75, 0.14);',
    '  return vec3(0.58, 0.82, 1.00);',
    '}',

    'vec3 screenBlend(vec3 base, vec3 top, float a){',
    '  vec3 sc = 1.0 - (1.0 - base) * (1.0 - top);',
    '  return mix(base, sc, clamp(a, 0.0, 1.0));',
    '}',

    // 合成单个精灵到画面
    'vec3 compositeSprite(vec3 dst, vec4 tex, float alphaMul){',
    '  float a = tex.a * alphaMul;',
    '  if(a <= 0.002) return dst;',
    '  vec3 rgb = tex.rgb / max(tex.a, 0.001);',
    '  return mix(dst, rgb, clamp(a, 0.0, 1.0));',
    '}',

    'void main(){',
    '  vec2 uv = vUv;',
    '  float aspect = uRes.x / max(uRes.y, 1.0);',
    '  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);',
    '  float t = uTime * 0.28;',

    // 1. 域扭曲 FBM：构建卡西尼星空暗云与体积星云
    '  vec2 cloudUv = p * 2.1 + vec2(t * 0.14, -t * 0.08);',
    '  vec2 q = vec2(shFbm(cloudUv), shFbm(cloudUv + vec2(5.2, 1.3)));',
    '  vec2 r = vec2(',
    '    shFbm(cloudUv + 2.4 * q + vec2(1.7, 9.2) + t * 0.18),',
    '    shFbm(cloudUv + 2.4 * q + vec2(8.3, 2.8) - t * 0.12)',
    '  );',
    '  float nebula = shFbm(cloudUv + 2.2 * r);',

    '  vec3 colPrimary, colSecondary, colDarkTint;',
    '  getSeasonColors(uv.x, colPrimary, colSecondary, colDarkTint);',

    // 2. 深邃暗蚀夜空基底 + 暗云丝绒遮罩
    '  vec3 obsidianBase = mix(vec3(0.025, 0.038, 0.068), vec3(0.045, 0.065, 0.115), uv.y * 0.65 + (1.0 - uv.x) * 0.35);',
    '  vec3 bgDark = obsidianBase + colDarkTint * (0.55 + 0.65 * nebula);',
    '  float darkRift = smoothstep(0.32, 0.78, shFbm(p * 2.8 - vec2(t * 0.10, t * 0.05) + q * 0.9));',
    '  bgDark *= mix(0.68, 1.18, darkRift);',

    // 3. S 型体积星河光带（柔雾 -> 丝绸极光 -> 3 股缠绕发光丝线）
    '  float warpOffset = (nebula - 0.5) * 0.13 + (r.x - 0.5) * 0.06;',
    '  float cy = ribbonCurveY(uv.x, uTime);',
    '  float dy = uv.y - cy;',

    '  float wideHaze = exp(-abs(dy + warpOffset * 0.75) * 4.4) * (0.45 + 0.95 * nebula);',
    '  float silkWave1 = sin(uv.x * 13.0 - uTime * 0.85 + nebula * 3.5) * 0.024;',
    '  float silkWave2 = cos(uv.x * 18.0 - uTime * 1.15 - nebula * 2.8) * 0.016;',
    '  float silkBand = exp(-abs(dy + silkWave1 + warpOffset * 0.32) * 14.5) * (0.55 + 0.65 * r.y);',

    '  float filament1 = exp(-abs(dy + silkWave1 * 1.15) * 62.0);',
    '  float filament2 = exp(-abs(dy - silkWave2 * 1.35 + 0.022) * 78.0);',
    '  float filament3 = exp(-abs(dy + silkWave1 * 0.6 - 0.028) * 95.0);',
    '  float filaments = filament1 * 0.85 + filament2 * 0.55 + filament3 * 0.42;',

    '  vec3 riverGlow =',
    '    colPrimary * wideHaze * 0.52 +',
    '    mix(colPrimary, colSecondary, 0.55) * silkBand * 0.62 +',
    '    mix(colSecondary, vec3(1.0), 0.65) * filaments * 0.72;',

    // 4. 远景微细真实星辰
    '  vec2 starGrid = floor(uv * vec2(210.0, 125.0));',
    '  vec2 starLocal = fract(uv * vec2(210.0, 125.0)) - 0.5;',
    '  float starRnd = shHash(starGrid);',
    '  float starMask = step(0.986, starRnd);',
    '  float starDist = length(starLocal - (vec2(shHash(starGrid + 3.1), shHash(starGrid + 7.7)) - 0.5) * 0.55);',
    '  float starTwinkle = 0.55 + 0.45 * sin(uTime * (1.5 + starRnd * 4.0) + starRnd * 50.0);',
    '  float starLight = starMask * smoothstep(0.18, 0.0, starDist) * starTwinkle * (0.45 + 0.55 * (1.0 - wideHaze));',

    // 5. 光标交互体积辉光
    '  vec2 ptrDiff = (uv - uMouse) * vec2(aspect, 1.0);',
    '  float ptrGlow = exp(-dot(ptrDiff, ptrDiff) * 26.0) * uAct * 0.28;',

    // 6. 合成暗色电影级画面 + 暗角 + ACES 高光压缩
    '  vec3 darkFinal = bgDark + riverGlow + vec3(0.88, 0.93, 1.0) * starLight + colSecondary * ptrGlow;',
    '  float vig = smoothstep(1.35, 0.25, length(p * vec2(0.85, 1.05)));',
    '  darkFinal *= mix(0.62, 1.05, vig);',
    '  darkFinal = darkFinal / (darkFinal + vec3(0.85)) * 1.55;',

    // 7. 浅色「破晓曦光」模式映射
    '  vec3 lightBase = mix(vec3(0.975, 0.968, 0.985), vec3(0.935, 0.968, 0.995), uv.x * 0.6 + uv.y * 0.4);',
    '  vec3 lightFinal = lightBase - (1.0 - colPrimary) * (wideHaze * 0.24 + silkBand * 0.22) + colSecondary * filaments * 0.28;',
    '  lightFinal = mix(lightFinal, colPrimary * 0.45 + vec3(0.55), nebula * 0.14);',

    '  vec3 finalCol = mix(darkFinal, lightFinal, LIGHT_MODE);',

    // =========================================================================
    // Layer 2: 银河伴生顺流闪烁微尘 (Stardust)
    // =========================================================================
    '  {',
    '    float bandY = uv.y - cy;',
    '    if(abs(bandY) < 0.22){',
    '      vec2 dCoord = vec2((uv.x - uTime * 0.014) * 34.0 * aspect, bandY * 34.0);',
    '      vec2 dCell = floor(dCoord);',
    '      vec2 dFrac = fract(dCoord) - 0.5;',
    '      float dh = shHash(dCell + 19.3);',
    '      if(dh > 0.66){',
    '        vec2 dOff = (vec2(shHash(dCell + 3.7), shHash(dCell + 8.9)) - 0.5) * 0.72;',
    '        float dd = length(dFrac - dOff);',
    '        float dSz = 0.045 + 0.055 * shHash(dCell + 11.4);',
    '        float tw = 0.35 + 0.65 * sin(uTime * (1.5 + dh * 2.8) + dh * 31.4);',
    '        float env = smoothstep(0.22, 0.04, abs(bandY)) * smoothstep(0.0, 0.06, uv.x) * smoothstep(1.0, 0.94, uv.x);',
    '        float dotA = smoothstep(dSz, 0.0, dd) * tw * env * mix(0.75, 0.45, LIGHT_MODE);',
    '        vec3 dustCol = mix(vec3(1.0, 0.985, 0.92), vec3(0.01, 0.52, 0.78), LIGHT_MODE);',
    '        finalCol = LIGHT_MODE < 0.5 ? screenBlend(finalCol, dustCol, dotA) : mix(finalCol, dustCol, dotA);',
    '      }',
    '    }',
    '  }',

    // =========================================================================
    // Layer 3: 三层电影景深粒子（远景散景 -> 中景清晰主体 -> 近景前景）
    // =========================================================================
    '  vec2 pN = vec2(uv.x * aspect, uv.y);',
    '  vec2 mouseN = vec2(uMouse.x * aspect, uMouse.y);',
    '  vec2 parBase = (uMouse - 0.5) * uAct;',
    '  int maxLayer = uQuality < 0.5 ? 2 : 3;',

    '  for(int layer = 0; layer < 3; layer++){',
    '    if(layer >= maxLayer) break;',
    '    float fl = float(layer);',
    '    float spread = layer == 0 ? 0.34 : (layer == 2 ? 0.28 : 0.22);',
    '    float speedX = layer == 0 ? 0.009 : (layer == 2 ? 0.024 : 0.016);',
    '    float gridScale = layer == 0 ? 4.4 : (layer == 2 ? 3.2 : 6.6);',
    '    float parMul = (fl - 0.8) * 0.016;',
    '    vec2 layerUv = uv - parBase * parMul;',
    '    float lCy = ribbonCurveY(clamp(layerUv.x, 0.0, 1.0), uTime);',
    '    float relY = layerUv.y - lCy;',
    '    if(abs(relY) > spread + 0.14) continue;',

    '    vec2 gPos = vec2((layerUv.x - uTime * speedX) * gridScale * aspect, relY * gridScale);',
    '    vec2 gId = floor(gPos);',
    '    vec2 gFrac = fract(gPos);',

    '    for(int oy = -1; oy <= 1; oy++) for(int ox = -1; ox <= 1; ox++){',
    '      vec2 cid = gId + vec2(float(ox), float(oy));',
    '      float h0 = shHash(cid + fl * 41.7);',
    '      float thresh = layer == 0 ? 0.68 : (layer == 2 ? 0.84 : 0.46);',
    '      if(h0 < thresh) continue;',

    '      float h1 = shHash(cid + vec2(7.3, 13.1) + fl * 17.0);',
    '      float h2 = shHash(cid + vec2(19.7, 5.9) + fl * 29.0);',
    '      float h3 = shHash(cid + vec2(31.1, 23.3) + fl * 11.0);',
    '      float phase = h1 * 6.2831853;',

    // 计算粒子中心（网格局部坐标）
    '      vec2 cellCenter = vec2(float(ox), float(oy)) + 0.18 + 0.64 * vec2(h1, h2);',
    '      cellCenter.y += sin(uTime * (0.7 + h2 * 0.9) + phase) * (0.10 + 0.08 * fl);',

    // 还原该粒子在屏幕上的归一化 x，用来确定其所属季节与边缘淡出
    '      float particleScreenX = (cid.x + 0.5) / (gridScale * aspect) + uTime * speedX + parBase.x * parMul;',
    '      float edgeFade = smoothstep(-0.04, 0.07, particleScreenX) * smoothstep(1.04, 0.93, particleScreenX);',
    '      if(edgeFade <= 0.01) continue;',

    // 指针失重气流扰动（中景与近景粒子）
    '      vec2 deltaCell = gFrac - cellCenter;',
    '      vec2 deltaWorld = deltaCell / gridScale;',
    '      if(layer > 0 && uAct > 0.01){',
    '        vec2 ptPosN = pN - deltaWorld;',
    '        vec2 mpDiff = ptPosN - mouseN;',
    '        float mDist = length(mpDiff);',
    '        if(mDist < 0.16 && mDist > 0.001){',
    '          float push = (1.0 - mDist / 0.16) * 0.032 * uAct;',
    '          deltaWorld -= (mpDiff / mDist) * push;',
    '        }',
    '      }',

    '      int sid = resolveSeasonId(clamp(particleScreenX, 0.0, 1.0));',

    // Layer 0: 远景镜头散景球 Bokeh
    '      if(layer == 0){',
    '        float sz = 0.048 + h3 * 0.068;',
    '        vec2 loc = deltaWorld / sz + 0.5;',
    '        if(loc.x >= 0.0 && loc.x <= 1.0 && loc.y >= 0.0 && loc.y <= 1.0){',
    '          vec4 bk = sampleAtlas(loc, 3.0, 1.0);',
    '          float a = bk.a * (0.18 + h2 * 0.20) * edgeFade;',
    '          vec3 tint = seasonTintColor(sid);',
    '          finalCol = LIGHT_MODE < 0.5 ? screenBlend(finalCol, tint, a) : mix(finalCol, tint, a * 0.65);',
    '        }',
    '        continue;',
    '      }',

    // 夏季萤火虫（72% 概率）
    '      if(sid == 1 && h3 < 0.72){',
    '        float pulse = 0.5 + 0.5 * sin(uTime * 2.5 + phase);',
    '        float rad = (0.011 + h2 * 0.016) * (0.75 + pulse * 0.55) * (layer == 2 ? 1.45 : 1.0);',
    '        float d = length(deltaWorld);',
    '        if(d < rad){',
    '          float normD = d / rad;',
    '          vec3 ffCol = mix(vec3(1.0), vec3(0.996, 0.941, 0.541), smoothstep(0.0, 0.28, normD));',
    '          ffCol = mix(ffCol, vec3(0.29, 0.87, 0.50), smoothstep(0.28, 0.68, normD));',
    '          float ffA = pow(1.0 - normD, 2.0) * (0.72 + h1 * 0.28) * edgeFade;',
    '          finalCol = LIGHT_MODE < 0.5 ? screenBlend(finalCol, ffCol, ffA) : mix(finalCol, ffCol, ffA * 0.75);',
    '        }',
    '        continue;',
    '      }',

    // 精雕植物与雪花精灵选择
    '      float colIdx = 0.0;',
    '      float rowTop = 0.0;',
    '      float sz = 0.036;',
    '      float spAlpha = layer == 2 ? 0.62 : 0.90;',
    '      bool doTumble = true;',

    '      if(sid == 0){',
    '        if(h3 < 0.28){ colIdx = 0.0; rowTop = 0.0; sz = (0.034 + h2 * 0.026); doTumble = false; }',
    '        else { colIdx = 1.0; rowTop = 0.0; sz = (0.022 + h2 * 0.022); }',
    '      } else if(sid == 1){',
    '        colIdx = 2.0; rowTop = 0.0; sz = (0.026 + h2 * 0.022);',
    '      } else if(sid == 2){',
    '        if(h3 < 0.40){ colIdx = 0.0; rowTop = 1.0; sz = (0.036 + h2 * 0.028); }',
    '        else if(h3 < 0.74){ colIdx = 1.0; rowTop = 1.0; sz = (0.036 + h2 * 0.028); }',
    '        else { colIdx = 2.0; rowTop = 1.0; sz = (0.028 + h2 * 0.022); }',
    '      } else {',
    '        colIdx = 3.0; rowTop = 0.0; sz = (0.030 + h2 * 0.030); doTumble = false; spAlpha = layer == 2 ? 0.56 : 0.86;',
    '      }',
    '      if(layer == 2) sz *= 1.55;',

    '      if(abs(deltaWorld.x) > sz * 0.75 || abs(deltaWorld.y) > sz * 0.75) continue;',

    '      float ang = phase + uTime * ((h1 - 0.5) * 0.9);',
    '      float ca = cos(ang), sa = sin(ang);',
    '      vec2 rotP = mat2(ca, -sa, sa, ca) * deltaWorld;',
    '      if(doTumble){',
    '        float tScale = 0.52 + 0.48 * abs(cos(phase + uTime * (0.75 + h2 * 0.95)));',
    '        rotP.y /= max(tScale, 0.25);',
    '      }',
    '      vec2 sUv = rotP / sz + 0.5;',
    '      vec4 spTex = sampleAtlas(sUv, colIdx, rowTop);',
    '      finalCol = compositeSprite(finalCol, spTex, spAlpha * edgeFade);',
    '    }',
    '  }',

    // =========================================================================
    // Layer 4: 左右边角前景主视觉（左下逆光樱花枝 + 右上棱面折射冰晶大雪花）
    // =========================================================================
    // 4a. 左下角逆光剪影樱花枝（全景 all 与春 spring 模式显示）
    '  float springVis = max(ALL_MODE, SEASON_W.x);',
    '  if(springVis > 0.02){',
    '    float sway = sin(uTime * 0.95) * 0.008 * smoothstep(0.0, 0.45, uv.y);',
    '    vec2 bUv = vec2((uv.x - sway) / 0.34, uv.y / 0.52);',
    '    if(bUv.x >= 0.0 && bUv.x <= 1.0 && bUv.y >= 0.0 && bUv.y <= 1.0){',
    '      vec4 br = texture(uBranch, bUv);',
    '      finalCol = compositeSprite(finalCol, br, springVis * 0.94);',
    '    }',
    '  }',

    // 4b. 右上角棱面折射冰晶大雪花（全景 all 与冬 winter 模式显示）
    '  float winterVis = max(ALL_MODE, SEASON_W.w);',
    '  if(winterVis > 0.02){',
    '    vec2 fCenters[3];',
    '    fCenters[0] = vec2(0.90, 0.78);',
    '    fCenters[1] = vec2(0.95, 0.64);',
    '    fCenters[2] = vec2(0.86, 0.63);',
    '    float fSizes[3];',
    '    fSizes[0] = 0.095; fSizes[1] = 0.062; fSizes[2] = 0.046;',
    '    float fSpds[3];',
    '    fSpds[0] = 0.14; fSpds[1] = -0.18; fSpds[2] = 0.22;',
    '    float fAlphas[3];',
    '    fAlphas[0] = 0.85; fAlphas[1] = 0.68; fAlphas[2] = 0.58;',
    '    for(int fi = 0; fi < 3; fi++){',
    '      float fIdx = float(fi);',
    '      float fy = sin(uTime * 0.85 + fIdx * 1.7) * 0.009;',
    '      vec2 dF = (uv - vec2(fCenters[fi].x, fCenters[fi].y + fy)) * vec2(aspect, 1.0);',
    '      float fSz = fSizes[fi];',
    '      if(abs(dF.x) < fSz * 0.75 && abs(dF.y) < fSz * 0.75){',
    '        float fa = uTime * fSpds[fi] + fIdx;',
    '        float fc = cos(fa), fs = sin(fa);',
    '        vec2 rF = mat2(fc, -fs, fs, fc) * dF;',
    '        vec4 sfTex = sampleAtlas(rF / fSz + 0.5, 3.0, 0.0);',
    '        finalCol = compositeSprite(finalCol, sfTex, winterVis * fAlphas[fi]);',
    '      }',
    '    }',
    '  }',

    // 8. 微妙电影胶片微颗粒（彻底消除深色渐变色带）
    '  float grain = (shHash(gl_FragCoord.xy + fract(uTime * 13.7)) - 0.5) * 0.018;',
    '  finalCol += grain;',

    '  o = vec4(clamp(finalCol, 0.0, 1.0), 1.0);',
    '}'
  ].join('\n');
}

var FRAGMENTS = {
  all: makeSeasonsFragment('all'),
  spring: makeSeasonsFragment('spring'),
  summer: makeSeasonsFragment('summer'),
  autumn: makeSeasonsFragment('autumn'),
  winter: makeSeasonsFragment('winter'),
  light: makeSeasonsFragment('light')
};

function buildSeasonScene(cw, ch, dpr, mode, kit) {
  var key = resolveSeasonKey(mode);
  var atlasCv = buildSpriteAtlasCanvas(kit);
  var branchCv = buildHeroBranchCanvas(kit, key === 'light');
  return {
    tex: {
      uAtlas: atlasCv,
      uBranch: branchCv
    }
  };
}

return createLiveScene(ctx, {
  id: 'seasons',
  premultiplyAlpha: true,
  idleMs: 50,
  staticScale: 1.0,
  canonicalSize: { w: 1920, h: 1080 },
  framing: { minAspect: 1.2, maxAspect: 2.15, focalX: 0.5, focalY: 0.5 },
  fragment: function (mode) {
    return FRAGMENTS[resolveSeasonKey(mode)] || FRAGMENTS.all;
  },
  build: buildSeasonScene
});
