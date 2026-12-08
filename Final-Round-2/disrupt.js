
/*
  SCOOP EVERYTHING — DISRUPT

  SENSOR → NICKNAME → INSTRUCTIONS → I'M READY → COUNTDOWN → PLAY

  Hold + Scoop: release a comet
  Tilt: steer the comet
  Shake: scatter the comets
  Round 1: comets drift and touch artworks harmlessly
  Round 2: a comet captures the artwork it reaches
  Comets expire after 10 seconds

  The shared display controls:
  - Start and countdown
  - Round 1 (30 seconds) and the untimed Round 2
  - Collisions, cumulative scoring and the winner
*/

// ========================================
// SETTINGS
// ========================================

const SCOOP = {
  dip: 0.30,
  reversal: 0.15,
  rearm: 0.12,
  minMs: 140,
  maxMs: 4500,
  cooldownMs: 320,
  smoothing: 0.25
};

const ART = {
  background: [233, 234, 240],
  fragmentsPerScoop: 1,
  maxFragments: 20,
  lifetimeMs: 10000,
  minSize: 24,
  maxSize: 72,
  movementStrength: 0.0045,
  maxSpeed: 0.006,
  motionDeadzone: 0.05,
  movementThreshold: 0.06,
  fullTilt: 0.3,
  movingFriction: 0.91,
  restingFriction: 0.68,
  shakeThreshold: 1.8,
  shakeMaximum: 15,
  shakeCooldown: 250,
  shakeStrength: 0.008,
  appearMs: 350,
  fadeOutMs: 500
};

const GAME = {
  roundMs: 30000,
  recoveryMs: 5000,
  countdownMs: 3000,
  soundVolume: 0.03
};

const PALETTE = [
  [217, 167, 160],
  [169, 196, 196],
  [199, 180, 219],
  [227, 197, 162],
  [155, 170, 205],
  [238, 230, 223],
  [177, 159, 193],
  [203, 190, 216],
  [190, 212, 225],
  [235, 204, 190],
  [183, 202, 180],
  [222, 185, 202]
];

// Comet appearance lives in comet.js — the DISRUPT phone draws the
// same luminous creature the audience sees on the shared display.

// Everything that differs between the lobby and the two rounds lives
// in one block. The lobby and Round 2 share the original light-grey
// background, so they only differ in name.
const THEMES = {
  lobby: {
    background: [233, 234, 240],
    hud: null
  },

  1: {
    background: [0, 0, 0],
    hud: [226, 233, 240]
  },

  2: {
    background: [233, 234, 240],
    hud: null
  }
};

// Read only while Round 1 runs, so Round 2 and the lobby keep their
// original grey HUD text exactly as it was.
let hudOverride = null;

// ============================================================
// PLAYER IDENTITY AND NICKNAME
// ============================================================

// COMET_COLOURS, cometIdentityFor and drawCometBody all come from
// comet.js, so a player's colour, silhouette and tail are identical
// here and on the shared display.

