
/*
  SCOOP EVERYTHING — CREATE

  Includes:
  - Motion sensor permission
  - Nickname entry, role instructions and an explicit "I'm Ready"
  - Two rounds: 30-second AWAKEN, then the untimed orbit
  - Original hold + scoop recognition
  - Four kaleidoscopic artwork families with shared rendering
  - Circular artwork movement
  - Shared display synchronization
  - Artwork removal with dissolve
  - Five-second recovery countdown
  - Gentle successful-scoop tones
  - Research recording and CSV export
*/

// ========================================
// CONFIGURATION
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
  newestOpacity: 1,
  // Stage 5.3: matches the display's depth floor. Pieces stay clearly
  // visible; only their overall visibility softens with depth.
  oldestOpacity: 0.68,
  fadeLayers: 10,
  appearMs: 650,
  transitionMs: 850,
  eraseMs: 300,
  minRadius: 0.12,
  maxRadius: 0.23,
  orbitMin: 0.025,
  orbitMax: 0.09,

  // Stage 3: how many free artworks one player may steer at once, and
  // how strongly tilt moves the formation across the screen.
  maxUnattached: 3,
  steeringSpeed: 0.0042
};

const GAME = {
  roundMs: 30000,
  recoveryMs: 5000,
  countdownMs: 3000,
  soundVolume: 0.018
};

const PALETTE = [
  [217, 167, 160],
  [169, 196, 196],
  [199, 180, 219],
  [227, 197, 162],
  [155, 170, 205],
  [238, 230, 223],
  [177, 159, 193]
];

// Round 1 (Discover) artwork colours: cyan, turquoise, lime, lavender
// and a near-white highlight. Only the colours change — the kaleidoscope
// shapes and their movement come from ART and are untouched.
const PRACTICE_PALETTE = [
  [ 64, 224, 255], // cyan
  [  0, 206, 209], // turquoise
  [154, 240,  88], // lime
  [196, 180, 255], // lavender
  [245, 252, 255], // white highlight
  [120, 255, 224], // mint
  [140, 190, 255]  // sky
];

// Everything that differs between the lobby and the two rounds lives
// in one block. The lobby and Round 2 share the original light-grey
// look, so they only differ in name.
const THEMES = {
  lobby: {
    background: [233, 234, 240],
    palette: PALETTE,
    hud: null
  },

  1: {
    background: [0, 0, 0],
    palette: PRACTICE_PALETTE,
    hud: [226, 233, 240]
  },

  2: {
    background: [233, 234, 240],
    palette: PALETTE,
    hud: null
  }
};

// Read only while Round 1 runs, so Round 2 and the lobby keep their
// original grey HUD text exactly as it was.
let hudOverride = null;

// Which round's colours to draw new artworks with.
let artworkPalette = PALETTE;

// ============================================================
// PLAYER IDENTITY AND NICKNAME
// ============================================================

// Distinctive colours so a CREATE player's artworks are recognisable at
// a glance. Derived from the device id, never from the nickname: two
// players may pick the same name, and the look must not change during a
// session. The display runs the same function so both sides agree.
const PLAYER_COLOURS = [
  [ 64, 224, 255], // cyan
  [  0, 214, 190], // turquoise
  [154, 240,  88], // lime
  [196, 180, 255], // lavender
  [255, 196,  92], // gold
  [255, 128, 170], // coral
  [140, 190, 255], // sky
  [230, 140, 255]  // orchid
];

function identityFor(participantId) {
  let h = 2166136261;
  const s = String(participantId || "");

  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }

  h = h >>> 0;

  return {
    colourIndex: h % PLAYER_COLOURS.length,
    colour: PLAYER_COLOURS[h % PLAYER_COLOURS.length],
    sections: 5 + ((h >>> 8) % 4),  // 5..8-fold symmetry
    style: (h >>> 16) % 3,
    // One of four approved families, chosen from high hash bits so it
    // never tracks the colour choice. Players may share a family — the
    // palette and nickname are what keep them apart.
    family: familyForIndex((h >>> 11) ^ (h >>> 19))
  };
}

// Up to 6 characters, letters/numbers/spaces only. An empty entry falls
// back to a role-appropriate default so nobody gets stuck.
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
const NICKNAME_KEY = "scoop-everything-r2-nickname-create";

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
let myIdentity = null;

// ============================================================
// ARTWORK MINIATURES (GALLERY)
// ============================================================
// Draws a true-form miniature of an artwork onto a 2D canvas: same
// colours, same section symmetry, same four shape types, same nickname.
// Identical on both phones so the two galleries always agree.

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

// Thumbnails use the very same renderer as the display and the other
// phone, so a piece stays recognisable at 60px. `stable` freezes the
// piece on one representative frame — identical on every device.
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

// ============================================================
// FORMATION STEERING (STAGE 3)
// ============================================================

// Neutral holding pose, captured when a round starts or when the player
// taps Calibrate. Never re-centred on its own, so intentional steering
// is not fought by an auto-recentre (same rule as DISRUPT's tilt).
const NEUTRAL_FRAMES = 15;
let neutralX = null;
let neutralY = null;
let neutralSamples = 0;
let tiltNoiseFloor = 0.05;
let calibrating = false;
let noiseDeviations = [];
let motionX = 0;
let motionY = 0;

// Shared offset applied to every free artwork, so a player's pieces
// travel together as one steerable formation.
let formationX = 0;
let formationY = 0;

// Positions the shared display sent for every artwork. Round 1's
// composition only exists there — the phone cannot reproduce it because
// it does not know the other players' pieces — so the display is the
// authority and this is what the phone actually draws.
const remotePositions = new Map();
const REMOTE_FRESH_MS = 700;

function receiveArtworkPositions(data) {
  if (!data || !Array.isArray(data.artworks)) return;

  if (
    data.roundId != null &&
    roundId != null &&
    data.roundId !== roundId
  ) {
    return;
  }

  const at = Date.now();

  for (let i = 0; i < data.artworks.length; i++) {
    const a = data.artworks[i];

    if (
      !a ||
      !Number.isFinite(a.x) ||
      !Number.isFinite(a.y)
    ) {
      continue;
    }

    remotePositions.set(String(a.id), {
      x: a.x,
      y: a.y,

      // The size the display draws this piece at, as a fraction of the
      // short edge. Carried artworks sit small in the inner spiral on
      // the shared screen, so they stay small here too instead of being
      // drawn at the phone's own full size.
      r: Number.isFinite(a.r) ? a.r : null,
      at: at
    });
  }
}

// Falls back to the local simulation when the display stops sending
// (round over, connection lost) so pieces never freeze on screen.
function remotePositionFor(k, wallNow) {
  const entry = remotePositions.get(
    String(k.artworkId || k.id)
  );

  if (!entry) return null;
  if (wallNow - entry.at > REMOTE_FRESH_MS) return null;

  return entry;
}
let lastFormationSendAt = 0;
let calibratePlayButton = null;

// Stage 4: this player's personal gallery. "Surviving" shrinks when
// DISRUPT captures a piece; the lifetime count never does.
let myGallery = [];
let lifetimeAttachments = 0;
let galleryPanel = null;

const SHARE_HOST =
  "https://p5-phone-share.npuckett.workers.dev";

const SHARE_ROOM = "scoop-everything-round2";
const SHARE_APP = "scoop-everything";

// A participant id must be stable for this device and this role: a
// reload or a dropped connection has to come back as the SAME player,
// or the display counts them twice. localStorage is per device and per
// origin, so different phones still get different ids, and the role is
// part of the key so CREATE and DISRUPT on one machine stay distinct.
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
    // Private browsing: fall back to an id that at least lasts this
    // page load, so the session still works.
    return role + "-" + Math.random().toString(36).slice(2, 10);
  }
}

const CREATE_ID = loadParticipantId("create");

