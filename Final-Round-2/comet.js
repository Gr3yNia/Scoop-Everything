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
  /**
   * The comet's luminous body.
   *
   * This is the ORIGINAL body from Final-Version — the smooth tapered
   * tail, the two curling filaments, the offset core — restored because
   * the rebuilt ribbon version read as sharp and moved too slowly.
   * Three things are different from the original:
   *
   *   1. the internal clocks run ~16% faster, so the tail ripples and
   *      the filaments curl with the flowing movement of the original
   *      rather than drifting;
   *   2. a wider, softer halo (plus one extra low-alpha glow pass) so
   *      the dark palette sits in a bloom instead of a hard silhouette;
   *   3. an eye — a white dot with its own glow at the front of the
   *      head, which gives the creature a direction and a face.
   *
   * The colours are the dark palette (COMET_COLOURS above); the shape
   * and motion come from Final-Version/comet.js.
   *
   * The caller has already translated and rotated to the comet's
   * position and heading, so the tail is drawn along -x.
   */
  function drawCometBody(ctx, opts) {
    if (!ctx || !opts) return;

    var colour = opts.colour || [200, 200, 200];
    var shape = opts.shape || 0;
    var trail = opts.trail || 0;
    var s = opts.size;
    var time = opts.time || 0;
    var life = Math.max(0, Math.min(1, opts.life == null ? 1 : opts.life));
    var predator = Math.max(0, Math.min(1, opts.predator || 0));
    var seed = opts.seed || 0;

    // A little faster than the original (0.004 / 0.006 / 0.005) — the
    // movement is restored, then nudged up so it reads as flowing.
    var pulse = 0.5 + 0.5 * Math.sin(time * 0.0046 + seed * 1.7);

    // Each player keeps their own tail character (3 variants) and
    // their own silhouette (4 variants), so comets stay individually
    // readable even when two players' colours sit close together.
    var tailReach =
      s * (1.9 + trail * 0.65) * (1 + predator * 0.7);

    var squash = [1, 1.28, 0.86, 1.1][shape] || 1;

    var coreX = -s * (0.10 + shape * 0.035);

    // 1. Outer halo — an ellipse stretched along the heading rather
    //    than a concentric circle, so the form has direction and
    //    weight. Wider and softer than the original so the dark palette
    //    glows instead of cutting a hard shape out of the background.
    ctx.save();
    ctx.scale(squash, 1 / squash);

    var haloR = s * (2.8 + pulse * 0.3 + predator * 0.9);
    var halo = ctx.createRadialGradient(
      -s * 0.35, 0, 0,
      -s * 0.35, 0, haloR
    );
    halo.addColorStop(0, rgba(colour, (0.34 + predator * 0.16) * life));
    halo.addColorStop(0.35, rgba(colour, (0.16 + predator * 0.07) * life));
    halo.addColorStop(1, rgba(colour, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(-s * 0.35, 0, haloR, 0, TAU);
    ctx.fill();

    // One extra, much wider and fainter pass: the soft bloom that makes
    // the body melt into the background instead of ending at an edge.
    var bloomR = s * (4.6 + pulse * 0.4 + predator * 0.8);
    var bloom = ctx.createRadialGradient(
      -s * 0.35, 0, 0,
      -s * 0.35, 0, bloomR
    );
    bloom.addColorStop(0, rgba(colour, (0.13 + predator * 0.06) * life));
    bloom.addColorStop(0.45, rgba(colour, (0.06 + predator * 0.03) * life));
    bloom.addColorStop(1, rgba(colour, 0));
    ctx.fillStyle = bloom;
    ctx.beginPath();
    ctx.arc(-s * 0.35, 0, bloomR, 0, TAU);
    ctx.fill();

    ctx.restore();

    // 2. Tail — a tapered ribbon of light behind the comet, rippling
    //    gently so it never looks rigid. (Original shape; the ripple is
    //    ~17% quicker than the original's 0.006.)
    var tailGrad = ctx.createLinearGradient(
      coreX, 0, coreX - tailReach, 0
    );
    tailGrad.addColorStop(0, rgba(colour, 0.42 * life));
    tailGrad.addColorStop(0.45, rgba(colour, 0.16 * life));
    tailGrad.addColorStop(1, rgba(colour, 0));

    ctx.fillStyle = tailGrad;
    ctx.beginPath();
    ctx.moveTo(coreX, -s * 0.40);
    ctx.quadraticCurveTo(
      coreX - tailReach * 0.55,
      -s * (0.20 + 0.10 * Math.sin(time * 0.007 + seed)),
      coreX - tailReach,
      -s * 0.03
    );
    ctx.lineTo(coreX - tailReach, s * 0.03);
    ctx.quadraticCurveTo(
      coreX - tailReach * 0.55,
      s * (0.20 + 0.10 * Math.cos(time * 0.007 + seed)),
      coreX,
      s * 0.40
    );
    ctx.closePath();
    ctx.fill();

    // 3. Inner body — layered translucency, brightest just ahead of
    //    the centre so the comet has a "head" and a soft trailing
    //    mass. Smooth, exactly as the original drew it.
    var bodyR = s * (0.86 + pulse * 0.06 + predator * 0.22);
    var body = ctx.createRadialGradient(
      coreX + s * 0.12, 0, 0,
      coreX, 0, bodyR
    );
    body.addColorStop(0, rgba([255, 255, 255], 0.50 * life));
    body.addColorStop(0.22, rgba(colour, 0.46 * life));
    body.addColorStop(0.62, rgba(colour, 0.20 * life));
    body.addColorStop(1, rgba(colour, 0));
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.ellipse(
      coreX, 0,
      bodyR * squash, bodyR / squash,
      0, 0, TAU
    );
    ctx.fill();

    // 4. Filaments — two soft luminous strands curling off the head,
    //    a touch quicker than the original (0.005 / 0.0045).
    ctx.strokeStyle = rgba(colour, (0.26 + predator * 0.18) * life);
    ctx.lineWidth = Math.max(0.6, s * 0.075);
    ctx.lineCap = "round";

    for (var strand = 0; strand < 2; strand++) {
      var side = strand === 0 ? -1 : 1;
      var reach = s * (1.15 + shape * 0.12);

      ctx.beginPath();
      ctx.moveTo(coreX + s * 0.1, side * s * 0.16);
      ctx.quadraticCurveTo(
        coreX - reach * 0.45,
        side * s * (0.72 + 0.16 * Math.sin(time * 0.0058 + strand * 2.1)),
        coreX - reach,
        side * s * (0.34 + 0.20 * Math.cos(time * 0.0052 + strand))
      );
      ctx.stroke();
    }

    // 5. Core — a small, intense heart. Deliberately offset so the
    //    comet never resolves into a plain concentric circle.
    var coreR = s * (0.34 + predator * 0.10);
    var core = ctx.createRadialGradient(
      coreX + s * 0.05, 0, 0,
      coreX, 0, coreR
    );
    core.addColorStop(0, rgba([255, 255, 255], 0.92 * life));
    core.addColorStop(0.3, rgba(colour, 0.72 * life));
    core.addColorStop(1, rgba(colour, 0));
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(coreX, 0, coreR, 0, TAU);
    ctx.fill();

    // 6. Eye — a white dot at the front of the head, in its own soft
    //    glow, pulsing gently. It is what makes the comet read as a
    //    creature looking where it is going rather than a shape.
    var eyeX = coreX + s * 0.30;
    var eyeR = s * 0.34;
    var eyeBeat = 0.88 + 0.12 * Math.sin(time * 0.006 + seed * 2.4);

    var eye = ctx.createRadialGradient(eyeX, 0, 0, eyeX, 0, eyeR);
    eye.addColorStop(0, rgba([255, 255, 255], 0.97 * life * eyeBeat));
    eye.addColorStop(0.30, rgba([255, 255, 255], 0.62 * life * eyeBeat));
    eye.addColorStop(0.60, rgba([255, 255, 255], 0.18 * life));
    eye.addColorStop(1, rgba([255, 255, 255], 0));
    ctx.fillStyle = eye;
    ctx.beginPath();
    ctx.arc(eyeX, 0, eyeR, 0, TAU);
    ctx.fill();

    // 7. Drifting motes — a handful of particles orbiting the body,
    //    each on its own phase, so the comet seems to shed light.
    var motes = 4 + shape;

    for (var m = 0; m < motes; m++) {
      var moteSeed = m * 2.399 + seed * 0.61;
      var orbit =
        s * (0.9 + (m % 3) * 0.34) +
        Math.sin(time * 0.0022 + moteSeed) * s * 0.22;
      var spin = time * (0.0006 + (m % 4) * 0.00016) + moteSeed;
      var mx = coreX + Math.cos(spin) * orbit * squash;
      var my = Math.sin(spin) * orbit / squash;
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

    // 8. Approach corona — Round 2 only. A ring of light that swells
    //    as the comet closes on a target: the visual promise of the
    //    capture that is about to happen.
    if (predator > 0.02) {
      var ringR = s * (1.5 + predator * 1.3);
      var ring = ctx.createRadialGradient(
        coreX, ringR * 0.72, ringR * 0.42,
        coreX, 0, ringR
      );
      ring.addColorStop(0, rgba(colour, 0));
      ring.addColorStop(0.72, rgba(colour, 0.16 * predator * life));
      ring.addColorStop(1, rgba(colour, 0));

      ctx.fillStyle = ring;
      ctx.beginPath();
      ctx.arc(coreX, 0, ringR, 0, TAU);
      ctx.fill();
    }
  }

  global.COMET_COLOURS = COMET_COLOURS;
  global.cometIdentityFor = cometIdentityFor;
  global.cometIdentityCached = cometIdentityCached;
  global.cometMotionFor = cometMotionFor;
  global.cometHeading = cometHeading;
  global.drawCometBody = drawCometBody;

})(typeof window !== "undefined" ? window : this);