// Cleans what the player actually typed: up to six characters of
// letters, numbers and spaces. Returns "" when nothing usable was
// entered — there is deliberately no fallback name. Ownership is the
// device id, so an invented label would only hide a missing entry, and
// two players would silently end up sharing it.
function normalizeNickname(raw) {
  return String(raw == null ? "" : raw)
    .replace(/[^A-Za-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 6)
    .trim();
}

// The chosen nickname is remembered on this device and this role, so a
// reload or a dropped connection does not make the player invent a new
// identity. It is never a preset example: an unknown device starts
// empty. The key is role-scoped because CREATE and DISRUPT can run on
// the same machine and must not overwrite each other's name.
const NICKNAME_KEY = "scoop-everything-r2-nickname-disrupt";

function loadNickname() {
  try {
    return localStorage.getItem(NICKNAME_KEY) || "";
  } catch (error) {
    return "";
  }
}

function saveNickname(value) {
  try {
    localStorage.setItem(NICKNAME_KEY, value);
  } catch (error) {
    // Private browsing: the session still works, it just forgets.
  }
}

// ============================================================
// KEEP THE NICKNAME FIELD TYPEABLE
// ============================================================
//
// p5-phone's lockGestures() cancels touchstart and pointerdown
// everywhere so the page cannot be pulled, swiped or pinch-zoomed.
// Cancelling those two events on a text field also cancels the field's
// focus — which is why a phone ignored a tap on the nickname box and
// the keyboard never opened, while "Continue" appeared to "unlock" it:
// Continue does not rely on the tap, it calls focus() itself.
//
// This runs at load time, in the capture phase on window. The capture
// path is window -> document -> ... -> target, so it sees a touch
// before the gesture lock's handlers do and stops those from ever
// seeing one that starts on a field. Touches on the game itself are
// untouched, so lockGestures keeps doing its job.
["touchstart", "pointerdown"].forEach(function (type) {
  window.addEventListener(
    type,
    function (event) {
      const target = event.target;

      if (
        target &&
        target.nodeType === 1 &&
        typeof target.closest === "function" &&
        target.closest("input, textarea, select")
      ) {
        event.stopImmediatePropagation();
      }
    },
    true
  );
});

// Belt and braces: if anything still manages to cancel the tap, focus
// the field explicitly when it ends. focus() works even when the
// default action was prevented — that is how Continue gets away with
// it today — so the field is editable on the very first tap either way.
function keepFieldFocusable(input) {
  if (!input) return;

  input.addEventListener(
    "touchend",
    function () {
      if (document.activeElement !== input) input.focus();
    },
    { passive: true }
  );
}

let nickname = "";
let myCometIdentity = null;

// Stage 4: artworks this player personally captured, with the original
// CREATE player's identity preserved on each one.
let myCaptures = [];
let lifetimeCaptures = 0;
let galleryPanel = null;

// ============================================================
// ARTWORK MINIATURES (GALLERY)
// ============================================================
// Same renderer as the CREATE phone, so both galleries show a captured
// piece identically: colours, section symmetry, the four shape types,
// and the original owner's nickname.

function miniColour(c, alpha) {
  return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + alpha + ")";
}

function drawMiniGroup(ctx, frags, colors, radius) {
  for (let i = 0; i < frags.length; i++) {
    const f = frags[i];

    ctx.save();
    ctx.translate(radius * f.distance, radius * f.offset);
    ctx.rotate(f.rotation);

    const size = radius * f.size;
    const c = colors[f.colorIndex];

    if (c) {
      ctx.fillStyle = miniColour(c, 0.62);
      ctx.strokeStyle = miniColour(
        [Math.min(255, c[0] + 25), Math.min(255, c[1] + 25), Math.min(255, c[2] + 25)],
        0.75
      );
      ctx.lineWidth = 0.9;
      ctx.beginPath();

      const t = f.type;

      if (t === 0) {
        ctx.rect(-size * 0.5, -size * 0.23, size, size * 0.46);
      } else if (t === 1) {
        ctx.moveTo(-size * 0.5, -size * 0.25);
        ctx.lineTo(size * 0.25, -size * 0.4);
        ctx.lineTo(size * 0.5, size * 0.2);
        ctx.lineTo(-size * 0.2, size * 0.35);
        ctx.closePath();
      } else if (t === 2) {
        ctx.moveTo(-size * 0.45, size * 0.3);
        ctx.lineTo(0, -size * 0.45);
        ctx.lineTo(size * 0.5, size * 0.25);
        ctx.closePath();
      } else {
        ctx.rect(-size * 0.25, -size * 0.45, size * 0.5, size * 0.9);
      }

      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }
}

// Thumbnails use the very same renderer as the display and the CREATE
// phone, so a captured piece stays recognisable at 60px and still shows
// its original owner's nickname. `stable` freezes it on one
// representative frame — identical on every device.
function drawArtworkMini(ctx, art, nicknameText) {
  renderArtwork(ctx, art, 38, 42, 32, Date.now(), {
    detail: 0.55,
    glow: 0.55,
    stable: true
  });

  if (nicknameText) {
    ctx.fillStyle = "rgba(52,59,77,.95)";
    ctx.font = "600 10px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(nicknameText, 38, 86);
  }
}

// ========================================
// NETWORK
// ========================================

const SHARE_HOST =
  "https://p5-phone-share.npuckett.workers.dev";

const SHARE_ROOM = "scoop-everything-round2";
const SHARE_APP = "scoop-everything";

// Stable per device and per role, exactly like the CREATE phone: a
// reload must come back as the same participant, not a new one.
function loadParticipantId(role) {
  const key = "scoop-everything-r2-id-" + role;

  try {
    const stored = localStorage.getItem(key);

    if (stored) return stored;

    const fresh =
      role + "-" + Math.random().toString(36).slice(2, 10);

    localStorage.setItem(key, fresh);

    return fresh;
  } catch (error) {
    return role + "-" + Math.random().toString(36).slice(2, 10);
  }
}

const DISRUPT_ID = loadParticipantId("disrupt");

const SEND_INTERVAL = 65;

let lastSendAt = 0;

// ========================================
// STATE
// ========================================

let sensorButton;
let readyOverlay;
let joinButton;
let readyButton;
let readyStatus;

// The nickname step and the ready step are separate on purpose: typing
// a name must never mark a player ready. Only "I'm Ready" does that.
let lastReadySentAt = 0;
let lastJoinedSentAt = 0;
// Set only when the player actually completes the nickname step this
// session, so a retained name never re-joins them by itself.
let hasJoined = false;
let lobbyOther = { joined: 0, ready: 0 };

let gameOverlay;
let briefingOverlay;

let trackedFingerId = null;
let fingerHeld = false;
let touchesWereEmpty = true;

let scoopState = "waiting";
let gesture = null;
let totalScoops = 0;

let lastFilteredX = null;
let lastMotionAt = 0;
let motionSpeedX = 0;

let fragments = [];
let nextFragmentId = 1;

let previousTiltX = null;
let previousTiltY = null;
let previousMotionTime = null;

// Neutral holding pose for the round. Captured from the first frames of
// play, so "neutral" means however the player is already holding the
// phone rather than one fixed orientation. It is recaptured only when
// the player joins or taps Calibrate — never continuously — so
// intentional steering is never pulled back towards a moving baseline.
let neutralX = null;
let neutralY = null;
let neutralSamples = 0;

// Rest noise measured during calibration, used as the tilt deadzone so
// a jittery phone does not drift while a quiet phone stays responsive.
let tiltNoiseFloor = ART.motionDeadzone;
let calibrating = false;
let noiseDeviations = [];
let calibratePlayButton = null;

// Normalised tilt, -1..1 per axis. updateFragment() turns these into
// fragment velocity.
let motionX = 0;
let motionY = 0;
let motionMagnitude = 0;

let previousAcceleration = null;
let lastShakeAt = 0;
let shakeEnergy = 0;
let totalShakes = 0;
let totalHits = 0;

const spentFragmentIds = new Set();

let gamePhase = "lobby";
let playerReady = false;
let roundId = null;

// 1 = Discover (practice), 2 = Compete. The display decides this and
// sends it on every game event; this phone only follows.
let currentRound = 1;

let roundEndsAt = 0;
let countdownEndsAt = 0;
let recoveryEndsAt = 0;

let gameWinner = null;
let audioContext = null;

// ========================================
// SETUP
// ========================================

function setup() {
  createCanvas(windowWidth, windowHeight);
  pixelDensity(1);
  frameRate(60);

  sensorButton = createButton(
    "Enable Motion Sensors"
  );

  sensorButton.id("enable-sensors");
  sensorButton.size(220, 54);

  sensorButton.style("background", "#343B4D");
  sensorButton.style("color", "#FFFFFF");
  sensorButton.style("border", "none");
  sensorButton.style("border-radius", "28px");
  sensorButton.style("font-size", "13px");
  sensorButton.style("z-index", "9000");

  positionSensorButton();

  enableSensorOn("#enable-sensors");
  lockGestures();

  shareSetup({
    host: SHARE_HOST,
    room: SHARE_ROOM,
    app: SHARE_APP,
    me: {
      name: "DISRUPT",
      role: 2,
      participantId: DISRUPT_ID
    }
  });

  shareConnect().catch(err => console.warn("share:", err));

  setupReadyScreen();
  setupGameOverlay();
  setupBriefingScreen();
  setupCalibrateControl();
  setupGalleryPanel();

  textAlign(CENTER, CENTER);
}

function positionSensorButton() {
  if (!sensorButton) return;

  sensorButton.position(
    width / 2 - 110,
    height / 2 - 27
  );
}

function motionSensorsAreEnabled() {
  return typeof sensorsEnabled !== "undefined"
    ? Boolean(sensorsEnabled)
    : Boolean(window.sensorsEnabled);
}

// ========================================
// DRAW
// ========================================

function draw() {
  background(...ART.background);

  const sensorsOn = motionSensorsAreEnabled();

  // STEP 1: SENSOR PERMISSION
  if (!sensorsOn) {
    if (readyOverlay) {
      readyOverlay.style.display = "none";
    }

    if (sensorButton) {
      sensorButton.show();
    }

    noStroke();
    fill(...(hudOverride || [52, 59, 77]));
    textAlign(CENTER, CENTER);
    textSize(17);

    text(
      "Enable motion sensors to begin",
      width / 2,
      height / 2 - 80
    );

    return;
  }

  if (sensorButton) {
    sensorButton.hide();
  }

  // STEP 2: ROLE GUIDE
  if (readyOverlay) {
    readyOverlay.style.display =
      gamePhase === "lobby" ? "flex" : "none";
  }

  updateFinger();

  // STEP 3: GAMEPLAY
  if (gamePhase === "playing") {
    updateScoopGesture();
    updatePhoneMovement();
    updateShake();

    const now = millis();
    const oldCount = fragments.length;

    fragments = fragments.filter(f =>
      now < f.expiresAt &&
      !spentFragmentIds.has(f.id)
    );

    for (const f of fragments) {
      updateFragment(f);
      drawFragment(f);
    }

    sendFragmentPositions(
      fragments.length !== oldCount
    );

    if (fragments.length === 0) {
      noStroke();
      fill(...(hudOverride || [100, 106, 123]));
      textAlign(CENTER, CENTER);
      textSize(18);

      text(
        "DISRUPT — Hold + Scoop!",
        width / 2,
        height * 0.62
      );
    }

    drawDebug();
    drawInstructions();

  } else {
    resetGestureWhenInactive();
  }

  updateGameOverlay();

  updateCalibrateControl();
  updateGalleryPanel();

  // Reannounce readiness for late connections.
  if (
    playerReady &&
    gamePhase === "lobby" &&
    frameCount % 60 === 0
  ) {
    sendReady();
  }
}

// ========================================
// READY GUIDE
// ========================================

function setupReadyScreen() {
  readyOverlay = document.createElement("div");

  readyOverlay.id = "disrupt-ready-overlay";
  readyOverlay.className = "ready-overlay";

  readyOverlay.style.cssText = `
    position:fixed;
    inset:0;
    z-index:8000;
    background:#E9EAF0;
    display:none;
    align-items:center;
    justify-content:center;
    padding:20px;
    box-sizing:border-box;
    font-family:system-ui,sans-serif;
    color:#343B4D;
    text-align:center;
    overflow-y:auto;
  `;

  // Scoop Everything is played holding the phone sideways, where there
  // are only ~375-390px of height. These rules tighten the ready screen
  // so the image and the I'm Ready button both fit without scrolling.
  // Portrait (max-height > 480px) and the Round 2 briefing are untouched.
  const readyStyle = document.createElement("style");
  readyStyle.textContent = `
    @media (max-height: 480px) {
      .ready-overlay { padding: 6px !important; }
      .ready-card { max-width: 430px !important; padding: 12px 16px !important; }
      .ready-eyebrow { font-size: 10px !important; margin-bottom: 5px !important; }
      .ready-symbol { display: none !important; }
      .ready-title { font-size: 21px !important; margin-bottom: 5px !important; }
      .ready-subtitle { font-size: 12px !important; line-height: 1.45 !important; margin-bottom: 6px !important; }
      .ready-heading { font-size: 10px !important; margin-bottom: 5px !important; }
      .ready-guide { max-height: 118px !important; object-fit: contain !important; margin-bottom: 7px !important; }
      .ready-duration { font-size: 11px !important; margin-bottom: 7px !important; }
      .ready-button { padding: 11px !important; font-size: 13px !important; }
      .ready-status { font-size: 11px !important; margin-top: 7px !important; }
    }
  `;
  document.head.appendChild(readyStyle);

  readyOverlay.innerHTML = `
    <div class="ready-card" style="
      width:100%;
      max-width:390px;
      margin:auto;
      background:#F8F8FA;
      border-radius:24px;
      padding:28px 23px;
      box-sizing:border-box;
    ">

      <div class="ready-eyebrow" style="
        font-size:10px;
        letter-spacing:2px;
        color:#85899A;
        margin-bottom:16px;
      ">
        SCOOP EVERYTHING
      </div>

      <div class="ready-symbol" style="
        font-size:38px;
        line-height:1.2;
        margin-bottom:12px;
      ">
        ◇
      </div>

      <h1 class="ready-title" style="
        font-size:30px;
        font-weight:400;
        margin:0 0 10px;
      ">
        DISRUPT
      </h1>

      <p class="ready-subtitle" style="
        font-size:13px;
        line-height:1.7;
        color:#74798A;
        margin:0 0 24px;
      ">
        Release comets and steer them into
        artworks to capture them.
      </p>

      <!-- STEP 1 — NICKNAME -->

      <div id="disrupt-join-step">

        <div style="
          font-size:13px;
          letter-spacing:1px;
          color:#343B4D;
          font-weight:500;
          margin-bottom:14px;
        ">
          Choose your nickname
        </div>

        <input
          id="disrupt-nickname"
          type="text"
          maxlength="6"
          inputmode="text"
          autocomplete="off"
          autocorrect="off"
          autocapitalize="off"
          spellcheck="false"
          placeholder="Your nickname"
          aria-label="Your nickname, up to 6 characters"
          style="
            width:100%;
            padding:13px 16px;
            border:1px solid #C9CCD6;
            border-radius:14px;
            background:white;
            color:#343B4D;
            font-family:inherit;
            font-size:20px;
            letter-spacing:.12em;
            text-align:center;
            box-sizing:border-box;
            margin-bottom:12px;
          "
        >

        <p id="disrupt-nickname-hint" style="
          font-size:12px;
          line-height:1.6;
          color:#85899A;
          margin:0 0 20px;
        ">
          Up to 6 characters. This is how you will appear on the
          shared display.
        </p>

        <button
          class="ready-button"
          id="disrupt-join-button"
          style="
            width:100%;
            padding:15px;
            background:#343B4D;
            color:white;
            border:0;
            border-radius:30px;
            font-size:14px;
            cursor:pointer;
            touch-action:manipulation;
          "
        >
          Continue
        </button>

      </div>

      <!-- STEP 2 — READY (after joining) -->

      <!-- STEP 2 — READY. Onboarding is deliberately short: the
           gesture walkthrough lives in Round 1, not here. -->
      <div id="disrupt-ready-step" style="display:none">

        <div class="ready-heading" style="
          font-size:11px;
          letter-spacing:2px;
          color:#85899A;
          margin-bottom:12px;
        ">
          YOU ARE DISRUPTING
        </div>

        <p style="
          font-size:14px;
          line-height:1.7;
          color:#74798A;
          margin:0 0 20px;
        ">
          Next up: Round 1, a short guided tutorial.
        </p>

        <button class="ready-button" id="disrupt-ready-button" style="
          width:100%;
          padding:15px;
          background:#343B4D;
          color:white;
          border:0;
          border-radius:30px;
          font-size:14px;
          cursor:pointer;
          touch-action:manipulation;
          margin-bottom:12px;
        ">
          I'm Ready
        </button>

        <button
          id="disrupt-calibrate-button"
          style="
            width:100%;
            padding:12px;
            background:transparent;
            color:#74798A;
            border:1px solid #C9CCD6;
            border-radius:30px;
            font-size:13px;
            cursor:pointer;
            touch-action:manipulation;
          "
        >
          Calibrate tilt
        </button>

      </div>

      <p
        class="ready-status"
        id="disrupt-ready-status"
        style="
          font-size:12px;
          color:#85899A;
          margin:18px 0 0;
          line-height:1.5;
        "
      >
        Waiting for you to get ready.
      </p>

    </div>
  `;

  document.body.appendChild(readyOverlay);

  joinButton = document.getElementById(
    "disrupt-join-button"
  );

  readyButton = document.getElementById(
    "disrupt-ready-button"
  );

  readyStatus = document.getElementById(
    "disrupt-ready-status"
  );

  const nicknameInput = document.getElementById(
    "disrupt-nickname"
  );

  // A returning device comes back with the name it already chose; a
  // new one starts empty with only the placeholder showing.
  if (nicknameInput && !nicknameInput.value) {
    nicknameInput.value = loadNickname();
  }

  // First tap on the field must open the keyboard, on both roles and
  // for returning players too — see keepFieldFocusable.
  keepFieldFocusable(nicknameInput);

  // STEP 1 -> STEP 2: validate the name and reveal the role
  // instructions. Nothing is sent yet — typing a nickname on its own
  // must never mark a player ready.
  if (joinButton) {
    joinButton.addEventListener("click", event => {
      event.stopPropagation();

      const typed = normalizeNickname(
        nicknameInput ? nicknameInput.value : ""
      );

      const hint = document.getElementById(
        "disrupt-nickname-hint"
      );

      if (!typed) {
        if (hint) {
          hint.textContent =
            "Please enter a nickname to continue.";
          hint.style.color = "#B4483F";
        }

        if (nicknameInput) nicknameInput.focus();

        return;
      }

      if (hint) {
        hint.textContent =
          "Up to 6 characters. This is how you will appear on the shared display.";
        hint.style.color = "#85899A";
      }

      nickname = typed;
      myCometIdentity = cometIdentityFor(DISRUPT_ID);
      saveNickname(nickname);

      if (nicknameInput) nicknameInput.value = nickname;

      const joinStep = document.getElementById(
        "disrupt-join-step"
      );

      const readyStep = document.getElementById(
        "disrupt-ready-step"
      );

      if (joinStep) joinStep.style.display = "none";
      if (readyStep) readyStep.style.display = "block";

      unlockGameAudio();

      // Joined, but not ready — the display must not count us as
      // ready until "I'm Ready" is tapped.
      hasJoined = true;
      sendJoined();
    });
  }

  // STEP 2 -> WAITING: this is the only thing that marks a player
  // ready, so opening the instruction screen changes nothing.
  if (readyButton) {
    readyButton.addEventListener("click", event => {
      event.stopPropagation();

      if (playerReady) return;

      if (!nickname) return;

      playerReady = true;
      readyButton.disabled = true;
      readyButton.textContent = "Ready ✓";
      readyButton.style.background = "#9B9EAD";

      readyStatus.textContent =
        "Waiting for CREATE to join...";

      sendReady();
    });
  }

  // A timer rather than draw(): requestAnimationFrame stops running in
  // a backgrounded tab, and the display must still hear from this
  // player while the lobby is open.
  setInterval(resendLobbyState, 1000);

  // Manual tilt recalibration before joining. Calibration also runs
  // automatically when a round starts; this is the escape hatch for a
  // phone picked up at an odd angle.
  const calibrateButton = document.getElementById(
    "disrupt-calibrate-button"
  );

  if (calibrateButton) {
    calibrateButton.addEventListener("click", event => {
      event.stopPropagation();
      unlockGameAudio();
      startTiltCalibration();
    });
  }
}

// The ready event is idempotent on the display (keyed by participant
// id), so it is safe to send more than once. That matters: the socket
// is still opening while a player taps "I'm Ready", and a single
// fire-and-forget send would be lost forever with the display sitting
// on "Waiting for Players".
function sendReady() {
  if (
    !playerReady ||
    typeof shareEmit !== "function"
  ) {
    return;
  }

  lastReadySentAt = Date.now();

  shareEmit("player-ready", {
    player: 2,
    mode: "disrupt",
    participantId: DISRUPT_ID,
    nickname,
    ready: true
  });
}

// Sent the moment the nickname is accepted: this player has joined the
// lobby but has deliberately NOT been marked ready yet.
function sendJoined() {
  if (typeof shareEmit !== "function") return;
  if (!nickname) return;

  lastJoinedSentAt = Date.now();

  shareEmit("player-joined", {
    player: 2,
    mode: "disrupt",
    participantId: DISRUPT_ID,
    nickname
  });
}

// Lobby heartbeat. Both events are idempotent on the display (keyed by
// participant id), so re-sending is safe. It retries a send that raced
// the socket opening — without this, a player who tapped before the
// connection was up sat forever on "Waiting for Players" while their
// own screen said they were ready.
function resendLobbyState() {
  if (gamePhase !== "lobby") return;
  if (!hasJoined) return;

  const now = Date.now();

  if (playerReady) {
    if (now - lastReadySentAt < 2000) return;
    sendReady();
    return;
  }

  if (now - lastJoinedSentAt < 2000) return;
  sendJoined();
}

// The display broadcasts who has joined and who is ready, so this
// phone can say which role it is actually waiting for instead of
// guessing.
function receiveLobbyState(data) {
  if (!data) return;

  const other =
    data.role === "disrupt" ? data.create : data.disrupt;

  if (!other) return;

  lobbyOther = {
    joined: Number(other.joined) || 0,
    ready: Number(other.ready) || 0
  };

  updateWaitingText();
}

function updateWaitingText() {
  if (!playerReady || !readyStatus) return;

  if (lobbyOther.ready > 0) {
    readyStatus.textContent =
      "Both ready — the round is about to begin.";
    return;
  }

  if (lobbyOther.joined > 0) {
    readyStatus.textContent =
      "Waiting for the other player to get ready...";
    return;
  }

  readyStatus.textContent =
    "Waiting for CREATE to join...";
}

// ========================================
// TILT CALIBRATION CONTROL
// ========================================

// Small always-reachable control shown while playing, so a player can
// recentre mid-round without leaving the game.
function setupCalibrateControl() {
  calibratePlayButton = document.createElement("button");

  calibratePlayButton.id = "disrupt-calibrate-play";
  calibratePlayButton.textContent = "Calibrate tilt";

  calibratePlayButton.style.cssText = `
    position:fixed;
    right:12px;
    bottom:16px;
    z-index:7000;
    padding:9px 14px;
    background:rgba(255,255,255,.9);
    color:#343B4D;
    border:1px solid #C9CCD6;
    border-radius:30px;
    font-family:system-ui,sans-serif;
    font-size:12px;
    cursor:pointer;
    touch-action:manipulation;
    display:none;
  `;

  calibratePlayButton.addEventListener("click", event => {
    event.stopPropagation();
    unlockGameAudio();
    startTiltCalibration();
  });

  document.body.appendChild(calibratePlayButton);
}

// Runs every frame: shows the control only while tilt actually matters
// and reflects whether a capture is in progress.
function updateCalibrateControl() {
  if (!calibratePlayButton) return;

  const label =
    calibrating ? "Calibrating…" : "Calibrate tilt";

  if (calibratePlayButton.textContent !== label) {
    calibratePlayButton.textContent = label;
  }

  calibratePlayButton.style.display =
    gamePhase === "playing" ? "block" : "none";
}

// ========================================
// CAPTURE GALLERY (STAGE 4)
// ========================================

function setupGalleryPanel() {
  galleryPanel = document.createElement("div");
  galleryPanel.id = "disrupt-gallery";

  galleryPanel.style.cssText = `
    position:fixed;
    left:50%;
    transform:translateX(-50%);
    top:80px;
    z-index:5100;
    display:none;
    text-align:center;
    font-family:system-ui,sans-serif;
    pointer-events:none;
  `;

  galleryPanel.innerHTML = `
    <div style="
      display:inline-block;
      background:rgba(255,255,255,.84);
      border:1px solid rgba(52,59,77,.14);
      border-radius:16px;
      padding:7px 13px;
      font-size:11px;
      letter-spacing:.08em;
      color:#343B4D;
      margin-bottom:7px;
    ">
      CAPTURED <b id="disrupt-captured" style="font-size:13px">0</b>
      &nbsp;·&nbsp;
      LIFETIME <b id="disrupt-lifetime" style="font-size:13px">0</b>
    </div>
    <div id="disrupt-gallery-row" style="
      display:flex;
      gap:6px;
      justify-content:center;
      flex-wrap:wrap;
    "></div>
  `;

  document.body.appendChild(galleryPanel);
}

// Rebuild the miniature row. Only called when the data changes.
function refreshGallery() {
  const row = document.getElementById("disrupt-gallery-row");
  const capturedEl = document.getElementById("disrupt-captured");
  const lifetimeEl = document.getElementById("disrupt-lifetime");

  if (!row) return;

  if (capturedEl) capturedEl.textContent = myCaptures.length;
  if (lifetimeEl) lifetimeEl.textContent = lifetimeCaptures;

  row.innerHTML = "";

  for (let i = 0; i < myCaptures.length; i++) {
    const art = myCaptures[i];
    const cell = document.createElement("canvas");

    cell.width = 76;
    cell.height = 96;
    cell.style.cssText =
      "display:block;background:rgba(255,255,255,.9);" +
      "border:1px solid rgba(52,59,77,.14);border-radius:10px;";

    row.appendChild(cell);

    // The original CREATE player's nickname travels with the piece.
    drawArtworkMini(cell.getContext("2d"), art, art.nickname);
  }
}

function updateGalleryPanel() {
  if (!galleryPanel) return;

  galleryPanel.style.display =
    gamePhase === "playing" && myCaptures.length > 0
      ? "block"
      : "none";
}

// Ask the display to rebuild my capture list — sent on every round
// start and whenever this phone adopts the display's state after a
// reconnect.
function requestGallery() {
  if (typeof shareEmit !== "function") return;

  shareEmit("gallery-request", {
    participantId: DISRUPT_ID,
    role: "disrupt",
    roundId
  });
}

function receiveGalleryState(data) {
  if (data.participantId !== DISRUPT_ID) return;

  if (Array.isArray(data.captures)) {
    myCaptures = data.captures;
  }

  if (Number.isFinite(data.lifetimeCaptures)) {
    lifetimeCaptures = data.lifetimeCaptures;
  }

  refreshGallery();
}

// Only captures I made enter my gallery, and each artwork enters once —
// several DISRUPT players can share a nickname without cross-contaminating.
function receiveArtworkCaptured(data) {
  if (
    data.roundId != null &&
    roundId != null &&
    data.roundId !== roundId
  ) {
    return;
  }

  if (data.capturedBy && data.capturedBy !== DISRUPT_ID) return;

  const id = String(data.artworkId);

  for (let i = 0; i < myCaptures.length; i++) {
    if (String(myCaptures[i].artworkId) === id) {
      refreshGallery();
      return;
    }
  }

  myCaptures.push({
    artworkId: id,
    nickname: data.creatorNickname || "",
    colors: data.colors,
    sections: data.sections,
    fragments: data.fragments
  });

  lifetimeCaptures = myCaptures.length;

  refreshGallery();
}

// ========================================
// ROUND 2 BRIEFING
// ========================================

// Shown in the gap between Round 1 and Round 2. The display owns the
// five-second timer: this panel appears on round-briefing and is
// dismissed by the existing game-countdown event, so the phones never
// run a clock of their own and cannot drift from the display.
function setupBriefingScreen() {
  briefingOverlay = document.createElement("div");

  briefingOverlay.style.cssText = `
    position:fixed;
    inset:0;
    z-index:8500;
    background:#E9EAF0;
    display:none;
    align-items:center;
    justify-content:center;
    overflow-y:auto;
    padding:16px;
    box-sizing:border-box;
    font-family:system-ui,sans-serif;
    color:#343B4D;
    text-align:center;
  `;

  briefingOverlay.innerHTML = `
    <div style="
      width:100%;
      max-width:420px;
      margin:auto;
      background:#F8F8FA;
      border-radius:24px;
      padding:22px 20px;
      box-sizing:border-box;
    ">

      <div style="
        font-size:11px;
        letter-spacing:2px;
        color:#85899A;
        margin-bottom:10px;
      ">
        ROUND 1 IS COMPLETE
      </div>

      <h1 style="
        font-size:25px;
        font-weight:400;
        margin:0 0 14px;
      ">
        ROUND 2 · COMPETE
      </h1>

      <img
        src="./assets/Instructional-Guide-Disrupt.png"
        alt="Three-step DISRUPT guide: scoop to release one fragment, tilt the phone to move it, then guide it into an artwork to destroy it."
        draggable="false"
        style="
          display:block;
          width:100%;
          height:auto;
          max-height:30vh;
          object-fit:contain;
          border-radius:12px;
          background:white;
          margin-bottom:14px;
        "
      >

      <div style="
        background:white;
        border-radius:16px;
        padding:14px 16px;
        text-align:left;
        font-size:13px;
        line-height:1.65;
      ">
        <b>DISRUPT</b> — Find and destroy! Scoop
        to release one fragment, then tilt to
        hit artworks. Each fragment lasts
        10 seconds.
      </div>

    </div>
  `;

  document.body.appendChild(briefingOverlay);
}

// ========================================
// GAME HUD
// ========================================

function setupGameOverlay() {
  gameOverlay = document.createElement("div");

  gameOverlay.id = "disrupt-game-overlay";

  gameOverlay.style.cssText = `
    position:fixed;
    top:18px;
    left:50%;
    transform:translateX(-50%);
    z-index:5000;
    pointer-events:none;
    text-align:center;
    font-family:system-ui,sans-serif;
    color:#343B4D;
    width:calc(100% - 120px);
    max-width:340px;
    display:none;
  `;

  document.body.appendChild(gameOverlay);
}

function updateGameOverlay() {
  if (!gameOverlay) return;

  const now = Date.now();

  if (
    gamePhase === "lobby" ||
    gamePhase === "waiting" ||
    gamePhase === "finished" ||
    gamePhase === "briefing"
  ) {
    gameOverlay.style.display = "none";
    return;
  }

  gameOverlay.style.display = "block";

  if (gamePhase === "countdown") {
    const seconds = Math.max(
      1,
      Math.ceil((countdownEndsAt - now) / 1000)
    );

    gameOverlay.innerHTML = `
      <div style="
        font-size:46px;
        font-weight:300;
      ">
        ${seconds}
      </div>
      <div style="font-size:12px">
        Get ready to disrupt
      </div>
    `;

    // Do not start gameplay until the
    // shared display sends game-start.
    if (now >= countdownEndsAt) {
      gameOverlay.innerHTML = `
        <div style="
          background:rgba(255,255,255,.9);
          border-radius:24px;
          padding:12px 18px;
          font-size:13px;
        ">
          Starting...
        </div>
      `;
    }

    return;
  }

  if (gamePhase === "playing") {
    const remaining = Math.max(
      0,
      Math.ceil((roundEndsAt - now) / 1000)
    );

    let recoveryHTML = "";

    if (recoveryEndsAt > now) {
      const recovery = Math.ceil(
        (recoveryEndsAt - now) / 1000
      );

      recoveryHTML = `
        <div style="
          margin-top:8px;
          padding:9px 12px;
          background:rgba(255,255,255,.94);
          border-radius:14px;
          font-size:13px;
        ">
          <b style="
            color:#B77C78;
            font-size:19px;
          ">
            ${recovery}
          </b>
          <div>No artworks remain!</div>
          <div style="font-size:11px">
            Stop CREATE from recovering.
          </div>
        </div>
      `;
    }

    const identity =
      myCometIdentity || cometIdentityFor(DISRUPT_ID);

    const swatch =
      "rgb(" + identity.colour.join(",") + ")";

    gameOverlay.innerHTML = `
      <div style="
        background:rgba(255,255,255,.87);
        border-radius:30px;
        padding:8px 15px;
        display:inline-block;
        font-size:13px;
        margin-bottom:7px;
      ">
        <span style="
          display:inline-block;
          width:11px;
          height:11px;
          border-radius:50%;
          background:${swatch};
          margin-right:8px;
          vertical-align:middle;
        "></span>
        <b>${nickname || "STAR"}</b> · DISRUPT · ${remaining}s
      </div>
      ${recoveryHTML}
    `;
  }
}

// ========================================
// ROUND THEME
// ========================================

function applyTheme(key) {
  const theme = THEMES[key] || THEMES.lobby;

  ART.background = theme.background;

  hudOverride = theme.hud;
}

// The display is the authority on which round is running. Every game
// event carries roundNumber, so a phone that joins late still lands on
// the right background.
function applyRoundTheme(roundNumber) {
  const round = Number(roundNumber);

  if (Number.isFinite(round) && THEMES[round]) {
    currentRound = round;
  }

  applyTheme(currentRound);
}

// ========================================
// SHARED EVENTS
// ========================================

function shareEvent(name, data, from) {
  if (!data) return;

  switch (name) {
    case "round-briefing":
      beginBriefing(data);
      break;

    case "artwork-captured":
      receiveArtworkCaptured(data);
      break;

    case "gallery-state":
      receiveGalleryState(data);
      break;

    case "game-countdown":
      beginCountdown(data);
      break;

    case "game-start":
      beginGame(data);
      break;

    case "game-state":
      synchronizeGame(data);
      break;

    case "lobby-state":
      receiveLobbyState(data);
      break;

    case "fragment-hit":
      receiveFragmentHit(data);
      break;

    case "game-over":
      finishGame(data);
      break;

    case "game-reset":
      resetGame();
      break;
  }
}

// The display runs a five-second briefing between the rounds. Show this
// role's objectives and wait: game-countdown is what dismisses it.
function beginBriefing(data) {
  if (
    data.roundId != null &&
    roundId != null &&
    data.roundId !== roundId
  ) {
    return;
  }

  roundId = data.roundId ?? roundId;

  applyRoundTheme(data.roundNumber);

  gamePhase = "briefing";

  if (readyOverlay) {
    readyOverlay.style.display = "none";
  }

  if (gameOverlay) {
    gameOverlay.style.display = "none";
  }

  if (briefingOverlay) {
    briefingOverlay.style.display = "flex";
  }
}

function beginCountdown(data) {
  roundId = data.roundId ?? roundId;

  applyRoundTheme(data.roundNumber);

  gamePhase = "countdown";

  // Round 1's fragments must not survive into Round 2, so drop them at
  // the transition rather than three seconds later when the new round
  // begins. The display clears its copy at the same moment.
  fragments = [];

  countdownEndsAt = Date.now() +
    (Number.isFinite(Number(data.countdownMs))
      ? Math.max(0, Number(data.countdownMs))
      : GAME.countdownMs);

  recoveryEndsAt = 0;

  if (readyOverlay) {
    readyOverlay.style.display = "none";
  }

  // Dismisses the Round 2 briefing.
  if (briefingOverlay) {
    briefingOverlay.style.display = "none";
  }
}

function beginGame(data) {
  roundId = data.roundId ?? roundId;
  applyRoundTheme(data.roundNumber);
  gamePhase = "playing";
  gameWinner = null;

  // Adopt the display's beat so the artwork pulse and heartbeat sound
  // stay in step across devices.
  setArtBeatEpoch(data.beatEpoch, data.beatBpm);

  // Ask the display to rebuild my capture gallery for this round.
  requestGallery();

  const remaining = Number(data.remainingMs);

  roundEndsAt = Date.now() +
    (Number.isFinite(remaining)
      ? Math.max(0, remaining)
      : GAME.roundMs);

  countdownEndsAt = 0;

  const recovery = Number(data.recoveryRemainingMs);

  recoveryEndsAt =
    Number.isFinite(recovery) && recovery > 0
      ? Date.now() + recovery
      : 0;

  fragments = [];
  spentFragmentIds.clear();

  totalScoops = 0;
  totalHits = 0;
  totalShakes = 0;

  nextFragmentId = 1;
  lastSendAt = 0;

  previousTiltX = null;
  previousTiltY = null;
  previousMotionTime = null;
  previousAcceleration = null;

  neutralX = null;
  neutralY = null;
  neutralSamples = 0;
  tiltNoiseFloor = ART.motionDeadzone;
  calibrating = false;
  noiseDeviations = [];

  shakeEnergy = 0;

  trackedFingerId = null;
  fingerHeld = false;
  touchesWereEmpty = touches.length === 0;

  resetGestureWhenInactive();

  if (readyOverlay) {
    readyOverlay.style.display = "none";
  }

  const oldEndScreen = document.getElementById(
    "disrupt-end-screen"
  );

  if (oldEndScreen) {
    oldEndScreen.remove();
  }
}

function synchronizeGame(data) {
  // The display is authoritative. A backgrounded or rejoined phone can
  // miss game-countdown / game-start — those are one-shot events — and
  // be left holding a stale roundId, which would make every later state
  // reject and strand it for the rest of the round. If we are already
  // in a session and the display says a round is running, adopt its
  // round and phase instead.
  const inSession =
    gamePhase === "countdown" ||
    gamePhase === "briefing" ||
    gamePhase === "playing";

  if (
    inSession &&
    data.phase === "playing" &&
    data.roundId != null
  ) {
    if (data.roundId !== roundId) {
      roundId = data.roundId;
      fragments = [];
      spentFragmentIds.clear();
    }

    if (gamePhase !== "playing") {
      gamePhase = "playing";

      // Drop any panel we may still be showing from a missed event.
      if (briefingOverlay) {
        briefingOverlay.style.display = "none";
      }
      if (readyOverlay) {
        readyOverlay.style.display = "none";
      }

      // Rejoining: ask the display to rebuild my gallery.
      requestGallery();
    }
  } else if (
    data.roundId != null &&
    roundId != null &&
    data.roundId !== roundId
  ) {
    return;
  }

  applyRoundTheme(data.roundNumber);

  setArtBeatEpoch(data.beatEpoch, data.beatBpm);

  if (gamePhase !== "playing") return;

  const remaining = Number(data.remainingMs);

  if (Number.isFinite(remaining)) {
    roundEndsAt = Date.now() +
      Math.max(0, remaining);
  }

  const recovery = Number(
    data.recoveryRemainingMs
  );

  recoveryEndsAt =
    Number.isFinite(recovery) && recovery > 0
      ? Date.now() + recovery
      : 0;
}

// ========================================
// COLLISION CONFIRMATION
// ========================================

function receiveFragmentHit(data) {
  if (data.participantId !== DISRUPT_ID) {
    return;
  }

  if (
    data.roundId != null &&
    roundId != null &&
    data.roundId !== roundId
  ) {
    return;
  }

  const id = Number(data.fragmentId);

  if (!Number.isFinite(id)) return;

  if (!spentFragmentIds.has(id)) {
    spentFragmentIds.add(id);

    // A denial means another comet reached the artwork first: the
    // fragment is spent, but it never touched anything, so it is not
    // counted as a hit.
    if (!data.denied) {
      totalHits++;
    }
  }

  fragments = fragments.filter(
    f => f.id !== id
  );

  emitDisrupt("move", {
    fragments: getNetworkFragments()
  });
}

// ========================================
// FINISH AND RESET
// ========================================

function finishGame(data) {
  if (
    data.roundId != null &&
    roundId != null &&
    data.roundId !== roundId
  ) {
    return;
  }

  gamePhase = "finished";
  gameWinner = data.winner || null;
  recoveryEndsAt = 0;

  showEndScreen();
}

function resetGame() {
  gamePhase = "lobby";

  // Back to a fresh session: the next game starts at Round 1 and the
  // phone returns to the original light-grey lobby look.
  currentRound = 1;
  applyTheme("lobby");

  roundId = null;
  playerReady = false;
  gameWinner = null;

  // Fresh session: the capture gallery starts over too.
  myCaptures = [];
  lifetimeCaptures = 0;
  refreshGallery();

  roundEndsAt = 0;
  countdownEndsAt = 0;
  recoveryEndsAt = 0;

  fragments = [];
  spentFragmentIds.clear();

  nextFragmentId = 1;
  totalScoops = 0;
  totalHits = 0;
  totalShakes = 0;

  previousTiltX = null;
  previousTiltY = null;
  previousMotionTime = null;
  previousAcceleration = null;

  neutralX = null;
  neutralY = null;
  neutralSamples = 0;
  tiltNoiseFloor = ART.motionDeadzone;
  calibrating = false;
  noiseDeviations = [];

  shakeEnergy = 0;
  lastSendAt = 0;

  trackedFingerId = null;
  fingerHeld = false;
  touchesWereEmpty = touches.length === 0;

  resetGestureWhenInactive();

  if (briefingOverlay) {
    briefingOverlay.style.display = "none";
  }

  if (readyOverlay) {
    // Same as CREATE: always present the nickname step after a reset.
    // draw() hides it again on its own when sensor permission is
    // missing, so the two roles behave identically here instead of
    // DISRUPT silently coming back with no visible nickname field.
    readyOverlay.style.display = "flex";
    readyOverlay.scrollTop = 0;
  }

  // Stale in-game HUD must never sit over the nickname step.
  if (gameOverlay) {
    gameOverlay.style.display = "none";
  }

  // Back to the nickname step. The name this device already chose stays
  // in the field, so its identity remains consistent across sessions.
  if (joinButton) {
    joinButton.disabled = false;
    joinButton.textContent = "Continue";
    joinButton.style.background = "#343B4D";
  }

  if (readyButton) {
    readyButton.disabled = false;
    readyButton.textContent = "I'm Ready";
    readyButton.style.background = "#343B4D";
  }

  const joinStep = document.getElementById(
    "disrupt-join-step"
  );

  const readyStep = document.getElementById(
    "disrupt-ready-step"
  );

  if (joinStep) joinStep.style.display = "block";
  if (readyStep) readyStep.style.display = "none";

  // The field must always come back editable, with this device's saved
  // name in it, so a returning player can change it before starting.
  const resetInput = document.getElementById(
    "disrupt-nickname"
  );

  if (resetInput) {
    resetInput.disabled = false;
    resetInput.readOnly = false;

    if (!resetInput.value) {
      resetInput.value = loadNickname();
    }
  }

  const hint = document.getElementById(
    "disrupt-nickname-hint"
  );

  if (hint) {
    hint.textContent =
      "Up to 6 characters. This is how you will appear on the shared display.";
    hint.style.color = "#85899A";
  }

  lastReadySentAt = 0;
  lastJoinedSentAt = 0;
  hasJoined = false;
  lobbyOther = { joined: 0, ready: 0 };

  if (readyStatus) {
    readyStatus.textContent =
      "Waiting for you to get ready.";
  }

  const endScreen = document.getElementById(
    "disrupt-end-screen"
  );

  if (endScreen) {
    endScreen.remove();
  }
}

// ========================================
// END SCREEN
// ========================================

function showEndScreen() {
  const existing = document.getElementById(
    "disrupt-end-screen"
  );

  if (existing) existing.remove();

  const createWins = gameWinner === "create";

  const noResult =
    gameWinner === "none" ||
    gameWinner === "no-result" ||
    !gameWinner;

  const heading = noResult
    ? "Round Complete"
    : createWins
      ? "Creation Prevails"
      : "All Artworks Erased";

  const subtitle = noResult
    ? "Try another round together."
    : createWins
      ? "Creation is vulnerable, but creativity is continuous."
      : "Keep creating. We never stop.";

  const screen = document.createElement("div");

  screen.id = "disrupt-end-screen";

  screen.style.cssText = `
    position:fixed;
    inset:0;
    z-index:8500;
    display:flex;
    align-items:center;
    justify-content:center;
    background:rgba(233,234,240,.97);
    font-family:system-ui,sans-serif;
    text-align:center;
    padding:24px;
    box-sizing:border-box;
  `;

  screen.innerHTML = `
    <div style="
      max-width:370px;
      color:#343B4D;
    ">
      <div style="
        font-size:11px;
        letter-spacing:2px;
        color:#85899A;
        margin-bottom:30px;
      ">
        ROUND COMPLETE
      </div>

      <div style="
        font-size:48px;
        margin-bottom:20px;
      ">
        ${createWins ? "✦" : "◇"}
      </div>

      <h1 style="
        font-size:32px;
        font-weight:400;
        line-height:1.2;
      ">
        ${heading}
      </h1>

      <p style="
        font-size:14px;
        color:#74798A;
        line-height:1.7;
      ">
        ${subtitle}
      </p>

      <p style="
        font-size:12px;
        color:#85899A;
        margin-top:30px;
      ">
        Waiting for the next round...
      </p>
    </div>
  `;

  document.body.appendChild(screen);
}

// ========================================
// AUDIO
// ========================================

function unlockGameAudio() {
  try {
    const AudioContextClass =
      window.AudioContext ||
      window.webkitAudioContext;

    if (!AudioContextClass) return;

    if (!audioContext) {
      audioContext = new AudioContextClass();
    }

    if (audioContext.state === "suspended") {
      audioContext.resume();
    }
  } catch (error) {
    console.warn("Audio unavailable:", error);
  }
}

function playScoopTone() {
  if (!audioContext) return;

  if (audioContext.state !== "running") {
    audioContext.resume();
  }

  const now = audioContext.currentTime;

  playSoftNote(392.00, now, 0.17);
  playSoftNote(493.88, now + 0.09, 0.23);
}

function playSoftNote(frequency, start, duration) {
  if (!audioContext) return;

  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();

  oscillator.type = "sine";

  oscillator.frequency.setValueAtTime(
    frequency,
    start
  );

  gain.gain.setValueAtTime(0.0001, start);

  gain.gain.exponentialRampToValueAtTime(
    GAME.soundVolume,
    start + 0.025
  );

  gain.gain.exponentialRampToValueAtTime(
    0.0001,
    start + duration
  );

  oscillator.connect(gain);
  gain.connect(audioContext.destination);

  oscillator.start(start);
  oscillator.stop(start + duration + 0.02);
}

// ========================================
// SCOOP DETECTION
// ========================================

function resetGestureWhenInactive() {
  gesture = null;
  scoopState = "waiting";

  lastFilteredX = null;
  lastMotionAt = 0;
  motionSpeedX = 0;
}

function updateScoopGesture() {
  const now = performance.now();
  const x = rotationX;

  if (!Number.isFinite(x)) return;

  if (!fingerHeld) {
    resetGestureWhenInactive();
    return;
  }

  const dt = lastMotionAt
    ? (now - lastMotionAt) / 1000
    : 0;

  const previous = lastFilteredX;

  const filtered = previous === null
    ? x
    : previous +
      SCOOP.smoothing * (x - previous);

  motionSpeedX =
    dt > 0.005 &&
    dt < 0.25 &&
    previous !== null
      ? (filtered - previous) / dt
      : 0;

  lastFilteredX = filtered;
  lastMotionAt = now;

  if (!gesture) {
    gesture = {
      baseline: filtered,
      minX: filtered,
      maxX: filtered,
      start: now,
      lastSuccess: -Infinity,
      cycle: 0,
      reversalPeak: filtered
    };

    scoopState = "ready";
    return;
  }

  const g = gesture;

  if (scoopState === "ready") {
    g.maxX = Math.max(g.maxX, filtered);
    g.baseline = g.maxX;

    if (g.maxX - filtered >= SCOOP.dip) {
      g.minX = filtered;
      g.start = now;
      scoopState = "dipped";
    }

  } else if (scoopState === "dipped") {
    g.minX = Math.min(g.minX, filtered);

    if (now - g.start > SCOOP.maxMs) {
      g.maxX = filtered;
      g.baseline = filtered;
      g.minX = filtered;
      scoopState = "ready";

    } else if (
      filtered - g.minX >= SCOOP.reversal &&
      now - g.start >= SCOOP.minMs &&
      motionSpeedX > 0.03 &&
      now - g.lastSuccess >= SCOOP.cooldownMs
    ) {
      addScoop();

      g.lastSuccess = now;
      g.cycle++;
      g.reversalPeak = filtered;

      scoopState = "rearm";
    }

  } else if (scoopState === "rearm") {
    g.reversalPeak = Math.max(
      g.reversalPeak,
      filtered
    );

    if (
      now - g.lastSuccess >= SCOOP.cooldownMs &&
      g.reversalPeak - filtered >= SCOOP.rearm
    ) {
      g.maxX = g.reversalPeak;
      g.baseline = g.maxX;
      g.minX = filtered;
      g.start = now;

      scoopState =
        g.maxX - filtered >= SCOOP.dip
          ? "dipped"
          : "ready";
    }
  }
}

// ========================================
// SPAWN FRAGMENTS
// ========================================

function addScoop() {
  if (gamePhase !== "playing") return;

  // Exactly one fragment per scoop, with no cap on how many can be
  // active at once. Every fragment keeps its own 10-second lifetime and
  // survives later scoops; the expiry filter in draw() removes them once
  // they lapse, and the display drops them when a fragment-hit consumes
  // one.
  totalScoops++;
  playScoopTone();

  fragments.push(createFragment());

  emitDisrupt("spawn", {
    fragments: getNetworkFragments()
  });
}

function createFragment() {
  const now = millis();

  // Every comet this player releases carries the same identity, so
  // their formation reads as theirs on the shared display.
  const identity =
    myCometIdentity || cometIdentityFor(DISRUPT_ID);

  return {
    id: nextFragmentId++,

    x: random(0.38, 0.62),
    y: random(0.35, 0.65),

    vx: 0,
    vy: 0,

    speedFactor: random(0.75, 1.3),

    size: random(
      ART.minSize,
      ART.maxSize
    ),

    rotation: random(TWO_PI),

    rotationSpeed: random(
      -0.012,
      0.012
    ),

    color: [...identity.colour],
    shape: identity.shape,

    createdAt: now,
    expiresAt: now + ART.lifetimeMs
  };
}

// ========================================
// TILT MOVEMENT
// ========================================

// Averaging window for capturing the neutral holding pose, so one
// jittery sample is never mistaken for "rest".
const NEUTRAL_FRAMES = 15;

// Recentres the neutral pose on demand. Only ever runs when the player
// joins or taps Calibrate — never on its own — so a player who tilts on
// purpose is never fighting an auto-recentre.
function startTiltCalibration() {
  neutralX = null;
  neutralY = null;
  neutralSamples = 0;
  tiltNoiseFloor = ART.motionDeadzone;
  noiseDeviations = [];
  calibrating = true;
}

// Deadzone plus smoothstep: no drift at rest, then speed ramps up with
// the tilt angle until ART.fullTilt is reached. The deadzone comes from
// this device's own rest noise, measured while calibrating, which keeps
// the response consistent across phones with different sensor quality.
function tiltResponse(delta) {
  const magnitude = abs(delta);

  if (magnitude <= tiltNoiseFloor) {
    return 0;
  }

  const t = constrain(
    (magnitude - tiltNoiseFloor) /
      (ART.fullTilt - tiltNoiseFloor),
    0,
    1
  );

  const eased = t * t * (3 - 2 * t);

  return delta < 0 ? -eased : eased;
}

function updatePhoneMovement() {
  const rx = Number.isFinite(rotationX)
    ? rotationX
    : 0;

  const ry = Number.isFinite(rotationY)
    ? rotationY
    : 0;

  // Capture the neutral holding pose for this round, or again after a
  // manual Calibrate.
  if (neutralX === null || neutralY === null) {
    neutralX = rx;
    neutralY = ry;
    neutralSamples = 1;
    noiseDeviations = [];
    calibrating = true;
  } else if (neutralSamples < NEUTRAL_FRAMES) {
    neutralSamples++;

    neutralX += (rx - neutralX) / neutralSamples;
    neutralY += (ry - neutralY) / neutralSamples;

    noiseDeviations.push(
      abs(rx - neutralX),
      abs(ry - neutralY)
    );

    if (neutralSamples >= NEUTRAL_FRAMES) {
      // How much did this device jitter while held still? Use it as the
      // rest deadzone, clamped to the configured range so a very noisy
      // sensor cannot swallow normal tilts.
      const peak = noiseDeviations.length
        ? Math.max.apply(null, noiseDeviations)
        : 0;

      tiltNoiseFloor = constrain(
        peak * 2,
        ART.motionDeadzone,
        ART.motionDeadzone * 3
      );

      calibrating = false;
    }
  }

  // Tilt relative to that pose. Tipping the top of the phone forward
  // makes rotationX fall, tipping the right edge down raises rotationY.
  // rotationY drives screen X, rotationX drives screen Y, so a forward
  // tilt moves fragments up and a right tilt moves them right.
  motionX = tiltResponse(ry - neutralY);
  motionY = tiltResponse(rx - neutralX);

  motionMagnitude = sqrt(
    motionX * motionX +
    motionY * motionY
  );
}

// ========================================
// FRAGMENT PHYSICS
// ========================================

function updateFragment(f) {
  const engaged =
    motionMagnitude > ART.movementThreshold;

  // Target velocity comes from the tilt angle: the greater the tilt,
  // the faster the fragment travels, and it keeps travelling for as
  // long as the phone is held at that angle.
  const targetX = engaged
    ? motionX * ART.movementStrength * f.speedFactor
    : 0;

  const targetY = engaged
    ? motionY * ART.movementStrength * f.speedFactor
    : 0;

  // Ease toward the target instead of accumulating forces. While a
  // shake is still ringing out the moving friction is held a little
  // longer so the push reads as a shove; otherwise the resting friction
  // brings the fragment smoothly back to a stop.
  const gliding = shakeEnergy > 0;

  const dampingX =
    targetX !== 0 || gliding
      ? ART.movingFriction
      : ART.restingFriction;

  const dampingY =
    targetY !== 0 || gliding
      ? ART.movingFriction
      : ART.restingFriction;

  f.vx = targetX + (f.vx - targetX) * dampingX;
  f.vy = targetY + (f.vy - targetY) * dampingY;

  if (abs(f.vx) < 0.000025) f.vx = 0;
  if (abs(f.vy) < 0.000025) f.vy = 0;

  const maxV =
    ART.maxSpeed + shakeEnergy * 0.004;

  const speed = sqrt(
    f.vx * f.vx +
    f.vy * f.vy
  );

  if (speed > maxV) {
    const factor = maxV / speed;
    f.vx *= factor;
    f.vy *= factor;
  }

  f.x += f.vx;
  f.y += f.vy;

  f.x = constrain(f.x, 0, 1);
  f.y = constrain(f.y, 0, 1);

  if (f.x === 0 || f.x === 1) f.vx = 0;
  if (f.y === 0 || f.y === 1) f.vy = 0;

  if (f.vx !== 0 || f.vy !== 0) {
    f.rotation += f.rotationSpeed;
  }
}

// ========================================
// SHAKE
// ========================================

function updateShake() {
  const now = millis();

  const ax = Number.isFinite(accelerationX)
    ? accelerationX
    : 0;

  const ay = Number.isFinite(accelerationY)
    ? accelerationY
    : 0;

  const az = Number.isFinite(accelerationZ)
    ? accelerationZ
    : 0;

  const current = { ax, ay, az };

  if (previousAcceleration !== null) {
    const dx = ax - previousAcceleration.ax;
    const dy = ay - previousAcceleration.ay;
    const dz = az - previousAcceleration.az;

    const change = sqrt(
      dx * dx +
      dy * dy +
      dz * dz
    );

    if (
      change > ART.shakeThreshold &&
      now - lastShakeAt > ART.shakeCooldown
    ) {
      const intensity = constrain(
        map(
          change,
          ART.shakeThreshold,
          ART.shakeMaximum,
          0.15,
          1
        ),
        0.15,
        1
      );

      triggerShake(intensity);
      lastShakeAt = now;
    }
  }

  previousAcceleration = current;

  shakeEnergy *= 0.88;

  if (shakeEnergy < 0.005) {
    shakeEnergy = 0;
  }
}

function triggerShake(intensity) {
  shakeEnergy = intensity;
  totalShakes++;

  const force =
    intensity * ART.shakeStrength;

  for (const f of fragments) {
    f.vx +=
      random(-force, force) *
      f.speedFactor;

    f.vy +=
      random(-force, force) *
      f.speedFactor;
  }

  emitDisrupt("shake", {
    intensity,
    fragments: getNetworkFragments()
  });
}

// ========================================
// SEND TO SHARED DISPLAY
// ========================================

function emitDisrupt(action, extra = {}) {
  if (
    typeof shareEmit !== "function" ||
    gamePhase !== "playing"
  ) {
    return;
  }

  shareEmit("disrupt", {
    player: 2,
    mode: "disrupt",
    participantId: DISRUPT_ID,
    nickname,
    roundId,
    action,
    ...extra
  });
}

function getNetworkFragments() {
  const now = millis();

  return fragments.map(f => ({
    id: f.id,
    x: f.x,
    y: f.y,

    size:
      f.size / Math.min(width, height),

    rotation: f.rotation,
    color: f.color,
    shape: f.shape,

    remainingMs: Math.max(
      0,
      f.expiresAt - now
    )
  }));
}

function sendFragmentPositions(force = false) {
  const now = performance.now();

  const interval =
    fragments.length > 0
      ? SEND_INTERVAL
      : 500;

  if (
    !force &&
    now - lastSendAt < interval
  ) {
    return;
  }

  lastSendAt = now;

  emitDisrupt("move", {
    fragments: getNetworkFragments(),

    motion: {
      x: motionX,
      y: motionY,
      magnitude: motionMagnitude
    }
  });
}

// ========================================
// DRAW GLASS FRAGMENTS
// ========================================

function drawFragment(f) {
  const now = millis();

  const appear = constrain(
    (now - f.createdAt) / ART.appearMs,
    0,
    1
  );

  const remaining = Math.max(
    0,
    f.expiresAt - now
  );

  const fadeOut = constrain(
    remaining / ART.fadeOutMs,
    0,
    1
  );

  const opacity = appear * fadeOut;

  const x = f.x * width;
  const y = f.y * height;

  const identity = cometIdentityCached(DISRUPT_ID);

  // Heading eased exactly the way the display eases it, so the tail
  // trails behind the comet instead of spinning with the old random
  // rotation value.
  const heading = cometHeading("phone:" + f.id, x, y, now);

  push();

  translate(x, y);
  rotate(heading);

  // The one luminous body both screens draw from — comet.js, the same
  // source the shared display uses. The phone has no view of where the
  // artworks are, so it shows a steady Round 2 activation instead of
  // the display's live proximity reading.
  drawCometBody(drawingContext, {
    colour: f.color,
    shape: identity.shape,
    trail: identity.trail,
    size: f.size * 0.65,
    time: now,
    life: opacity,
    predator: currentRound === 2 ? 0.3 : 0,
    seed: f.id
  });

  pop();
}

// ========================================
// FINGER TRACKING
// ========================================

function updateFinger() {
  const empty = touches.length === 0;

  if (trackedFingerId === null) {
    if (!empty && touchesWereEmpty) {
      trackedFingerId = touches[0].id;
      fingerHeld = true;
    }

  } else {
    let stillDown = false;

    for (let i = 0; i < touches.length; i++) {
      if (touches[i].id === trackedFingerId) {
        stillDown = true;
        break;
      }
    }

    if (!stillDown) {
      trackedFingerId = null;
      fingerHeld = false;
      resetGestureWhenInactive();
    }
  }

  fingerHeld = trackedFingerId !== null;
  touchesWereEmpty = empty;
}

function mousePressed(event) {
  // A tap that lands on a UI control (Calibrate, sensors, ready) must
  // not be mistaken for the start of a scoop gesture.
  if (
    event &&
    event.target &&
    event.target.tagName === "BUTTON"
  ) {
    return false;
  }

  updateFinger();
  return false;
}

function mouseReleased() {
  updateFinger();
  return false;
}

// ========================================
// DEBUG INFORMATION
// ========================================

function drawDebug() {
  noStroke();
  fill(...(hudOverride || [85, 92, 110]));
  textSize(12);
  textAlign(LEFT, TOP);

  const x = Number.isFinite(rotationX)
    ? rotationX.toFixed(2)
    : "-";

  const y = Number.isFinite(rotationY)
    ? rotationY.toFixed(2)
    : "-";

  const top = 100;

  text("DISRUPT", 24, 55);
  text("rotationX " + x, 24, top);
  text("rotationY " + y, 24, top + 18);

  text(
    "finger " + (fingerHeld ? "down" : "up"),
    24,
    top + 36
  );

  text("state " + scoopState, 24, top + 54);

  text(
    "successful scoops " + totalScoops,
    24,
    top + 72
  );

  text(
    "active fragments " + fragments.length,
    24,
    top + 90
  );

  text(
    "movement " + motionMagnitude.toFixed(2),
    24,
    top + 108
  );

  text("shakes " + totalShakes, 24, top + 126);
  text("artworks hit " + totalHits, 24, top + 144);

  const connected =
    typeof shareConnected !== "undefined" &&
    shareConnected;

  text(
    connected
      ? "Shared display: connected"
      : "Shared display: waiting",
    24,
    top + 162
  );

  textAlign(CENTER, CENTER);
}

// ========================================
// GAME INSTRUCTIONS
// ========================================

function drawInstructions() {
  noStroke();
  fill(...(hudOverride || [105, 110, 125]));
  textSize(12);
  textAlign(CENTER, CENTER);

  text(
    "Scoop · Tilt to chase · Shake to scatter",
    width / 2,
    height - 35
  );
}

// ========================================
// RESIZE
// ========================================

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  positionSensorButton();
}