// ========================================
// STATE
// ========================================

let sensorButton;
let sensorsReady = false;

let trackedFingerId = null;
let fingerHeld = false;
let touchesWereEmpty = true;

let scoopState = "waiting";
let gesture = null;

let totalScoops = 0;
let lastFilteredX = null;
let lastMotionAt = 0;
let motionSpeedX = 0;

let kaleidoscopes = [];
let nextArtworkId = 1;

let gamePhase = "lobby";
let playerReady = false;

// 1 = Discover (practice), 2 = Compete. The display decides this and
// sends it on every game event; this phone only follows.
let currentRound = 1;

let roundId = null;
let roundEndsAt = 0;
let countdownEndsAt = 0;
let recoveryEndsAt = 0;

let gameWinner = null;

let readyOverlay;
let readyButton;
let joinButton;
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

let audioContext = null;

let researchOn = false;
let researchRows = [];
let researchPanel;
let researchSession = 0;
let researchCycle = 0;
let researchLastSample = 0;
let researchStartedAt = 0;

// ========================================
// SETUP
// ========================================

function setup() {
  createCanvas(windowWidth, windowHeight);
  pixelDensity(1);
  angleMode(RADIANS);

  sensorButton = createButton(
    "Enable Motion Sensors"
  );

  sensorButton.id("enable-sensors");

  sensorButton.position(
    width / 2 - 100,
    height / 2 - 25
  );

  sensorButton.size(200, 50);

  sensorButton.style("background", "#343B4D");
  sensorButton.style("color", "#FFFFFF");
  sensorButton.style("border", "none");
  sensorButton.style("border-radius", "25px");
  sensorButton.style("font-size", "13px");

  enableSensorOn("#enable-sensors");
  lockGestures();

  shareSetup({
    host: SHARE_HOST,
    room: SHARE_ROOM,
    app: SHARE_APP,
    me: {
      name: "CREATE",
      role: 1,
      participantId: CREATE_ID
    }
  });

  shareConnect().catch(err => console.warn("share:", err));

  setupReadyScreen();
  setupGameOverlay();
  setupBriefingScreen();
  setupLimitNotice();
  setupCalibrateControl();
  setupGalleryPanel();
  setupResearchPanel();

  textAlign(CENTER, CENTER);
}

// ========================================
// MAIN DRAW
// ========================================

function draw() {
  background(...ART.background);

  const enabled =
    typeof sensorsEnabled !== "undefined"
      ? sensorsEnabled
      : window.sensorsEnabled;

  if (enabled) {
    sensorsReady = true;
  }

  if (!sensorsReady) {
    if (readyOverlay) {
      readyOverlay.style.display = "none";
    }

    noStroke();
    fill(...(hudOverride || [52, 59, 77]));
    textSize(17);
    textAlign(CENTER, CENTER);

    text(
      "Enable motion sensors to begin",
      width / 2,
      height / 2 - 75
    );

    return;
  }

  if (sensorButton) {
    sensorButton.hide();
  }

  if (
    gamePhase === "lobby" &&
    readyOverlay
  ) {
    readyOverlay.style.display = "flex";
  }

  updateFinger();

  if (gamePhase === "playing") {
    updateScoopGesture();
    updateFormationSteering();
    sendFormation();
  } else {
    resetGestureWhenInactive();
  }

  recordResearchSample();
  drawAllKaleidoscopes();

  if (
    gamePhase === "playing" &&
    kaleidoscopes.length === 0
  ) {
    noStroke();
    fill(...(hudOverride || [100, 106, 123]));
    textSize(18);
    textAlign(CENTER, CENTER);

    text(
      "CREATE — Hold + Scoop!",
      width / 2,
      height * 0.62
    );
  }

  drawDebugReadout();
  drawInstruction();
  updateGameOverlay();
  updateCalibrateControl();
  updateGalleryPanel();

  // Repeat Ready periodically in case
  // the display connected after this phone.
  if (
    playerReady &&
    gamePhase === "lobby" &&
    frameCount % 60 === 0
  ) {
    sendReady();
  }
}

// ========================================
// READY SCREEN
// ========================================

