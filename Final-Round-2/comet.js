/*
 * SHARED COMET RENDERER — Scoop Everything (Final Version)
 * Stage 6 / final polish
 *
 * One implementation of the DISRUPT comet, used by:
 *   - the shared display, for every player's comet
 *   - the DISRUPT phone, for the comet the player is steering
 *
 * Keeping this in one file is the same idea as artwork.js: the
 * audience and the player must be looking at the same creature, and
 * two copies of the body code would drift apart.
 *
 * A comet is a pure function of (colour, shape, trail, size, time,
 * predator), so the same identity always draws the same creature on
 * both screens. Motion, proximity and nicknames stay with the caller —
 * they depend on game state this file knows nothing about.
 */

(function (global) {
  "use strict";

  var TAU = Math.PI * 2;

  function rgba(c, a) {
    return (
      "rgba(" +
      Math.round(c[0]) + "," +
      Math.round(c[1]) + "," +
      Math.round(c[2]) + "," +
      a + ")"
    );
  }

  // ============================================================
  // COMET IDENTITY
  // ============================================================

  // Eight luminous colours. A comet's colour is the fastest way for
  // the room to tell two DISRUPT players apart.
  // Deep night-sky tones instead of the original pastels: dark blue,
  // dark green, dark purple and their relatives, so a comet reads as
  // something luminous moving through depth rather than a bright sticker
  // on the page. Still eight distinct hues, because colour is how the
  // room tells two DISRUPT players apart — the shades are different in
  // family (blue / teal / purple / amber / green / coral / steel /
  // plum) even though every one of them is dark.
  var COMET_COLOURS = [
    [46, 84, 176],   // deep blue
    [26, 122, 132],  // dark teal
    [104, 66, 178],  // dark purple
    [170, 122, 40],  // dark amber
    [40, 132, 88],   // dark green
    [164, 76, 62],   // deep coral
    [40, 110, 160],  // steel blue
    [146, 52, 126]   // plum
  ];

  function hashId(participantId) {
    var h = 2166136261;
    var s = String(participantId || "");

    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }

    return h >>> 0;
  }

  // Colour, silhouette (4 variants) and tail character (3 variants),
  // all derived from the device id so a player keeps the same comet
  // across reloads and reconnects.
  function cometIdentityFor(participantId) {
    var h = hashId(participantId);

    return {
      colourIndex: h % COMET_COLOURS.length,
      colour: COMET_COLOURS[h % COMET_COLOURS.length],
      shape: (h >>> 8) % 4,
      trail: (h >>> 16) % 3
    };
  }

  // Identities are a pure hash of a short string, but they are read
  // every frame for every comet — so cache them.
  var identityCache = new Map();

  function cometIdentityCached(participantId) {
    var id = identityCache.get(participantId);

    if (!id) {
      id = cometIdentityFor(participantId);
      identityCache.set(participantId, id);
    }

    return id;
  }

  // ============================================================
  // HEADING
  // ============================================================

  // Positions arrive at different rates on the two screens — every
  // frame on the phone, in network packets on the display — so both
  // ease the direction in ANGLE space. Lerping a unit vector and
  // re-normalising would quantise the turn to whole directions and
  // make a reversing comet snap instead of rotating.
  var motionMap = new Map();

  function cometMotionFor(key, x, y, time) {
    var m = motionMap.get(key);

    if (!m) {
      // No heading until the first real movement sample arrives, so a
      // comet never swings in from an invented direction.
      m = { x: x, y: y, angle: null, dx: 1, dy: 0, speed: 0, last: time };
      motionMap.set(key, m);
      return m;
    }

    var dt = time - m.last;

    if (dt > 0 && dt < 1000) {
      var vx = (x - m.x) / dt;
      var vy = (y - m.y) / dt;
      var sp = Math.sqrt(vx * vx + vy * vy);

      if (sp > 1e-5) {
        var target = Math.atan2(vy, vx);

        if (m.angle === null) {
          m.angle = target;
        } else {
          var delta = target - m.angle;

          while (delta > Math.PI) delta -= TAU;
          while (delta < -Math.PI) delta += TAU;

          m.angle += delta * (1 - Math.exp(-dt / 90));
        }

        m.dx = Math.cos(m.angle);
        m.dy = Math.sin(m.angle);
      }

      m.speed += (sp - m.speed) * (1 - Math.exp(-dt / 150));
    }

    m.x = x;
    m.y = y;
    m.last = time;

    return m;
  }

  // Heading in radians, ready for ctx.rotate().
  function cometHeading(key, x, y, time) {
    var m = cometMotionFor(key, x, y, time);
    return Math.atan2(m.dy, m.dx);
  }

  // ============================================================
  // BODY GEOMETRY HELPERS
  // ============================================================

  function clamp01(v) {
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }

  // Walks a list of points with quadratic curves, putting each curve
  // through the midpoints and using the data points as controls. The
  // outline is curved at every sample, so no straight segment survives
  // to read as a wedge, a rectangle or an arrow.
  function smoothEdge(ctx, pts, startWithMove) {
    if (!pts.length) return;

    if (startWithMove) {
      ctx.moveTo(pts[0].x, pts[0].y);
    } else {
      ctx.lineTo(pts[0].x, pts[0].y);
    }

    for (var i = 1; i < pts.length - 1; i++) {
      var mx = (pts[i].x + pts[i + 1].x) / 2;
      var my = (pts[i].y + pts[i + 1].y) / 2;

      ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }

    var last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
  }

  // Closes a soft ribbon around a centre-line of {x, y, w} points,
  // where w is the half-width at that sample. The two edges are offset
  // along the local normal, so the shape stays a ribbon even where the
  // spine bends hard, and it tapers to a point wherever w reaches 0.
  function traceRibbon(ctx, pts) {
    if (pts.length < 2) return;

    var top = [];
    var bottom = [];

    for (var i = 0; i < pts.length; i++) {
      var a = pts[i > 0 ? i - 1 : 0];
      var b = pts[i < pts.length - 1 ? i + 1 : pts.length - 1];
      var dx = b.x - a.x;
      var dy = b.y - a.y;
      var len = Math.sqrt(dx * dx + dy * dy);

      if (len < 1e-6) {
        dx = 1;
        dy = 0;
        len = 1;
      }

      var nx = -dy / len;
      var ny = dx / len;

      top.push({
        x: pts[i].x + nx * pts[i].w,
        y: pts[i].y + ny * pts[i].w
      });
      bottom.push({
        x: pts[i].x - nx * pts[i].w,
        y: pts[i].y - ny * pts[i].w
      });
    }

    smoothEdge(ctx, top, true);

    bottom.reverse();
    smoothEdge(ctx, bottom, false);

    ctx.closePath();
  }

  // The tail's centre-line: it sweeps back along -x while two slow
  // waves travel down it, so the trail whips instead of holding a
  // fixed pose. Phase comes from the fragment seed, so two comets in
  // the same room never breathe in lockstep.
  function tailSpine(coreX, reach, width, s, time, seed, samples) {
    var pts = [];

    for (var i = 0; i <= samples; i++) {
      var t = i / samples;

      var bend =
        0.5 * Math.sin(time * 0.0013 + seed * 0.7 + t * 1.7) +
        0.25 * Math.sin(time * 0.0023 + seed * 2.3 + t * 4.1);

      // Tapers to a point at the tip, fullest just behind the head,
      // with a small ripple so the two edges are never mirror-symmetric.
      var w =
        width * Math.pow(1 - t, 1.3) *
        (1 + 0.16 * Math.sin(t * 4.7 + seed * 1.3));

      pts.push({
        x: coreX - reach * t,
        y: bend * s * 0.34 * t,
        w: Math.max(0, w)
      });
    }

    return pts;
  }

  // A wisp: a gradient-filled spindle curling off the head, zero width
  // at both ends so it grows out of the halo and dissolves into the
  // dark. Replaces the old stroked filaments, whose uniform-width lines
  // drew a recognisable V.
  function traceWisp(ctx, coreX, s, side, reach, time, seed, phase) {
    var samples = 10;
    var pts = [];

    var start = { x: coreX + s * 0.18, y: side * s * 0.12 };

    var ctrl = {
      x: coreX - s * (0.10 + 0.16 * Math.sin(time * 0.0019 + phase)),
      y: side * s * (1.02 + 0.20 * Math.sin(time * 0.0016 + phase * 1.7))
    };

    var end = {
      // reach arrives in pixels already (s * 1.05..); multiplying it
      // by s again threw a 585px thread out behind a 27px comet.
      x: coreX - reach * (0.70 + 0.10 * Math.sin(time * 0.0014 + phase)),
      y: side * s * (0.34 + 0.22 * Math.cos(time * 0.0018 + phase))
    };

    for (var i = 0; i <= samples; i++) {
      var t = i / samples;
      var u = 1 - t;

      var x = u * u * start.x + 2 * u * t * ctrl.x + t * t * end.x;
      var y = u * u * start.y + 2 * u * t * ctrl.y + t * t * end.y;

      pts.push({
        x: x,
        y: y,
        w: s * 0.12 * Math.pow(Math.sin(Math.PI * t), 0.8)
      });
    }

    traceRibbon(ctx, pts);
    return { start: start, end: end };
  }

  // ============================================================
  // THE BODY
  // ============================================================

  /**
   * Draws the comet's luminous body at the current origin.
   *
   * The caller has already translated and rotated to the comet's
   * position and heading, so the tail is drawn along -x. Everything
   * below adds its own roll and breathing on top of that heading — the
   * creature moves independently of the direction it travels.
   *
   * The body is built only from filled, curved shapes: layered tapered
   * ribbons for the tail, gradient-filled wisps around the head, and
   * soft radial gradients for the mass. There is no stroked line and no
   * straight edge anywhere in the silhouette.
   *
   * @param ctx    CanvasRenderingContext2D
   * @param opts   {
   *                  colour:   [r,g,b],
   *                  shape:    0..3 silhouette,
   *                  trail:    0..2 tail character,
   *                  size:     body radius in px,
   *                  time:     milliseconds,
   *                  life:     0..1 overall visibility,
   *                  predator: 0..1 approach intensity (Round 2),
   *                  seed:     per-fragment phase offset
   *               }
   */
  function drawCometBody(ctx, opts) {
    if (!ctx || !opts) return;

    var colour = opts.colour || [200, 200, 200];
    var shape = opts.shape || 0;
    var trail = opts.trail || 0;
    var s = opts.size;
    var time = opts.time || 0;
    var life = clamp01(opts.life == null ? 1 : opts.life);
    var predator = clamp01(opts.predator || 0);

    // Coerce: a non-numeric seed would poison every sine below with
    // NaN and the whole creature would silently vanish.
    var seed = Number(opts.seed);
    if (!isFinite(seed)) seed = 0;

    if (!(s > 0)) return;

    var pulse = 0.5 + 0.5 * Math.sin(time * 0.004 + seed * 1.7);

    // Organic breathing (C): three out-of-phase rhythms, none of them
    // locked to the heading, so the body swells, squashes and rolls
    // like something alive rather than a sprite rotating on a pivot.
    var breathe =
      1 +
      0.05 * Math.sin(time * 0.0027 + seed * 1.3) +
      0.03 * Math.sin(time * 0.0011 + seed * 3.7);

    var squash =
      ([1, 1.28, 0.86, 1.1][shape] || 1) *
      (1 + 0.07 * Math.sin(time * 0.0019 + seed * 2.9));

    var roll =
      0.050 * Math.sin(time * 0.0013 + seed * 4.1) +
      0.025 * Math.sin(time * 0.0029 + seed * 0.6);

    // The mass itself drifts inside its halo instead of sitting exactly
    // on the centre of it.
    var wobX = Math.sin(time * 0.0023 + seed * 2.1) * s * 0.07;
    var wobY = Math.cos(time * 0.0017 + seed * 1.1) * s * 0.09;

    // Each player keeps their own tail character (3 variants) and
    // their own silhouette (4 variants), so comets stay individually
    // readable even when two players' colours sit close together.
    var tailReach =
      s * (1.9 + trail * 0.65) * (1 + predator * 0.7);

    var coreX = -s * (0.10 + shape * 0.035);

    ctx.save();
    ctx.rotate(roll);

    // 1. Outer halo — an ellipse stretched along the heading rather
    //    than a concentric circle, so the form has direction and
    //    weight. Its centre wobbles with the body's breathing.
    ctx.save();
    ctx.scale(squash, 1 / squash);

    var haloR =
      s * (2.5 + pulse * 0.25 + predator * 0.9) * breathe;
    var haloX = -s * 0.35 + wobX;
    var halo = ctx.createRadialGradient(
      haloX, wobY, 0,
      haloX, wobY, haloR
    );
    halo.addColorStop(0, rgba(colour, (0.30 + predator * 0.16) * life));
    halo.addColorStop(0.35, rgba(colour, (0.13 + predator * 0.07) * life));
    halo.addColorStop(1, rgba(colour, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(haloX, wobY, haloR, 0, TAU);
    ctx.fill();
    ctx.restore();

    // 2. Tail (A) — three nested tapered ribbons instead of one filled
    //    quadrilateral: the widest is faint and reaches furthest, the
    //    innermost is the narrowest and brightest. Layering them at
    //    falling widths feathers the edge, so the trail fades outward
    //    instead of ending along a hard line, and each layer rides the
    //    wave at a different length so the silhouette is never one
    //    clean wedge.
    var tailLayers = [
      { reach: 1.00, width: 1.00, alpha: 0.15 },
      { reach: 0.84, width: 0.68, alpha: 0.20 },
      { reach: 0.66, width: 0.40, alpha: 0.26 }
    ];

    var baseWidth = s * 0.42 * breathe;

    for (var L = 0; L < tailLayers.length; L++) {
      var layer = tailLayers[L];
      var reach = tailReach * layer.reach;
      var alpha =
        layer.alpha * life * (1 + predator * 0.6);

      var grad = ctx.createLinearGradient(
        coreX, 0, coreX - reach, 0
      );
      grad.addColorStop(0, rgba(colour, alpha));
      grad.addColorStop(0.35, rgba(colour, alpha * 0.55));
      grad.addColorStop(1, rgba(colour, 0));

      ctx.fillStyle = grad;
      ctx.beginPath();
      traceRibbon(
        ctx,
        tailSpine(
          coreX, reach, baseWidth * layer.width,
          s, time, seed, 16
        )
      );
      ctx.fill();
    }

    // 3. Wisps (B) — soft gradient tendrils curling around the head,
    //    replacing the old uniform-width strokes. Their control points
    //    swing slowly, so they feel like fins working rather than
    //    fixed decoration.
    var wisps = 2 + (shape % 2);

    for (var w = 0; w < wisps; w++) {
      var side = w % 2 === 0 ? -1 : 1;
      var phase = w * 2.1 + seed * 1.7;
      var reachW = s * (1.05 + shape * 0.10);

      ctx.beginPath();
      var ends = traceWisp(
        ctx, coreX, s, side, reachW, time, seed, phase
      );

      var wAlpha = (0.24 + predator * 0.16) * life;
      var wGrad = ctx.createLinearGradient(
        ends.start.x, ends.start.y, ends.end.x, ends.end.y
      );
      wGrad.addColorStop(0, rgba(colour, wAlpha));
      wGrad.addColorStop(0.5, rgba(colour, wAlpha * 0.45));
      wGrad.addColorStop(1, rgba(colour, 0));

      ctx.fillStyle = wGrad;
      ctx.fill();
    }

    // 4. Inner body — layered translucency, brightest just ahead of
    //    the centre so the comet has a "head" and a soft trailing
    //    mass. It breathes on its own clock.
    var bodyR = s * (0.86 + pulse * 0.06 + predator * 0.22) * breathe;
    var bodyX = coreX + wobX * 0.5;
    var bodyY = wobY * 0.5;
    var body = ctx.createRadialGradient(
      bodyX + s * 0.12, bodyY, 0,
      bodyX, bodyY, bodyR
    );
    body.addColorStop(0, rgba([255, 255, 255], 0.50 * life));
    body.addColorStop(0.22, rgba(colour, 0.46 * life));
    body.addColorStop(0.62, rgba(colour, 0.20 * life));
    body.addColorStop(1, rgba(colour, 0));
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.ellipse(
      bodyX, bodyY,
      bodyR * squash, bodyR / squash,
      0, 0, TAU
    );
    ctx.fill();

    // 5. Core — a small, intense heart. Deliberately offset so the
    //    comet never resolves into a plain concentric circle.
    var coreR = s * (0.34 + predator * 0.10);
    var core = ctx.createRadialGradient(
      coreX + s * 0.05 + wobX, wobY, 0,
      coreX + wobX, wobY, coreR
    );
    core.addColorStop(0, rgba([255, 255, 255], 0.92 * life));
    core.addColorStop(0.3, rgba(colour, 0.72 * life));
    core.addColorStop(1, rgba(colour, 0));
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(coreX + wobX, wobY, coreR, 0, TAU);
    ctx.fill();

    // 6. Drifting motes — a handful of particles orbiting the body,
    //    each on its own phase, so the comet seems to shed light.
    var motes = 4 + shape;

    for (var m = 0; m < motes; m++) {
      var moteSeed = m * 2.399 + seed * 0.61;
      var orbit =
        s * (0.9 + (m % 3) * 0.34) * breathe +
        Math.sin(time * 0.0022 + moteSeed) * s * 0.22;
      var spin = time * (0.0006 + (m % 4) * 0.00016) + moteSeed;
      var mx = coreX + wobX + Math.cos(spin) * orbit * squash;
      var my = wobY + Math.sin(spin) * orbit / squash;
      var mr = s * (0.10 + (m % 3) * 0.045);
      var fade =
        0.20 + 0.30 * (0.5 + 0.5 * Math.sin(time * 0.004 + moteSeed * 3));

      var mote = ctx.createRadialGradient(mx, my, 0, mx, my, mr);
      mote.addColorStop(0, rgba(colour, fade * life));
      mote.addColorStop(1, rgba(colour, 0));

      ctx.fillStyle = mote;
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, TAU);
      ctx.fill();
    }

    // 7. Approach corona — Round 2 only. A ring of light that swells
    //    as the comet closes on a target: the visual promise of the
    //    capture that is about to happen.
    if (predator > 0.02) {
      var ringR = s * (1.5 + predator * 1.3) * breathe;
      var ring = ctx.createRadialGradient(
        coreX + wobX, wobY + ringR * 0.72, ringR * 0.42,
        coreX + wobX, wobY, ringR
      );
      ring.addColorStop(0, rgba(colour, 0));
      ring.addColorStop(0.72, rgba(colour, 0.16 * predator * life));
      ring.addColorStop(1, rgba(colour, 0));

      ctx.fillStyle = ring;
      ctx.beginPath();
      ctx.arc(coreX + wobX, wobY, ringR, 0, TAU);
      ctx.fill();
    }

    ctx.restore();
  }

  global.COMET_COLOURS = COMET_COLOURS;
  global.cometIdentityFor = cometIdentityFor;
  global.cometIdentityCached = cometIdentityCached;
  global.cometMotionFor = cometMotionFor;
  global.cometHeading = cometHeading;
  global.drawCometBody = drawCometBody;

})(typeof window !== "undefined" ? window : this);
