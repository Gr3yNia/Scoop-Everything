/* ============================================================
   Scoop Everything — documentation homepage
   Generative artwork field.

   The artwork itself is drawn by the game's original renderer
   (assets/artwork.js, copied unchanged from Final-Version), so
   the four families and their animations are the real ones.
   This file only decides where each piece lives, how big it is,
   when it appears and how soft it reads on the light background.

   The canvas spans the whole document, header to footer. Each
   piece falls slowly downwards on its own clock, with a gentle
   sideways drift; scrolling only moves the reader's window and
   never drives the artwork.
   ============================================================ */

(function () {
  "use strict";

  var canvas = document.getElementById("art-field");
  var toggle = document.getElementById("motion-toggle");

  if (!canvas || !canvas.getContext) return;
  var ctx = canvas.getContext("2d");
  if (typeof window.renderArtwork !== "function") return; // page still reads fine

  var FAMILIES = window.ARTWORK_FAMILIES || [
    "silk-petal", "luminous-filament", "frosted-crystal", "prism-kaleidoscope"
  ];

  var TAU = Math.PI * 2;
  var reduceQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

  // Soft, translucent colours that stay readable on #F0F0F3.
  var PALETTE = [
    [110, 215, 245], // sky cyan
    [ 90, 220, 205], // turquoise
    [175, 230, 130], // lime
    [190, 175, 250], // lavender
    [255, 200, 120], // gold
    [255, 150, 185], // coral
    [150, 190, 250], // sky
    [225, 155, 250]  // orchid
  ];

  var W = 0, docH = 0, DPR = 1;
  var pieces = [];
  var target = 0;
  var idSeq = 0;

  // Virtual clock: advances only while the field runs, so pausing
  // freezes every fall in place and resuming continues smoothly.
  var V = 100000;
  var lastReal = 0;
  var rafId = 0;
  var running = false;
  var pausedByUser = false;
  var drawQueued = false;

  /* ---------- small helpers ---------- */

  function rand(a, b) { return a + Math.random() * (b - a); }
  function pick(list) { return list[(Math.random() * list.length) | 0]; }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function smooth(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }

  function tint(c, k) {
    return [
      Math.round(c[0] + (255 - c[0]) * k),
      Math.round(c[1] + (255 - c[1]) * k),
      Math.round(c[2] + (255 - c[2]) * k)
    ];
  }

  /* ---------- one artwork ---------- */

  function makeArt(family) {
    var lead = pick(PALETTE);
    var soft = rand(0.05, 0.3);
    return {
      artworkId: "doc-" + (++idSeq) + "-" + Math.random().toString(36).slice(2, 7),
      seed: (Math.random() * 4294967296) >>> 0,
      family: family,
      colors: [lead, tint(lead, soft + 0.1), tint(lead, soft + 0.25), pick(PALETTE)]
    };
  }

  // Right two-thirds most of the time; the left gets the occasional
  // piece so it stays readable for the text.
  function pickX(r) {
    if (Math.random() < 0.75) return rand(0.33 * W, W + r * 0.45);
    return rand(-r * 0.3, 0.5 * W);
  }

  // A piece appears somewhere on the page, drifts down for as long
  // as it lives, and is replaced by an independent new one.
  function spawn(birth) {
    var family = pick(FAMILIES);
    var unit = Math.min(W, window.innerHeight || 700) || 600;
    var frost = family === "frosted-crystal";

    // Three families stay prominent (≈80% of their size in the game);
    // Frosted Crystal is deliberately much smaller and quieter.
    var r = frost
      ? rand(0.042, 0.058) * unit
      : rand(0.115, 0.165) * unit;

    return {
      art: makeArt(family),
      r: r,
      x: pickX(r),
      y: rand(0, Math.max(1, docH - 40)),  // anywhere on the page
      vy: rand(5, 26),                 // px per second, every piece its own
      birth: birth,
      fadeIn: rand(4500, 9000),
      hold: rand(5000, 10000),         // 5-10 s fully visible, fades excluded
      fadeOut: rand(4000, 8000),
      amp: rand(8, 26),                // sideways drift
      period: rand(18000, 46000),
      phase: rand(0, TAU),
      maxOp: frost ? rand(0.42, 0.62) : rand(0.52, 0.78)
    };
  }

  // 0..1 over a piece's own life: slow fade in, a 5-10 s hold at
  // full opacity, then a slow fade out. Purely time-based — nothing
  // here depends on where the piece sits or how long the page has
  // been open, so a piece behaves identically after one minute or
  // after several hours.
  function opacityOf(p, now) {
    var age = now - p.birth;
    if (age < 0) return 0;                       // not born yet
    if (age < p.fadeIn) return smooth(age / p.fadeIn);
    age -= p.fadeIn;
    if (age < p.hold) return 1;
    age -= p.hold;
    if (age < p.fadeOut) return 1 - smooth(age / p.fadeOut);
    return 0;
  }

  /* ---------- drawing ---------- */

  function draw(now, isStatic) {
    if (!docH || !W) return;

    var vh = window.innerHeight;
    var sy = window.pageYOffset || document.documentElement.scrollTop || 0;

    var maxR = 0;
    for (var i = 0; i < pieces.length; i++) {
      if (pieces[i].r > maxR) maxR = pieces[i].r;
    }

    // Only the band the reader can actually see is cleared and
    // repainted, so the full-document canvas stays cheap.
    var bandTop = Math.max(0, sy - maxR - 40);
    var bandBot = Math.min(docH, sy + vh + maxR + 40);
    ctx.clearRect(0, bandTop, W, Math.max(0, bandBot - bandTop));

    for (i = 0; i < pieces.length; i++) {
      var p = pieces[i];
      var age = now - p.birth;
      var op = opacityOf(p, now);

      // A piece is only retired once it is past its fade-in AND
      // effectively invisible (its fade-out has run out, or it has
      // drifted off the bottom edge). The fade-in test is the
      // important half: without it every piece was killed on the
      // very frame it was born, and the field slowly drained empty.
      if ((age >= p.fadeIn && op <= 0.002) || p.y - p.r > docH) {
        // Each replacement gets its own independent delay, so
        // births and deaths never line up into groups.
        pieces[i] = spawn(now + rand(0, 5000));
        continue;
      }

      // Not visible in this band — skip the paint.
      if (p.y + p.r + 40 < bandTop || p.y - p.r - 40 > bandBot) continue;

      // Slow fall plus a gentle sideways sway, each on its own clock.
      var x = p.x + Math.sin((now / p.period) * TAU + p.phase) * p.amp;
      var y = p.y + Math.cos((now / (p.period * 1.4)) * TAU + p.phase) * p.amp * 0.6;

      window.renderArtwork(ctx, p.art, x, y, p.r, now, {
        opacity: p.maxOp * op,
        detail: 0.85,
        glow: 0.85
      });
    }
  }

  function frame(real) {
    rafId = requestAnimationFrame(frame);
    var dt = Math.min(64, real - lastReal);
    lastReal = real;

    var prev = V;
    V += dt;
    var step = (V - prev) / 1000;      // seconds advanced
    for (var i = 0; i < pieces.length; i++) {
      pieces[i].y += pieces[i].vy * step;
    }

    draw(V, false);
  }

  function start() {
    if (running || reduceQuery.matches || document.hidden || pausedByUser) return;
    running = true;
    lastReal = performance.now();
    rafId = requestAnimationFrame(frame);
    setState("running");
  }

  function stop() {
    running = false;
    cancelAnimationFrame(rafId);
  }

  function setState(state) {
    if (!toggle) return;
    toggle.setAttribute("data-state", state);
    var label = state === "running"
      ? "Pause artwork animation"
      : "Play artwork animation";
    toggle.setAttribute("aria-label", label);
    toggle.setAttribute("title", label);
  }

  // One repaint, used when the field is paused or static and the
  // reader scrolls to a part of the document not painted yet.
  function requestDraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(function () {
      drawQueued = false;
      draw(V, reduceQuery.matches);
    });
  }

  /* ---------- sizing ---------- */

  function buildField(mode) {
    pieces = [];
    for (var i = 0; i < target; i++) {
      var p = spawn(V);

      // Spread through the whole document, one loosely-placed piece
      // per stratum, so every section — the top included — already
      // has artwork when the page opens.
      p.y = Math.min(docH - 40, (i + rand(0.05, 0.95)) * (docH / target));

      // Each lifecycle starts at its own random point: reduced
      // motion holds its still composition, otherwise pieces are
      // part-way through their fade-in or hold, so nothing is ever
      // born, or fades out, as a group.
      p.birth = mode === "static"
        ? V - p.fadeIn
        : V - rand(0, p.fadeIn + p.hold);

      pieces.push(p);
    }
  }

  function resize() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = canvas.clientWidth || window.innerWidth;

    // Measure the document with the canvas collapsed, then span it
    // exactly: from the header to the footer.
    canvas.style.height = "0px";
    docH = Math.max(
      document.documentElement.scrollHeight || 0,
      document.body.scrollHeight || 0
    );
    canvas.style.height = docH + "px";

    // Keep the backing store reasonable on very tall pages.
    var eff = Math.min(DPR, Math.sqrt(20000000 / Math.max(1, W * docH)));
    eff = Math.max(0.75, eff);

    canvas.width = Math.round(W * eff);
    canvas.height = Math.round(docH * eff);
    ctx.setTransform(eff, 0, 0, eff, 0, 0);

    // Same density per screenful as before, over the whole document,
    // with a small buffer for pieces still in their fade-in or
    // waiting above the page.
    var vh = window.innerHeight || 700;
    var perVp = clamp(Math.round((W * vh) / 210000), 4, 9);
    target = clamp(Math.round((perVp * docH) / vh * 1.4), 4, 70);

    if (!pieces.length) {
      buildField(reduceQuery.matches ? "static" : "initial");
    } else {
      while (pieces.length > target) pieces.pop();
      while (pieces.length < target) pieces.push(spawn(V + rand(0, 5000)));

      for (var i = 0; i < pieces.length; i++) {
        var p = pieces[i];
        p.x = clamp(p.x, -p.r, W + p.r);
        if (p.y > docH - 40) p.y = rand(0, Math.max(1, docH - 40));
      }
    }

    if (reduceQuery.matches) {
      stop();
      draw(V, true); // static composition
    } else if (!running) {
      draw(V, false); // keep the painted band fresh while paused
    }
  }

  /* ---------- controls ---------- */

  if (toggle) {
    toggle.addEventListener("click", function () {
      if (running) {
        pausedByUser = true;
        stop();
        setState("paused");
        requestDraw();
      } else {
        pausedByUser = false;
        start();
      }
    });
  }

  document.addEventListener("visibilitychange", function () {
    if (document.hidden) stop();
    else if (!pausedByUser) start();
  });

  window.addEventListener("scroll", function () {
    if (!running) requestDraw();
  }, { passive: true });

  function applyMotionPreference() {
    if (reduceQuery.matches) {
      pausedByUser = false;
      stop();
      buildField("static");
      draw(V, true);
      setState("paused");
    } else {
      start();
    }
  }

  if (reduceQuery.addEventListener) {
    reduceQuery.addEventListener("change", applyMotionPreference);
  }

  var resizeTimer = 0;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 150);
  });
  window.addEventListener("load", resize);

  /* ---------- go ---------- */

  // The renderer's shared beat clock: one pulse for the whole field.
  if (typeof window.setArtBeatEpoch === "function") {
    window.setArtBeatEpoch(V, 72);
  }

  resize();
  applyMotionPreference();
})();