function setupReadyScreen() {
  readyOverlay = document.createElement("div");
  readyOverlay.className = "ready-overlay";

  readyOverlay.style.cssText = `
    position:fixed;
    inset:0;
    z-index:8000;
    background:#E9EAF0;
    display:none;
    align-items:center;
    justify-content:center;
    padding:24px;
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
      background:#F8F8FA;
      border-radius:24px;
      padding:30px 24px;
      box-sizing:border-box;
    ">

      <div class="ready-eyebrow" style="
        font-size:11px;
        letter-spacing:2px;
        color:#85899A;
        margin-bottom:20px;
      ">
        SCOOP EVERYTHING
      </div>

      <div class="ready-symbol" style="
        font-size:38px;
        margin-bottom:12px;
      ">
        ✦
      </div>

      <h1 class="ready-title" style="
        font-size:30px;
        font-weight:400;
        margin:0 0 10px;
      ">
        CREATE
      </h1>

      <p class="ready-subtitle" style="
        font-size:13px;
        line-height:1.7;
        color:#74798A;
        margin-bottom:25px;
      ">
        Create kaleidoscopic artworks and guide
        them into the orbit.
      </p>

      <!-- STEP 1 — NICKNAME -->

      <div id="create-join-step">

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
          id="create-nickname"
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

        <p id="create-nickname-hint" style="
          font-size:12px;
          line-height:1.6;
          color:#85899A;
          margin:0 0 20px;
        ">
          Up to 6 characters. This is how you will appear on the
          shared display.
        </p>

        <button class="ready-button" id="create-join-button" style="
          width:100%;
          padding:15px;
          background:#343B4D;
          color:white;
          border:0;
          border-radius:30px;
          font-size:14px;
          cursor:pointer;
          touch-action:manipulation;
        ">
          Continue
        </button>

      </div>

      <!-- STEP 2 — READY (after joining) -->

      <!-- STEP 2 — READY. Onboarding is deliberately short: the
           gesture walkthrough lives in Round 1, not here. -->
      <div id="create-ready-step" style="display:none">

        <div class="ready-heading" style="
          font-size:11px;
          letter-spacing:2px;
          color:#85899A;
          margin-bottom:12px;
        ">
          YOU ARE CREATING
        </div>

        <p style="
          font-size:14px;
          line-height:1.7;
          color:#74798A;
          margin:0 0 20px;
        ">
          Next up: Round 1, a short guided tutorial.
        </p>

        <button class="ready-button" id="create-ready-button" style="
          width:100%;
          padding:15px;
          background:#343B4D;
          color:white;
          border:0;
          border-radius:30px;
          font-size:14px;
          cursor:pointer;
          touch-action:manipulation;
        ">
          I'm Ready
        </button>

      </div>

      <p class="ready-status" id="create-ready-status" style="
        font-size:12px;
        color:#85899A;
        margin-top:18px;
      ">
        Waiting for you to get ready.
      </p>

    </div>
  `;

  document.body.appendChild(readyOverlay);

  joinButton = document.getElementById(
    "create-join-button"
  );

  readyButton = document.getElementById(
    "create-ready-button"
  );

  readyStatus = document.getElementById(
    "create-ready-status"
  );

  const nicknameInput = document.getElementById(
    "create-nickname"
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
    joinButton.addEventListener(
      "click",
      event => {
        event.stopPropagation();

        const typed = normalizeNickname(
          nicknameInput ? nicknameInput.value : ""
        );

        const hint = document.getElementById(
          "create-nickname-hint"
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
        myIdentity = identityFor(CREATE_ID);
        saveNickname(nickname);

        if (nicknameInput) nicknameInput.value = nickname;

        const joinStep = document.getElementById(
          "create-join-step"
        );

        const readyStep = document.getElementById(
          "create-ready-step"
        );

        if (joinStep) joinStep.style.display = "none";
        if (readyStep) readyStep.style.display = "block";

        unlockGameAudio();

        // Joined, but not ready — the display must not count us as
        // ready until "I'm Ready" is tapped.
        hasJoined = true;
        sendJoined();
      }
    );
  }

  // STEP 2 -> WAITING: this is the only thing that marks a player
  // ready, so opening the instruction screen changes nothing.
  if (readyButton) {
    readyButton.addEventListener(
      "click",
      event => {
        event.stopPropagation();

        if (playerReady) return;

        if (!nickname) return;

        playerReady = true;

        readyButton.disabled = true;
        readyButton.textContent = "Ready ✓";
        readyButton.style.background = "#9B9EAD";

        readyStatus.textContent =
          "Waiting for DISRUPT to join...";

        sendReady();
      }
    );
  }

  // A timer rather than draw(): requestAnimationFrame stops running in
  // a backgrounded tab, and the display must still hear from this
  // player while the lobby is open.
  setInterval(resendLobbyState, 1000);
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
    player: 1,
    mode: "create",
    participantId: CREATE_ID,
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
    player: 1,
    mode: "create",
    participantId: CREATE_ID,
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
    data.role === "create" ? data.disrupt : data.create;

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
    "Waiting for DISRUPT to join...";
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
        src="./assets/Instructional-Guide-1.png"
        alt="Three-step scoop gesture: hold your finger on the screen, scoop, then lift up to play."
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
        <b>CREATE</b> — Keep creating! Scoop to
        replace destroyed artworks. If all
        artworks disappear, you have
        5 seconds to create another.
      </div>

    </div>
  `;

  document.body.appendChild(briefingOverlay);
}

// ========================================
// GAME OVERLAY
// ========================================

function setupGameOverlay() {
  gameOverlay = document.createElement("div");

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
    width:calc(100% - 160px);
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
    gamePhase === "briefing"
  ) {
    gameOverlay.style.display = "none";
    return;
  }

  if (gamePhase === "finished") {
    gameOverlay.style.display = "none";
    return;
  }

  gameOverlay.style.display = "block";

  if (gamePhase === "countdown") {
    const seconds = Math.max(
      1,
      Math.ceil(
        (countdownEndsAt - now) / 1000
      )
    );

    gameOverlay.innerHTML = `
      <div style="
        font-size:44px;
        font-weight:300;
      ">
        ${seconds}
      </div>

      <div style="font-size:12px">
        Get ready to create
      </div>
    `;

    if (now >= countdownEndsAt) {
      gamePhase = "playing";
    }

    return;
  }

  if (gamePhase === "playing") {
    const remaining = Math.max(
      0,
      Math.ceil(
        (roundEndsAt - now) / 1000
      )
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
            Scoop now to create again.
          </div>
        </div>
      `;
    }

    const identity =
      myIdentity || identityFor(CREATE_ID);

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
        <b>${nickname || "ART"}</b> · CREATE · ${countFreeArtworks()}/${ART.maxUnattached} · ${remaining}s
      </div>

      ${recoveryHTML}
    `;
  }
}

// ========================================
// ROUND THEME
// ========================================

function applyTheme(key) {
  const theme =
    THEMES[key] || THEMES.lobby;

  ART.background = theme.background;

  artworkPalette = theme.palette;

  hudOverride = theme.hud;
}

// The display is the authority on which round is running. Every game
// event carries roundNumber, so a phone that joins late still lands on
// the right background and colours.
function applyRoundTheme(roundNumber) {
  const round =
    Number(roundNumber);

  if (
    Number.isFinite(round) &&
    THEMES[round]
  ) {
    currentRound = round;
  }

  applyTheme(currentRound);
}

// ========================================
// NETWORK EVENTS
// ========================================

function shareEvent(name, data, from) {
  if (!data) return;

  if (name === "round-briefing") {
    beginBriefing(data);
    return;
  }

  if (name === "game-countdown") {
    beginCountdown(data);
    return;
  }

  if (name === "game-start") {
    beginGame(data);
    return;
  }

  if (name === "game-state") {
    synchronizeGame(data);
    return;
  }

  if (name === "lobby-state") {
    receiveLobbyState(data);
    return;
  }

  if (name === "artwork-positions") {
    receiveArtworkPositions(data);
    return;
  }

  if (name === "artwork-erased") {
    eraseArtworkFromNetwork(data);
    return;
  }

  if (name === "artwork-attached") {
    receiveArtworkAttached(data);
    return;
  }

  if (name === "artwork-captured") {
    receiveArtworkCaptured(data);
    return;
  }

  if (name === "gallery-state") {
    receiveGalleryState(data);
    return;
  }

  if (name === "game-over") {
    finishGame(data);
    return;
  }

  if (name === "game-reset") {
    resetGame();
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

  // Round 2 opens on a clean board, so the phone drops Round 1's pieces
  // now — while the briefing is on screen — instead of leaving the
  // player staring at last round's artworks until game-start arrives.
  if (currentRound === 2) {
    kaleidoscopes = [];
    totalScoops = 0;
    remotePositions.clear();
  }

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

  countdownEndsAt =
    Date.now() +
    (Number(data.countdownMs) ||
      GAME.countdownMs);

  recoveryEndsAt = 0;

  // Only a fresh session empties the board. Between Round 1 and Round 2
  // the player's pieces have to survive.
  if (currentRound === 1) {
    kaleidoscopes = [];
  }

  // Calibration runs when the player joins a round, and the formation
  // starts centred.
  startTiltCalibration();
  formationX = 0;
  formationY = 0;

  if (readyOverlay) {
    readyOverlay.style.display = "none";
  }

  // Dismisses the Round 2 briefing.
  if (briefingOverlay) {
    briefingOverlay.style.display = "none";
  }
}

// The display owns which artworks are settled: the pieces carried out
// of Round 1 now live in the protected inner spiral, and pieces that
// claimed one of the 20 places belong to the ring. Marking them on the
// phone stops it steering them — and, just as important, stops it
// counting them against the three-unattached budget, which is only for
// artworks still waiting for a place. Runs from both the round-start
// event and the periodic state sync, so a rejoin is covered too.
function markCarriedArtworks(data) {
  if (!data || !Array.isArray(data.carriedIds)) return;

  const carried = {};

  for (let i = 0; i < data.carriedIds.length; i++) {
    carried[String(data.carriedIds[i])] = true;
  }

  for (let i = 0; i < kaleidoscopes.length; i++) {
    const k = kaleidoscopes[i];
    const key = String(k.artworkId || k.id);

    if (carried[key]) k.attached = true;
  }
}

function beginGame(data) {
  roundId = data.roundId ?? roundId;

  applyRoundTheme(data.roundNumber);

  gamePhase = "playing";

  // Adopt the display's beat so artwork breathing and the heartbeat
  // sound stay in step across devices.
  setArtBeatEpoch(data.beatEpoch, data.beatBpm);

  roundEndsAt =
    Date.now() +
    (Number(data.remainingMs) ||
      GAME.roundMs);

  countdownEndsAt = 0;

  // A practice round sends recoveryRemainingMs: 0 to switch the rule
  // off. Testing the value matters here — `||` would turn that 0 into
  // the default five seconds and put the recovery HUD back on screen.
  const recovery =
    Number(data.recoveryRemainingMs);

  recoveryEndsAt =
    Number.isFinite(recovery) && recovery > 0
      ? Date.now() + recovery
      : 0;

  // A fresh session starts empty, and so does Round 2: nothing carries
  // over from Round 1 any more, so the phone drops its pieces at the
  // same moment the display clears its board. Without this the player
  // would keep looking at last round's artworks on their own screen
  // while the audience sees a clean ring.
  if (currentRound === 1 || currentRound === 2) {
    kaleidoscopes = [];
    totalScoops = 0;
    remotePositions.clear();
  }

  // Artworks the display has already placed itself — Round 1 carry-over
  // now sitting in the protected inner spiral, or attached during
  // Round 2 — must not be steered, and must not count against this
  // phone's three-unattached budget either.
  markCarriedArtworks(data);

  formationX = 0;
  formationY = 0;

  // Ask the display to rebuild my gallery for this round.
  requestGallery();

  resetGestureWhenInactive();

  if (readyOverlay) {
    readyOverlay.style.display = "none";
  }
}

function synchronizeGame(data) {
  // The display is authoritative. A backgrounded or rejoined phone can
  // miss game-countdown / game-start — one-shot events — and be left
  // holding a stale roundId, which would make every later state reject
  // and strand it for the rest of the round. If we are already in a
  // session and the display says a round is running, adopt its round
  // and phase instead.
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
      kaleidoscopes = [];
      totalScoops = 0;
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

  if (gamePhase !== "playing") {
    return;
  }

  // A rejoin mid-round still has to know which of my artworks are the
  // protected pieces from Round 1, so they stay unsteered and out of
  // the three-unattached count.
  markCarriedArtworks(data);

  if (Number.isFinite(data.remainingMs)) {
    roundEndsAt =
      Date.now() +
      Math.max(0, data.remainingMs);
  }

  if (
    Number.isFinite(data.recoveryRemainingMs) &&
    data.recoveryRemainingMs > 0
  ) {
    recoveryEndsAt =
      Date.now() +
      data.recoveryRemainingMs;
  } else {
    recoveryEndsAt = 0;
  }
}

function eraseArtworkFromNetwork(data) {
  if (
    data.roundId != null &&
    roundId != null &&
    data.roundId !== roundId
  ) {
    return;
  }

  const ownerId =
    data.creatorId ??
    data.participantId;

  if (
    ownerId != null &&
    ownerId !== CREATE_ID
  ) {
    return;
  }

  const artworkId =
    data.artworkId ??
    data.id;

  if (artworkId == null) return;

  const now = millis();

  for (const k of kaleidoscopes) {
    if (
      String(k.id) === String(artworkId) ||
      String(k.networkId) === String(artworkId)
    ) {
      if (!k.erasing) {
        updateArtworkOpacity(k);

        k.erasing = true;
        k.eraseStartedAt = now;
        k.eraseFrom = k.opacity;
      }
    }
  }

  researchEvent(
    "artwork_erased",
    "disrupt_hit"
  );
}

// The display snapped one of this player's pieces into a ring place: it
// leaves the formation, which frees a slot for the next scoop.
function receiveArtworkAttached(data) {
  if (
    data.roundId != null &&
    roundId != null &&
    data.roundId !== roundId
  ) {
    return;
  }

  // Ownership: only this player's pieces enter this gallery, so two
  // CREATE players sharing a nickname still stay separate (E8).
  if (
    data.participantId &&
    data.participantId !== CREATE_ID
  ) {
    return;
  }

  const id = String(data.artworkId);

  // Free the formation slot this piece used to occupy.
  for (let i = 0; i < kaleidoscopes.length; i++) {
    const k = kaleidoscopes[i];

    if (String(k.artworkId) === id || String(k.id) === id) {
      k.attached = true;
      break;
    }
  }

  // Gallery entry, unique by artwork id so a repeated event cannot
  // double-count it.
  for (let i = 0; i < myGallery.length; i++) {
    if (String(myGallery[i].artworkId) === id) {
      refreshGallery();
      return;
    }
  }

  myGallery.push({
    artworkId: id,
    nickname: data.nickname || nickname,
    colors: data.colors,
    sections: data.sections,
    fragments: data.fragments
  });

  lifetimeAttachments++;

  refreshGallery();
}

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

  roundEndsAt = 0;
  recoveryEndsAt = 0;
  countdownEndsAt = 0;

  kaleidoscopes = [];
  totalScoops = 0;
  nextArtworkId = 1;

  // Fresh session: the gallery starts over too.
  myGallery = [];
  lifetimeAttachments = 0;
  refreshGallery();

  // Fresh session: the formation offset and the tilt baseline start
  // over, and the next round recalibrates on join.
  neutralX = null;
  neutralY = null;
  neutralSamples = 0;
  tiltNoiseFloor = 0.05;
  calibrating = false;
  noiseDeviations = [];
  formationX = 0;
  formationY = 0;
  lastFormationSendAt = 0;

  trackedFingerId = null;
  fingerHeld = false;
  touchesWereEmpty = touches.length === 0;

  resetGestureWhenInactive();

  if (briefingOverlay) {
    briefingOverlay.style.display = "none";
  }

  if (readyOverlay) {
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
    "create-join-step"
  );

  const readyStep = document.getElementById(
    "create-ready-step"
  );

  if (joinStep) joinStep.style.display = "block";
  if (readyStep) readyStep.style.display = "none";

  // The field must always come back editable, with this device's saved
  // name in it, so a returning player can change it before starting.
  const resetInput = document.getElementById(
    "create-nickname"
  );

  if (resetInput) {
    resetInput.disabled = false;
    resetInput.readOnly = false;

    if (!resetInput.value) {
      resetInput.value = loadNickname();
    }
  }

  const hint = document.getElementById(
    "create-nickname-hint"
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

  const endScreen =
    document.getElementById(
      "create-end-screen"
    );

  if (endScreen) {
    endScreen.remove();
  }
}

// ========================================
// WINNER SCREEN
// ========================================

function showEndScreen() {
  const existing =
    document.getElementById(
      "create-end-screen"
    );

  if (existing) {
    existing.remove();
  }

  const createWins =
    gameWinner === "create";

  const noResult =
    gameWinner === "none" ||
    gameWinner === "no-result";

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

  const screen =
    document.createElement("div");

  screen.id = "create-end-screen";

  screen.style.cssText = `
    position:fixed;
    inset:0;
    z-index:8500;
    display:flex;
    align-items:center;
    justify-content:center;
    background:rgba(233,234,240,.96);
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
// GENTLE SCOOP SOUND
// ========================================

function unlockGameAudio() {
  try {
    const AudioContextClass =
      window.AudioContext ||
      window.webkitAudioContext;

    if (!AudioContextClass) return;

    if (!audioContext) {
      audioContext =
        new AudioContextClass();
    }

    if (audioContext.state === "suspended") {
      audioContext.resume();
    }
  } catch (error) {
    console.warn(
      "Audio unavailable:",
      error
    );
  }
}

function playScoopTone() {
  if (!audioContext) return;

  if (audioContext.state !== "running") {
    audioContext.resume();
  }

  const now = audioContext.currentTime;

  playSoftNote(523.25, now, 0.17);
  playSoftNote(659.25, now + 0.09, 0.23);
}

function playSoftNote(
  frequency,
  start,
  duration
) {
  if (!audioContext) return;

  const oscillator =
    audioContext.createOscillator();

  const gain =
    audioContext.createGain();

  oscillator.type = "sine";

  oscillator.frequency.setValueAtTime(
    frequency,
    start
  );

  gain.gain.setValueAtTime(
    0.0001,
    start
  );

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
  oscillator.stop(
    start + duration + 0.02
  );
}

// Low two-note cue when the formation is full: deliberately dull so it
// reads as "not now" rather than as a success.
function playLimitTone() {
  if (!audioContext) return;

  if (audioContext.state !== "running") {
    audioContext.resume();
  }

  const now = audioContext.currentTime;
  const volume = GAME.soundVolume;

  playSoftNote(196.00, now, 0.14, volume);
  playSoftNote(164.81, now + 0.10, 0.22, volume);
}

// Centered message shown when a scoop hits the three-artwork limit.
function showFormationFullNotice() {
  const notice = document.getElementById(
    "create-limit-notice"
  );

  if (!notice) return;

  notice.style.display = "flex";

  clearTimeout(showFormationFullNotice.timer);

  showFormationFullNotice.timer = setTimeout(() => {
    notice.style.display = "none";
  }, 2600);
}

// Creates the limit message element once, ready to show on demand.
function setupLimitNotice() {
  const notice = document.createElement("div");

  notice.id = "create-limit-notice";

  notice.style.cssText = `
    position:fixed;
    inset:0;
    z-index:8600;
    display:none;
    align-items:center;
    justify-content:center;
    padding:28px;
    background:rgba(233,234,240,.72);
    font-family:system-ui,sans-serif;
    text-align:center;
    pointer-events:none;
  `;

  notice.innerHTML = `
    <div style="
      max-width:320px;
      background:#F8F8FA;
      border:1px solid rgba(52,59,77,.12);
      border-radius:18px;
      padding:22px 20px;
      font-size:15px;
      line-height:1.6;
      color:#343B4D;
      box-shadow:0 10px 34px rgba(52,59,77,.12);
    ">
      Artwork limit reached. Please guide your
      artworks to the orbit.
    </div>
  `;

  document.body.appendChild(notice);
}

// ========================================
// SCOOP RECOGNITION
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

  if (!Number.isFinite(x)) {
    return;
  }

  if (!fingerHeld) {
    resetGestureWhenInactive();
    return;
  }

  const dt = lastMotionAt
    ? (now - lastMotionAt) / 1000
    : 0;

  const previous = lastFilteredX;

  const filtered =
    previous === null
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
    researchEvent("hold_started");

    return;
  }

  const g = gesture;

  if (scoopState === "ready") {
    g.maxX = Math.max(
      g.maxX,
      filtered
    );

    g.baseline = g.maxX;

    if (
      g.maxX - filtered >= SCOOP.dip
    ) {
      g.minX = filtered;
      g.start = now;

      scoopState = "dipped";

      researchEvent("dip_detected");
    }

  } else if (scoopState === "dipped") {
    g.minX = Math.min(
      g.minX,
      filtered
    );

    if (
      now - g.start > SCOOP.maxMs
    ) {
      researchEvent(
        "dip_timeout",
        "incomplete"
      );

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

      researchCycle++;

      researchEvent(
        "scoop_success",
        "recognized"
      );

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

      if (
        g.maxX - filtered >= SCOOP.dip
      ) {
        scoopState = "dipped";

        researchEvent("dip_detected");

      } else {
        scoopState = "ready";

        researchEvent("rearmed");
      }
    }
  }
}

