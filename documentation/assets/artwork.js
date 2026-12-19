/*
 * SHARED ARTWORK RENDERER — Scoop Everything (Final Version)
 * Stage 5.1 — four approved kaleidoscope families + motion behaviours
 *
 * One implementation of the artwork families, used by:
 *   - the shared display, for Round 1 and Round 2
 *   - the CREATE phone, for the live canvas and its gallery
 *   - the DISRUPT phone, for its capture gallery
 *
 * The four drawing routines are the ones from the approved p5.js study
 * (scoop_kaleidoscope_four_families/sketch.js), ported verbatim into
 * plain Canvas2D: they share no code with the prototype's interface,
 * cards or labels, only its geometry.
 *
 *   1. SILK PETAL          short connected translucent petals, big
 *                           layered centre
 *   2. LUMINOUS FILAMENT   soft mirrored colour fragments, luminous
 *                           gradients, no outlines
 *   3. FROSTED CRYSTAL      delicate snowflake filigree
 *   4. PRISM KALEIDOSCOPE  geometric triangles / diamonds / polygons,
 *                           filled only, never stroked
 *
 * Every artwork is a pure function of (family, seed, colors), so the
 * same piece reconstructs identically everywhere — which is what keeps
 * the gallery thumbnails true-form. Animation only ever applies
 * transforms and additive overlays on top of that frozen geometry; it
 * never regenerates it.
 *
 * PERFORMANCE: each artwork's shapes are drawn once into offscreen
 * layers and cached. A frame is then a handful of drawImage calls
 * instead of several hundred gradient fills.
 *
 * TIMING: all timing uses Date.now(), the same clock as the shared
 * beat epoch, so the breathing you see and the heartbeat you hear stay
 * in step.
 */

