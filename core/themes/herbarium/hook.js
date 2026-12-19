// 苔原书室 (Herbarium) runtime hook — compiled into THEME_HOOKS["herbarium"] = function(ctx) { ... }
// 低蓝光复古博物书房 WebGL2 场景（接入共享 3 阶段 GPU Worker 管线，静置零空转）：
//   - 启动一次性离屏烘焙：
//       1. uSurface (512x512 无缝材质高度图): R=装帧皮革粒面+亚麻织物, G=手工棉纸纤维+横帘纹, B=低频丝绒/纸浆云纹
//       2. uPlates  (1024x512 铜版植物图集): 左=鳞毛蕨 Dryopteris filix-mas + 标本胶带, 右=银杏 Ginkgo biloba + 1:1 标尺
//   - 四种意境变体：
//       lamp (深色默认 · 绿罩灯) / fireside (深色 · 壁炉琥珀) / morning (浅色默认 · 旧棉纸晨窗) / parchment (浅色 · 午后手账)

var createLiveScene =
  ctx && typeof ctx.createLiveScene === 'function'
    ? ctx.createLiveScene
    : typeof agLiveScene === 'function'
      ? agLiveScene
      : null;

if (typeof createLiveScene !== 'function') {
  throw new Error('[agyprism] live scene engine missing in herbarium theme hook ctx');
}

function resolveHerbariumMode(mode) {
  if (mode === 'lamp' || mode === 'fireside' || mode === 'morning' || mode === 'parchment') {
    return mode;
  }
  return mode === 'light' ? 'morning' : 'lamp';
}

// ============================================================================
// PART 1: 一次性离屏烘焙无缝材质高度图 (512x512 RGBA)
//   R = 装帧皮革细胞粒面 + 细亚麻经纬
//   G = 300g 手工棉纸长短纤维 + 古典莱尼横帘纹 (Laid Paper)
//   B = 低频慢变纸浆/丝绒云纹
// ============================================================================
function buildSurfaceHeightCanvas(kit) {
  var size = 512;
  var cv = kit.canvas(size, size);
  var g = cv.getContext('2d');
  var img = g.createImageData(size, size);
  var data = img.data;
  var rnd = kit.rng(4207);

  // 1. 生成无缝 2D 周期格点用于柔和皮革粒面（28x28 周期晶胞）
  var cellN = 28;
  var ptsX = new Float32Array(cellN * cellN);
  var ptsY = new Float32Array(cellN * cellN);
  for (var i = 0; i < cellN * cellN; i++) {
    ptsX[i] = rnd();
    ptsY[i] = rnd();
  }

  // 2. 生成无缝值噪声晶格（16x16 与 64x64）
  var g16 = new Float32Array(16 * 16);
  for (var k = 0; k < 256; k++) g16[k] = rnd();
  var g64 = new Float32Array(64 * 64);
  for (var m = 0; m < 4096; m++) g64[m] = rnd();

  function sampleTileNoise(grid, dim, u, v) {
    var x = u * dim;
    var y = v * dim;
    var ix = Math.floor(x);
    var iy = Math.floor(y);
    var fx = x - ix;
    var fy = y - iy;
    var sx = fx * fx * (3 - 2 * fx);
    var sy = fy * fy * (3 - 2 * fy);
    var x0 = ((ix % dim) + dim) % dim;
    var y0 = ((iy % dim) + dim) % dim;
    var x1 = (x0 + 1) % dim;
    var y1 = (y0 + 1) % dim;
    var a = grid[y0 * dim + x0];
    var b = grid[y0 * dim + x1];
    var c = grid[y1 * dim + x0];
    var d = grid[y1 * dim + x1];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  }

  for (var y = 0; y < size; y++) {
    var v = y / size;
    var cy = v * cellN;
    var iy = Math.floor(cy);
    var fy = cy - iy;
    var laidLine = (Math.sin(v * Math.PI * 2 * 48) * 0.5 + 0.5) * 0.14;

    for (var x = 0; x < size; x++) {
      var u = x / size;
      var cx = u * cellN;
      var ix = Math.floor(cx);
      var fx = cx - ix;

      // 周期 Voronoi 最近距离（皮革粒面）
      var md = 8.0;
      for (var oy = -1; oy <= 1; oy++) {
        var ny = (iy + oy + cellN) % cellN;
        for (var ox = -1; ox <= 1; ox++) {
          var nx = (ix + ox + cellN) % cellN;
          var idx = ny * cellN + nx;
          var dx = ox + ptsX[idx] - fx;
          var dy = oy + ptsY[idx] - fy;
          var d2 = dx * dx + dy * dy;
          if (d2 < md) md = d2;
        }
      }
      var cell = Math.min(1, Math.max(0, (Math.sqrt(md) - 0.16) / 0.52));
      var weave = (Math.sin(u * Math.PI * 2 * 76) * Math.sin(v * Math.PI * 2 * 76)) * 0.5 + 0.5;
      var fine = sampleTileNoise(g64, 64, u, v);
      var macro = sampleTileNoise(g16, 16, u, v);

      // R: 皮革 + 细亚麻高度
      var hLeather = cell * 0.56 + weave * 0.22 + fine * 0.22;

      // G: 手工棉纸纤维 + 横帘纹高度
      var fibA = sampleTileNoise(g64, 64, u * 1.0 + macro * 0.08, v * 0.25);
      var fibB = sampleTileNoise(g64, 64, u * 0.25, v * 1.0 - macro * 0.08);
      var hPaper = macro * 0.44 + (fibA * 0.5 + fibB * 0.5) * 0.42 + laidLine;

      var off = (y * size + x) * 4;
      data[off] = Math.round(Math.min(1, Math.max(0, hLeather)) * 255);
      data[off + 1] = Math.round(Math.min(1, Math.max(0, hPaper)) * 255);
      data[off + 2] = Math.round(Math.min(1, Math.max(0, macro * 0.72 + fine * 0.28)) * 255);
      data[off + 3] = 255;
    }
  }

  g.putImageData(img, 0, 0);
  return cv;
}