// ========================================
// CREATE ARTWORK
// ========================================

// ========================================
// FORMATION STEERING
// ========================================

// Recentres the neutral pose when a round begins or when the player
// taps Calibrate. Never re-centred on its own, so intentional steering
// is not fought by an auto-recentre (same rule as DISRUPT's tilt).
function startTiltCalibration() {
  neutralX = null;
  neutralY = null;
  neutralSamples = 0;
  noiseDeviations = [];
  calibrating = true;
}

// Deadzone plus smoothstep, with the deadzone taken from this device's
// own rest noise so quiet and noisy phones feel alike.
function tiltResponse(delta) {
  const magnitude = abs(delta);

  if (magnitude <= tiltNoiseFloor) return 0;

  const t = constrain(
    (magnitude - tiltNoiseFloor) / (0.3 - tiltNoiseFloor),
    0,
    1
  );

  const eased = t * t * (3 - 2 * t);

  return delta < 0 ? -eased : eased;
}

// Left/right reads shallower than up/down on a phone held in portrait:
// the same physical tilt produces a smaller rotationY swing than
// rotationX, and the rest-noise deadzone eats a larger share of it —
// which is why guiding sideways always felt harder than guiding up and
// down. The horizontal axis gets a modest boost so both directions
// cover the same distance on the shared screen.
const HORIZONTAL_BOOST = 1.35;