(function (global) {
  "use strict";

  var TAU = Math.PI * 2;

  // ============================================================
  // HELPERS
  // ============================================================

  // Deterministic PRNG: the same seed always yields the same artwork.
  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;

      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function rgba(c, a) {
    return (
      "rgba(" +
      Math.round(c[0]) + "," +
      Math.round(c[1]) + "," +
      Math.round(c[2]) + "," +
      a + ")"
    );
  }

  // Scalar blend — the prototype's own `mix`, kept scalar because the
  // filament geometry mixes radii, not colours.
  function mix(a, b, t) {
    return a + (b - a) * t;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  // Prototype constants written as hex, converted once.
  var SOFT_WHITE = [255, 248, 244];  // '#fff8f4'
  var CORE_WHITE = [255, 249, 246];  // '#fff9f6'
  var NEUTRAL = [200, 200, 200];

  function polar(r, a) {
    return [r * Math.cos(a), r * Math.sin(a)];
  }

  // Stable per-artwork seed derived from its id. Used when an artwork
  // carries no explicit seed, so an older or late-arriving piece still
  // reconstructs identically on every screen.
  function seedFromId(id) {
    var text = String(id || "");
    var seed = 0;

    for (var i = 0; i < text.length; i++) {
      seed = (Math.imul(seed, 31) + text.charCodeAt(i)) | 0;
    }

    return (seed >>> 0) || 1;
  }

  // ============================================================
  // SHARED BEAT CLOCK
  // ============================================================

  var beatEpoch = 0;
  var beatBpm = 72;

  // The display broadcasts these; phones adopt them on game-start and
  // game-state so every device breathes on the same pulse.
  function setArtBeatEpoch(epoch, bpm) {
    if (Number.isFinite(Number(epoch))) {
      beatEpoch = Number(epoch);
    }

    if (Number.isFinite(Number(bpm)) && bpm > 0) {
      beatBpm = Number(bpm);
    }
  }

  // 0..1 position within the current beat.
  function artBeatPhase(now) {
    if (!beatEpoch) return 0;

    var ms = 60000 / beatBpm;
    var t = ((now - beatEpoch) % ms + ms) % ms;

    return t / ms;
  }

  // ============================================================
  // THE FOUR FAMILIES
  // ============================================================

  var ARTWORK_FAMILIES = [
    "silk-petal",
    "luminous-filament",
    "frosted-crystal",
    "prism-kaleidoscope"
  ];

  var FAMILY_LABELS = {
    "silk-petal": "SILK PETAL",
    "luminous-filament": "LUMINOUS FILAMENT",
    "frosted-crystal": "FROSTED CRYSTAL",
    "prism-kaleidoscope": "PRISM KALEIDOSCOPE"
  };

  // Artworks created before Stage 5.1 keep a family name from the old
  // set; they are remapped so nothing ever renders as a blank.
  var FAMILY_ALIASES = {
    bubble: "silk-petal",
    starburst: "luminous-filament",
    crystal: "frosted-crystal",
    silk: "silk-petal",
    filament: "luminous-filament",
    frosted: "frosted-crystal",
    prism: "prism-kaleidoscope"
  };

  function normalizeFamily(name) {
    if (FAMILY_LABELS[name]) return name;

    var alias = FAMILY_ALIASES[name];

    return alias || ARTWORK_FAMILIES[0];
  }

  function familyForIndex(index) {
    return ARTWORK_FAMILIES[
      ((index % ARTWORK_FAMILIES.length) + ARTWORK_FAMILIES.length) %
        ARTWORK_FAMILIES.length
    ];
  }

  function familyLabel(name) {
    return FAMILY_LABELS[normalizeFamily(name)] || "";
  }

  // ------------------------------------------------------------
  // Geometry description — pure in, pure out. Nothing animated.
  // ------------------------------------------------------------

  // Mirrored sections, exactly as the prototype derives them: a property
  // of the scoop's seed, so two scoops never share a symmetry by luck.
  function sectionsForSeed(seed) {
    return 6 + (Math.abs(seed | 0) % 4) * 2;
  }

  function geometryFor(art) {
    var seed = Number(art.seed);

    if (!Number.isFinite(seed)) {
      seed = seedFromId(art.artworkId || art.id);
    }

    seed = seed >>> 0;

    var family = normalizeFamily(art.family);
    var colors = art.colors && art.colors.length
      ? art.colors
      : [NEUTRAL];

    // The prototype addresses p[0..3] directly.
    var p = [];
    for (var i = 0; i < 4; i++) p.push(colors[i % colors.length]);

    // 16 seeded values, drawn in the prototype's order, so every shape
    // constant matches the approved study.
    var rnd = mulberry32(seed);
    var v = [];
    for (var j = 0; j < 16; j++) v.push(rnd());

    var n = sectionsForSeed(seed);

    return {
      family: family,
      seed: seed,
      p: p,
      v: v,
      n: n,
      half: Math.PI / n,
      // Consumed after the 16 variation draws, so the variation array
      // stays bit-identical to the prototype.
      phase: rnd(),
      // Slow whole-piece drift from the prototype study.
      driftPhase: seed % 17
    };
  }

  // ============================================================
  // GEOMETRY PAINTERS (prototype routines, in reference space)
  //
  // Reference space: origin at the artwork's centre, and 152 units =
  // the artwork's radius, exactly as the study authors them.
  // ============================================================

  function silkParams(geo) {
    var petals = geo.seed % 2 === 0 ? 3 : 5;

    return {
      petals: petals,
      step: TAU / petals,
      reach: 94 + geo.v[0] * 15,
      shoulder: (petals === 3 ? 49 : 37) + geo.v[3] * 5
    };
  }

  // SILK PETAL, layer 0: the common inner glow and the petals themselves.
  function paintSilkPetals(ctx, geo, sp) {
    var p = geo.p;
    var v = geo.v;
    var j;
    var layer;
    var narrow;
    var tip;
    var grad;

    var baseGlow = ctx.createRadialGradient(-8, -8, 3, 0, 0, 77);
    baseGlow.addColorStop(0, rgba(SOFT_WHITE, 0.26));
    baseGlow.addColorStop(0.45, rgba(p[0], 0.32));
    baseGlow.addColorStop(0.83, rgba(p[2], 0.19));
    baseGlow.addColorStop(1, rgba(p[1], 0));
    ctx.fillStyle = baseGlow;
    ctx.beginPath();
    ctx.arc(0, 0, 77, 0, TAU);
    ctx.fill();

    for (j = 0; j < sp.petals; j++) {
      ctx.save();
      ctx.rotate(j * sp.step);

      // Shape starts behind the nucleus and grows into the petal.
      for (layer = 0; layer < 3; layer++) {
        narrow = 1 - layer * 0.14;
        tip = sp.reach - layer * 5;

        ctx.beginPath();
        ctx.moveTo(-12, -sp.shoulder * 0.26 * narrow);
        ctx.bezierCurveTo(
          27, -sp.shoulder * 1.18 * narrow,
          tip * 0.67, -sp.shoulder * 0.94 * narrow,
          tip, 0
        );
        ctx.bezierCurveTo(
          tip * 0.67, sp.shoulder * 0.94 * narrow,
          27, sp.shoulder * 1.18 * narrow,
          -12, sp.shoulder * 0.26 * narrow
        );
        ctx.closePath();

        grad = ctx.createLinearGradient(2, -sp.shoulder, tip, sp.shoulder * 0.25);
        grad.addColorStop(0, rgba(p[(j + layer + 1) % 4], 0.24 - layer * 0.025));
        grad.addColorStop(0.48, rgba(p[(j + layer) % 4], 0.29 - layer * 0.045));
        grad.addColorStop(1, rgba(p[(j + 2) % 4], 0.035));

        ctx.fillStyle = grad;
        ctx.fill();
      }

      // A folded translucent interior, attached at the centre.
      ctx.beginPath();
      ctx.moveTo(8, -8);
      ctx.bezierCurveTo(
        43, -sp.shoulder * 0.35,
        sp.reach * 0.79, -sp.shoulder * 0.26,
        sp.reach - 12, 0
      );
      ctx.bezierCurveTo(
        sp.reach * 0.72, sp.shoulder * 0.24,
        37, sp.shoulder * 0.30,
        8, 8
      );
      ctx.closePath();
      ctx.fillStyle = rgba(p[(j + 2) % 4], 0.14);
      ctx.fill();

      ctx.restore();
    }
  }

  // SILK PETAL, layer 1: the large layered centre.
  function paintSilkCentre(ctx, geo, sp) {
    var p = geo.p;
    var core = ctx.createRadialGradient(-12, -15, 2, 0, 0, 61);

    core.addColorStop(0, rgba(CORE_WHITE, 0.44));
    core.addColorStop(0.28, rgba(p[0], 0.48));
    core.addColorStop(0.7, rgba(p[2], 0.30));
    core.addColorStop(1, rgba(p[1], 0));

    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(0, 0, 61, 0, TAU);
    ctx.fill();

    for (var k = 0; k < sp.petals; k++) {
      ctx.save();
      ctx.rotate(k * sp.step);
      ctx.beginPath();
      ctx.ellipse(25, 0, 27, 12, 0, 0, TAU);
      ctx.fillStyle = rgba(p[(k + 1) % 4], 0.18);
      ctx.fill();
      ctx.restore();
    }

    var light = ctx.createRadialGradient(-4, -4, 0, 0, 0, 18);
    light.addColorStop(0, rgba(CORE_WHITE, 0.78));
    light.addColorStop(0.4, rgba(p[0], 0.48));
    light.addColorStop(1, rgba(p[0], 0));

    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.arc(0, 0, 18, 0, TAU);
    ctx.fill();
  }

  // LUMINOUS FILAMENT — soft mirrored shards, luminous gradients,
  // no stroke anywhere.
  function paintFilamentWedge(ctx, geo) {
    var h = geo.half;
    var p = geo.p;
    var v = geo.v;
    var shapes = 4;
    var j;
    var layer;
    var inner;
    var outer;
    var ang;
    var width;
    var base;
    var tip;
    var sideA;
    var sideB;
    var shrink;
    var gradient;

    for (j = 0; j < shapes; j++) {
      inner = 17 + j * 21 + v[j] * 6;
      outer = inner + 29 + v[(j + 4) % 16] * 16;
      ang = h * (0.24 + 0.46 * v[(j + 7) % 16]);
      width = h * (0.24 + 0.16 * v[(j + 10) % 16]);

      base = polar(inner, ang);
      tip = polar(outer, ang);
      sideA = polar(mix(inner, outer, 0.53), Math.max(0.02, ang - width));
      sideB = polar(mix(inner, outer, 0.59), Math.min(h * 0.96, ang + width));

      for (layer = 0; layer < 3; layer++) {
        shrink = 1 - layer * 0.11;
        ctx.save();
        ctx.scale(shrink, shrink);

        ctx.beginPath();
        ctx.moveTo(base[0], base[1]);
        ctx.quadraticCurveTo(sideA[0], sideA[1], tip[0], tip[1]);
        ctx.quadraticCurveTo(sideB[0], sideB[1], base[0], base[1]);
        ctx.closePath();

        gradient = ctx.createLinearGradient(base[0], base[1], tip[0], tip[1]);
        gradient.addColorStop(0, rgba(p[(j + 1) % 4], 0.07));
        gradient.addColorStop(0.42, rgba(p[j % 4], 0.30 - layer * 0.065));
        gradient.addColorStop(1, rgba(p[(j + 2) % 4], 0.13 - layer * 0.025));

        ctx.fillStyle = gradient;
        ctx.fill();
        ctx.restore();
      }
    }

    // Floating colour prisms: complexity without a spiky starburst.
    for (j = 0; j < 3; j++) {
      var a = h * (0.15 + 0.24 * j + 0.08 * v[(j + 3) % 16]);
      var radius = 42 + j * 32 + 9 * v[j];
      var centre = polar(radius, a);
      var rad = 7 + v[(j + 5) % 16] * 9;
      var tint = p[(j + 2) % 4];

      var glow = ctx.createRadialGradient(
        centre[0], centre[1], 0,
        centre[0], centre[1], rad * 1.9
      );
      glow.addColorStop(0, rgba(tint, 0.26));
      glow.addColorStop(0.55, rgba(tint, 0.12));
      glow.addColorStop(1, rgba(tint, 0));

      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(centre[0], centre[1], rad * 1.9, 0, TAU);
      ctx.fill();
    }
  }

  // FROSTED CRYSTAL — branched frost filigree. The one family that
  // strokes, because a snowflake is made of lines.
  function paintCrystalWedge(ctx, geo) {
    var h = geo.half;
    var p = geo.p;
    var v = geo.v;
    var j;
    var k;
    var a;
    var len;
    var root;
    var tip;
    var dist;
    var base;
    var branchLen;
    var end;
    var ctl;
    var left;
    var right;
    var grad;
    var pos;

    for (j = 0; j < 3; j++) {
      a = h * (0.18 + j * 0.30);
      len = 102 + v[j] * 42;
      root = polar(12, a);
      tip = polar(len, a);

      ctx.beginPath();
      ctx.moveTo(root[0], root[1]);
      ctx.lineTo(tip[0], tip[1]);
      ctx.strokeStyle = rgba(p[j % 4], 0.30);
      ctx.lineWidth = 0.75;
      ctx.stroke();

      for (k = 1; k < 6; k++) {
        dist = 25 + k * 15;
        base = polar(dist, a);
        branchLen = (8 + v[(k + j) % 16] * 15) * (1.15 - k * 0.08);
        end = polar(dist + branchLen, a + h * (0.42 + 0.11 * v[(j + 4) % 16]));
        ctl = polar(dist + branchLen * 0.60, a + h * 0.21);

        ctx.beginPath();
        ctx.moveTo(base[0], base[1]);
        ctx.quadraticCurveTo(ctl[0], ctl[1], end[0], end[1]);
        ctx.strokeStyle = rgba(p[(j + k) % 4], 0.20 + 0.12 * v[(j + k) % 16]);
        ctx.lineWidth = 0.55;
        ctx.stroke();
      }

      left = polar(len * 0.35, a - h * 0.15);
      right = polar(len * 0.80, a + h * 0.17);

      ctx.beginPath();
      ctx.moveTo(root[0], root[1]);
      ctx.lineTo(left[0], left[1]);
      ctx.lineTo(tip[0], tip[1]);
      ctx.lineTo(right[0], right[1]);
      ctx.closePath();

      grad = ctx.createLinearGradient(0, 0, tip[0], tip[1]);
      grad.addColorStop(0, rgba(p[(j + 1) % 4], 0.10));
      grad.addColorStop(1, rgba(p[j % 4], 0.015));

      ctx.fillStyle = grad;
      ctx.fill();
    }

    for (k = 0; k < 3; k++) {
      a = h * (0.23 + k * 0.29);
      pos = polar(38 + k * 28, a);

      ctx.beginPath();
      ctx.ellipse(pos[0], pos[1], 3 + v[k] * 3, 7 + v[k + 3] * 4, a, 0, TAU);
      ctx.fillStyle = rgba(p[(k + 1) % 4], 0.10);
      ctx.fill();
    }
  }

  // PRISM KALEIDOSCOPE — filled triangles, lozenges and shards.
  // No stroke calls anywhere in this family.
  function prismFacet(ctx, points, colA, colB, opacity) {
    var xs = points.map(function (q) { return q[0]; });
    var ys = points.map(function (q) { return q[1]; });

    var g = ctx.createLinearGradient(
      Math.min.apply(null, xs),
      Math.min.apply(null, ys),
      Math.max.apply(null, xs),
      Math.max.apply(null, ys)
    );

    g.addColorStop(0, rgba(colA, opacity));
    g.addColorStop(0.57, rgba(colB, opacity * 0.80));
    g.addColorStop(1, rgba(colA, opacity * 0.11));

    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (var k = 1; k < points.length; k++) {
      ctx.lineTo(points[k][0], points[k][1]);
    }
    ctx.closePath();
    ctx.fill();
  }

  function paintPrismBand(ctx, geo, band) {
    var h = geo.half;
    var p = geo.p;
    var v = geo.v;

    var base = 20 + band * 35 + v[band] * 7;
    var end = base + 26 + v[(band + 4) % 16] * 16;
    var a = h * (0.17 + 0.25 * v[(band + 7) % 16]);
    var w = h * (0.35 + 0.13 * v[(band + 2) % 16]);

    var lo = polar(base, Math.max(0.01, a - w * 0.32));
    var hi = polar(end, Math.min(h * 0.95, a + w * 0.25));
    var side = polar(base + (end - base) * 0.58, Math.min(h * 0.94, a + w));

    prismFacet(ctx, [lo, hi, side], p[band % 4], p[(band + 2) % 4], 0.34);

    var second = polar(base + (end - base) * 0.30, Math.max(0.01, a - w));
    prismFacet(ctx, [lo, second, hi], p[(band + 1) % 4], p[(band + 3) % 4], 0.21);
  }

  // Drawn once per wedge, after the bands — the floating diamonds that
  // link adjacent layers, and a soft point highlight. Colour fills only,
  // never a stroke.
  function paintPrismExtras(ctx, geo) {
    var h = geo.half;
    var p = geo.p;
    var v = geo.v;

    for (var j = 0; j < 4; j++) {
      var dist = 35 + j * 27 + v[(j + 10) % 16] * 8;
      var da = h * (0.22 + 0.53 * v[j + 2]);
      var s = 5 + v[(j + 5) % 16] * 6;

      prismFacet(
        ctx,
        [
          polar(dist - s, da),
          polar(dist, da + h * 0.16),
          polar(dist + s, da),
          polar(dist, da - h * 0.16)
        ],
        p[(j + 2) % 4],
        p[(j + 1) % 4],
        0.26
      );
    }

    var sparkle = polar(80 + v[14] * 25, h * 0.51);
    var glow = ctx.createRadialGradient(
      sparkle[0], sparkle[1], 0,
      sparkle[0], sparkle[1], 15
    );
    glow.addColorStop(0, rgba(p[3], 0.25));
    glow.addColorStop(1, rgba(p[3], 0));

    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(sparkle[0], sparkle[1], 15, 0, TAU);
    ctx.fill();
  }

  // ============================================================
  // LAYER CACHE — geometry baked once, reused every frame
  // ============================================================

  // Reference space is 152 units of half-extent. The bake is exactly
  // 1:1 with that reference, so a piece is resampled once — not twice —
  // on its way to the screen, keeping edges as crisp as the study's.
  var BAKE_SIZE = 304;
  var BAKE_HALF = 152;
  var BAKE_REF = 152;

  var MAX_CACHE = 64;

  var cache = new Map();

  function keyFor(geo) {
    var c = geo.p;

    return (
      geo.family + "|" +
      geo.seed + "|" +
      geo.n + "|" +
      c[0].join(".") + "," +
      c[1].join(".") + "," +
      c[2].join(".") + "," +
      c[3].join(".")
    );
  }

  function makeCanvas(size) {
    if (typeof document === "undefined") return null;

    var c = document.createElement("canvas");
    c.width = size;
    c.height = size;

    return c;
  }

  // Returns { geo, paint: [fn...], layers: [canvas...]|null, composite }
  function buildEntry(art) {
    var geo = geometryFor(art);
    var key = keyFor(geo);
    var hit = cache.get(key);

    if (hit) {
      // Least-recently-used bookkeeping.
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }

    var paint;

    if (geo.family === "silk-petal") {
      var sp = silkParams(geo);
      geo.silk = sp;
      paint = [
        // Aura first — the study draws it for every family.
        function (c) {
          paintAura(c, geo);
          paintSilkPetals(c, geo, sp);
        },
        function (c) {
          paintSilkCentre(c, geo, sp);
          paintCore(c, geo);
        }
      ];
    } else if (geo.family === "prism-kaleidoscope") {
      // Three independently rotating bands, each mirrored into full
      // symmetry. The aura rides underneath; the linking diamonds,
      // point highlights and the core sit on top.
      paint = [
        function (c) {
          paintAura(c, geo);
          mirrorWedge(c, geo, paintPrismBand, 0);
        },
        function (c) {
          mirrorWedge(c, geo, paintPrismBand, 1);
        },
        function (c) {
          mirrorWedge(c, geo, paintPrismBand, 2);
          mirrorWedge(c, geo, paintPrismExtras, null);
          paintCore(c, geo);
        }
      ];
    } else {
      var wedgeFn =
        geo.family === "frosted-crystal"
          ? paintCrystalWedge
          : paintFilamentWedge;

      paint = [
        function (c) {
          paintAura(c, geo);
          mirrorWedge(c, geo, wedgeFn, null);
          paintCore(c, geo);
        }
      ];
    }

    var entry = {
      geo: geo,
      paint: paint,
      layers: [],
      composite: null,
      // Seconds at which this piece was first drawn here; the prism
      // bands start aligned to the approved design at that moment.
      t0: null
    };

    var canvas = makeCanvas(BAKE_SIZE);

    if (canvas) {
      var ctx = canvas.getContext("2d");

      ctx.translate(BAKE_HALF, BAKE_HALF);
      ctx.scale(BAKE_HALF / BAKE_REF, BAKE_HALF / BAKE_REF);

      for (var i = 0; i < paint.length; i++) {
        var layer = makeCanvas(BAKE_SIZE);
        var lctx = layer.getContext("2d");

        lctx.translate(BAKE_HALF, BAKE_HALF);
        lctx.scale(BAKE_HALF / BAKE_REF, BAKE_HALF / BAKE_REF);
        paint[i](lctx);

        entry.layers.push(layer);
      }
    }

    while (cache.size >= MAX_CACHE) {
      cache.delete(cache.keys().next().value);
    }

    cache.set(key, entry);

    return entry;
  }

  function getComposite(entry) {
    if (entry.composite) return entry.composite;

    if (!entry.layers || !entry.layers.length) return null;

    var c = makeCanvas(BAKE_SIZE);
    var ctx = c.getContext("2d");

    for (var i = 0; i < entry.layers.length; i++) {
      ctx.drawImage(entry.layers[i], 0, 0);
    }

    entry.composite = c;

    return c;
  }

  function clearArtworkCache() {
    cache.clear();
  }

  function artCacheStats() {
    var canvases = 0;
    var composite = 0;

    cache.forEach(function (e) {
      if (e.layers) canvases += e.layers.length;
      if (e.composite) composite++;
    });

    return { entries: cache.size, layers: canvases, composites: composite };
  }

  function paintAura(ctx, geo) {
    var p = geo.p;

    var aura = ctx.createRadialGradient(0, 0, 4, 0, 0, 147);
    aura.addColorStop(0, rgba(p[0], 0.11));
    aura.addColorStop(0.60, rgba(p[2], 0.065));
    aura.addColorStop(1, rgba(p[2], 0));

    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, 147, 0, TAU);
    ctx.fill();
  }

  function paintCore(ctx, geo) {
    var p = geo.p;

    var core = ctx.createRadialGradient(-3, -4, 1, 0, 0, 18);
    core.addColorStop(0, rgba(SOFT_WHITE, 0.65));
    core.addColorStop(0.25, rgba(p[0], 0.35));
    core.addColorStop(1, rgba(p[0], 0));

    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(0, 0, 18, 0, TAU);
    ctx.fill();
  }

  // One wedge, repeated around the circle and mirrored across its axis
  // — the true kaleidoscope operation. `band` is forwarded to families
  // whose wedge is drawn in bands.
  function mirrorWedge(ctx, geo, wedgeFn, band) {
    for (var s = 0; s < geo.n; s++) {
      for (var reflection = -1; reflection <= 1; reflection += 2) {
        ctx.save();
        ctx.rotate((s * TAU) / geo.n);
        ctx.scale(1, reflection);
        wedgeFn(ctx, geo, band);
        ctx.restore();
      }
    }
  }

  // ============================================================
  // MOTION — RESTING / GUIDED / ATTACHED
  // ============================================================

  // Reference speed, in CSS pixels per millisecond, at which GUIDED
  // reads as fully engaged. Below the deadzone an artwork is RESTING,
  // which is what keeps the slow Round 1 choreography calm.
  var MOTION_REF = 0.14;
  var MOTION_DEAD = 0.03;

  var hasWeakMap = typeof WeakMap !== "undefined";
  var motionMap = hasWeakMap ? new WeakMap() : null;
  var motionList = [];

  function motionFor(art) {
    var m;

    if (motionMap) {
      m = motionMap.get(art);

      if (!m) {
        m = newMotion();
        motionMap.set(art, m);
      }

      return m;
    }

    for (var i = 0; i < motionList.length; i++) {
      if (motionList[i].art === art) return motionList[i];
    }

    m = newMotion();
    m.art = art;
    motionList.push(m);

    return m;
  }

  function newMotion() {
    return {
      x: 0,
      y: 0,
      last: 0,
      g: 0,      // guided intensity 0..1
      a: 0,      // attached weight 0..1
      dirx: 1,
      diry: 0
    };
  }

  /**
   * Advances the smoothed motion reading for one artwork.
   *
   * The game's own physics stay untouched: this only reads the artwork's
   * position delta and turns it into a visual response. When no delta is
   * available (or the caller passes one explicitly) that value is used
   * instead. Rise and fall use different time constants so a piece snaps
   * into GUIDED and relaxes slowly back to RESTING — never a hard cut.
   */
  function updateMotion(m, now, art, opts) {
    var dt = m.last ? now - m.last : 0;

    if (m.last === 0) {
      m.x = opts.cx;
      m.y = opts.cy;
      m.last = now;
      m.g = 0;
      m.a = opts.state === "attached" ? 1 : 0;
      return;
    }

    var raw;
    var vx = 0;
    var vy = 0;
    var speed = 0;

    if (opts.velocity) {
      vx = opts.velocity.x || 0;
      vy = opts.velocity.y || 0;
      speed = Math.sqrt(vx * vx + vy * vy);
      raw = clamp((speed - MOTION_DEAD) / (MOTION_REF - MOTION_DEAD), 0, 1);
    } else if (dt > 0 && dt < 400) {
      vx = (opts.cx - m.x) / dt;
      vy = (opts.cy - m.y) / dt;
      speed = Math.sqrt(vx * vx + vy * vy);
      raw = clamp((speed - MOTION_DEAD) / (MOTION_REF - MOTION_DEAD), 0, 1);
    } else {
      // A long gap means a teleport (round change, reset), not motion.
      raw = 0;
    }

    if (opts.state === "rest") raw = 0;
    if (opts.state === "attached") raw = 0;

    dt = clamp(dt, 0, 400);

    // Fast to engage, slow to release.
    var rate = raw > m.g ? 110 : 340;
    m.g += (raw - m.g) * (1 - Math.exp(-dt / rate));

    var attachedTarget = opts.state === "attached" ? 1 : 0;
    m.a += (attachedTarget - m.a) * (1 - Math.exp(-dt / 420));

    if (speed > 1e-5 && raw > 0) {
      var ux = vx / speed;
      var uy = vy / speed;
      var w = 1 - Math.exp(-dt / 150);

      m.dirx += (ux - m.dirx) * w;
      m.diry += (uy - m.diry) * w;

      var mag = Math.sqrt(m.dirx * m.dirx + m.diry * m.diry);

      if (mag > 1e-4) {
        m.dirx /= mag;
        m.diry /= mag;
      }
    }

    if (m.g < 0.0015) m.g = 0;
    if (m.a < 0.0015) m.a = 0;

    m.x = opts.cx;
    m.y = opts.cy;
    m.last = now;
  }

  // ============================================================
  // ANIMATED LAYER PAINTING
  // ============================================================

  function paintLayer(ctx, entry, index, radiusPx) {
    if (entry.layers && entry.layers[index]) {
      ctx.drawImage(
        entry.layers[index],
        -radiusPx, -radiusPx,
        radiusPx * 2, radiusPx * 2
      );
      return;
    }

    // No canvas available: draw straight through in reference space.
    ctx.save();
    ctx.scale(radiusPx / BAKE_REF, radiusPx / BAKE_REF);
    entry.paint[index](ctx);
    ctx.restore();
  }

  // Small four-point glint, cheap and always additive-looking.
  function drawGlint(ctx, x, y, r, colour, alpha) {
    if (alpha <= 0.004) return;

    var g = ctx.createRadialGradient(x, y, 0, x, y, r);

    g.addColorStop(0, rgba(colour, alpha));
    g.addColorStop(0.35, rgba(colour, alpha * 0.45));
    g.addColorStop(1, rgba(colour, 0));

    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }

  /**
   * Draws the family's layers and overlays for one frame.
   *
   * anim = {
   *   g, a,        guided / attached weights (already smoothed)
   *   dirx, diry,  smoothed unit direction of travel
   *   tSec,        seconds, or a stable value for gallery frames
   *   beat, pulse, shared 72 BPM beat reading
   *   detail       0..1 — reduces overlay counts, never geometry
   *   glow         0..1
   *   p, geo
   * }
   */
  function paintFamily(ctx, entry, radiusPx, anim) {
    var family = entry.geo.family;
    var p = anim.p;
    var g = anim.flat ? 0 : anim.g;
    var a = anim.flat ? 0 : anim.a;
    var R = radiusPx;
    var ang = Math.atan2(anim.diry, anim.dirx);
    var flat = !!anim.flat;

    if (family === "silk-petal") {
      // RESTING: petals open and close like breathing.
      // ATTACHED: slow unfolding on the shared heartbeat.
      // GUIDED: the petals lean and fold back against the direction of
      // travel, proportional to how fast the piece is moving.
      var fold = 1;

      if (!flat) {
        fold = 1 +
          0.045 * Math.sin(anim.tSec * 0.85 + anim.phase) +
          0.022 * anim.pulse;

        var unfold = 1 +
          0.055 * Math.max(0, anim.pulse) +
          0.012 * Math.sin(anim.tSec * 0.5 + anim.phase);

        fold = lerp(fold, unfold, a);
      }

      ctx.save();

      if (g > 0.002) {
        ctx.translate(
          -anim.dirx * 0.055 * R * g,
          -anim.diry * 0.055 * R * g
        );
        ctx.rotate(ang);
        ctx.scale(1 - 0.11 * g, 1 - 0.05 * g);
        ctx.rotate(-ang);
        fold = lerp(fold, 1, g * 0.55);
      }

      ctx.scale(fold, fold);
      paintLayer(ctx, entry, 0, R);
      ctx.restore();

      var nucleus = flat ? 1 : 1 +
        0.018 * Math.sin(anim.tSec * 0.85 + anim.phase + 0.7) +
        0.016 * anim.pulse;

      ctx.save();
      ctx.scale(nucleus, nucleus);
      paintLayer(ctx, entry, 1, R);
      ctx.restore();

      return;
    }

    if (family === "luminous-filament") {
      // GUIDED: a soft trail behind the piece, and a slight stretch
      // along the direction of travel.
      if (!flat && g > 0.004 && detailStep(anim.detail)) {
        var trailSteps = anim.detail < 0.6 ? 1 : 2;

        for (var t = 1; t <= trailSteps; t++) {
          var off = (t * 0.075 * R * g);

          ctx.save();
          ctx.globalAlpha = ctx.globalAlpha * (0.34 * g) / t;
          ctx.translate(-anim.dirx * off, -anim.diry * off);
          paintLayer(ctx, entry, 0, R);
          ctx.restore();
        }
      }

      ctx.save();

      if (!flat && g > 0.002) {
        ctx.rotate(ang);
        ctx.scale(1 + 0.09 * g, 1 - 0.045 * g);
        ctx.rotate(-ang);
      }

      paintLayer(ctx, entry, 0, R);
      ctx.restore();

      if (flat) return;

      // RESTING: light travelling out from the centre through the
      // fragments. ATTACHED hands over to illumination walking around
      // the mirrored sections; `a` crossfades the two.
      var pulses = anim.detail < 0.6 ? 1 : 2;
      var travel = (anim.tSec * 0.33 + anim.phase * 0.16) % 1;

      for (var q = 0; q < pulses; q++) {
        var ph = (travel + q / pulses) % 1;
        var rr = R * (0.14 + ph * 0.98);
        var fade =
          Math.sin(ph * Math.PI) *
          (0.22 + 0.06 * anim.pulse) *
          (1 - a);

        if (fade < 0.005) continue;

        var rg = ctx.createRadialGradient(0, 0, rr * 0.55, 0, 0, rr);
        rg.addColorStop(0, rgba(p[q % 4], 0));
        rg.addColorStop(0.72, rgba(p[q % 4], fade * 0.55));
        rg.addColorStop(1, rgba(p[q % 4], 0));

        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.arc(0, 0, rr, 0, TAU);
        ctx.fill();
      }

      // ATTACHED: a band of light travelling once around the mirrored
      // sections on every beat.
      if (a > 0.01) {
        var step = anim.detail < 0.6 ? 2 : 1;

        for (var s = 0; s < anim.n; s += step) {
          var wavePhase = anim.beat * TAU - (s * TAU) / anim.n;
          var amp = Math.pow(Math.max(0, Math.sin(wavePhase)), 3);
          var pos = polar(R * 0.58, (s * TAU) / anim.n);

          drawGlint(
            ctx,
            pos[0],
            pos[1],
            R * 0.34,
            p[s % 4],
            a * (0.05 + 0.30 * amp)
          );
        }
      }

      return;
    }

    if (family === "frosted-crystal") {
      ctx.save();

      // GUIDED: the crystal turns gently with the direction of travel.
      if (g > 0.002) {
        ctx.rotate(0.24 * g * Math.sin(ang));
      }

      paintLayer(ctx, entry, 0, R);
      ctx.restore();

      if (flat) return;

      var count = anim.detail < 0.6 ? 3 : 6;

      for (var i = 0; i < count; i++) {
        var ga = (i / count) * TAU + anim.geo.v[i] * 0.7;
        var gd = R * (0.34 + anim.geo.v[(i + 5) % 16] * 0.66);
        var gp = polar(gd, ga);

        // RESTING: each facet breathes its own glow, out of step with
        // its neighbours. The structure itself never moves.
        var shimmer =
          0.28 +
          0.62 * Math.pow(
            Math.max(0, Math.sin(anim.tSec * 0.8 + i * 1.9)),
            3
          );

        // ATTACHED: a concentrated band of light travels once around
        // the branches, each flash lifted as the shared heartbeat
        // passes. Wider and brighter than the resting shimmer, so the
        // piece reads as settled into the ring.
        var wave =
          Math.pow(0.5 + 0.5 * Math.sin(
            anim.tSec * 0.5 + (i / count) * TAU
          ), 2);
        var twinkle =
          0.18 + 0.95 * wave * (0.5 + 0.5 * Math.max(0, anim.pulse));

        // GUIDED: highlights answer the movement directly.
        var responding = 0.60 + 0.55 * g;

        var amount = lerp(
          lerp(shimmer, responding, g),
          twinkle,
          a
        );

        drawGlint(
          ctx,
          gp[0],
          gp[1],
          R * (0.10 + anim.geo.v[(i + 3) % 16] * 0.10) * (1 + 0.65 * a),
          anim.geo.p[(i + 1) % 4],
          Math.min(0.48, amount * 0.36)
        );
      }

      return;
    }

    // PRISM KALEIDOSCOPE — three bands turning at different slow
    // speeds, so the translucent layers keep sliding across one another
    // and the colour combinations never stop changing. Every band starts
    // in the approved design's alignment and drifts from there.
    var speeds = [0.010, -0.0075, 0.0055];
    var attached = [
      0.030 * anim.pulse,
      -0.024 * anim.pulse,
      0.018 * anim.pulse
    ];

    for (var b = 0; b < entry.paint.length; b++) {
      var rot = flat
        ? 0
        : anim.rel * speeds[b] + a * attached[b];

      // GUIDED: inner layers counter-rotate against the movement.
      if (!flat && g > 0.002) {
        var response = 0.18 * g * Math.sin(ang);

        if (b === 0) rot += response;
        else if (b === 1) rot -= response * 0.8;
        else rot -= response * 0.55;
      }

      ctx.save();
      ctx.rotate(rot);
      paintLayer(ctx, entry, b, R);
      ctx.restore();
    }
  }

  // Overlay detail only — never geometry.
  function detailStep(detail) {
    return detail > 0.3;
  }

  // ============================================================
  // RENDER ENTRY POINT
  // ============================================================

  /**
   * Draws one artwork centred at (cx, cy).
   *
   * @param ctx     CanvasRenderingContext2D
   * @param art     { family, seed, colors, sections, nickname }
   * @param radius  outer radius in px
   * @param now     Date.now()
   * @param opts    {
   *                 detail: 0..1,
   *                 glow: 0..1,
   *                 label: bool,
   *                 opacity: 0..1,
   *                 state: "rest" | "guided" | "attached",
   *                 velocity: {x, y}   px/ms, optional override,
   *                 stable: bool       fixed representative frame
   *                 breathe: 0..1      heartbeat amplitude (default 1)
   *                 animate: false     freeze every motion overlay
   *               }
   */
  function renderArtwork(ctx, art, cx, cy, radius, now, opts) {
    if (!ctx || !art || !(radius > 0)) return;

    opts = opts || {};

    var detail = opts.detail == null ? 1 : opts.detail;
    var glow = opts.glow == null ? 1 : opts.glow;
    var opacity = opts.opacity == null ? 1 : opts.opacity;
    var stable = opts.stable === true;

    var entry = buildEntry(art);
    var geo = entry.geo;

    // Gallery previews freeze on one representative frame so the piece
    // reads the same every time it is drawn, on every device.
    var beat = stable
      ? (geo.seed % 1000) / 1000
      : artBeatPhase(now);

    var pulse = Math.sin(beat * TAU);
    var tSec = stable ? (geo.seed % 10000) / 1000 : now / 1000;

    var g = 0;
    var a = 0;
    var dirx = 1;
    var diry = 0;

    if (stable) {
      a = 0;
    } else {
      var m = motionFor(art);

      updateMotion(m, now, art, {
        cx: cx,
        cy: cy,
        velocity: opts.velocity,
        state: opts.state
      });

      g = m.g;
      a = m.a;
      dirx = m.dirx;
      diry = m.diry;
    }

    // Shared heartbeat breathing, per-artwork speed and depth.
    // `breathe: 0` disables it, `animate: false` disables it along with
    // every other motion overlay — used for pixel-fidelity checks.
    var noAnim = opts.animate === false;
    var breatheAmount = opts.breathe == null ? 1 : opts.breathe;

    if (noAnim) breatheAmount = 0;

    var breatheSpeed = 0.7 + geo.v[1] * 0.7;
    var breatheDepth = 0.026 + geo.v[2] * 0.028;
    var breathe =
      1 + pulse * breatheDepth * (0.6 + 0.4 * breatheSpeed) * breatheAmount;
    var heartbeat = Math.pow(Math.max(0, pulse), 8);

    // The prism bands start in the approved design's alignment and
    // slowly drift apart from the moment this piece is first drawn.
    if (entry.t0 == null && !stable && !noAnim) {
      entry.t0 = tSec;
    }

    var rel = entry.t0 == null ? tSec : tSec - entry.t0;

    if (noAnim) {
      g = 0;
      a = 0;
    }

    var anim = {
      g: g,
      a: a,
      dirx: dirx,
      diry: diry,
      tSec: tSec,
      rel: rel,
      beat: beat,
      pulse: pulse,
      detail: detail,
      n: geo.n,
      p: geo.p,
      geo: geo,
      phase: geo.phase,
      flat: noAnim
    };

    // The study's own slow whole-piece drift. There is deliberately no
    // extra random orientation: a piece keeps the approved design's
    // orientation, so it matches the reference exactly.
    var drift = 0.014 * Math.sin(tSec * 0.55 + geo.driftPhase);

    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.translate(cx, cy);
    ctx.scale(breathe, breathe);
    ctx.rotate(drift);

    if (glow > 0) {
      var halo = ctx.createRadialGradient(0, 0, 0, 0, 0, radius * 1.15);
      halo.addColorStop(
        0,
        rgba(geo.p[0], 0.20 * glow + heartbeat * 0.14 * glow)
      );
      halo.addColorStop(0.55, rgba(geo.p[0], 0.07 * glow));
      halo.addColorStop(1, rgba(geo.p[0], 0));

      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, 0, radius * 1.15, 0, TAU);
      ctx.fill();
    }

    // Layers are individually semi-transparent, so drawing them at a
    // reduced alpha would compound. During a fade the pre-flattened
    // frame is used instead: one drawImage, correct result.
    if (opacity < 0.999 && entry.layers && entry.layers.length) {
      var compositeFrame = getComposite(entry);

      if (compositeFrame) {
        ctx.globalAlpha = 1;
        ctx.drawImage(
          compositeFrame,
          -radius, -radius,
          radius * 2, radius * 2
        );
      } else {
        paintFamily(ctx, entry, radius, anim);
      }
    } else {
      paintFamily(ctx, entry, radius, anim);
    }

    // Owner's nickname, only when asked for.
    if (opts.label && art.nickname) {
      ctx.rotate(-drift);
      ctx.fillStyle = rgba([255, 255, 255], 0.95);
      ctx.font =
        "600 " + Math.max(9, radius * 0.13) + "px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(art.nickname, 0, radius * 0.3);
    }

    ctx.restore();
  }

  global.mulberry32 = mulberry32;
  global.seedFromId = seedFromId;
  global.ARTWORK_FAMILIES = ARTWORK_FAMILIES;
  global.ARTWORK_FAMILY_LABELS = FAMILY_LABELS;
  global.familyForIndex = familyForIndex;
  global.normalizeFamily = normalizeFamily;
  global.familyLabel = familyLabel;
  global.setArtBeatEpoch = setArtBeatEpoch;
  global.artBeatPhase = artBeatPhase;
  global.renderArtwork = renderArtwork;
  global.clearArtworkCache = clearArtworkCache;
  global.artCacheStats = artCacheStats;

})(typeof window !== "undefined" ? window : this);