// ============================================================================
// PART 2: 一次性离屏烘焙铜版画植物标本图集 (1024x512, 2x1 格)
//   左半格 (u: 0.0..0.5): 鳞毛蕨 Dryopteris filix-mas + 标本压制胶带 + 图版标注
//   右半格 (u: 0.5..1.0): 银杏标本枝 Ginkgo biloba + 二分叉放射叶脉 + 1:1 标尺
//   使用纯白绘制 + 精细 alpha，着色器中可动态染成苔藓铜版墨或黄铜烫金并叠加高光
// ============================================================================
function buildBotanicalAtlasCanvas(kit) {
  var W = 1024;
  var H = 512;
  var cv = kit.canvas(W, H);
  var ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // --- 左半格：鳞毛蕨 (Dryopteris filix-mas) ---
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, 512, 512);
  ctx.clip();

  ctx.translate(182, 486);
  ctx.rotate(0.22);

  // 主叶轴（双线铜版立体茎干）
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.lineWidth = 1.65;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(10, -124, -18, -280, 8, -424);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.62)';
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  ctx.moveTo(2.4, -2);
  ctx.bezierCurveTo(12, -124, -16, -280, 9.2, -420);
  ctx.stroke();

  // 标本压制小胶带（博物手账特征）
  ctx.save();
  ctx.translate(4, -50);
  ctx.rotate(-0.18);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.56)';
  ctx.lineWidth = 0.85;
  ctx.fillRect(-32, -8, 64, 16);
  ctx.strokeRect(-32, -8, 64, 16);
  ctx.restore();

  // 16 对羽状复叶 + 铜版密排侧脉 + 孢子点刻阴影
  var pairs = 16;
  for (var i = 1; i <= pairs; i++) {
    var t = i / (pairs + 1.2);
    var cy = -68 - t * 344;
    var cx = Math.sin(t * Math.PI * 1.15) * -9 + 4;
    var leafLen = Math.sin(t * Math.PI * 0.90) * 104 + 16;
    var leafWid = leafLen * 0.21;

    for (var side = -1; side <= 1; side += 2) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(side * (0.72 - t * 0.26));

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.90)';
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(side * leafLen * 0.28, -leafWid, side * leafLen * 0.74, -leafWid * 0.82, side * leafLen, 0);
      ctx.bezierCurveTo(side * leafLen * 0.72, leafWid * 0.85, side * leafLen * 0.26, leafWid * 0.96, 0, 0);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.58)';
      ctx.lineWidth = 0.65;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(side * leafLen * 0.90, 0);
      var veins = Math.max(3, Math.round(leafLen / 15));
      for (var k = 1; k <= veins; k++) {
        var p = k / (veins + 1);
        var vx = side * leafLen * p;
        var span = Math.sin(p * Math.PI) * leafWid * 0.72;
        ctx.moveTo(vx, 0);
        ctx.lineTo(vx + side * leafLen * 0.09, -span);
        ctx.moveTo(vx, 0);
        ctx.lineTo(vx + side * leafLen * 0.09, span);
      }
      ctx.stroke();

      if (i % 2 === 0 && leafLen > 42) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.46)';
        for (var d = 1; d <= 3; d++) {
          ctx.beginPath();
          ctx.arc(side * leafLen * (0.22 + d * 0.16), -leafWid * 0.24, 1.05, 0, Math.PI * 2);
          ctx.arc(side * leafLen * (0.22 + d * 0.16), leafWid * 0.24, 1.05, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  ctx.fillStyle = 'rgba(255, 255, 255, 0.66)';
  ctx.font = 'italic 12px Georgia, serif';
  ctx.fillText('Tab. IV · Dryopteris filix-mas', -58, -14);
  ctx.restore();

  // --- 右半格：银杏扇叶标本枝 (Ginkgo biloba) ---
  ctx.save();
  ctx.beginPath();
  ctx.rect(512, 0, 512, 512);
  ctx.clip();
  ctx.translate(512, 0);

  ctx.translate(360, 38);
  ctx.rotate(0.30);

  // 细长木质枝条
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-34, 98, 18, 212, -24, 366);
  ctx.stroke();

  function drawGinkgoFan(lx, ly, rot, s) {
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(rot);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.90)';
    ctx.lineWidth = 1.08;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(s * 0.14, s * 0.35, 0, s * 0.65);
    ctx.stroke();

    ctx.translate(0, s * 0.65);

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-s * 0.72, s * 0.35, -s * 0.95, s * 0.98, -s * 0.55, s * 1.18);
    ctx.quadraticCurveTo(-s * 0.24, s * 1.28, -s * 0.06, s * 0.88);
    ctx.lineTo(0, s * 0.70);
    ctx.lineTo(s * 0.06, s * 0.88);
    ctx.quadraticCurveTo(s * 0.24, s * 1.28, s * 0.55, s * 1.18);
    ctx.bezierCurveTo(s * 0.95, s * 0.98, s * 0.72, s * 0.35, 0, 0);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.56)';
    ctx.lineWidth = 0.65;
    ctx.beginPath();
    for (var v = -9; v <= 9; v++) {
      if (v === 0) continue;
      var ang = (v / 9.5) * 0.86;
      var reach = s * (1.02 - Math.abs(v) * 0.025);
      var mx = Math.sin(ang) * reach * 0.55;
      var my = Math.cos(ang) * reach * 0.55;
      var ex = Math.sin(ang * 1.04) * reach;
      var ey = Math.cos(ang * 1.04) * reach;
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(mx, my, ex, ey);
    }
    ctx.stroke();
    ctx.restore();
  }

  drawGinkgoFan(-14, 74, 0.78, 78);
  drawGinkgoFan(-4, 158, -0.58, 86);
  drawGinkgoFan(-6, 246, 0.52, 70);
  drawGinkgoFan(-16, 318, -0.18, 56);

  // 1:1 博物比例尺与拉丁学名标注
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.54)';
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  ctx.moveTo(-154, 28);
  ctx.lineTo(-48, 28);
  for (var r = 0; r <= 10; r++) {
    var tx = -154 + r * 10.6;
    ctx.moveTo(tx, 28);
    ctx.lineTo(tx, 28 + (r % 5 === 0 ? 7.5 : 3.8));
  }
  ctx.stroke();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.66)';
  ctx.font = 'italic 12px Georgia, serif';
  ctx.fillText('Ginkgo biloba · 1:1', -154, 20);
  ctx.restore();

  return cv;
}