// Reads the tilt once per frame and advances the shared formation
// offset. Only active in Round 2, where CREATE guides pieces into slots.
function updateFormationSteering() {
  const rx = Number.isFinite(rotationX) ? rotationX : 0;
  const ry = Number.isFinite(rotationY) ? rotationY : 0;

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
      const peak = noiseDeviations.length
        ? Math.max.apply(null, noiseDeviations)
        : 0;

      tiltNoiseFloor = constrain(peak * 2, 0.05, 0.15);
      calibrating = false;
    }
  }

  motionX =
    tiltResponse(ry - neutralY) * HORIZONTAL_BOOST;
  motionY = tiltResponse(rx - neutralX);

  if (gamePhase !== "playing") return;

  // One shared offset for every free piece: they move as a formation.
  // Both rounds steer — in Round 1 the display folds this offset into
  // its shared composition, so what you tilt is what you see there too.
  formationX = constrain(
    formationX + motionX * ART.steeringSpeed,
    -0.45,
    0.45
  );

  formationY = constrain(
    formationY + motionY * ART.steeringSpeed,
    -0.45,
    0.45
  );
}

// How many pieces this player can still put on the board.
function countFreeArtworks() {
  let n = 0;

  for (let i = 0; i < kaleidoscopes.length; i++) {
    const k = kaleidoscopes[i];
    if (!k.attached && !k.erasing) n++;
  }

  return n;
}

// Reports the current formation so the display can steer the same
// pieces and test them against the ring. Throttled like the fragment
// stream so it stays cheap.
function sendFormation() {
  if (
    gamePhase !== "playing" ||
    typeof shareEmit !== "function"
  ) {
    return;
  }

  const now = Date.now();

  if (now - lastFormationSendAt < 65) return;
  lastFormationSendAt = now;

  const list = [];

  for (let i = 0; i < kaleidoscopes.length; i++) {
    const k = kaleidoscopes[i];
    if (k.attached || k.erasing) continue;

    list.push({
      id: k.artworkId || k.id,
      x: k.x,
      y: k.y
    });
  }

  if (!list.length) return;

  shareEmit("formation", {
    player: 1,
    mode: "create",
    participantId: CREATE_ID,
    nickname,
    roundId,
    artworks: list,

    // Steering input. The display folds this into its own composition
    // in Round 1 and into the formation in Round 2, so the shared
    // screen and this phone move from the same gesture.
    offsetX: formationX,
    offsetY: formationY
  });
}

// ========================================
// TILT CALIBRATION CONTROL
// ========================================

