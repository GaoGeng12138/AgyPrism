  // Self-contained dedicated Worker entry serialized into a Blob URL (must not close over outer variables).
  // Executes the unified 3-stage GPU pipeline off the main thread:
  //   Stage 1: Theme scene shader (or static wallpaper) -> sceneFbo (aspect-clamped [minAspect..maxAspect], frozen during drag)
  //   Stage 2: 1/4-res separable 9-tap Gaussian blur -> blurFbo (0ms skipped when blur=0 or pure Home)
  //   Stage 3: Full-window compositor -> default framebuffer (exact cover UV + SDF rounded panes + adaptive Plan B sanctuary)
  function agSceneWorkerMain(prepassFactory) {
    var canvas = null;
    var gl = null;
    var vao = null;
    var vbo = null;
    var parallelExt = null;
    var staticFloatOk = false;

    // Stage 1 theme-internal static pass (optional staticFragment + liveFragment)
    var staticFbo = null;
    var staticTex = null;
    var staticW = 0;
    var staticH = 0;

    // Stage 1 scene target (cached in VRAM across drag / static idle / slider moves)
    var sceneFbo = null;
    var sceneTex = null;
    var sceneW = 0;
    var sceneH = 0;
    var sceneDpr = 1;
    var sceneReady = false;

    // Stage 2 1/4-res ping-pong blur FBOs
    var blurFboA = null;
    var blurTexA = null;
    var blurFboB = null;
    var blurTexB = null;
    var blurW = 0;
    var blurH = 0;
    var blurReady = false;

    // Shared programs & textures
    var programs = Object.create(null);
    var staticPrograms = Object.create(null);
    var blurProgram = null;
    var presentProgram = null;
    var shaders = Object.create(null);
    var textures = Object.create(null);
    var bakeCache = Object.create(null);
    var bakePrograms = Object.create(null);
    var uni = Object.create(null);
    var livePackHolder = { entry: null };
    var prepass = typeof prepassFactory === 'function' ? prepassFactory() : null;

    var VS = '';
    var PACK_VS = '';
    var HEAD = '';
    var PACK_FS = '';
    var BLUR_FS = '';
    var PRESENT_FS = '';

    var cfg = {
      premultiplyAlpha: false,
      staticIdle: false,
      staticScale: 1,
      idleMs: 66,
      activeMs: 24,
      pointerLiveMs: 900,
      timeOffset: 0,
      artTime: null,
      quality: 2,
      sceneMaxPx: 8000000,
      maxEdge: 5120,
      minAspect: 1.18,
      maxAspect: 2.2,
      focalX: 0.5,
      focalY: 0.5
    };

    var prefs = {
      dynamic: true,
      interactive: true,
      style: 'scenic',
      cleanChat: false,
      chrome: 0.8,
      chromeEnd: 0.75,
      chromeBlur: 12,
      chatCore: 0.9,
      chatEdge: 0.5,
      chatFeather: 0.8,
      ambientBlur: 6,
      edgeReveal: 1,
      sidePanel: 0.86,
      bgColor: [0.96, 0.95, 0.94],
      shellColor: [0.93, 0.92, 0.91]
    };

    var layout = {
      winW: 1280,
      winH: 800,
      cw: 1280,
      ch: 800,
      dpr: 1,
      view: 'home',
      mainRect: [0, 0, 1280, 800],
      mainRadius: 12,
      sideRect: [0, 0, 0, 0],
      sideRadius: 12,
      chatCol: [640, 384],
      hole0: [0, 0, 0, 0],
      hole0Rad: [0, 0, 0, 0],
      hole1: [0, 0, 0, 0],
      hole1Rad: [0, 0, 0, 0],
      isResizing: false
    };

    var mode = 'light';
    var isDark = false;
    var reducedMotion = false;
    var needsCanvasResize = false;
    var needsSceneResize = true;
    var needsStaticBake = false;
    var sceneDirty = true;
    var blurDirty = true;
    var presentDirty = true;
    var shown = false;
    var paused = false;
    var disposed = false;
    var running = false;
    var rafId = 0;
    var idleTimerId = 0;
    var lastDraw = 0;
    var lastTick = 0;
    var t0 = 0;
    var drawCount = 0;

    // Smoothly animated runtime state
    var act = 0;
    var ptr = { tx: 0.5, ty: 0.5, x: 0.5, y: 0.5, last: -1e9 };
    var chatMix = 0;
    var otherMix = 0;
    var poetryAlpha = 1;
    var viewInitialized = false;

    function clock() {
      return self.performance && typeof self.performance.now === 'function' ? self.performance.now() : Date.now();
    }

    function reqFrame(cb) {
      if (typeof self.requestAnimationFrame === 'function') return self.requestAnimationFrame(cb);
      return self.setTimeout(function () { cb(clock()); }, 16);
    }

    function cancelFrame(id) {
      if (typeof self.cancelAnimationFrame === 'function') self.cancelAnimationFrame(id);
      else self.clearTimeout(id);
    }

    function clampNum(v, lo, hi) {
      return v < lo ? lo : v > hi ? hi : v;
    }

    function closeBitmap(bm) {
      try { if (bm && typeof bm.close === 'function') bm.close(); } catch (e) {}
    }

    function closeTexDescs(map) {
      if (!map) return;
      for (var k in map) {
        var d = map[k];
        if (!d) continue;
        if (d.bitmap) closeBitmap(d.bitmap);
        if (Array.isArray(d.bitmaps)) {
          for (var i = 0; i < d.bitmaps.length; i++) closeBitmap(d.bitmaps[i]);
        }
      }
    }

    function supportsFbo(g) {
      return Boolean(
        g &&
        typeof g.createFramebuffer === 'function' &&
        typeof g.bindFramebuffer === 'function' &&
        typeof g.framebufferTexture2D === 'function' &&
        typeof g.deleteFramebuffer === 'function'
      );
    }

    function hasStaticPass(m, g) {
      var sh = shaders[m];
      return Boolean(staticFloatOk && sh && sh.staticFrag && supportsFbo(g));
    }

    function compile(g, type, src) {
      var s = g.createShader(type);
      g.shaderSource(s, src);
      g.compileShader(s);
      return s;
    }

    function linkProgram(g, vsSrc, fsSrc) {
      var p = g.createProgram();
      var vs = compile(g, g.VERTEX_SHADER, vsSrc);
      var fs = compile(g, g.FRAGMENT_SHADER, fsSrc);
      g.attachShader(p, vs);
      g.attachShader(p, fs);
      g.bindAttribLocation(p, 0, 'p');
      g.linkProgram(p);
      return { p: p, loc: Object.create(null), vs: vs, fs: fs };
    }

    function programReady(g, entry, ext) {
      if (!entry) return false;
      if (!entry.vs) return true;
      if (ext && !g.getProgramParameter(entry.p, ext.COMPLETION_STATUS_KHR)) return false;
      var ok = g.getProgramParameter(entry.p, g.LINK_STATUS);
      var log = '';
      if (!ok) {
        log = (g.getShaderParameter(entry.fs, g.COMPILE_STATUS) ? '' : 'shader: ' + g.getShaderInfoLog(entry.fs)) ||
          (g.getShaderParameter(entry.vs, g.COMPILE_STATUS) ? '' : 'shader: ' + g.getShaderInfoLog(entry.vs)) ||
          'link: ' + g.getProgramInfoLog(entry.p);
      }
      g.deleteShader(entry.vs);
      g.deleteShader(entry.fs);
      entry.vs = entry.fs = null;
      if (!ok) throw new Error('agyprism scene ' + log);
      return true;
    }

    function programFor(m) {
      if (programs[m]) return programs[m];
      var sh = shaders[m];
      var useStatic = hasStaticPass(m, gl);
      var src = useStatic && sh && sh.liveFrag ? sh.liveFrag : (sh ? sh.frag : '');
      programs[m] = linkProgram(gl, VS, HEAD + src);
      return programs[m];
    }

    function staticProgramFor(m) {
      if (staticPrograms[m]) return staticPrograms[m];
      var sh = shaders[m];
      staticPrograms[m] = linkProgram(gl, VS, HEAD + (sh ? sh.staticFrag : ''));
      return staticPrograms[m];
    }

    function ensureCompositorPrograms() {
      if (!blurProgram && BLUR_FS) blurProgram = linkProgram(gl, PACK_VS, BLUR_FS);
      if (!presentProgram && PRESENT_FS) presentProgram = linkProgram(gl, PACK_VS, PRESENT_FS);
      var blurOk = !blurProgram || programReady(gl, blurProgram, parallelExt);
      var presOk = !presentProgram || programReady(gl, presentProgram, parallelExt);
      return blurOk && presOk;
    }

    function uniformLoc(entry, name) {
      if (!(name in entry.loc)) entry.loc[name] = gl.getUniformLocation(entry.p, name);
      return entry.loc[name];
    }

    function deleteEntry(g, entry) {
      if (!g || !entry) return;
      try { g.deleteProgram(entry.p); } catch (e) {}
      try { if (entry.vs) g.deleteShader(entry.vs); } catch (e) {}
      try { if (entry.fs) g.deleteShader(entry.fs); } catch (e) {}
    }

    function freeTextures() {
      if (gl) {
        for (var k in textures) {
          try { gl.deleteTexture(textures[k]); } catch (e) {}
        }
      }
      textures = Object.create(null);
    }

    function freeBakeCache() {
      if (gl) {
        for (var k in bakeCache) {
          if (bakeCache[k] && bakeCache[k].tex) {
            try { gl.deleteTexture(bakeCache[k].tex); } catch (e) {}
          }
        }
        for (var pk in bakePrograms) deleteEntry(gl, bakePrograms[pk]);
      }
      bakeCache = Object.create(null);
      bakePrograms = Object.create(null);
    }

    function freeStaticFbo() {
      if (gl) {
        if (staticTex) { try { gl.deleteTexture(staticTex); } catch (e) {} }
        if (staticFbo) { try { gl.deleteFramebuffer(staticFbo); } catch (e) {} }
      }
      staticTex = null;
      staticFbo = null;
      staticW = 0;
      staticH = 0;
    }

    function freeSceneFbo() {
      if (gl) {
        if (sceneTex) { try { gl.deleteTexture(sceneTex); } catch (e) {} }
        if (sceneFbo) { try { gl.deleteFramebuffer(sceneFbo); } catch (e) {} }
      }
      sceneTex = null;
      sceneFbo = null;
      sceneW = 0;
      sceneH = 0;
      sceneReady = false;
    }

    function freeBlurFbos() {
      if (gl) {
        if (blurTexA) { try { gl.deleteTexture(blurTexA); } catch (e) {} }
        if (blurFboA) { try { gl.deleteFramebuffer(blurFboA); } catch (e) {} }
        if (blurTexB) { try { gl.deleteTexture(blurTexB); } catch (e) {} }
        if (blurFboB) { try { gl.deleteFramebuffer(blurFboB); } catch (e) {} }
      }
      blurTexA = null;
      blurFboA = null;
      blurTexB = null;
      blurFboB = null;
      blurW = 0;
      blurH = 0;
      blurReady = false;
    }

    function createRgbaTarget(w, h) {
      var tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      var fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      if (typeof gl.checkFramebufferStatus === 'function' && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        try { gl.deleteFramebuffer(fbo); } catch (e) {}
        try { gl.deleteTexture(tex); } catch (e) {}
        return null;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { fbo: fbo, tex: tex };
    }

    function computeTargetSceneDims() {
      var winAsp = layout.winW / Math.max(1, layout.winH);
      var minA = cfg.minAspect > 0 ? cfg.minAspect : 1.15;
      var maxA = cfg.maxAspect >= minA ? cfg.maxAspect : 2.25;
      var sceneAsp = clampNum(winAsp, minA, maxA);
      var sw, sh;
      if (winAsp >= sceneAsp) {
        sw = Math.max(1, layout.cw);
        sh = Math.max(1, Math.round(sw / sceneAsp));
      } else {
        sh = Math.max(1, layout.ch);
        sw = Math.max(1, Math.round(sh * sceneAsp));
      }
      var maxPx = cfg.sceneMaxPx > 0 ? cfg.sceneMaxPx : 8000000;
      var maxEdge = cfg.maxEdge > 0 ? cfg.maxEdge : 5120;
      var area = Math.max(1, sw * sh);
      var scale = 1;
      if (area > maxPx) scale = Math.min(scale, Math.sqrt(maxPx / area));
      if (Math.max(sw, sh) > maxEdge) scale = Math.min(scale, maxEdge / Math.max(sw, sh));
      sw = Math.max(64, Math.round(sw * scale));
      sh = Math.max(64, Math.round(sh * scale));
      // Derive matching logical DPR so pixel-sized shader features (stars, strokes, weave) keep uniform density.
      var refCssH = winAsp >= sceneAsp ? layout.winW / sceneAsp : layout.winH;
      var sdpr = clampNum(sh / Math.max(1, refCssH), 0.5, 3);
      return { w: sw, h: sh, dpr: sdpr };
    }

    function ensureSceneTarget() {
      var want = computeTargetSceneDims();
      if (sceneTex && sceneFbo && !needsSceneResize && sceneW === want.w && sceneH === want.h) {
        sceneDpr = want.dpr;
        return true;
      }
      if (sceneTex && sceneFbo && sceneW === want.w && sceneH === want.h) {
        sceneDpr = want.dpr;
        needsSceneResize = false;
        return true;
      }
      freeSceneFbo();
      var res = createRgbaTarget(want.w, want.h);
      if (!res) return false;
      sceneFbo = res.fbo;
      sceneTex = res.tex;
      sceneW = want.w;
      sceneH = want.h;
      sceneDpr = want.dpr;
      sceneReady = false;
      needsSceneResize = false;
      if (hasStaticPass(mode, gl)) needsStaticBake = true;
      sceneDirty = true;
      blurDirty = true;
      presentDirty = true;
      return true;
    }

    function ensureBlurTargets() {
      var bw = Math.max(64, Math.round(sceneW * 0.25));
      var bh = Math.max(64, Math.round(sceneH * 0.25));
      if (blurTexA && blurTexB && blurW === bw && blurH === bh) return true;
      freeBlurFbos();
      var a = createRgbaTarget(bw, bh);
      var b = a ? createRgbaTarget(bw, bh) : null;
      if (!a || !b) {
        if (a) {
          try { gl.deleteFramebuffer(a.fbo); gl.deleteTexture(a.tex); } catch (e) {}
        }
        return false;
      }
      blurFboA = a.fbo;
      blurTexA = a.tex;
      blurFboB = b.fbo;
      blurTexB = b.tex;
      blurW = bw;
      blurH = bh;
      blurReady = false;
      return true;
    }

    function uploadChannelBitmap(g, bm) {
      var t = g.createTexture();
      g.bindTexture(g.TEXTURE_2D, t);
      g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
      g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      g.texImage2D(g.TEXTURE_2D, 0, g.R8, g.RED, g.UNSIGNED_BYTE, bm);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
      return t;
    }

    function uploadPackedTo(g, quadVao, packHolder, desc) {
      function fallbackToBaseChannel() {
        for (var k = 1; k < desc.bitmaps.length; k++) closeBitmap(desc.bitmaps[k]);
        return uploadDescTo(g, quadVao, packHolder, { kind: 'bitmap', bitmap: desc.bitmaps[0], repeatX: desc.repeatX, repeatY: desc.repeatY });
      }
      if (!supportsFbo(g)) return fallbackToBaseChannel();
      if (!packHolder.entry) {
        var entry = linkProgram(g, PACK_VS, PACK_FS);
        var ok = g.getProgramParameter(entry.p, g.LINK_STATUS);
        g.deleteShader(entry.vs);
        g.deleteShader(entry.fs);
        entry.vs = entry.fs = null;
        if (!ok) {
          try { g.deleteProgram(entry.p); } catch (e) {}
          return fallbackToBaseChannel();
        }
        packHolder.entry = entry;
      }
      var pe = packHolder.entry;
      var w = Math.max(1, desc.w | 0);
      var h = Math.max(1, desc.h | 0);
      var outTex = g.createTexture();
      g.bindTexture(g.TEXTURE_2D, outTex);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, w, h, 0, g.RGBA, g.UNSIGNED_BYTE, null);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, desc.repeatX ? g.REPEAT : g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, desc.repeatY ? g.REPEAT : g.CLAMP_TO_EDGE);
      var fbo = g.createFramebuffer();
      g.bindFramebuffer(g.FRAMEBUFFER, fbo);
      g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, outTex, 0);
      if (typeof g.checkFramebufferStatus === 'function' && g.checkFramebufferStatus(g.FRAMEBUFFER) !== g.FRAMEBUFFER_COMPLETE) {
        g.bindFramebuffer(g.FRAMEBUFFER, null);
        try { g.deleteFramebuffer(fbo); } catch (e) {}
        try { g.deleteTexture(outTex); } catch (e) {}
        return fallbackToBaseChannel();
      }
      var temps = [];
      for (var i = 0; i < 4; i++) temps.push(uploadChannelBitmap(g, desc.bitmaps[i]));
      g.viewport(0, 0, w, h);
      g.useProgram(pe.p);
      g.bindVertexArray(quadVao);
      for (var j = 0; j < 4; j++) {
        g.activeTexture(g.TEXTURE0 + j);
        g.bindTexture(g.TEXTURE_2D, temps[j]);
        if (!(('u' + j) in pe.loc)) pe.loc['u' + j] = g.getUniformLocation(pe.p, 'u' + j);
        g.uniform1i(pe.loc['u' + j], j);
      }
      g.drawArrays(g.TRIANGLES, 0, 3);
      g.bindFramebuffer(g.FRAMEBUFFER, null);
      g.activeTexture(g.TEXTURE0);
      try { g.deleteFramebuffer(fbo); } catch (e) {}
      for (var m = 0; m < temps.length; m++) {
        try { g.deleteTexture(temps[m]); } catch (e) {}
      }
      for (var b = 0; b < desc.bitmaps.length; b++) closeBitmap(desc.bitmaps[b]);
      return outTex;
    }

    function uploadDescTo(g, quadVao, packHolder, desc) {
      if (desc.kind === 'pack') return uploadPackedTo(g, quadVao, packHolder, desc);
      var t = g.createTexture();
      g.bindTexture(g.TEXTURE_2D, t);
      if (desc.kind === 'r16f') {
        g.texImage2D(g.TEXTURE_2D, 0, g.R16F, desc.w, desc.h, 0, g.RED, g.FLOAT, desc.data);
      } else if (desc.kind === 'r8') {
        g.pixelStorei(g.UNPACK_ALIGNMENT, 1);
        g.texImage2D(g.TEXTURE_2D, 0, g.R8, desc.w, desc.h, 0, g.RED, g.UNSIGNED_BYTE, desc.data);
        g.pixelStorei(g.UNPACK_ALIGNMENT, 4);
      } else if (desc.kind === 'bitmap' && desc.bitmap) {
        g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
        g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, desc.bitmap);
        closeBitmap(desc.bitmap);
      }
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, desc.repeatX ? g.REPEAT : g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, desc.repeatY ? g.REPEAT : g.CLAMP_TO_EDGE);
      return t;
    }

    function applyTextures(texMap, nextUni) {
      if (texMap) {
        freeTextures();
        for (var k in texMap) {
          textures[k] = uploadDescTo(gl, vao, livePackHolder, texMap[k]);
        }
      }
      if (nextUni) uni = nextUni;
      if (hasStaticPass(mode, gl)) {
        needsStaticBake = true;
      } else {
        needsStaticBake = false;
        if (staticTex || staticFbo) freeStaticFbo();
      }
      sceneReady = false;
      sceneDirty = true;
      blurDirty = true;
      presentDirty = true;
    }

    // Declarative 1-shot GPU bakes (e.g., Eclipse Light uCloud tileable texture baked once inside the Worker).
    function ensureGpuBakes(m) {
      var sh = shaders[m];
      var list = sh && Array.isArray(sh.gpuBakes) ? sh.gpuBakes : null;
      if (!list || list.length === 0) return Object.create(null);
      var out = Object.create(null);
      for (var i = 0; i < list.length; i++) {
        var b = list[i];
        if (!b || !b.name || !b.frag) continue;
        var bw = Math.max(1, b.w | 0);
        var bh = Math.max(1, b.h | 0);
        var key = b.name + ':' + bw + 'x' + bh + ':' + b.frag.length;
        var hit = bakeCache[key];
        if (hit && hit.tex) {
          out[b.name] = hit.tex;
          continue;
        }
        var pe = bakePrograms[b.name];
        if (!pe || pe.src !== b.frag) {
          if (pe) deleteEntry(gl, pe);
          pe = linkProgram(gl, PACK_VS, b.frag);
          pe.src = b.frag;
          bakePrograms[b.name] = pe;
        }
        if (!programReady(gl, pe, parallelExt)) return false;
        var tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, bw, bh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, b.repeatX ? gl.REPEAT : gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, b.repeatY ? gl.REPEAT : gl.CLAMP_TO_EDGE);
        var fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        if (typeof gl.checkFramebufferStatus !== 'function' || gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
          gl.viewport(0, 0, bw, bh);
          gl.useProgram(pe.p);
          gl.bindVertexArray(vao);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        try { gl.deleteFramebuffer(fbo); } catch (e) {}
        bakeCache[key] = { tex: tex };
        out[b.name] = tex;
      }
      return out;
    }

    function bakeStaticLayer() {
      needsStaticBake = false;
      if (!gl || !hasStaticPass(mode, gl) || sceneW <= 0 || sceneH <= 0) {
        freeStaticFbo();
        return;
      }
      var scale = cfg.staticScale > 0 && cfg.staticScale <= 1 ? cfg.staticScale : 1;
      var sw = Math.max(1, Math.round(sceneW * scale));
      var sh = Math.max(1, Math.round(sceneH * scale));
      if (!staticTex || !staticFbo || staticW !== sw || staticH !== sh) {
        freeStaticFbo();
        staticTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, staticTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, sw, sh, 0, gl.RGBA, gl.HALF_FLOAT, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        staticFbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, staticFbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, staticTex, 0);
        if (typeof gl.checkFramebufferStatus === 'function' && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          staticFloatOk = false;
          freeStaticFbo();
          for (var m in programs) {
            deleteEntry(gl, programs[m]);
            delete programs[m];
          }
          return;
        }
        staticW = sw;
        staticH = sh;
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, staticFbo);
      }
      var entry = staticProgramFor(mode);
      gl.viewport(0, 0, sw, sh);
      gl.useProgram(entry.p);
      gl.bindVertexArray(vao);
      if (typeof gl.uniform4f === 'function') gl.uniform4f(uniformLoc(entry, 'uView'), 0, 0, 1, 1);
      gl.uniform2f(uniformLoc(entry, 'uRes'), sw, sh);
      gl.uniform1f(uniformLoc(entry, 'uTime'), typeof cfg.artTime === 'number' ? cfg.artTime : cfg.timeOffset);
      gl.uniform1f(uniformLoc(entry, 'uDpr'), sceneDpr * scale);
      gl.uniform2f(uniformLoc(entry, 'uMouse'), 0.5, 0.5);
      gl.uniform1f(uniformLoc(entry, 'uAct'), 0);
      gl.uniform1f(uniformLoc(entry, 'uDark'), isDark ? 1 : 0);
      gl.uniform1f(uniformLoc(entry, 'uQuality'), cfg.quality);
      for (var k in uni) gl.uniform1f(uniformLoc(entry, k), uni[k]);
      var unit = 0;
      for (var tk in textures) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, textures[tk]);
        gl.uniform1i(uniformLoc(entry, tk), unit);
        unit++;
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    function mapPointerToScene(px, py) {
      var winAsp = layout.winW / Math.max(1, layout.winH);
      var srcAsp = sceneW / Math.max(1, sceneH);
      var sx = 1;
      var sy = 1;
      if (winAsp > srcAsp) sy = srcAsp / winAsp;
      else sx = winAsp / srcAsp;
      var ox = clampNum(cfg.focalX * (1 - sx), 0, 1 - sx);
      var oy = clampNum(cfg.focalY * (1 - sy), 0, 1 - sy);
      return [ox + px * sx, oy + py * sy];
    }

    function renderStage1(now) {
      if (!ensureSceneTarget()) return false;
      var entry = programFor(mode);
      var bakeEntry = needsStaticBake && hasStaticPass(mode, gl) ? staticProgramFor(mode) : null;
      if (prepass && typeof prepass.warmup === 'function') {
        try { prepass.warmup(gl, mode, cfg.quality); } catch (e) {}
      }
      var bakedMap = ensureGpuBakes(mode);
      if (bakedMap === false) return false;
      var mainReady = programReady(gl, entry, parallelExt);
      if (bakeEntry && !programReady(gl, bakeEntry, parallelExt)) return false;
      if (!mainReady) return false;

      if (needsStaticBake) {
        bakeStaticLayer();
        entry = programFor(mode);
        if (!programReady(gl, entry, parallelExt)) return false;
      }

      var isDyn = Boolean(prefs.dynamic && !reducedMotion);
      var time = isDyn
        ? ((now - t0) / 1000 + cfg.timeOffset)
        : (typeof cfg.artTime === 'number' ? cfg.artTime : 24 + cfg.timeOffset);
      var useInt = Boolean(prefs.interactive && !reducedMotion);
      var mappedPtr = useInt ? mapPointerToScene(ptr.x, ptr.y) : [0.5, 0.5];
      var effAct = useInt ? act : 0;

      var extra = null;
      if (prepass && typeof prepass.run === 'function') {
        extra = prepass.run(gl, {
          mode: mode,
          w: sceneW,
          h: sceneH,
          dpr: sceneDpr,
          time: time,
          mouse: { x: mappedPtr[0], y: mappedPtr[1] },
          act: effAct,
          still: !isDyn,
          quality: cfg.quality,
          poetryAlpha: poetryAlpha
        });
        if (extra === false) return false;
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
      gl.viewport(0, 0, sceneW, sceneH);
      gl.useProgram(entry.p);
      gl.bindVertexArray(vao);
      if (typeof gl.uniform4f === 'function') gl.uniform4f(uniformLoc(entry, 'uView'), 0, 0, 1, 1);
      gl.uniform2f(uniformLoc(entry, 'uRes'), sceneW, sceneH);
      gl.uniform1f(uniformLoc(entry, 'uTime'), time);
      gl.uniform1f(uniformLoc(entry, 'uDpr'), sceneDpr);
      gl.uniform2f(uniformLoc(entry, 'uMouse'), mappedPtr[0], mappedPtr[1]);
      gl.uniform1f(uniformLoc(entry, 'uAct'), effAct);
      gl.uniform1f(uniformLoc(entry, 'uDark'), isDark ? 1 : 0);
      gl.uniform1f(uniformLoc(entry, 'uQuality'), cfg.quality);
      for (var k in uni) gl.uniform1f(uniformLoc(entry, k), uni[k]);
      var unit = 0;
      for (var tk in textures) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, textures[tk]);
        gl.uniform1i(uniformLoc(entry, tk), unit);
        unit++;
      }
      if (staticTex) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, staticTex);
        gl.uniform1i(uniformLoc(entry, 'uStatic'), unit);
        unit++;
      }
      if (bakedMap) {
        for (var bk in bakedMap) {
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, bakedMap[bk]);
          gl.uniform1i(uniformLoc(entry, bk), unit);
          unit++;
        }
      }
      if (extra) {
        for (var ek in extra) {
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, extra[ek]);
          gl.uniform1i(uniformLoc(entry, ek), unit);
          unit++;
        }
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      sceneReady = true;
      sceneDirty = false;
      blurReady = false;
      blurDirty = true;
      presentDirty = true;
      return true;
    }

    function needsBlurNow() {
      var styleOff = prefs.style === 'off';
      var hasChromeBlur = prefs.chromeBlur > 0.5;
      var hasPaneBlur = !styleOff && prefs.ambientBlur > 0.5 && (chatMix > 0.004 || otherMix > 0.004 || layout.sideRect[2] > 4);
      return hasChromeBlur || hasPaneBlur;
    }

    function effectiveBlurPx() {
      var styleOff = prefs.style === 'off';
      var panePx = styleOff ? 0 : prefs.ambientBlur;
      return Math.max(panePx, prefs.chromeBlur);
    }

    function renderStage2Blur() {
      if (!sceneReady || !sceneTex) return false;
      if (!needsBlurNow()) {
        blurDirty = false;
        return true;
      }
      if (!blurProgram || !ensureBlurTargets()) return false;
      var px = effectiveBlurPx();
      if (px <= 0.5) {
        blurDirty = false;
        return true;
      }
      var iters = px > 26 ? 3 : px > 14 ? 2 : 1;
      // Normalize blur step relative to 1/4-res blur buffer so visual radius matches CSS px at any DPR.
      var baseStep = clampNum((px * 0.28) * (blurW / Math.max(320, layout.winW)), 0.55, 3.8);
      gl.useProgram(blurProgram.p);
      gl.bindVertexArray(vao);
      var locSrc = uniformLoc(blurProgram, 'uSrc');
      var locStep = uniformLoc(blurProgram, 'uStep');

      var srcTex = sceneTex;
      for (var it = 0; it < iters; it++) {
        var rMul = it === 0 ? 1.0 : it === 1 ? 1.42 : 1.95;
        // Horizontal -> blurFboA
        gl.bindFramebuffer(gl.FRAMEBUFFER, blurFboA);
        gl.viewport(0, 0, blurW, blurH);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, srcTex);
        gl.uniform1i(locSrc, 0);
        gl.uniform2f(locStep, (baseStep * rMul) / blurW, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        // Vertical -> blurFboB
        gl.bindFramebuffer(gl.FRAMEBUFFER, blurFboB);
        gl.viewport(0, 0, blurW, blurH);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, blurTexA);
        gl.uniform1i(locSrc, 0);
        gl.uniform2f(locStep, 0, (baseStep * rMul) / blurH);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        srcTex = blurTexB;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      blurReady = true;
      blurDirty = false;
      return true;
    }

    function renderStage3Present() {
      if (!sceneReady || !sceneTex || !presentProgram) return false;
      var cw = layout.cw;
      var ch = layout.ch;
      if (canvas && (needsCanvasResize || canvas.width !== cw || canvas.height !== ch)) {
        if (canvas.width !== cw) canvas.width = cw;
        if (canvas.height !== ch) canvas.height = ch;
        needsCanvasResize = false;
      }
      var useBlur = blurReady && blurTexB && needsBlurNow();
      var styleOff = prefs.style === 'off' ? 1 : 0;
      var effBlur = Math.max(1, effectiveBlurPx());
      var chromeBlurMix = useBlur && prefs.chromeBlur > 0.5 ? clampNum(prefs.chromeBlur / effBlur, 0, 1) : 0;
      var paneBlurMix = useBlur && !styleOff && prefs.ambientBlur > 0.5 ? clampNum(prefs.ambientBlur / effBlur, 0, 1) : 0;

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, cw, ch);
      gl.useProgram(presentProgram.p);
      gl.bindVertexArray(vao);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sceneTex);
      gl.uniform1i(uniformLoc(presentProgram, 'uScene'), 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, useBlur ? blurTexB : sceneTex);
      gl.uniform1i(uniformLoc(presentProgram, 'uBlur'), 1);

      gl.uniform2f(uniformLoc(presentProgram, 'uWinSize'), layout.winW, layout.winH);
      gl.uniform1f(uniformLoc(presentProgram, 'uDpr'), layout.dpr);
      gl.uniform1f(uniformLoc(presentProgram, 'uSceneAspect'), sceneW / Math.max(1, sceneH));
      gl.uniform2f(uniformLoc(presentProgram, 'uFocal'), cfg.focalX, cfg.focalY);

      gl.uniform4f(uniformLoc(presentProgram, 'uMainRect'), layout.mainRect[0], layout.mainRect[1], layout.mainRect[2], layout.mainRect[3]);
      gl.uniform1f(uniformLoc(presentProgram, 'uMainRadius'), layout.mainRadius);
      gl.uniform4f(uniformLoc(presentProgram, 'uSideRect'), layout.sideRect[0], layout.sideRect[1], layout.sideRect[2], layout.sideRect[3]);
      gl.uniform1f(uniformLoc(presentProgram, 'uSideRadius'), layout.sideRadius);
      gl.uniform4f(uniformLoc(presentProgram, 'uChatCol'), layout.chatCol[0], layout.chatCol[1], prefs.chatFeather, prefs.edgeReveal);
      gl.uniform4f(uniformLoc(presentProgram, 'uViewMix'), chatMix, otherMix, styleOff, chromeBlurMix);
      gl.uniform4f(uniformLoc(presentProgram, 'uVeilAlpha'), prefs.chrome, prefs.chromeEnd, prefs.chatCore, prefs.chatEdge);
      gl.uniform1f(uniformLoc(presentProgram, 'uSideAlpha'), prefs.sidePanel);
      gl.uniform1f(uniformLoc(presentProgram, 'uPaneBlurMix'), paneBlurMix);
      gl.uniform3f(uniformLoc(presentProgram, 'uBgColor'), prefs.bgColor[0], prefs.bgColor[1], prefs.bgColor[2]);
      gl.uniform3f(uniformLoc(presentProgram, 'uShellColor'), prefs.shellColor[0], prefs.shellColor[1], prefs.shellColor[2]);
      gl.uniform4f(uniformLoc(presentProgram, 'uHole0'), layout.hole0[0], layout.hole0[1], layout.hole0[2], layout.hole0[3]);
      gl.uniform4f(uniformLoc(presentProgram, 'uHole0Rad'), layout.hole0Rad[0], layout.hole0Rad[1], layout.hole0Rad[2], layout.hole0Rad[3]);
      gl.uniform4f(uniformLoc(presentProgram, 'uHole1'), layout.hole1[0], layout.hole1[1], layout.hole1[2], layout.hole1[3]);
      gl.uniform4f(uniformLoc(presentProgram, 'uHole1Rad'), layout.hole1Rad[0], layout.hole1Rad[1], layout.hole1Rad[2], layout.hole1Rad[3]);

      gl.drawArrays(gl.TRIANGLES, 0, 3);
      presentDirty = false;
      drawCount++;
      if (!shown) {
        shown = true;
        self.postMessage({ type: 'firstFrame', mode: mode, draws: drawCount });
      }
      return true;
    }

    function draw(now, forceScene) {
      if (!gl || !shaders[mode]) return false;
      if (!ensureCompositorPrograms()) return false;
      // During active window drag, freeze Stage 1 & Stage 2 and re-project cached sceneTex/blurTex in ~0.15ms!
      if (layout.isResizing && sceneReady && sceneTex) {
        return renderStage3Present();
      }
      if (forceScene || sceneDirty || !sceneReady || needsSceneResize) {
        if (!renderStage1(now)) return false;
      }
      if (blurDirty || (needsBlurNow() && !blurReady)) {
        renderStage2Blur();
      }
      return renderStage3Present();
    }

    function stopLoop() {
      running = false;
      lastTick = 0;
      if (idleTimerId) { self.clearTimeout(idleTimerId); idleTimerId = 0; }
      if (rafId) { cancelFrame(rafId); rafId = 0; }
    }

    function scheduleIdle(ms) {
      if (!running || rafId || idleTimerId) return;
      idleTimerId = self.setTimeout(function () {
        idleTimerId = 0;
        if (!running || disposed || !gl || paused) return;
        schedule();
      }, ms);
    }

    function schedule() {
      if (!running || rafId || disposed) return;
      if (idleTimerId) { self.clearTimeout(idleTimerId); idleTimerId = 0; }
      rafId = reqFrame(frame);
    }

    function startLoop() {
      if (disposed || !gl) return;
      running = true;
      lastTick = 0;
      if (!t0) t0 = clock();
      schedule();
    }

    function stepSmooth(cur, target, rate, dt) {
      var next = cur + (target - cur) * (1 - Math.exp(-rate * dt));
      return Math.abs(target - next) < 0.0025 ? target : next;
    }

    function frame(ts) {
      rafId = 0;
      if (!running || disposed || !gl || paused) return;
      var now = typeof ts === 'number' && ts > 0 ? ts : clock();
      var dt = lastTick > 0 ? Math.min(0.1, Math.max(0.008, (now - lastTick) / 1000)) : 0.016;
      lastTick = now;

      var targetChat = layout.view === 'chat' ? 1 : 0;
      var targetOther = layout.view === 'other' ? 1 : 0;
      var targetPoetry = (layout.view !== 'home' && prefs.cleanChat) ? 0 : 1;

      if (!viewInitialized || reducedMotion) {
        chatMix = targetChat;
        otherMix = targetOther;
        poetryAlpha = targetPoetry;
        viewInitialized = true;
      } else {
        var prevChat = chatMix;
        var prevOther = otherMix;
        var prevPoetry = poetryAlpha;
        chatMix = stepSmooth(chatMix, targetChat, 11.5, dt);
        otherMix = stepSmooth(otherMix, targetOther, 11.5, dt);
        poetryAlpha = stepSmooth(poetryAlpha, targetPoetry, 10.0, dt);
        if (chatMix !== prevChat || otherMix !== prevOther) presentDirty = true;
        if (poetryAlpha !== prevPoetry) { sceneDirty = true; presentDirty = true; }
      }

      var transActive =
        Math.abs(chatMix - targetChat) > 0.002 ||
        Math.abs(otherMix - targetOther) > 0.002 ||
        Math.abs(poetryAlpha - targetPoetry) > 0.002;

      var useInt = Boolean(prefs.interactive && !reducedMotion);
      var livePtr = false;
      var ptrSettled = true;
      if (useInt) {
        if (!layout.isResizing) {
          livePtr = now - ptr.last < cfg.pointerLiveMs;
          var rate = livePtr ? 6.5 : 4.2;
          act += ((livePtr ? 1 : 0) - act) * (1 - Math.exp(-rate * dt));
          if (!livePtr && act < 0.004) act = 0;
          var pAlpha = 1 - Math.exp(-7.5 * dt);
          ptr.x += (ptr.tx - ptr.x) * pAlpha;
          ptr.y += (ptr.ty - ptr.y) * pAlpha;
          ptrSettled = Math.abs(ptr.tx - ptr.x) < 0.0015 && Math.abs(ptr.ty - ptr.y) < 0.0015;
          if (ptrSettled) { ptr.x = ptr.tx; ptr.y = ptr.ty; }
        }
      } else {
        if (act !== 0 || ptr.x !== 0.5 || ptr.y !== 0.5) {
          act = 0;
          ptr.x = ptr.tx = 0.5;
          ptr.y = ptr.ty = 0.5;
          sceneDirty = true;
        }
      }

      var ptrActive = !layout.isResizing && useInt && (livePtr || act > 0 || !ptrSettled);
      var isDyn = Boolean(prefs.dynamic && !reducedMotion);
      var activeAnim = transActive || ptrActive;
      var budget = activeAnim ? cfg.activeMs : cfg.idleMs;
      var wantSceneTick = isDyn && !cfg.staticIdle && !layout.isResizing;
      var mustDraw = layout.isResizing
        ? (!shown || presentDirty || needsCanvasResize || !sceneReady)
        : (!shown || sceneDirty || blurDirty || presentDirty || needsCanvasResize || (wantSceneTick && now - lastDraw >= budget - 2) || (ptrActive && now - lastDraw >= budget - 2));

      var pending = false;
      try {
        if (mustDraw) {
          var forceStage1 = !layout.isResizing && (sceneDirty || ptrActive || wantSceneTick);
          lastDraw = now;
          pending = !draw(now, forceStage1);
        }
      } catch (e) {
        stopLoop();
        self.postMessage({ type: 'error', reason: e && e.message ? String(e.message) : String(e), fatal: true });
        return;
      }

      if (pending) {
        schedule();
        return;
      }
      if (paused) {
        running = false;
        return;
      }
      if (layout.isResizing) {
        if (transActive || presentDirty || needsCanvasResize) schedule();
        else running = false;
        return;
      }
      if (activeAnim || sceneDirty || blurDirty || presentDirty) {
        if (transActive) schedule();
        else scheduleIdle(Math.max(12, cfg.activeMs - 12));
        return;
      }
      if (!wantSceneTick) {
        // Static / staticIdle / reducedMotion / dynamic=off: stop loop completely (0% GPU at rest!).
        running = false;
        return;
      }
      scheduleIdle(cfg.idleMs);
    }

    function loseContext(g) {
      try {
        var ext = g && typeof g.getExtension === 'function' ? g.getExtension('WEBGL_lose_context') : null;
        if (ext) ext.loseContext();
      } catch (e) {}
    }

    function dispose() {
      disposed = true;
      stopLoop();
      if (gl) {
        if (prepass && typeof prepass.release === 'function') {
          try { prepass.release(gl); } catch (e) {}
        }
        freeTextures();
        freeBakeCache();
        freeStaticFbo();
        freeSceneFbo();
        freeBlurFbos();
        for (var m in programs) { deleteEntry(gl, programs[m]); delete programs[m]; }
        for (var sm in staticPrograms) { deleteEntry(gl, staticPrograms[sm]); delete staticPrograms[sm]; }
        if (blurProgram) { deleteEntry(gl, blurProgram); blurProgram = null; }
        if (presentProgram) { deleteEntry(gl, presentProgram); presentProgram = null; }
        if (livePackHolder.entry) { deleteEntry(gl, livePackHolder.entry); livePackHolder.entry = null; }
        try { if (vbo) gl.deleteBuffer(vbo); } catch (e) {}
        try { if (vao) gl.deleteVertexArray(vao); } catch (e) {}
        loseContext(gl);
      }
      gl = null;
      canvas = null;
      vao = null;
      vbo = null;
      try { self.postMessage({ type: 'disposed' }); } catch (e) {}
      try { self.close(); } catch (e) {}
    }

    function applyLayoutMsg(l) {
      if (!l) return;
      var prevCw = layout.cw;
      var prevCh = layout.ch;
      var prevResizing = layout.isResizing;
      if (typeof l.winW === 'number' && l.winW > 0) layout.winW = l.winW;
      if (typeof l.winH === 'number' && l.winH > 0) layout.winH = l.winH;
      if (typeof l.cw === 'number' && l.cw > 0) layout.cw = Math.max(1, l.cw | 0);
      if (typeof l.ch === 'number' && l.ch > 0) layout.ch = Math.max(1, l.ch | 0);
      if (typeof l.dpr === 'number' && l.dpr > 0) layout.dpr = l.dpr;
      if (typeof l.view === 'string') layout.view = l.view;
      if (Array.isArray(l.mainRect) && l.mainRect.length === 4) layout.mainRect = l.mainRect;
      if (typeof l.mainRadius === 'number') layout.mainRadius = l.mainRadius;
      if (Array.isArray(l.sideRect) && l.sideRect.length === 4) layout.sideRect = l.sideRect;
      if (typeof l.sideRadius === 'number') layout.sideRadius = l.sideRadius;
      if (Array.isArray(l.chatCol) && l.chatCol.length === 2) layout.chatCol = l.chatCol;
      if (Array.isArray(l.hole0) && l.hole0.length === 4) layout.hole0 = l.hole0;
      if (Array.isArray(l.hole0Rad) && l.hole0Rad.length === 4) layout.hole0Rad = l.hole0Rad;
      if (Array.isArray(l.hole1) && l.hole1.length === 4) layout.hole1 = l.hole1;
      if (Array.isArray(l.hole1Rad) && l.hole1Rad.length === 4) layout.hole1Rad = l.hole1Rad;
      layout.isResizing = Boolean(l.isResizing);

      if (layout.cw !== prevCw || layout.ch !== prevCh) {
        needsCanvasResize = true;
      }
      // Only trigger sceneFbo reallocation when NOT actively dragging (or on settle after drag finishes).
      if (!layout.isResizing) {
        var want = computeTargetSceneDims();
        if (!sceneReady || Math.abs(want.w - sceneW) / Math.max(1, sceneW) > 0.04 || Math.abs(want.h - sceneH) / Math.max(1, sceneH) > 0.04 || prevResizing) {
          if (want.w !== sceneW || want.h !== sceneH) {
            needsSceneResize = true;
            sceneDirty = true;
          }
        }
        if (prevResizing) lastDraw = 0;
      }
      presentDirty = true;
    }

    function applyPrefsMsg(p) {
      if (!p || typeof p !== 'object') return;
      var prevDyn = prefs.dynamic;
      var prevInt = prefs.interactive;
      var prevBlur = prefs.ambientBlur;
      var prevChromeBlur = prefs.chromeBlur;
      var prevClean = prefs.cleanChat;
      var prevStyle = prefs.style;
      if (typeof p.dynamic === 'boolean') prefs.dynamic = p.dynamic;
      if (typeof p.interactive === 'boolean') prefs.interactive = p.interactive;
      if (typeof p.style === 'string') prefs.style = p.style;
      if (typeof p.cleanChat === 'boolean') prefs.cleanChat = p.cleanChat;
      if (typeof p.chrome === 'number') prefs.chrome = p.chrome;
      if (typeof p.chromeEnd === 'number') prefs.chromeEnd = p.chromeEnd;
      if (typeof p.chromeBlur === 'number') prefs.chromeBlur = p.chromeBlur;
      if (typeof p.chatCore === 'number') prefs.chatCore = p.chatCore;
      if (typeof p.chatEdge === 'number') prefs.chatEdge = p.chatEdge;
      if (typeof p.chatFeather === 'number') prefs.chatFeather = p.chatFeather;
      if (typeof p.ambientBlur === 'number') prefs.ambientBlur = p.ambientBlur;
      if (typeof p.edgeReveal === 'number') prefs.edgeReveal = p.edgeReveal;
      if (typeof p.sidePanel === 'number') prefs.sidePanel = p.sidePanel;
      if (Array.isArray(p.bgColor) && p.bgColor.length === 3) prefs.bgColor = p.bgColor;
      if (Array.isArray(p.shellColor) && p.shellColor.length === 3) prefs.shellColor = p.shellColor;
      if (typeof p.reducedMotion === 'boolean') reducedMotion = p.reducedMotion;
      if (typeof p.quality === 'number' && p.quality !== cfg.quality) {
        cfg.quality = p.quality;
        sceneDirty = true;
        if (hasStaticPass(mode, gl)) needsStaticBake = true;
      }
      if (typeof p.sceneMaxPx === 'number' && p.sceneMaxPx !== cfg.sceneMaxPx) {
        cfg.sceneMaxPx = p.sceneMaxPx;
        needsSceneResize = true;
        sceneDirty = true;
      }
      if (typeof p.idleMs === 'number' && p.idleMs > 0) cfg.idleMs = p.idleMs;
      if (typeof p.activeMs === 'number' && p.activeMs > 0) cfg.activeMs = p.activeMs;
      if (typeof p.staticScale === 'number' && p.staticScale > 0 && p.staticScale <= 1) cfg.staticScale = p.staticScale;

      if (prefs.dynamic !== prevDyn || prefs.interactive !== prevInt || prefs.cleanChat !== prevClean) {
        sceneDirty = true;
      }
      if (prefs.ambientBlur !== prevBlur || prefs.chromeBlur !== prevChromeBlur || prefs.style !== prevStyle) {
        blurDirty = true;
      }
      presentDirty = true;
    }

    self.onmessage = function (ev) {
      var msg = ev && ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'dispose') {
        dispose();
        return;
      }
      if (disposed) {
        closeTexDescs(msg.textures);
        if (msg.data && msg.data.bitmap) closeBitmap(msg.data.bitmap);
        return;
      }
      if (msg.type === 'init') {
        VS = msg.vs || '';
        PACK_VS = msg.packVs || VS;
        HEAD = msg.head || '';
        PACK_FS = msg.packFs || '';
        BLUR_FS = msg.blurFs || '';
        PRESENT_FS = msg.presentFs || '';
        cfg.premultiplyAlpha = Boolean(msg.premultiplyAlpha);
        cfg.staticIdle = Boolean(msg.staticIdle);
        cfg.staticScale = typeof msg.staticScale === 'number' && msg.staticScale > 0 && msg.staticScale <= 1 ? msg.staticScale : 1;
        cfg.idleMs = typeof msg.idleMs === 'number' && msg.idleMs > 0 ? msg.idleMs : 100;
        cfg.activeMs = typeof msg.activeMs === 'number' && msg.activeMs > 0 ? msg.activeMs : 24;
        cfg.pointerLiveMs = typeof msg.pointerLiveMs === 'number' && msg.pointerLiveMs > 0 ? msg.pointerLiveMs : 900;
        cfg.timeOffset = typeof msg.timeOffset === 'number' ? msg.timeOffset : 0;
        cfg.artTime = typeof msg.artTime === 'number' ? msg.artTime : null;
        cfg.quality = typeof msg.quality === 'number' ? msg.quality : 2;
        if (typeof msg.sceneMaxPx === 'number' && msg.sceneMaxPx > 0) cfg.sceneMaxPx = msg.sceneMaxPx;
        if (msg.framing) {
          if (typeof msg.framing.minAspect === 'number') cfg.minAspect = msg.framing.minAspect;
          if (typeof msg.framing.maxAspect === 'number') cfg.maxAspect = msg.framing.maxAspect;
          if (typeof msg.framing.focalX === 'number') cfg.focalX = msg.framing.focalX;
          if (typeof msg.framing.focalY === 'number') cfg.focalY = msg.framing.focalY;
        }
        canvas = msg.canvas;
        mode = typeof msg.mode === 'string' && msg.mode.trim() ? msg.mode.trim() : 'light';
        isDark = typeof msg.isDark === 'boolean' ? msg.isDark : mode === 'dark';
        reducedMotion = Boolean(msg.reducedMotion);
        paused = Boolean(msg.paused);
        shaders[mode] = msg.shaders || {};
        applyLayoutMsg(msg.layout);
        applyPrefsMsg(msg.prefs);
        viewInitialized = false;
        try {
          gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
        } catch (e) { gl = null; }
        if (!gl) {
          closeTexDescs(msg.textures);
          self.postMessage({ type: 'error', reason: 'webgl2-unavailable', fatal: true });
          return;
        }
        if (typeof canvas.addEventListener === 'function') {
          canvas.addEventListener('webglcontextlost', function (e) {
            try { e.preventDefault(); } catch (err) {}
            stopLoop();
            self.postMessage({ type: 'contextLost' });
          }, false);
        }
        vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        vbo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        try { parallelExt = gl.getExtension('KHR_parallel_shader_compile'); } catch (e) { parallelExt = null; }
        staticFloatOk = false;
        if (gl.RGBA16F && gl.HALF_FLOAT && supportsFbo(gl)) {
          try { staticFloatOk = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')); } catch (e) { staticFloatOk = false; }
        }
        needsCanvasResize = true;
        needsSceneResize = true;
        applyTextures(msg.textures, msg.uni || {});
        self.postMessage({ type: 'ready' });
        if (!paused) startLoop();
        return;
      }
      if (!gl) {
        closeTexDescs(msg.textures);
        if (msg.data && msg.data.bitmap) closeBitmap(msg.data.bitmap);
        return;
      }
      if (msg.type === 'pointer') {
        if (!prefs.interactive || reducedMotion || layout.isResizing) return;
        ptr.tx = msg.tx;
        ptr.ty = msg.ty;
        ptr.last = clock();
        if (!paused) {
          if (!running) startLoop();
          else if (idleTimerId) schedule();
        }
      } else if (msg.type === 'layout') {
        applyLayoutMsg(msg.layout);
        if (!paused) {
          if (!running) startLoop();
          else if (idleTimerId) schedule();
        }
      } else if (msg.type === 'prefs') {
        applyPrefsMsg(msg.prefs);
        if (!paused) {
          lastDraw = 0;
          if (!running) startLoop();
          else if (idleTimerId) schedule();
        }
      } else if (msg.type === 'aux') {
        if (prepass && typeof prepass.onAux === 'function') {
          try { prepass.onAux(gl, msg.data); } catch (e) {}
        }
        if (msg.data && msg.data.bitmap) closeBitmap(msg.data.bitmap);
        sceneDirty = true;
        presentDirty = true;
        if (!paused) {
          if (!running) startLoop();
          else if (idleTimerId) schedule();
        }
      } else if (msg.type === 'pause') {
        paused = true;
        stopLoop();
      } else if (msg.type === 'resume') {
        paused = false;
        if (typeof msg.reducedMotion === 'boolean') reducedMotion = msg.reducedMotion;
        if (msg.resetShown) shown = false;
        if (msg.forceDraw) {
          presentDirty = true;
          lastDraw = 0;
        }
        if (!running || msg.forceDraw || !shown || sceneDirty || blurDirty || presentDirty) startLoop();
      } else if (msg.type === 'mode') {
        mode = typeof msg.mode === 'string' && msg.mode.trim() ? msg.mode.trim() : 'light';
        isDark = typeof msg.isDark === 'boolean' ? msg.isDark : mode === 'dark';
        applyLayoutMsg(msg.layout);
        applyPrefsMsg(msg.prefs);
        if (msg.shaders) {
          var prevSh = shaders[mode];
          var shChanged = !prevSh || prevSh.frag !== msg.shaders.frag || prevSh.liveFrag !== msg.shaders.liveFrag || prevSh.staticFrag !== msg.shaders.staticFrag;
          shaders[mode] = msg.shaders;
          if (shChanged) {
            if (programs[mode]) { deleteEntry(gl, programs[mode]); delete programs[mode]; }
            if (staticPrograms[mode]) { deleteEntry(gl, staticPrograms[mode]); delete staticPrograms[mode]; }
          }
        }
        shown = false;
        needsSceneResize = true;
        applyTextures(msg.textures || null, msg.uni || {});
        lastDraw = 0;
        if (!paused || msg.forceFirstFrame) {
          paused = false;
          startLoop();
        }
      }
    };
  }

  function agBuildWorkerSource(prepassFn) {
    var factorySrc = typeof prepassFn === 'function' ? prepassFn.toString() : 'null';
    return '(' + agSceneWorkerMain.toString() + ')(' + factorySrc + ');';
  }