// ============================================================================
// PART 3: WebGL2 片元着色器生成器（4 种意境变体）
// ============================================================================
function makeHerbariumFragment(variantKey) {
  var isLight = variantKey === 'morning' || variantKey === 'parchment';
  var isWarm = variantKey === 'fireside' || variantKey === 'parchment';

  return [
    'uniform sampler2D uSurface;',
    'uniform sampler2D uPlates;',
    'const float LIGHT_MODE = ' + (isLight ? '1.0' : '0.0') + ';',
    'const float WARMTH = ' + (isWarm ? '1.0' : '0.0') + ';',

    'float hbHash(vec2 p){',
    '  p = fract(p * vec2(127.1, 311.7));',
    '  p += dot(p, p + 34.23);',
    '  return fract(p.x * p.y);',
    '}',

    'float hbNoise(vec2 p){',
    '  vec2 i = floor(p);',
    '  vec2 f = fract(p);',
    '  vec2 u = f * f * (3.0 - 2.0 * f);',
    '  return mix(',
    '    mix(hbHash(i), hbHash(i + vec2(1.0, 0.0)), u.x),',
    '    mix(hbHash(i + vec2(0.0, 1.0)), hbHash(i + vec2(1.0, 1.0)), u.x),',
    '    u.y',
    '  );',
    '}',

    'float hbFbm(vec2 p){',
    '  float v = 0.0;',
    '  float a = 0.5;',
    '  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);',
    '  for(int i = 0; i < 3; i++){',
    '    v += a * hbNoise(p);',
    '    p = rot * p * 2.03 + vec2(13.7, 29.3);',
    '    a *= 0.5;',
    '  }',
    '  return v;',
    '}',

    // 采样铜版植物标本图集 (halfIdx: 0=左鳞毛蕨, 1=右银杏)
    'float samplePlate(vec2 localUv, float halfIdx){',
    '  if(localUv.x < 0.01 || localUv.x > 0.99 || localUv.y < 0.01 || localUv.y > 0.99) return 0.0;',
    '  vec2 atlasUv = vec2(halfIdx * 0.5 + localUv.x * 0.5, localUv.y);',
    '  return texture(uPlates, atlasUv).a;',
    '}',

    // 极细博物装帧角标线
    'float cornerBracketMask(vec2 px, vec2 res){',
    '  float m = 22.0;',
    '  float len = 18.0;',
    '  float thick = 1.0;',
    '  float lx = px.x - m;',
    '  float rx = (res.x - m) - px.x;',
    '  float by = px.y - m;',
    '  float ty = (res.y - m) - px.y;',
    '  float cBL = max(step(abs(lx), thick) * step(0.0, by) * step(by, len), step(abs(by), thick) * step(0.0, lx) * step(lx, len));',
    '  float cBR = max(step(abs(rx), thick) * step(0.0, by) * step(by, len), step(abs(by), thick) * step(0.0, rx) * step(rx, len));',
    '  float cTL = max(step(abs(lx), thick) * step(0.0, ty) * step(ty, len), step(abs(ty), thick) * step(0.0, lx) * step(lx, len));',
    '  float cTR = max(step(abs(rx), thick) * step(0.0, ty) * step(ty, len), step(abs(ty), thick) * step(0.0, rx) * step(rx, len));',
    '  return max(max(cBL, cBR), max(cTL, cTR));',
    '}',

    'void main(){',
    '  vec2 uv = vUv;',
    '  float aspect = uRes.x / max(uRes.y, 1.0);',
    '  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);',
    '  vec2 px = gl_FragCoord.xy;',
    '  float t = uTime;',

    // 采样无缝材质高度图（仅 3 次纹理采样，零 Voronoi 循环）
    '  vec2 tileUv = fract(px / 512.0);',
    '  float stepTex = 1.35 / 512.0;',
    '  vec3 surfC = texture(uSurface, tileUv).rgb;',
    '  vec3 surfX = texture(uSurface, fract(tileUv + vec2(stepTex, 0.0))).rgb;',
    '  vec3 surfY = texture(uSurface, fract(tileUv + vec2(0.0, stepTex))).rgb;',

    '  vec3 col;',
    '  vec2 lightCenter;',
    '  float lightPool = 0.0;',

    '  if(LIGHT_MODE < 0.5){',
    // =====================================================================
    // A. 深色意境：英式墨绿书房（绿罩台灯 / 壁炉琥珀）
    // =====================================================================
    '    vec3 baseDark = mix(vec3(0.036, 0.056, 0.048), vec3(0.058, 0.040, 0.030), WARMTH);',
    '    vec3 baseVelvet = mix(vec3(0.064, 0.095, 0.080), vec3(0.102, 0.068, 0.048), WARMTH);',
    '    col = mix(baseDark, baseVelvet, surfC.b * 0.65);',

    // 台灯 / 炉火光心（默认偏中心略上，轻微响应光标）
    '    lightCenter = mix(vec2(0.56, 0.56), uMouse, 0.16 * uAct);',
    '    vec2 dLamp = (uv - lightCenter) * vec2(aspect * 0.80, 1.04);',
    '    float lampDistSq = dot(dLamp, dLamp);',
    '    float breath = 1.0 + (sin(t * 0.55) * 0.034 + cos(t * 1.08) * 0.018) * (1.0 + WARMTH * 0.45);',

    '    lightPool = exp(-lampDistSq * 2.05) * breath;',
    '    float lampCore = exp(-lampDistSq * 6.8) * breath;',
    '    float coneBeam = exp(-pow((uv.x - lightCenter.x) * aspect * 1.55, 2.0)) *',
    '                     smoothstep(0.05, 0.86, uv.y) * smoothstep(1.04, 0.42, uv.y) * 0.20;',

    // 皮革与亚麻法线微浮雕
    '    vec3 normL = normalize(vec3((surfC.r - surfX.r) * 2.8, (surfC.r - surfY.r) * 2.8, 1.0));',
    '    vec3 lightDirL = normalize(vec3((lightCenter - uv) * vec2(aspect, 1.0), 0.46));',
    '    float microSheen = (max(dot(normL, lightDirL), 0.0) - 0.84) * 0.16;',

    // 银行家绿罩台灯双层光学（外圈祖母绿玻璃微透 + 中心复古黄铜暖光）
    '    vec3 brassGlow = mix(vec3(0.82, 0.63, 0.31), vec3(0.92, 0.54, 0.22), WARMTH);',
    '    vec3 emeraldGlass = vec3(0.11, 0.30, 0.20);',

    '    col += emeraldGlass * (lightPool * 0.18 + coneBeam * 0.24) * (1.0 - WARMTH * 0.72);',
    '    col += brassGlow * (lightPool * (0.14 + WARMTH * 0.07) + lampCore * (0.11 + WARMTH * 0.06) + coneBeam * 0.14);',
    '    col += mix(vec3(0.18, 0.25, 0.20), brassGlow, 0.58) * microSheen * (0.34 + lightPool * 1.45);',

    // 柔和书房边缘暗角
    '    float darkVig = smoothstep(1.36, 0.18, length(p * vec2(0.84, 1.0)));',
    '    col *= mix(0.56, 1.05, darkVig);',
    '  } else {',
    // =====================================================================
    // B. 浅色意境：旧棉纸博物手账（晨窗棉纸 / 午后羊皮）
    // =====================================================================
    '    vec3 cottonBright = mix(vec3(0.966, 0.946, 0.900), vec3(0.960, 0.924, 0.854), WARMTH);',
    '    vec3 cottonAged   = mix(vec3(0.916, 0.884, 0.818), vec3(0.908, 0.854, 0.764), WARMTH);',
    '    col = mix(cottonAged, cottonBright, 0.42 + 0.48 * surfC.b);',

    // 300g 手工棉纸纤维与横帘纹法线微起伏
    '    lightCenter = mix(vec2(0.85, 0.86), uMouse, 0.12 * uAct);',
    '    vec3 normP = normalize(vec3((surfC.g - surfX.g) * 2.2, (surfC.g - surfY.g) * 2.2, 1.0));',
    '    vec3 lightDirP = normalize(vec3((lightCenter - uv) * vec2(aspect, 1.0), 0.54));',
    '    float paperBump = (dot(normP, lightDirP) - 0.86) * 0.14;',
    '    col += vec3(0.96, 0.91, 0.81) * paperBump;',

    // 边缘温润岁月感 (Deckle edge warmth)
    '    float edgeMask = smoothstep(0.40, 1.08, length(p * vec2(0.82, 0.98)));',
    '    col = mix(col, cottonAged * vec3(0.962, 0.940, 0.898), edgeMask * 0.58);',

    // 右上斜射暖窗光晕 + 柔化窗格斜梁 + 摇曳树叶斑驳光影 (Dappled Sunlight)
    '    vec2 dWin = (uv - lightCenter) * vec2(aspect * 0.68, 0.92);',
    '    lightPool = exp(-dot(dWin, dWin) * 1.42);',
    '    float diagCoord = uv.x * 0.72 + uv.y * 0.68;',
    '    float windowShaft = smoothstep(0.72, 1.18, diagCoord) * smoothstep(1.52, 0.98, diagCoord);',
    '    float mullion = 1.0 - 0.15 * exp(-pow((diagCoord - 1.02) * 26.0, 2.0));',
    '    float sway = sin(t * 0.42 + uv.x * 2.4) * 0.022;',
    '    float dapple = smoothstep(0.36, 0.74, hbFbm((uv * vec2(aspect, 1.0) + vec2(sway, -sway * 0.65)) * 4.2));',
    '    vec3 sunWarmth = mix(vec3(1.00, 0.96, 0.86), vec3(1.00, 0.90, 0.72), WARMTH);',
    '    col += (sunWarmth - col) * (lightPool * (0.26 + 0.18 * dapple) + windowShaft * 0.14 * dapple) * mullion;',
    '  }',

    // =====================================================================
    // C. 高精铜版画植物标本（左下鳞毛蕨 + 右上银杏）与动态烫金反光
    // =====================================================================
    '  float plateSway = sin(t * 0.45) * 0.0045;',
    '  vec2 par = (uMouse - 0.5) * uAct * 0.012;',

    // 左下角鳞毛蕨（占宽约 28%，高约 58%，带微幅摇曳与视差）
    '  vec2 fernUv = vec2((uv.x + 0.015 - par.x * 0.6 - plateSway * uv.y) / (0.30 / max(aspect * 0.56, 0.68)), (uv.y + 0.02 - par.y * 0.6) / 0.58);',
    '  float fernA = samplePlate(fernUv, 0.0);',

    // 右上角银杏标本枝（占宽约 28%，高约 54%）
    '  float gW = 0.29 / max(aspect * 0.56, 0.68);',
    '  vec2 ginkgoUv = vec2((uv.x - (1.0 - gW) - 0.01 + par.x * 0.6 + plateSway * (1.0 - uv.y)) / gW, (uv.y - 0.44 - par.y * 0.6) / 0.56);',
    '  float ginkgoA = samplePlate(ginkgoUv, 1.0);',

    '  float plateA = max(fernA, ginkgoA);',
    '  if(plateA > 0.004){',
    '    vec2 dPtr = (uv - uMouse) * vec2(aspect, 1.0);',
    '    float ptrGlint = exp(-dot(dPtr, dPtr) * 14.0) * uAct;',
    '    if(LIGHT_MODE < 0.5){',
    // 深色：复古黄铜烫金压纹 + 光标/台灯扫过时的真实镜面金属高光
    '      vec3 foilBase = mix(vec3(0.78, 0.63, 0.35), vec3(0.86, 0.56, 0.28), WARMTH);',
    '      vec3 foilSpec = vec3(1.00, 0.90, 0.64);',
    '      float shimmer = clamp(0.18 + lightPool * 0.22 + ptrGlint * 0.42, 0.0, 0.72);',
    '      vec3 foilCol = mix(foilBase, foilSpec, clamp(ptrGlint * 0.75 + lightPool * 0.25, 0.0, 1.0));',
    '      col = mix(col, foilCol, plateA * shimmer);',
    '    } else {',
    // 浅色：温润苔藓墨绿 / 羊皮褐墨铜版画蚀刻，窗光拂过处微带纸墨层次
    '      vec3 inkCol = mix(vec3(0.24, 0.36, 0.22), vec3(0.32, 0.28, 0.18), WARMTH);',
    '      float inkA = plateA * (0.34 + 0.08 * ptrGlint);',
    '      col = mix(col, inkCol, inkA);',
    '    }',
    '  }',

    // 极细博物台纸四角装帧线
    '  float cornerMask = cornerBracketMask(px, uRes);',
    '  if(cornerMask > 0.5){',
    '    vec3 brCol = LIGHT_MODE < 0.5 ? vec3(0.78, 0.63, 0.35) : vec3(0.36, 0.30, 0.22);',
    '    col = mix(col, brCol, LIGHT_MODE < 0.5 ? 0.12 : 0.14);',
    '  }',

    // =====================================================================
    // D. 光束内的暖金微尘（纯 Shader 轻量程序化粒子，仅在光池区域显现）
    // =====================================================================
    '  if(lightPool > 0.08 && uQuality > 0.2){',
    '    vec2 dCoord = vec2((uv.x + sin(t * 0.14) * 0.015) * 16.0 * aspect, (uv.y - t * 0.012) * 16.0);',
    '    vec2 dCell = floor(dCoord);',
    '    vec2 dFrac = fract(dCoord) - 0.5;',
    '    float dh = hbHash(dCell + 19.7);',
    '    if(dh > 0.78){',
    '      vec2 dOff = (vec2(hbHash(dCell + 3.1), hbHash(dCell + 9.4)) - 0.5) * 0.65;',
    '      dOff.x += sin(t * (0.6 + dh) + dh * 18.0) * 0.08;',
    '      float distM = length(dFrac - dOff);',
    '      float mRad = 0.032 + 0.042 * hbHash(dCell + 13.3);',
    '      float tw = 0.42 + 0.58 * sin(t * (0.9 + dh * 1.4) + dh * 31.4);',
    '      float moteA = smoothstep(mRad, 0.0, distM) * tw * lightPool * (LIGHT_MODE < 0.5 ? 0.44 : 0.28);',
    '      vec3 moteCol = LIGHT_MODE < 0.5 ? vec3(0.95, 0.82, 0.54) : vec3(0.84, 0.68, 0.38);',
    '      col = mix(col, moteCol, clamp(moteA, 0.0, 0.65));',
    '    }',
    '  }',

    // 极细防色带胶片微粒
    '  float dither = (hbHash(px + fract(t * 7.3)) - 0.5) * 0.010;',
    '  col += dither;',

    '  o = vec4(clamp(col, 0.0, 1.0), 1.0);',
    '}'
  ].join('\n');
}

var FRAGMENTS = {
  lamp: makeHerbariumFragment('lamp'),
  fireside: makeHerbariumFragment('fireside'),
  morning: makeHerbariumFragment('morning'),
  parchment: makeHerbariumFragment('parchment')
};

function buildHerbariumScene(cw, ch, dpr, mode, kit) {
  return {
    tex: {
      uSurface: buildSurfaceHeightCanvas(kit),
      uPlates: buildBotanicalAtlasCanvas(kit)
    }
  };
}

return createLiveScene(ctx, {
  id: 'herbarium',
  premultiplyAlpha: true,
  idleMs: 60,
  staticScale: 1.0,
  canonicalSize: { w: 1920, h: 1080 },
  framing: { minAspect: 1.2, maxAspect: 2.15, focalX: 0.5, focalY: 0.5 },
  fragment: function (mode) {
    return FRAGMENTS[resolveHerbariumMode(mode)] || FRAGMENTS.lamp;
  },
  build: buildHerbariumScene
});