// Small control shown while playing so a player can recentre mid-round
// without leaving the game. Same pattern as the DISRUPT phone.
function setupCalibrateControl() {
  calibratePlayButton = document.createElement("button");

  calibratePlayButton.id = "create-calibrate-play";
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

// Runs every frame: visible only while tilt actually matters, and
// reflecting whether a capture is in progress.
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
// PERSONAL GALLERY (STAGE 4)
// ========================================

function setupGalleryPanel() {
  galleryPanel = document.createElement("div");
  galleryPanel.id = "create-gallery";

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
      SURVIVING <b id="create-surviving" style="font-size:13px">0</b>
      &nbsp;·&nbsp;
      ATTACHED <b id="create-lifetime" style="font-size:13px">0</b>
    </div>
    <div id="create-gallery-row" style="
      display:flex;
      gap:6px;
      justify-content:center;
      flex-wrap:wrap;
    "></div>
  `;

  document.body.appendChild(galleryPanel);
}

// Rebuild the miniature row. Only called when the data actually changes,
// never per frame.
function refreshGallery() {
  const row = document.getElementById("create-gallery-row");
  const survivingEl = document.getElementById("create-surviving");
  const lifetimeEl = document.getElementById("create-lifetime");

  if (!row) return;

  if (survivingEl) survivingEl.textContent = myGallery.length;
  if (lifetimeEl) lifetimeEl.textContent = lifetimeAttachments;

  row.innerHTML = "";

  for (let i = 0; i < myGallery.length; i++) {
    const art = myGallery[i];
    const cell = document.createElement("canvas");

    cell.width = 76;
    cell.height = 96;
    cell.style.cssText =
      "display:block;background:rgba(255,255,255,.9);" +
      "border:1px solid rgba(52,59,77,.14);border-radius:10px;";

    row.appendChild(cell);

    drawArtworkMini(
      cell.getContext("2d"),
      art,
      art.nickname || nickname
    );
  }
}

// Cheap per-frame visibility toggle; the row itself is rebuilt only
// when the data changes.
function updateGalleryPanel() {
  if (!galleryPanel) return;

  galleryPanel.style.display =
    gamePhase === "playing" && myGallery.length > 0
      ? "block"
      : "none";
}

// Ask the display for my gallery. Sent on every round start and again
// whenever a phone adopts the display's state after a reconnect.
function requestGallery() {
  if (typeof shareEmit !== "function") return;

  shareEmit("gallery-request", {
    participantId: CREATE_ID,
    role: "create",
    roundId
  });
}

// The display is the authority: it owns what is attached and what was
// captured, so a reload never loses the gallery.
function receiveGalleryState(data) {
  if (data.participantId !== CREATE_ID) return;

  if (Array.isArray(data.surviving)) {
    myGallery = data.surviving;
  }

  if (Number.isFinite(data.lifetimeAttachments)) {
    lifetimeAttachments = data.lifetimeAttachments;
  }

  refreshGallery();
}

// A capture takes the piece out of the surviving gallery, but the
// lifetime count stays where it was.
function receiveArtworkCaptured(data) {
  if (
    data.roundId != null &&
    roundId != null &&
    data.roundId !== roundId
  ) {
    return;
  }

  const id = String(data.artworkId);
  const kept = [];
  let changed = false;

  for (let i = 0; i < myGallery.length; i++) {
    if (String(myGallery[i].artworkId) === id) {
      changed = true;
      continue;
    }

    kept.push(myGallery[i]);
  }

  if (!changed) return;

  myGallery = kept;
  refreshGallery();
}

function addScoop() {
  if (gamePhase !== "playing") {
    return;
  }

  // Round 2 keeps the three-unattached formation rule. Round 1 is the
  // tutorial: the display lets each player hold up to TUTORIAL_LIMIT
  // pieces and retires that player's own oldest when an 11th arrives,
  // so nothing is blocked here.
  const tutorial = currentRound === 1;

  if (
    !tutorial &&
    countFreeArtworks() >= ART.maxUnattached
  ) {
    playLimitTone();
    showFormationFullNotice();
    return;
  }

  totalScoops++;

  const now = millis();

  playScoopTone();

  for (const k of kaleidoscopes) {
    if (k.erasing) continue;

    k.opacityFrom = k.opacity;

    k.opacityTo = max(
      ART.oldestOpacity,
      k.opacityTo -
        (ART.newestOpacity -
          ART.oldestOpacity) /
        ART.fadeLayers
    );

    k.transitionStartedAt = now;
  }

  const newArtwork =
    createKaleidoscope();

  kaleidoscopes.push(newArtwork);

  // Stage 5.2: no local layer cap either. The phone keeps every piece
  // it has made so ownership, formation and gallery state can never be
  // corrupted by a silent shift. The three-unattached limit above is
  // the only ceiling, and it stops a scoop from creating anything at
  // all rather than deleting a surviving piece.

  // Use globally unique IDs:
  // CREATE phone ID + artwork sequence.
  // The display sends this same ID back
  // when DISRUPT destroys the artwork.

  if (typeof shareEmit === "function") {
    shareEmit("scoop", {
      player: 1,
      mode: "create",
      participantId: CREATE_ID,
      roundId,

      artwork: {
        id: newArtwork.id,
        artworkId: newArtwork.id,
        creatorId: CREATE_ID,

        // Travels with the artwork so the display can label it even if
        // it never saw this player's ready event.
        nickname,

        x: newArtwork.homeX / width,
        y: newArtwork.homeY / height,

        radius:
          newArtwork.radius /
          Math.min(width, height),

        sections: newArtwork.sections,
        colors: newArtwork.colors,
        fragments: newArtwork.fragments,

        // Visual identity: which family this piece belongs to, plus the
        // seed that makes its internal structure unique yet repeatable
        // on every screen.
        family: newArtwork.family,
        seed: newArtwork.seed,

        rotation: newArtwork.rotation,
        rotationSpeed:
          newArtwork.rotationSpeed,

        phase: newArtwork.phase,

        orbitRadius:
          newArtwork.orbitRadius /
          Math.min(width, height),

        orbitSpeed:
          newArtwork.orbitSpeed,

        orbitDirection:
          newArtwork.orbitDirection,

        orbitPhase:
          newArtwork.orbitPhase,

        driftX:
          newArtwork.driftX / width,

        driftY:
          newArtwork.driftY / height,

        driftSpeedX:
          newArtwork.driftSpeedX,

        driftSpeedY:
          newArtwork.driftSpeedY,

        breathSpeed:
          newArtwork.breathSpeed
      }
    });
  }
}

function createKaleidoscope() {
  const shortest =
    min(width, height);

  const radius = random(
    shortest * ART.minRadius,
    shortest * ART.maxRadius
  );

  const orbitRadius = random(
    shortest * ART.orbitMin,
    shortest * ART.orbitMax
  );

  const margin =
    radius * 0.6 + orbitRadius;

  const left = margin;
  const right = max(
    left,
    width - margin
  );

  const top = margin + 115;
  const bottom = max(
    top,
    height - margin - 65
  );

  const x = random(left, right);
  const y = random(top, bottom);

  const identity =
    myIdentity || identityFor(CREATE_ID);

  // The player's own colour is always present, so theirs stays
  // findable — but it no longer leads every single artwork: the anchor
  // now lands in a random slot of the four, and the other three come
  // from the round palette. A session therefore does not look like one
  // repeated colour, while the round keeps its character.
  const anchorSlot = floor(random(4));
  const colors = [];

  for (let i = 0; i < 4; i++) {
    colors.push(
      i === anchorSlot
        ? [...identity.colour]
        : [...random(artworkPalette)]
    );
  }

  const fragments = [];

  const count = floor(
    random(6, 11)
  );

  for (let i = 0; i < count; i++) {
    fragments.push({
      distance: random(0.22, 0.95),
      offset: random(-0.13, 0.13),
      size: random(0.09, 0.23),
      rotation: random(-0.7, 0.7),
      phase: random(TWO_PI),
      type: (i + identity.style) % 4,
      colorIndex: floor(random(4))
    });
  }

  const now = millis();

  const artworkId =
    CREATE_ID +
    "-" +
    nextArtworkId++;

  return {
    id: artworkId,
    networkId: artworkId,

    // Same id the display stores, so round-tripped ids always match.
    artworkId,

    // Which of the four approved families, and the seed that makes
    // this scoop a unique variation of it.
    //
    // The family is picked fresh for every scoop. Tying it to the
    // device — what this did before — meant one player's whole gallery
    // was a single style for ever, which read as "the game only has one
    // artwork". The seed still derives from the artwork id, so the same
    // piece keeps the same structure on the phone, the display and the
    // gallery record.
    family: familyForIndex(
      floor(random(ARTWORK_FAMILIES.length))
    ),
    seed: seedFromId(artworkId),

    x,
    y,

    homeX: x,
    homeY: y,

    radius,
    sections: identity.sections,

    colors,
    fragments,

    rotation: random(TWO_PI),

    rotationSpeed:
      random(0.001, 0.004) *
      random([-1, 1]),

    phase: random(TWO_PI),

    orbitRadius,

    orbitSpeed:
      random(0.00025, 0.0009),

    orbitDirection:
      random([-1, 1]),

    orbitPhase: random(TWO_PI),

    driftX: random(3, 10),
    driftY: random(3, 10),

    driftSpeedX:
      random(0.0015, 0.004),

    driftSpeedY:
      random(0.0015, 0.004),

    breathSpeed:
      random(0.006, 0.014),

    opacity: 0,
    opacityFrom: 0,
    opacityTo: ART.newestOpacity,

    createdAt: now,
    transitionStartedAt: now,

    erasing: false,
    eraseStartedAt: 0,
    eraseFrom: 0
  };
}

// ========================================
// ARTWORK ANIMATION
// ========================================

function smoothFade(t) {
  t = constrain(t, 0, 1);

  return t * t * (3 - 2 * t);
}

function updateArtworkOpacity(k) {
  const now = millis();

  if (k.erasing) {
    const progress = smoothFade(
      (now - k.eraseStartedAt) /
      ART.eraseMs
    );

    k.opacity = lerp(
      k.eraseFrom,
      0,
      progress
    );

    return;
  }

  const isNew =
    k.opacityFrom === 0 &&
    k.opacityTo ===
      ART.newestOpacity;

  const duration = isNew
    ? ART.appearMs
    : ART.transitionMs;

  const progress = smoothFade(
    (now - k.transitionStartedAt) /
    duration
  );

  k.opacity = lerp(
    k.opacityFrom,
    k.opacityTo,
    progress
  );
}

function drawAllKaleidoscopes() {
  const count =
    kaleidoscopes.length;

  const now = millis();

  for (let i = 0; i < count; i++) {
    const k = kaleidoscopes[i];

    updateArtworkOpacity(k);

    if (
      k.erasing &&
      now - k.eraseStartedAt >=
        ART.eraseMs
    ) {
      continue;
    }

    // Attached pieces belong to the ring now: the display draws them.
    if (k.attached) continue;

    const age =
      count - 1 - i;

    const ageProgress =
      constrain(
        age / ART.fadeLayers,
        0,
        1
      );

    const speedMultiplier =
      lerp(
        1,
        0.2,
        ageProgress
      );

    k.rotation +=
      k.rotationSpeed *
      speedMultiplier;

    // Each artwork orbits around
    // its own original position.

    const elapsed =
      now - k.createdAt;

    const orbitAngle =
      k.orbitPhase +
      elapsed *
        k.orbitSpeed *
        k.orbitDirection;

    // The display broadcasts a position for every artwork, but it is
    // only authoritative where the display genuinely owns the position:
    // the Round 1 composition — which this phone cannot reproduce, since
    // it cannot see the other players' pieces — and any piece already
    // holding one of the 20 places.
    //
    // A free Round 2 piece belongs to THIS phone: it is the piece this
    // player is steering. Taking the display's copy of it froze the
    // piece, because the display was echoing back the very position it
    // had just received from here — formationX/formationY changed, the
    // echo did not, so nothing could ever move. That loop is what
    // stopped Round 2 guiding working.
    const remote = remotePositionFor(k, Date.now());
    const displayOwns =
      remote && (currentRound === 1 || k.attached);

    // In Round 2 a free piece follows the shared formation offset
    // instead of drifting on its own, so a player's pieces travel as one
    // steerable group. The display positions attached pieces itself.
    const steered =
      currentRound === 2 && !k.attached;

    const x = displayOwns
      ? remote.x * width
      : steered
        ? k.homeX + formationX * width
        : k.homeX + cos(orbitAngle) * k.orbitRadius;

    const y = displayOwns
      ? remote.y * height
      : steered
        ? k.homeY + formationY * height
        : k.homeY + sin(orbitAngle) * k.orbitRadius;

    // Normalised, so the display can place it identically.
    k.x = x / width;
    k.y = y / height;

    // Size follows position: when the display has told us how large it
    // draws this piece (it owns the ring and the inner spiral), we
    // match it exactly; otherwise we fall back to our own scooped size.
    const drawRadius =
      remote && Number.isFinite(remote.r)
        ? remote.r * Math.min(width, height)
        : k.radius;

    renderArtwork(
      drawingContext,
      k,
      x,
      y,
      drawRadius,
      Date.now(),
      {
        opacity: k.opacity,
        detail: 0.9,
        glow: 1
      }
    );
  }

  kaleidoscopes =
    kaleidoscopes.filter(
      k =>
        !k.erasing ||
        now - k.eraseStartedAt <
          ART.eraseMs
    );
}

function drawKaleidoscope(
  k,
  x,
  y,
  opacity
) {
  push();

  translate(x, y);

  const breathing =
    1 +
    sin(
      frameCount *
        k.breathSpeed +
        k.phase
    ) * 0.035;

  scale(breathing);
  rotate(k.rotation);

  const glow = k.colors[0];

  noStroke();

  fill(
    glow[0],
    glow[1],
    glow[2],
    12 * opacity
  );

  circle(
    0,
    0,
    k.radius * 2.25
  );

  for (
    let section = 0;
    section < k.sections;
    section++
  ) {
    push();

    rotate(
      section *
        TWO_PI /
        k.sections
    );

    drawFragmentGroup(
      k,
      opacity
    );

    scale(1, -1);

    drawFragmentGroup(
      k,
      opacity
    );

    pop();
  }

  noFill();

  stroke(
    k.colors[1][0],
    k.colors[1][1],
    k.colors[1][2],
    70 * opacity
  );

  strokeWeight(0.8);

  circle(
    0,
    0,
    k.radius * 0.25
  );

  noStroke();

  fill(
    255,
    255,
    255,
    180 * opacity
  );

  circle(
    0,
    0,
    k.radius * 0.06
  );

  pop();
}

function drawFragmentGroup(
  k,
  opacity
) {
  for (const f of k.fragments) {
    push();

    const drift =
      sin(
        frameCount * 0.005 +
        f.phase
      ) *
      k.radius *
      0.02;

    translate(
      k.radius *
        f.distance +
        drift,

      k.radius *
        f.offset
    );

    rotate(
      f.rotation +
      sin(
        frameCount * 0.002 +
        f.phase
      ) * 0.06
    );

    const size =
      k.radius * f.size;

    const c =
      k.colors[f.colorIndex];

    drawGlassFragment(
      f.type,
      size,
      c,
      opacity
    );

    pop();
  }
}

function drawGlassFragment(
  type,
  s,
  c,
  opacity
) {
  fill(
    c[0],
    c[1],
    c[2],
    125 * opacity
  );

  stroke(
    min(255, c[0] + 25),
    min(255, c[1] + 25),
    min(255, c[2] + 25),
    145 * opacity
  );

  strokeWeight(0.7);

  if (type === 0) {
    beginShape();

    vertex(
      -s * 0.5,
      -s * 0.1
    );

    vertex(
      -s * 0.15,
      -s * 0.45
    );

    vertex(
      s * 0.48,
      -s * 0.18
    );

    vertex(
      s * 0.3,
      s * 0.38
    );

    vertex(
      -s * 0.3,
      s * 0.28
    );

    endShape(CLOSE);

  } else if (type === 1) {
    rectMode(CENTER);

    rect(
      0,
      0,
      s * 0.9,
      s * 0.5,
      s * 0.08
    );

  } else if (type === 2) {
    triangle(
      -s * 0.45,
      s * 0.3,

      0,
      -s * 0.48,

      s * 0.45,
      s * 0.3
    );

  } else {
    circle(
      0,
      0,
      s * 0.7
    );
  }

  noStroke();

  fill(
    255,
    255,
    255,
    55 * opacity
  );

  circle(
    -s * 0.12,
    -s * 0.12,
    s * 0.14
  );
}

// ========================================
// FINGER TRACKING
// ========================================

function updateFinger() {
  const empty =
    touches.length === 0;

  if (trackedFingerId === null) {
    if (
      !empty &&
      touchesWereEmpty
    ) {
      trackedFingerId =
        touches[0].id;

      fingerHeld = true;

      researchSession++;

      researchEvent(
        "finger_down"
      );
    }

  } else {
    let stillDown = false;

    for (
      let i = 0;
      i < touches.length;
      i++
    ) {
      if (
        touches[i].id ===
        trackedFingerId
      ) {
        stillDown = true;
        break;
      }
    }

    if (!stillDown) {
      researchEvent(
        "finger_released"
      );

      trackedFingerId = null;
      fingerHeld = false;

      resetGestureWhenInactive();
    }
  }

  fingerHeld =
    trackedFingerId !== null;

  touchesWereEmpty = empty;
}

function mousePressed(event) {
  // A tap that lands on a UI control (Calibrate, sensors, join) must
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
// DEBUG + INSTRUCTIONS
// ========================================

function drawDebugReadout() {
  if (gamePhase !== "playing") {
    return;
  }

  push();

  noStroke();
  fill(...(hudOverride || [85, 92, 110]));

  textSize(12);
  textAlign(LEFT, TOP);
  textStyle(NORMAL);

  const debugX = 24;
  const debugY = 105;
  const lineHeight = 19;

  const xText =
    Number.isFinite(rotationX)
      ? rotationX.toFixed(2)
      : "-";

  const yText =
    Number.isFinite(rotationY)
      ? rotationY.toFixed(2)
      : "-";

  const visibleCount =
    kaleidoscopes.filter(
      k => !k.erasing
    ).length;

  const lines = [
    "rotationX " + xText,
    "rotationY " + yText,

    "finger " +
      (fingerHeld ? "down" : "up") +
      "  id " +
      (
        trackedFingerId === null
          ? "-"
          : trackedFingerId
      ),

    "state " + scoopState,

    "successful scoops " +
      totalScoops,

    "visible layers " +
      visibleCount
  ];

  for (
    let i = 0;
    i < lines.length;
    i++
  ) {
    text(
      lines[i],
      debugX,
      debugY +
        lineHeight * i
    );
  }

  pop();
}

function drawInstruction() {
  if (gamePhase !== "playing") {
    return;
  }

  push();

  noStroke();
  fill(...(hudOverride || [105, 110, 125]));

  textSize(12);
  textAlign(CENTER, CENTER);

  text(
    "CREATE — Hold + Scoop to add a new layer",
    width / 2,
    height - 38
  );

  pop();
}

// ========================================
// RESIZE
// ========================================

function windowResized() {
  const oldWidth = width;
  const oldHeight = height;

  resizeCanvas(
    windowWidth,
    windowHeight
  );

  for (const k of kaleidoscopes) {
    k.homeX *=
      width / oldWidth;

    k.homeY *=
      height / oldHeight;

    k.x *=
      width / oldWidth;

    k.y *=
      height / oldHeight;

    k.radius *=
      Math.min(width, height) /
      Math.min(oldWidth, oldHeight);

    k.orbitRadius *=
      Math.min(width, height) /
      Math.min(oldWidth, oldHeight);
  }

  if (sensorButton) {
    sensorButton.position(
      width / 2 - 100,
      height / 2 - 25
    );
  }
}

// ========================================
// RESEARCH PANEL
// ========================================

function setupResearchPanel() {
  researchPanel =
    document.createElement("div");

  researchPanel.style.cssText =
    "position:fixed;" +
    "right:8px;" +
    "top:8px;" +
    "z-index:9999;" +
    "display:flex;" +
    "flex-direction:column;" +
    "gap:5px;" +
    "align-items:flex-end;" +
    "font:12px system-ui,sans-serif";

  function makeButton(label, fn) {
    const b =
      document.createElement("button");

    b.textContent = label;

    b.style.cssText =
      "font:12px system-ui;" +
      "padding:8px;" +
      "border:1px solid #aaa;" +
      "border-radius:7px;" +
      "background:white;" +
      "color:#111;" +
      "touch-action:manipulation";

    for (const type of [
      "pointerdown",
      "touchstart",
      "touchend",
      "mousedown"
    ]) {
      b.addEventListener(
        type,
        e => e.stopPropagation(),
        { passive: true }
      );
    }

    b.addEventListener(
      "click",
      e => {
        e.stopPropagation();
        fn(b);
      }
    );

    researchPanel.appendChild(b);

    return b;
  }

  makeButton(
    "Start recording",
    b => {
      if (researchOn) {
        researchEvent(
          "recording_stopped"
        );

        researchOn = false;

        b.textContent =
          "Start recording";

      } else {
        if (!sensorsReady) {
          alert(
            "Enable motion sensors first."
          );

          return;
        }

        researchOn = true;

        researchStartedAt =
          performance.now();

        researchLastSample = 0;

        b.textContent =
          "Stop recording";

        researchEvent(
          "recording_started"
        );
      }
    }
  );

  makeButton(
    "Export CSV",
    exportResearchCSV
  );

  makeButton(
    "Clear data",
    () => {
      if (
        confirm(
          "Delete recorded data on this page?"
        )
      ) {
        researchRows = [];
        researchCycle = 0;
        researchSession = 0;
      }
    }
  );

  document.body.appendChild(
    researchPanel
  );
}

// ========================================
// RESEARCH RECORDING
// ========================================

function researchEvent(
  eventName,
  outcome = ""
) {
  if (!researchOn) return;

  researchRows.push(
    researchRow(
      "event",
      eventName,
      outcome
    )
  );
}

function researchRow(
  kind,
  event = "",
  outcome = ""
) {
  return {
    kind,

    session:
      researchSession,

    cycle:
      researchCycle,

    ms: Math.round(
      performance.now() -
      researchStartedAt
    ),

    x: rotationX,
    y: rotationY,

    z:
      typeof rotationZ === "number"
        ? rotationZ
        : "",

    finger:
      fingerHeld ? 1 : 0,

    state:
      scoopState,

    event,
    outcome,

    speedX:
      motionSpeedX,

    baselineX:
      gesture
        ? gesture.baseline
        : "",

    minX:
      gesture
        ? gesture.minX
        : "",

    totalScoops
  };
}

function recordResearchSample() {
  if (
    !researchOn ||
    !sensorsReady
  ) {
    return;
  }

  const now =
    performance.now();

  if (
    now - researchLastSample <
    50
  ) {
    return;
  }

  researchLastSample = now;

  researchRows.push(
    researchRow("sample")
  );
}

// ========================================
// EXPORT RESEARCH CSV
// ========================================

function exportResearchCSV() {
  if (!researchRows.length) {
    alert(
      "No research data recorded yet."
    );

    return;
  }

  const columns = [
    "kind",
    "session",
    "cycle",
    "ms",
    "x",
    "y",
    "z",
    "finger",
    "state",
    "event",
    "outcome",
    "speedX",
    "baselineX",
    "minX",
    "totalScoops"
  ];

  const csv = [
    columns.join(","),

    ...researchRows.map(
      row =>
        columns.map(
          key =>
            '"' +
            String(
              row[key] ?? ""
            ).replace(
              /"/g,
              '""'
            ) +
            '"'
        ).join(",")
    )
  ].join("\r\n");

  const blob =
    new Blob(
      [csv],
      {
        type:
          "text/csv;charset=utf-8"
      }
    );

  const url =
    URL.createObjectURL(blob);

  const link =
    document.createElement("a");

  link.href = url;

  link.download =
    "scoop-create-v2c-" +
    new Date()
      .toISOString()
      .replace(
        /[:.]/g,
        "-"
      ) +
    ".csv";

  document.body.appendChild(link);

  link.click();
  link.remove();

  setTimeout(
    () =>
      URL.revokeObjectURL(url),
    1000
  );
}
