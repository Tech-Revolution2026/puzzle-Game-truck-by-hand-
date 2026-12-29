import { sound } from './audio.js';
import {
  COLS,
  ROWS,
  canPlace,
  findBestSnap,
  findFitCandidates,
  getCompletedRowsPreview,
  getShapeBounds,
} from './shapes.js';
import { HandTracker } from './handTracker.js';

// --- Register PWA Service Worker (safe on localhost / HTTPS) ---
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// --- DOM refs ---
const videoEl = document.getElementById('webcam');
const veilEl = document.getElementById('camera-veil');
const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');

const hudEl = document.getElementById('hud');
const gestureBarEl = document.getElementById('gesture-bar');
const scoreEl = document.getElementById('score-val');
const linesEl = document.getElementById('lines-val');
const levelEl = document.getElementById('level-val');
const comboEl = document.getElementById('combo-val');
const comboBarEl = document.getElementById('combo-bar');
const comboPill = document.getElementById('combo-pill');
const livesPill = document.getElementById('lives-pill');
const livesEl = document.getElementById('lives-val');

const handDot = document.getElementById('hand-dot');
const handStatusText = document.getElementById('hand-status-text');

const menuBestEl = document.getElementById('menu-best');
const menuComboEl = document.getElementById('menu-combo');
const menuLinesEl = document.getElementById('menu-lines');

const startOverlay = document.getElementById('start-overlay');
const pauseOverlay = document.getElementById('pause-overlay');
const gameoverOverlay = document.getElementById('gameover-overlay');
const toastEl = document.getElementById('toast');

const btnStart = document.getElementById('btn-start');
const btnResume = document.getElementById('btn-resume');
const btnPauseRestart = document.getElementById('btn-pause-restart');
const btnPauseHome = document.getElementById('btn-pause-home');
const btnRetry = document.getElementById('btn-retry');
const btnHome = document.getElementById('btn-home');

const btnHand = document.getElementById('btn-hand');
const handFilterText = document.getElementById('hand-filter-text');
const btnAutosnap = document.getElementById('btn-autosnap');
const btnVeil = document.getElementById('btn-veil');
const veilText = document.getElementById('veil-text');
const btnSpeed = document.getElementById('btn-speed');
const speedText = document.getElementById('speed-text');
const btnFullscreen = document.getElementById('btn-fullscreen');
const fsEmoji = document.getElementById('fs-emoji');
const btnMute = document.getElementById('btn-mute');
const muteEmoji = document.getElementById('mute-emoji');
const btnPause = document.getElementById('btn-pause');
const pauseEmoji = document.getElementById('pause-emoji');
const btnRestart = document.getElementById('btn-restart');

const optCamera = document.getElementById('opt-camera');
const optAutosnap = document.getElementById('opt-autosnap');

const goScore = document.getElementById('go-score');
const goLines = document.getElementById('go-lines');
const goLevel = document.getElementById('go-level');
const goBest = document.getElementById('go-best');

// --- Settings & Speed profiles (strictly one piece at a time!) ---
const SPEED_PROFILES = {
  slow:   { label: 'Yavaş',  fallPx: 46, maxPieces: 1, spawnGap: 0.42 },
  normal: { label: 'Normal', fallPx: 70, maxPieces: 1, spawnGap: 0.26 },
  fast:   { label: 'Hızlı',  fallPx: 102, maxPieces: 1, spawnGap: 0.16 },
};
const SPEED_ORDER = ['slow', 'normal', 'fast'];
const HAND_FILTERS = [
  { key: 'right', label: 'Sağ El' },
  { key: 'left',  label: 'Sol El' },
];
const VEIL_MODES = [
  { cls: 'veil-ar',    label: 'AR' },
  { cls: 'veil-dark',  label: 'Koyu' },
  { cls: 'veil-clear', label: 'Kamera' },
];

const STATS_KEY = 'ar_block_puzzle_stats_v2';
const PREFS_KEY = 'ar_block_puzzle_prefs_v2';
const COMBO_DURATION = 9.5;

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

function haptic(pattern) {
  try {
    if (navigator.vibrate) navigator.vibrate(pattern);
  } catch {
    // ignore unsupported
  }
}

const savedStats = loadJSON(STATS_KEY, {
  bestScore: Number(localStorage.getItem('ar_block_puzzle_best_v1') || 0),
  bestCombo: 1,
  totalLines: 0,
});

const savedPrefs = loadJSON(PREFS_KEY, {
  mode: 'endless',
  speedKey: 'normal',
  veilIdx: 0,
  autoSnap: false,
  handFilterIdx: 0,
  muted: false,
  useCamera: true,
});
// Enforce strictly single-hand mode even if an older preference saved "both"
if (savedPrefs.handFilterIdx >= HAND_FILTERS.length || savedPrefs.handFilterIdx < 0) {
  savedPrefs.handFilterIdx = 0;
}

// --- Hand Tracker ---
const tracker = new HandTracker(videoEl);
tracker.setHandFilter(HAND_FILTERS[savedPrefs.handFilterIdx]?.key || 'right');
tracker.onStatus = (state, msg) => {
  handDot.className = 'status-dot' + (state === 'ok' ? ' ok' : state === 'err' ? ' err' : '');
  handStatusText.textContent = msg;
};

// --- Game State ---
const game = {
  phase: 'menu', // 'menu' | 'playing' | 'paused' | 'gameover'
  mode: savedPrefs.mode,
  speedKey: savedPrefs.speedKey,
  veilIdx: savedPrefs.veilIdx,
  autoSnap: savedPrefs.autoSnap,
  useCamera: savedPrefs.useCamera,
  handFilterIdx: savedPrefs.handFilterIdx,

  score: 0,
  lines: 0,
  level: 1,
  combo: 0,
  comboTimer: 0,
  lives: 5,
  spawnCount: 0,

  stats: savedStats,

  // Grid[row][col] = null | { kind: 'template' | 'placed', palette, dropOffset, bornAt }
  grid: [],
  activeSlots: [],
  lastTemplateColor: null,

  // Flowing piece (strictly 1 at a time) + upcoming preview plan
  pieces: [],
  nextPlan: null,
  nextPieceId: 1,
  spawnTimer: 0.25,

  // Active grabbers: Map<grabberId, { pieceId, offsetX, offsetY, lastSeen }>
  grabbers: new Map(),
  regrabCooldownUntil: 0,

  // Mouse/touch pointer state
  pointer: {
    active: false,
    type: 'mouse',
    x: 0,
    y: 0,
    prevX: 0,
    prevY: 0,
    grabbing: false,
    justGrabbed: false,
    justReleased: false,
  },

  // Effects
  motes: [],
  shards: [],
  sparks: [],
  shockwaves: [],
  popups: [],
  flashRows: [],
  touchRipples: [],
  shake: 0,
  boardGlow: 0,
  hitstop: 0,
  missFlash: 0,
  bgTime: 0,
};

function persistPrefs() {
  saveJSON(PREFS_KEY, {
    mode: game.mode,
    speedKey: game.speedKey,
    veilIdx: game.veilIdx,
    autoSnap: game.autoSnap,
    handFilterIdx: game.handFilterIdx,
    muted: sound.muted,
    useCamera: game.useCamera,
  });
}

function persistStats() {
  saveJSON(STATS_KEY, game.stats);
}

// --- Ambient floating neon dust motes ---
function initMotes() {
  game.motes = Array.from({ length: 22 }, () => ({
    x: Math.random() * W,
    y: Math.random() * H,
    r: 1.4 + Math.random() * 2.6,
    vy: 12 + Math.random() * 26,
    drift: Math.random() * Math.PI * 2,
    alpha: 0.14 + Math.random() * 0.28,
    color: Math.random() < 0.5 ? '#67e8f9' : Math.random() < 0.7 ? '#c4b5fd' : '#fde68a',
  }));
}

// --- Layout geometry (responsive Desktop + Portrait Mobile) ---
let W = window.innerWidth;
let H = window.innerHeight;
let DPR = Math.min(window.devicePixelRatio || 1, 2);
let layout = {
  cell: 68,
  boardW: 544,
  boardH: 340,
  boardX: 0,
  boardY: 0,
  flowTop: 96,
  flowBottom: 340,
  isMobile: false,
  isPortrait: false,
  previewX: 0,
  previewY: 0,
  previewW: 92,
  previewH: 74,
};

function computeLayout() {
  W = window.innerWidth;
  H = window.innerHeight;
  // Always keep canvas DPR reasonable (1.5 max) for ultra-smooth 60fps on laptops & phones
  DPR = Math.min(window.devicePixelRatio || 1, 1.5);
  canvas.width = Math.floor(W * DPR);
  canvas.height = Math.floor(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

  const isCompact = W <= 680;
  const isPortrait = H > W;

  const topSafe = isCompact ? Math.max(108, H * 0.14) : Math.max(84, H * 0.125);
  const bottomSafe = isCompact ? Math.max(42, H * 0.06) : Math.max(42, H * 0.06);
  const usableH = Math.max(280, H - topSafe - bottomSafe);

  const maxBoardH = isPortrait ? usableH * 0.56 : usableH * 0.62;
  const maxBoardW = isCompact ? W - 20 : Math.min(W - 140, 880);
  const cellByW = Math.floor(maxBoardW / COLS);
  const cellByH = Math.floor(maxBoardH / ROWS);
  const cell = Math.max(30, Math.min(78, Math.min(cellByW, cellByH)));

  const boardW = cell * COLS;
  const boardH = cell * ROWS;
  const boardX = Math.floor((W - boardW) / 2);
  const boardY = Math.floor(H - bottomSafe - boardH);

  const flowTop = topSafe;
  const flowBottom = boardY + Math.floor(cell * 0.25);

  const previewW = isCompact ? 76 : 108;
  const previewH = isCompact ? 60 : 88;
  const previewX = isCompact
    ? W - previewW - 12
    : Math.min(W - previewW - 18, boardX + boardW + 20);
  const previewY = isCompact ? flowTop + 4 : boardY;

  layout = {
    cell,
    boardW,
    boardH,
    boardX,
    boardY,
    flowTop,
    flowBottom,
    isMobile: isCompact,
    isPortrait,
    previewX,
    previewY,
    previewW,
    previewH,
  };
}

window.addEventListener('resize', computeLayout);
computeLayout();
initMotes();

// --- Toast helper ---
let toastTimer = null;
function showToast(msg, ms = 2400) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), ms);
}

// --- Clean Open Board Management (NO locked template blocks!) ---
function createEmptyGrid() {
  return Array.from({ length: ROWS }, () => Array(COLS).fill(null));
}

function seedInitialBoard() {
  game.grid = createEmptyGrid();
  game.activeSlots = [];
  game.lastTemplateColor = null;
}

// --- Smart Piece Planner (pure multi-cell Block Puzzle pieces, NO bombs, NO 1x1 squares!) ---
function createPiecePlan() {
  const candidates = findFitCandidates(game.grid);

  if (candidates.length === 0) {
    // If the board ever becomes too full for any multi-cell piece, gently clear the fullest row
    // so the continuous flow never gets stuck.
    let fullestRow = 0;
    let maxFill = -1;
    for (let r = 0; r < ROWS; r++) {
      const cnt = game.grid[r].filter((c) => c !== null).length;
      if (cnt > maxFill) {
        maxFill = cnt;
        fullestRow = r;
      }
    }
    if (maxFill > 0) {
      spawnRowShatter(fullestRow, game.grid[fullestRow], '#67e8f9');
      game.grid.splice(fullestRow, 1);
      game.grid.unshift(Array(COLS).fill(null));
      addPopup('ALAN AÇILDI', layout.boardX + layout.boardW / 2, layout.boardY - 26, '#67e8f9', 20);
    }
    const fresh = findFitCandidates(game.grid);
    if (fresh.length > 0) {
      const pick = fresh[0];
      const { w, h } = getShapeBounds(pick.cells);
      return {
        isBomb: false,
        shapeId: pick.shapeId,
        cells: pick.cells,
        w,
        h,
        palette: pick.palette,
        slotId: null,
        col: pick.col,
        row: pick.row,
      };
    }
    return {
      isBomb: false,
      shapeId: 'I2',
      cells: [[0, 0], [1, 0]],
      w: 2,
      h: 1,
      palette: { name: 'cyan', main: '#06b6d4', light: '#67e8f9', dark: '#0e7490', glow: 'rgba(34,211,238,0.7)' },
      slotId: null,
      col: null,
      row: null,
    };
  }

  const topPool = candidates.slice(0, Math.min(4, candidates.length));
  const choice = topPool[Math.floor(Math.random() * topPool.length)];
  const { w, h } = getShapeBounds(choice.cells);

  return {
    isBomb: false,
    shapeId: choice.shapeId,
    cells: choice.cells,
    w,
    h,
    palette: choice.palette,
    slotId: null,
    col: choice.col,
    row: choice.row,
  };
}

function validatePlan(plan) {
  if (!plan) return null;
  // Ensure the queued next piece can actually fit somewhere on the current board
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (canPlace(game.grid, plan.cells, c, r)) {
        return plan;
      }
    }
  }
  return createPiecePlan();
}

function spawnFallingPiece() {
  game.spawnCount++;

  const plan = validatePlan(game.nextPlan) || createPiecePlan();
  game.nextPlan = createPiecePlan();

  const miniCell = Math.round(layout.cell * 0.88);
  const halfW = (plan.w * miniCell) / 2;
  const spread = layout.isMobile ? Math.min(layout.boardW * 0.22, 64) : Math.min(layout.boardW * 0.26, 140);
  const targetX = W / 2 + (Math.random() - 0.5) * spread;
  const spawnX = Math.max(halfW + 24, Math.min(W - halfW - 24, targetX));

  const piece = {
    id: game.nextPieceId++,
    isBomb: false,
    shapeId: plan.shapeId,
    cells: plan.cells,
    w: plan.w,
    h: plan.h,
    palette: plan.palette,
    targetSlotId: null,
    targetCol: null,
    targetRow: null,
    x: spawnX,
    y: layout.flowTop + plan.h * miniCell * 0.48,
    tilt: 0,
    scale: 0.24,
    targetScale: 0.92,
    grabbedBy: null,
    trail: [],
    pulsePhase: Math.random() * Math.PI * 2,
  };

  game.pieces.push(piece);
}

// --- Particle & Juice Engines ---
function spawnRowShatter(row, rowCells, color = '#67e8f9') {
  const rowY = layout.boardY + row * layout.cell;
  const cxBoard = layout.boardX + layout.boardW / 2;

  game.shockwaves.push({
    x: cxBoard,
    y: rowY + layout.cell / 2,
    w: layout.boardW * 0.25,
    h: layout.cell * 1.15,
    maxW: layout.boardW * 1.42,
    alpha: 0.98,
    color,
  });

  game.flashRows.push({ row, timer: 0.21, duration: 0.21 });

  const shardCount = layout.isMobile ? 6 : 8;
  for (let c = 0; c < COLS; c++) {
    const cellData = rowCells[c];
    const pal = cellData ? cellData.palette : { main: '#22d3ee', light: '#e0f2fe', dark: '#0e7490' };
    const bx = layout.boardX + c * layout.cell;
    const cellCx = bx + layout.cell / 2;
    const cellCy = rowY + layout.cell / 2;

    for (let i = 0; i < shardCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 130 + Math.random() * 410;
      const size = layout.cell * (0.14 + Math.random() * 0.22);
      const sides = Math.random() < 0.55 ? 3 : 4;
      const verts = [];
      for (let v = 0; v < sides; v++) {
        const va = (v / sides) * Math.PI * 2 + (Math.random() - 0.5) * 0.7;
        const vr = size * (0.65 + Math.random() * 0.6);
        verts.push([Math.cos(va) * vr, Math.sin(va) * vr]);
      }

      game.shards.push({
        x: cellCx + (Math.random() - 0.5) * layout.cell * 0.7,
        y: cellCy + (Math.random() - 0.5) * layout.cell * 0.7,
        vx: Math.cos(angle) * speed * 1.05 + (c - 3.5) * 28,
        vy: Math.sin(angle) * speed - (160 + Math.random() * 210),
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 16,
        verts,
        color: i % 3 === 0 ? pal.light : i % 3 === 1 ? pal.main : color,
        alpha: 1,
        life: 0.72 + Math.random() * 0.5,
        bounced: false,
      });
    }

    for (let i = 0; i < (layout.isMobile ? 4 : 6); i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 90 + Math.random() * 320;
      game.sparks.push({
        x: cellCx + (Math.random() - 0.5) * layout.cell * 0.5,
        y: cellCy + (Math.random() - 0.5) * layout.cell * 0.5,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 90,
        r: 2 + Math.random() * 3.5,
        color: i % 2 === 0 ? '#fef08a' : pal.light,
        life: 0.38 + Math.random() * 0.35,
        maxLife: 0.73,
      });
    }
  }
}

function spawnPlaceBurst(piece, col, row, exactMatch) {
  const pal = piece.palette;
  for (const [dx, dy] of piece.cells) {
    const cx = layout.boardX + (col + dx + 0.5) * layout.cell;
    const cy = layout.boardY + (row + dy + 0.5) * layout.cell;
    for (let i = 0; i < (exactMatch ? 7 : 4); i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 70 + Math.random() * (exactMatch ? 210 : 140);
      game.sparks.push({
        x: cx,
        y: cy,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        r: 2.2 + Math.random() * 3,
        color: i % 2 === 0 ? pal.light : '#ffffff',
        life: 0.32 + Math.random() * 0.25,
        maxLife: 0.57,
      });
    }
  }
}

function spawnMissPuff(x, y, pal) {
  for (let i = 0; i < 16; i++) {
    const a = -Math.PI + Math.random() * Math.PI;
    const spd = 60 + Math.random() * 190;
    game.sparks.push({
      x: x + (Math.random() - 0.5) * 32,
      y,
      vx: Math.cos(a) * spd,
      vy: Math.sin(a) * spd - 40,
      r: 3 + Math.random() * 3.5,
      color: i % 2 === 0 ? '#f43f5e' : pal.main,
      life: 0.42 + Math.random() * 0.28,
      maxLife: 0.7,
    });
  }
}

function addPopup(text, x, y, color = '#fde047', size = 28) {
  game.popups.push({
    text,
    x,
    y,
    vy: -76,
    color,
    size: layout.isMobile ? Math.round(size * 0.84) : size,
    life: 1.08,
    maxLife: 1.08,
    scale: 0.38,
  });
}

// --- Clearing Rows & Level Up ---
function clearRowsAndDrop(fullRows, viaBomb = false) {
  game.combo++;
  game.comboTimer = COMBO_DURATION;
  game.lines += fullRows.length;
  game.stats.totalLines += fullRows.length;
  if (game.combo > game.stats.bestCombo) game.stats.bestCombo = game.combo;

  const lineScore =
    fullRows.length * (viaBomb ? 180 : 120) * Math.min(game.combo, 8) +
    (fullRows.length >= 2 ? 150 : 0);
  game.score += lineScore;

  if (game.score > game.stats.bestScore) game.stats.bestScore = game.score;
  persistStats();

  for (const r of fullRows) {
    spawnRowShatter(r, game.grid[r], viaBomb ? '#fde047' : '#67e8f9');
  }

  // Drop remaining rows cleanly
  const keptRows = [];
  const shiftCounts = [];
  for (let r = 0; r < ROWS; r++) {
    if (!fullRows.includes(r)) {
      const clearedBelow = fullRows.filter((fr) => fr > r).length;
      keptRows.push(game.grid[r]);
      shiftCounts.push(clearedBelow);
    }
  }

  game.activeSlots = game.activeSlots
    .map((slot) => {
      const survives = slot.cells.every(([, dy]) => !fullRows.includes(slot.row + dy));
      if (!survives) return null;
      const maxSlotRow = slot.row + Math.max(...slot.cells.map(([, dy]) => dy));
      const clearedBelow = fullRows.filter((fr) => fr > maxSlotRow).length;
      return { ...slot, row: slot.row + clearedBelow };
    })
    .filter(Boolean);

  const newGrid = createEmptyGrid();
  const emptyTop = fullRows.length;
  for (let i = 0; i < keptRows.length; i++) {
    const dstRow = emptyTop + i;
    const dropRows = shiftCounts[i];
    for (let c = 0; c < COLS; c++) {
      const cell = keptRows[i][c];
      if (cell && dropRows > 0) {
        cell.dropOffset = (cell.dropOffset || 0) - dropRows * layout.cell;
      }
      newGrid[dstRow][c] = cell;
    }
  }
  game.grid = newGrid;

  // Juice!
  game.hitstop = viaBomb ? 0.07 : 0.055;
  game.shake = Math.max(game.shake, viaBomb ? 18 : 11 + fullRows.length * 4.5);
  game.boardGlow = 1;

  if (viaBomb) {
    sound.playBomb();
    haptic([45, 25, 70]);
  } else {
    sound.playShatter(game.combo, fullRows.length);
    haptic([28, 22, 42]);
  }

  const popupY = layout.boardY + (fullRows[0] + 0.2) * layout.cell;
  const label = viaBomb
    ? '⚡ YILDIRIM PATLAMASI!'
    : fullRows.length >= 3
      ? 'EFSANE ÜÇLÜ!'
      : fullRows.length === 2
        ? 'ÇİFT PARÇALAMA!'
        : game.combo >= 3
          ? `${game.combo}× KOMBO!`
          : 'PARÇALANDI!';
  addPopup(label, layout.boardX + layout.boardW / 2, popupY, viaBomb ? '#fde047' : '#fef08a', fullRows.length >= 2 || viaBomb ? 32 : 28);
  addPopup(`+${lineScore}`, layout.boardX + layout.boardW / 2, popupY + 34, '#67e8f9', 22);

  // Check Level Up!
  const newLevel = Math.floor(game.lines / 5) + 1;
  if (newLevel > game.level) {
    game.level = newLevel;
    sound.playLevelUp();
    addPopup(`🎉 SEVİYE ${game.level}!`, W / 2, layout.flowTop + 66, '#c4b5fd', 32);
    haptic([20, 30, 20, 30, 45]);
  }

  game.nextPlan = validatePlan(game.nextPlan);

  comboPill.classList.add('hot');
  setTimeout(() => comboPill.classList.remove('hot'), 320);
}

// --- Placing a piece on the board ---
function placePieceOnBoard(piece, col, row, exactMatch) {
  for (const [dx, dy] of piece.cells) {
    game.grid[row + dy][col + dx] = {
      kind: 'placed',
      palette: piece.palette,
      bornAt: performance.now(),
      dropOffset: -8,
    };
  }

  game.pieces = game.pieces.filter((p) => p.id !== piece.id);
  for (const [gId, info] of game.grabbers.entries()) {
    if (info.pieceId === piece.id) game.grabbers.delete(gId);
  }

  const basePts = piece.cells.length * 15;
  game.score += basePts;
  if (game.score > game.stats.bestScore) game.stats.bestScore = game.score;
  persistStats();

  game.shake = Math.max(game.shake, exactMatch ? 5 : 3);
  sound.playPlace(exactMatch);
  haptic(exactMatch ? [15, 22, 18] : 16);
  spawnPlaceBurst(piece, col, row, exactMatch);

  // Immediately check completed rows
  const fullRows = [];
  for (let r = 0; r < ROWS; r++) {
    if (game.grid[r].every((c) => c !== null)) {
      fullRows.push(r);
    }
  }

  if (fullRows.length > 0) {
    clearRowsAndDrop(fullRows, false);
  } else if (exactMatch) {
    addPopup(
      'TAM UYDU!',
      layout.boardX + (col + piece.w / 2) * layout.cell,
      layout.boardY + Math.max(0, row) * layout.cell - 10,
      '#34d399',
      20
    );
  }

  game.spawnTimer = Math.min(game.spawnTimer, 0.16);
  updateHud();
}

// --- Coordinate Helpers ---
function getPieceBoardOrigin(piece) {
  const s = layout.cell * piece.scale;
  const topLeftX = piece.x - (piece.w * s) / 2;
  const topLeftY = piece.y - (piece.h * s) / 2;
  return {
    colFloat: (topLeftX - layout.boardX + (s - layout.cell) / 2) / layout.cell,
    rowFloat: (topLeftY - layout.boardY + (s - layout.cell) / 2) / layout.cell,
  };
}

function findPieceToGrab(x, y) {
  let best = null;
  let bestDist = Infinity;
  const pad = Math.max(36, layout.cell * (layout.isMobile ? 0.85 : 0.62));

  for (const p of game.pieces) {
    if (p.grabbedBy) continue;
    const s = layout.cell * p.scale;
    const halfW = (p.w * s) / 2 + pad;
    const halfH = (p.h * s) / 2 + pad;
    if (x >= p.x - halfW && x <= p.x + halfW && y >= p.y - halfH && y <= p.y + halfH) {
      const d = Math.hypot(x - p.x, y - p.y);
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
  }
  return best;
}

// --- Unified Input Processing (Hands + Mouse + Touch) ---
function processGrabber(id, input, nowMs) {
  let held = game.grabbers.get(id);

  // Hand gesture summon: the INSTANT the user cleanly joins fingers (with cooldown anti-bounce!),
  // latch onto the active piece and pull it smoothly directly beneath the hand!
  const canGrabHand = nowMs >= game.regrabCooldownUntil;
  if (
    input.isHand &&
    !held &&
    canGrabHand &&
    (input.justThreePinched || input.justGrabbed || (input.threePinch && !input.justReleased))
  ) {
    const activePiece = game.pieces.find((p) => !p.grabbedBy);
    if (activePiece) {
      const underOffsetY = Math.round(layout.cell * 0.48);
      activePiece.grabbedBy = id;
      activePiece.targetScale = 1.05;
      held = {
        pieceId: activePiece.id,
        mode: input.threePinch ? 'slide3' : 'grab',
        offsetX: 0,
        offsetY: underOffsetY,
        lastHandX: input.x,
        lastHandY: input.y,
        lastSeen: nowMs,
      };
      game.grabbers.set(id, held);
      sound.playGrab();
      haptic(14);
    }
  }

  if (!input.isHand && !held && input.justGrabbed) {
    const target = findPieceToGrab(input.x, input.y);
    if (target) {
      target.grabbedBy = id;
      target.targetScale = 1.06;
      // On touchscreens, lift dragged piece slightly above finger so it's never hidden!
      const touchLift = input.isTouch ? -layout.cell * 0.92 : 0;
      held = {
        pieceId: target.id,
        mode: 'grab',
        offsetX: (target.x - input.x) * 0.28,
        offsetY: touchLift,
        lastHandX: input.x,
        lastHandY: input.y,
        lastSeen: nowMs,
      };
      game.grabbers.set(id, held);
      sound.playGrab();
      haptic(12);
    }
  }

  if (held) {
    const piece = game.pieces.find((p) => p.id === held.pieceId);
    if (!piece) {
      game.grabbers.delete(id);
      return;
    }

    held.lastSeen = nowMs;
    if (!held.snapHistory) held.snapHistory = [];

    // Remember the exact aimed target slot BEFORE fingers begin spreading open
    const recordStableSnap = () => {
      const { colFloat, rowFloat } = getPieceBoardOrigin(piece);
      const snap = findBestSnap(game.grid, piece, colFloat, rowFloat, 1.35);
      held.snapHistory.push({
        t: nowMs,
        x: piece.x,
        y: piece.y,
        snap: snap ? { col: snap.col, row: snap.row, isTargetSlot: snap.isTargetSlot } : null,
      });
      // Keep ~380ms of recent stable aiming history
      while (held.snapHistory.length > 1 && nowMs - held.snapHistory[0].t > 380) {
        held.snapHistory.shift();
      }
      held.lockedSnap = snap ? { col: snap.col, row: snap.row, isTargetSlot: snap.isTargetSlot } : null;
    };

    // Helper: pick the rock-solid pre-release target slot (zero finger-opening drift!)
    const getLockedReleaseSnap = () => {
      // Prefer the steady target recorded ~100–350ms ago (right before the fingers spread apart)
      for (let k = held.snapHistory.length - 1; k >= 0; k--) {
        const entry = held.snapHistory[k];
        if (!entry.snap) continue;
        if (nowMs - entry.t >= 60 && canPlace(game.grid, piece.cells, entry.snap.col, entry.snap.row)) {
          return entry.snap;
        }
      }
      if (held.lockedSnap && canPlace(game.grid, piece.cells, held.lockedSnap.col, held.lockedSnap.row)) {
        return held.lockedSnap;
      }
      const { colFloat, rowFloat } = getPieceBoardOrigin(piece);
      return findBestSnap(game.grid, piece, colFloat, rowFloat, 1.45);
    };

    // Switch seamlessly into 3-finger slide mode if player adds middle finger while holding
    if (input.isHand && input.threePinch && held.mode !== 'slide3') {
      held.mode = 'slide3';
      held.offsetX = 0;
      held.offsetY = Math.round(layout.cell * 0.48);
      held.lastHandX = input.x;
      held.lastHandY = input.y;
    }

    if (held.mode === 'slide3' && input.isHand && input.threePinch) {
      // Freeze piece position while user is spreading fingers open so the aimed slot NEVER shifts!
      if (input.isReleasing) {
        piece.tilt *= 0.8;
        return;
      }

      // Piece flies directly under the 3 joined fingers & glides cleanly INSIDE the puzzle frame!
      const targetX = input.x + held.offsetX;
      const targetY = input.y + held.offsetY;
      const dx = targetX - piece.x;
      const dy = targetY - piece.y;

      const halfW = (piece.w * layout.cell * piece.scale) / 2;
      const minX = layout.boardX + halfW;
      const maxX = layout.boardX + layout.boardW - halfW;

      piece.x = Math.max(minX, Math.min(maxX, piece.x + dx * 0.42));
      piece.y = Math.max(
        layout.flowTop + 16,
        Math.min(layout.boardY + layout.boardH - (piece.h * layout.cell * piece.scale) / 2, piece.y + dy * 0.42)
      );
      piece.tilt = Math.max(-0.1, Math.min(0.1, dx * 0.003));
      piece.targetScale = 1.04;

      piece.trail.push({ x: piece.x, y: piece.y, alpha: 0.48 });
      if (piece.trail.length > 10) piece.trail.shift();

      recordStableSnap();
      return;
    }

    if (input.grabbing) {
      // Freeze piece the moment hand begins opening so target slot stays locked on drop!
      if (input.isHand && input.isReleasing) {
        piece.tilt *= 0.8;
        return;
      }

      const targetX = input.x + held.offsetX;
      const targetY = input.y + held.offsetY;
      const dx = targetX - piece.x;
      const dy = targetY - piece.y;

      // Softly keep piece inside the puzzle frame horizontal bounds so it never slips out & disappears
      const halfW = (piece.w * layout.cell * piece.scale) / 2;
      const minX = layout.boardX + halfW;
      const maxX = layout.boardX + layout.boardW - halfW;
      piece.x = Math.max(minX, Math.min(maxX, piece.x + dx * 0.42));
      piece.y = Math.max(
        layout.flowTop + 16,
        Math.min(layout.boardY + layout.boardH - (piece.h * layout.cell * piece.scale) / 2, piece.y + dy * 0.42)
      );
      piece.tilt = Math.max(-0.1, Math.min(0.1, dx * 0.003));
      piece.targetScale = 1.04;

      piece.trail.push({ x: piece.x, y: piece.y, alpha: 0.45 });
      if (piece.trail.length > 9) piece.trail.shift();

      recordStableSnap();

      if (game.autoSnap && !input.isHand && !piece.isBomb) {
        const { colFloat, rowFloat } = getPieceBoardOrigin(piece);
        const snap = findBestSnap(game.grid, piece, colFloat, rowFloat, 0.72);
        if (snap && snap.isTargetSlot) {
          placePieceOnBoard(piece, snap.col, snap.row, true);
          return;
        }
      }
    } else {
      const snap = input.isHand
        ? getLockedReleaseSnap()
        : (() => {
            const { colFloat, rowFloat } = getPieceBoardOrigin(piece);
            return findBestSnap(game.grid, piece, colFloat, rowFloat, 1.45);
          })();
      if (snap) {
        placePieceOnBoard(piece, snap.col, snap.row, snap.isTargetSlot);
        game.regrabCooldownUntil = nowMs + 320;
      } else {
        // Released outside a valid spot -> gently return to top center without exploding!
        piece.grabbedBy = null;
        piece.targetScale = 0.92;
        piece.tilt = 0;
        const halfW = (piece.w * layout.cell * 0.9) / 2;
        piece.x = Math.max(
          layout.boardX + halfW,
          Math.min(layout.boardX + layout.boardW - halfW, piece.x)
        );
        if (piece.y > layout.flowBottom - layout.cell * 0.6) {
          piece.y = layout.flowTop + (piece.h * layout.cell * 0.88) / 2;
        }
        game.grabbers.delete(id);
        // Short anti-bounce cooldown so releasing never instantly re-grabs!
        game.regrabCooldownUntil = nowMs + 380;
      }
    }
  }
}

// --- HUD Update ---
function updateHud() {
  scoreEl.textContent = game.score.toLocaleString('tr-TR');
  linesEl.textContent = String(game.lines);
  levelEl.textContent = String(game.level);
  comboEl.textContent = `×${Math.max(1, game.combo)}`;
  if (game.mode === 'challenge') {
    livesPill.classList.remove('hidden');
    livesEl.textContent =
      '♥'.repeat(Math.max(0, game.lives)) + '♡'.repeat(Math.max(0, 5 - game.lives));
  } else {
    livesPill.classList.add('hidden');
  }

  menuBestEl.textContent = game.stats.bestScore.toLocaleString('tr-TR');
  menuComboEl.textContent = `×${Math.max(1, game.stats.bestCombo)}`;
  menuLinesEl.textContent = String(game.stats.totalLines);
}

// --- Update Loop ---
let lastTime = performance.now();

function update(dt, nowMs) {
  game.bgTime += dt;

  // Drift ambient dust motes
  for (const m of game.motes) {
    m.y -= m.vy * dt;
    m.x += Math.sin(game.bgTime * 0.7 + m.drift) * 14 * dt;
    if (m.y < -12) {
      m.y = H + 12;
      m.x = Math.random() * W;
    }
  }

  // Update touch ripples
  for (let i = game.touchRipples.length - 1; i >= 0; i--) {
    const r = game.touchRipples[i];
    r.r += dt * 130;
    r.alpha -= dt * 2.6;
    if (r.alpha <= 0) game.touchRipples.splice(i, 1);
  }

  let hands = [];
  if (tracker.ready) {
    hands = tracker.detect(nowMs, W, H);
  }

  if (game.phase !== 'playing') {
    return hands;
  }

  if (game.hitstop > 0) {
    game.hitstop = Math.max(0, game.hitstop - dt);
    return hands;
  }

  // Combo decay & live HUD bar
  if (game.combo > 0) {
    game.comboTimer -= dt;
    const pct = Math.max(0, Math.min(100, (game.comboTimer / COMBO_DURATION) * 100));
    comboBarEl.style.width = `${pct}%`;
    if (game.comboTimer <= 0) {
      game.combo = 0;
      comboBarEl.style.width = '0%';
      updateHud();
    }
  } else {
    comboBarEl.style.width = '0%';
  }

  game.shake = Math.max(0, game.shake - dt * 36);
  game.boardGlow = Math.max(0, game.boardGlow - dt * 2.2);
  game.missFlash = Math.max(0, game.missFlash - dt * 2.5);

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const cell = game.grid[r][c];
      if (cell && cell.dropOffset) {
        cell.dropOffset += (0 - cell.dropOffset) * Math.min(1, dt * 16);
        if (Math.abs(cell.dropOffset) < 0.5) cell.dropOffset = 0;
      }
    }
  }

  for (let i = game.flashRows.length - 1; i >= 0; i--) {
    game.flashRows[i].timer -= dt;
    if (game.flashRows[i].timer <= 0) game.flashRows.splice(i, 1);
  }

  const seenGrabbers = new Set();
  for (const h of hands) {
    seenGrabbers.add(h.id);
    processGrabber(h.id, { ...h, isHand: true, isTouch: false }, nowMs);
  }

  if (game.pointer.active || game.pointer.justReleased) {
    seenGrabbers.add('pointer');
    processGrabber(
      'pointer',
      {
        x: game.pointer.x,
        y: game.pointer.y,
        grabbing: game.pointer.grabbing,
        justGrabbed: game.pointer.justGrabbed,
        justReleased: game.pointer.justReleased,
        isHand: false,
        isTouch: game.pointer.type === 'touch',
      },
      nowMs
    );
    game.pointer.justGrabbed = false;
    game.pointer.justReleased = false;
  }

  for (const [gId, info] of game.grabbers.entries()) {
    if (!seenGrabbers.has(gId) && nowMs - info.lastSeen > 550) {
      const p = game.pieces.find((pp) => pp.id === info.pieceId);
      if (p) {
        p.grabbedBy = null;
        p.targetScale = 0.9;
        p.tilt = 0;
      }
      game.grabbers.delete(gId);
    }
  }

  // Strictly ONE piece at a time!
  const profile = SPEED_PROFILES[game.speedKey];
  const levelBoost = 1 + Math.min((game.level - 1) * 0.12, 0.72);
  if (game.pieces.length === 0) {
    game.spawnTimer -= dt;
    if (game.spawnTimer <= 0) {
      spawnFallingPiece();
      game.spawnTimer = profile.spawnGap / Math.sqrt(levelBoost);
    }
  }

  const fallSpeed = profile.fallPx * levelBoost;
  const missLineY = layout.boardY + layout.cell * 0.6;

  for (let i = game.pieces.length - 1; i >= 0; i--) {
    const p = game.pieces[i];
    p.scale += (p.targetScale - p.scale) * Math.min(1, dt * 14);
    p.pulsePhase += dt * 4.8;

    for (let t = p.trail.length - 1; t >= 0; t--) {
      p.trail[t].alpha -= dt * 2.2;
      if (p.trail[t].alpha <= 0) p.trail.splice(t, 1);
    }

    if (!p.grabbedBy) {
      p.y += fallSpeed * dt;
      p.tilt = Math.sin(p.pulsePhase * 0.5) * (p.isBomb ? 0.08 : 0.035);

      if (p.y > missLineY) {
        if (game.mode === 'challenge') {
          spawnMissPuff(p.x, missLineY, p.palette);
          game.pieces.splice(i, 1);
          game.combo = 0;
          comboBarEl.style.width = '0%';
          sound.playMiss();
          haptic(45);
          game.lives--;
          game.missFlash = 0.65;
          game.shake = Math.max(game.shake, 7);
          addPopup('KAÇIRDIN!', p.x, layout.boardY - 46, '#fb7185', 22);
          if (game.lives <= 0) triggerGameOver();
          updateHud();
          game.spawnTimer = Math.min(game.spawnTimer, 0.22);
        } else {
          // Endless mode: never explode or destroy unplaced pieces — smoothly float back to the top!
          const miniCell = Math.round(layout.cell * 0.88);
          p.y = layout.flowTop + (p.h * miniCell) / 2;
          p.x = W / 2;
          p.scale = 0.35;
          p.targetScale = 0.92;
          p.trail = [];
        }
      }
    }
  }

  const floorY = H - 10;
  for (let i = game.shards.length - 1; i >= 0; i--) {
    const s = game.shards[i];
    s.life -= dt;
    if (s.life <= 0) {
      game.shards.splice(i, 1);
      continue;
    }
    s.vy += 980 * dt;
    s.vx *= 1 - dt * 0.55;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.rot += s.vRot * dt;
    if (s.y > floorY && !s.bounced) {
      s.y = floorY;
      s.vy = -s.vy * 0.36;
      s.vx *= 0.72;
      s.bounced = true;
    }
    s.alpha = Math.min(1, s.life / 0.45);
  }

  for (let i = game.sparks.length - 1; i >= 0; i--) {
    const sp = game.sparks[i];
    sp.life -= dt;
    if (sp.life <= 0) {
      game.sparks.splice(i, 1);
      continue;
    }
    sp.vy += 320 * dt;
    sp.x += sp.vx * dt;
    sp.y += sp.vy * dt;
  }

  for (let i = game.shockwaves.length - 1; i >= 0; i--) {
    const sw = game.shockwaves[i];
    sw.w += (sw.maxW - sw.w) * Math.min(1, dt * 11);
    sw.h += dt * 48;
    sw.alpha -= dt * 3.0;
    if (sw.alpha <= 0) game.shockwaves.splice(i, 1);
  }

  for (let i = game.popups.length - 1; i >= 0; i--) {
    const pop = game.popups[i];
    pop.life -= dt;
    if (pop.life <= 0) {
      game.popups.splice(i, 1);
      continue;
    }
    pop.y += pop.vy * dt;
    pop.vy *= 0.94;
    pop.scale += (1 - pop.scale) * Math.min(1, dt * 14);
  }

  return hands;
}

// --- Rendering ---
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawAmbientMotes() {
  ctx.save();
  for (const m of game.motes) {
    ctx.globalAlpha = m.alpha;
    ctx.fillStyle = m.color;
    ctx.beginPath();
    ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// --- Offscreen Crystal Tile Sprite Cache (zero gradients & zero shadowBlur during 60fps loop!) ---
const tileSpriteCache = new Map();

function getTileSprite(size, pal, pad = 2, kind = 'placed') {
  const pxSize = Math.max(8, Math.round(size));
  const key = `${pal.name}_${Math.round(pxSize / 4) * 4}_${pad}_${kind}`;
  const cached = tileSpriteCache.get(key);
  if (cached) return cached;

  const off = document.createElement('canvas');
  off.width = pxSize;
  off.height = pxSize;
  const octx = off.getContext('2d');

  const rx = pad;
  const ry = pad;
  const rw = pxSize - pad * 2;
  const rh = pxSize - pad * 2;
  const rad = Math.max(5, pxSize * 0.19);
  const isTemplate = kind === 'template';

  const grad = octx.createLinearGradient(rx, ry, rx, ry + rh);
  grad.addColorStop(0, isTemplate ? '#3a537f' : pal.light);
  grad.addColorStop(0.3, pal.main);
  grad.addColorStop(1, pal.dark);
  octx.fillStyle = grad;
  octx.beginPath();
  octx.roundRect(rx, ry, rw, rh, rad);
  octx.fill();

  if (!isTemplate) {
    const shine = octx.createLinearGradient(rx, ry, rx, ry + rh * 0.5);
    shine.addColorStop(0, 'rgba(255,255,255,0.52)');
    shine.addColorStop(1, 'rgba(255,255,255,0.04)');
    octx.fillStyle = shine;
    octx.beginPath();
    octx.roundRect(rx + 3, ry + 3, rw - 6, rh * 0.44, Math.max(3, rad * 0.6));
    octx.fill();
  }

  octx.strokeStyle = isTemplate ? 'rgba(147, 197, 253, 0.34)' : 'rgba(255, 255, 255, 0.48)';
  octx.lineWidth = isTemplate ? 1.2 : 1.5;
  octx.beginPath();
  octx.roundRect(rx + 0.5, ry + 0.5, rw - 1, rh - 1, rad);
  octx.stroke();

  if (tileSpriteCache.size > 120) tileSpriteCache.clear();
  tileSpriteCache.set(key, off);
  return off;
}

function drawCrystalTile(x, y, size, pal, opts = {}) {
  const pad = opts.pad ?? 2;
  const sprite = getTileSprite(size, pal, pad, opts.kind || 'placed');
  ctx.drawImage(sprite, x, y, size, size);
}

function drawFlowGuide() {
  ctx.save();
  const cx = W / 2;
  const grad = ctx.createLinearGradient(cx, layout.flowTop, cx, layout.boardY);
  grad.addColorStop(0, 'rgba(34, 211, 238, 0.0)');
  grad.addColorStop(0.25, 'rgba(34, 211, 238, 0.16)');
  grad.addColorStop(0.85, 'rgba(99, 102, 241, 0.16)');
  grad.addColorStop(1, 'rgba(99, 102, 241, 0.0)');

  ctx.strokeStyle = grad;
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 12]);
  ctx.lineDashOffset = -game.bgTime * 46;
  ctx.beginPath();
  ctx.moveTo(cx, layout.flowTop);
  ctx.lineTo(cx, layout.boardY - 12);
  ctx.stroke();
  ctx.setLineDash([]);

  if (!layout.isMobile) {
    ctx.font = '700 11px Outfit, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(148, 197, 255, 0.48)';
    ctx.textAlign = 'center';
    ctx.fillText('▼  PARÇAYI TUT & AŞAĞIDAKİ YUVAYA YERLEŞTİR  ▼', cx, layout.flowTop - 10);
  }
  ctx.restore();
}

function drawNextPreview() {
  if (!game.nextPlan) return;
  const { previewX, previewY, previewW, previewH } = layout;

  ctx.save();
  ctx.fillStyle = 'rgba(10, 17, 36, 0.78)';
  ctx.strokeStyle = game.nextPlan.isBomb
    ? 'rgba(253, 224, 71, 0.65)'
    : 'rgba(148, 197, 255, 0.28)';
  ctx.lineWidth = 1.6;
  roundRect(previewX, previewY, previewW, previewH, 14);
  ctx.fill();
  ctx.stroke();

  ctx.font = '800 9.5px Outfit, system-ui, sans-serif';
  ctx.fillStyle = game.nextPlan.isBomb ? '#fde047' : '#93c5fd';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(game.nextPlan.isBomb ? 'BONUS!' : 'SIRADAKİ', previewX + previewW / 2, previewY + 6);

  const p = game.nextPlan;
  const areaW = previewW - 18;
  const areaH = previewH - 26;
  const mini = Math.min(20, Math.floor(Math.min(areaW / p.w, areaH / p.h)));
  const ox = previewX + (previewW - p.w * mini) / 2;
  const oy = previewY + 20 + (areaH - p.h * mini) / 2;

  for (const [dx, dy] of p.cells) {
    drawCrystalTile(ox + dx * mini, oy + dy * mini, mini, p.palette, {
      pad: 1.4,
      isBomb: p.isBomb,
      glow: p.isBomb ? 10 : 0,
    });
  }
  ctx.restore();
}

function drawBoard() {
  const { boardX, boardY, boardW, boardH, cell } = layout;

  // Board outer frame (clean, roomy, zero shadowBlur for buttery 60fps!)
  ctx.save();
  ctx.strokeStyle =
    game.boardGlow > 0.1
      ? `rgba(253, 224, 71, ${0.22 + game.boardGlow * 0.35})`
      : 'rgba(34, 211, 238, 0.18)';
  ctx.lineWidth = 10;
  roundRect(boardX - 8, boardY - 8, boardW + 16, boardH + 16, 18);
  ctx.stroke();

  ctx.fillStyle = 'rgba(7, 13, 28, 0.78)';
  ctx.strokeStyle =
    game.boardGlow > 0.1
      ? `rgba(253, 224, 71, ${0.55 + game.boardGlow * 0.45})`
      : 'rgba(96, 165, 250, 0.5)';
  ctx.lineWidth = 2.4;
  roundRect(boardX - 8, boardY - 8, boardW + 16, boardH + 16, 18);
  ctx.fill();
  ctx.stroke();

  // Empty grid slots (clean, crisp & spacious — zero locked blocks!)
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const gx = boardX + c * cell;
      const gy = boardY + r * cell;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.048)';
      ctx.strokeStyle = 'rgba(148, 197, 255, 0.14)';
      ctx.lineWidth = 1.1;
      roundRect(gx + 2, gy + 2, cell - 4, cell - 4, Math.max(5, cell * 0.16));
      ctx.fill();
      ctx.stroke();
    }
  }

  // Placed crystal blocks
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const block = game.grid[r][c];
      if (!block) continue;
      const gx = boardX + c * cell;
      const gy = boardY + r * cell + (block.dropOffset || 0);
      drawCrystalTile(gx, gy, cell, block.palette, {
        kind: block.kind,
        glow: 6,
      });
    }
  }

  // Flash rows
  for (const fr of game.flashRows) {
    const t = fr.timer / fr.duration;
    ctx.fillStyle = `rgba(255, 255, 255, ${t * 0.9})`;
    roundRect(boardX - 4, boardY + fr.row * cell, boardW + 8, cell, 10);
    ctx.fill();
  }

  // Snap ghost preview + highlight any row that will COMPLETE upon dropping!
  for (const p of game.pieces) {
    if (!p.grabbedBy) continue;
    const heldInfo = game.grabbers.get(p.grabbedBy);
    let snap = null;
    if (
      heldInfo &&
      heldInfo.lockedSnap &&
      canPlace(game.grid, p.cells, heldInfo.lockedSnap.col, heldInfo.lockedSnap.row)
    ) {
      snap = heldInfo.lockedSnap;
    } else {
      const { colFloat, rowFloat } = getPieceBoardOrigin(p);
      snap = findBestSnap(game.grid, p, colFloat, rowFloat, 1.45);
    }
    if (!snap) continue;

    const previewFullRows = getCompletedRowsPreview(game.grid, p.cells, snap.col, snap.row);

    ctx.save();
    // Highlight rows that will shatter when released!
    if (previewFullRows.length > 0) {
      for (const rr of previewFullRows) {
        ctx.fillStyle = 'rgba(253, 224, 71, 0.22)';
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 2.6;
        roundRect(boardX + 2, boardY + rr * cell + 2, boardW - 4, cell - 4, 10);
        ctx.fill();
        ctx.stroke();
      }
    }

    for (const [dx, dy] of p.cells) {
      const sx = boardX + (snap.col + dx) * cell + 3;
      const sy = boardY + (snap.row + dy) * cell + 3;
      ctx.fillStyle =
        previewFullRows.length > 0
          ? 'rgba(253, 224, 71, 0.36)'
          : 'rgba(103, 232, 249, 0.30)';
      ctx.strokeStyle = previewFullRows.length > 0 ? '#fef08a' : '#67e8f9';
      ctx.lineWidth = 3;
      roundRect(sx, sy, cell - 6, cell - 6, Math.max(5, cell * 0.16));
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    const isHandHeld = Boolean(p.grabbedBy && p.grabbedBy.startsWith('hand_'));
    if (previewFullRows.length > 0 || isHandHeld) {
      ctx.save();
      ctx.font = '800 12px Outfit, system-ui, sans-serif';
      ctx.textAlign = 'center';
      const tx = boardX + (snap.col + p.w / 2) * cell;
      const ty = boardY + snap.row * cell - 10;
      const txt =
        previewFullRows.length > 0
          ? isHandHeld
            ? 'ELİNİ AÇ: PARÇALA!'
            : 'SATIR HAZIR!'
          : isHandHeld
            ? 'ELİNİ AÇ: BIRAK'
            : 'BIRAK';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(7, 11, 22, 0.9)';
      ctx.strokeText(txt, tx, ty);
      ctx.fillStyle = previewFullRows.length > 0 ? '#fef08a' : '#bae6fd';
      ctx.fillText(txt, tx, ty);
      ctx.restore();
    }
  }

  ctx.restore();
}

// Avoid redrawing sprites at every fractional animation scale; snap falling piece sprite size cleanly
function drawFallingPieces() {
  for (const p of game.pieces) {
    // Magnetic tether line toward matching cavity
    if (
      p.grabbedBy &&
      !p.isBomb &&
      p.targetSlotId !== null &&
      canPlace(game.grid, p.cells, p.targetCol, p.targetRow)
    ) {
      const tx = layout.boardX + (p.targetCol + p.w / 2) * layout.cell;
      const ty = layout.boardY + (p.targetRow + p.h / 2) * layout.cell;
      ctx.save();
      const grad = ctx.createLinearGradient(p.x, p.y, tx, ty);
      grad.addColorStop(0, p.palette.light);
      grad.addColorStop(1, 'rgba(253, 224, 71, 0.78)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([7, 7]);
      ctx.lineDashOffset = -game.bgTime * 70;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.restore();
    }

    // Ribbon trail
    if (p.trail.length > 1) {
      ctx.save();
      for (let i = 0; i < p.trail.length; i++) {
        const pt = p.trail[i];
        ctx.fillStyle = p.palette.light;
        ctx.globalAlpha = pt.alpha * 0.28 * (i / p.trail.length);
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, layout.cell * 0.28 * (i / p.trail.length), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    const s = layout.cell * p.scale;
    const totalW = p.w * s;
    const totalH = p.h * s;

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.tilt);

    for (const [dx, dy] of p.cells) {
      drawCrystalTile(-totalW / 2 + dx * s, -totalH / 2 + dy * s, s, p.palette, {
        pad: 2,
      });
    }

    ctx.restore();
  }
}

function drawEffects() {
  for (const r of game.touchRipples) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, r.alpha);
    ctx.strokeStyle = '#67e8f9';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  for (const sw of game.shockwaves) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, sw.alpha * 0.45);
    ctx.strokeStyle = sw.color;
    ctx.lineWidth = 10;
    roundRect(sw.x - sw.w / 2, sw.y - sw.h / 2, sw.w, sw.h, sw.h / 2);
    ctx.stroke();
    ctx.globalAlpha = Math.max(0, sw.alpha);
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.restore();
  }

  for (const s of game.shards) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, s.alpha);
    ctx.translate(s.x, s.y);
    ctx.rotate(s.rot);
    ctx.fillStyle = s.color;
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(s.verts[0][0], s.verts[0][1]);
    for (let i = 1; i < s.verts.length; i++) ctx.lineTo(s.verts[i][0], s.verts[i][1]);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  for (const sp of game.sparks) {
    ctx.globalAlpha = Math.max(0, sp.life / sp.maxLife);
    ctx.fillStyle = sp.color;
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, sp.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  for (const pop of game.popups) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, pop.life / 0.4));
    ctx.translate(pop.x, pop.y);
    ctx.scale(pop.scale, pop.scale);
    ctx.font = `900 ${pop.size}px Outfit, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = 'rgba(7, 11, 22, 0.92)';
    ctx.lineWidth = 6;
    ctx.strokeText(pop.text, 0, 0);
    ctx.fillStyle = pop.color;
    ctx.fillText(pop.text, 0, 0);
    ctx.restore();
  }

  if (game.missFlash > 0) {
    ctx.save();
    ctx.fillStyle = `rgba(244, 63, 94, ${game.missFlash * 0.25})`;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
}

function render(hands) {
  ctx.clearRect(0, 0, W, H);
  drawAmbientMotes();

  ctx.save();
  if (game.shake > 0.2) {
    ctx.translate(
      (Math.random() - 0.5) * game.shake,
      (Math.random() - 0.5) * game.shake
    );
  }

  if (game.phase !== 'menu') {
    drawFlowGuide();
    drawNextPreview();
    drawBoard();
    drawFallingPieces();
    drawEffects();
  }

  ctx.restore();

  if (tracker.ready && hands.length > 0) {
    tracker.drawOverlay(ctx, hands, game.bgTime);
  }
}

function frame(nowMs) {
  const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastTime) / 1000));
  lastTime = nowMs;

  const hands = update(dt, nowMs);
  render(hands);

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// --- Lifecycle ---
function resetGameState() {
  game.score = 0;
  game.lines = 0;
  game.level = 1;
  game.combo = 0;
  game.comboTimer = 0;
  game.lives = 5;
  game.spawnCount = 0;
  game.pieces = [];
  game.grabbers.clear();
  game.shards = [];
  game.sparks = [];
  game.shockwaves = [];
  game.popups = [];
  game.flashRows = [];
  game.touchRipples = [];
  game.shake = 0;
  game.boardGlow = 0;
  game.hitstop = 0;
  game.spawnTimer = 0.2;
  comboBarEl.style.width = '0%';
  seedInitialBoard();
  game.nextPlan = createPiecePlan();
  spawnFallingPiece();
  updateHud();
}

async function startGame() {
  sound.unlock();
  sound.playStart();

  game.useCamera = optCamera.checked;
  game.autoSnap = optAutosnap.checked;
  btnAutosnap.classList.toggle('active', game.autoSnap);
  persistPrefs();

  startOverlay.classList.add('hidden');
  pauseOverlay.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  hudEl.classList.remove('hidden');
  gestureBarEl.classList.remove('hidden');

  computeLayout();
  resetGameState();
  game.phase = 'playing';

  if (game.useCamera) {
    if (!tracker.ready && !tracker.loading) {
      await tracker.init();
    }
  } else {
    tracker.stop();
    handDot.className = 'status-dot';
    handStatusText.textContent = 'Dokunmatik / Fare Modu';
  }
}

function togglePause() {
  if (game.phase === 'playing') {
    game.phase = 'paused';
    pauseOverlay.classList.remove('hidden');
    pauseEmoji.textContent = '▶';
  } else if (game.phase === 'paused') {
    game.phase = 'playing';
    pauseOverlay.classList.add('hidden');
    pauseEmoji.textContent = '⏸';
    lastTime = performance.now();
  }
}

function triggerGameOver() {
  game.phase = 'gameover';
  goScore.textContent = game.score.toLocaleString('tr-TR');
  goLines.textContent = String(game.lines);
  goLevel.textContent = String(game.level);
  goBest.textContent = game.stats.bestScore.toLocaleString('tr-TR');
  gameoverOverlay.classList.remove('hidden');
}

function returnHome() {
  game.phase = 'menu';
  pauseOverlay.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  hudEl.classList.add('hidden');
  gestureBarEl.classList.add('hidden');
  startOverlay.classList.remove('hidden');
  updateHud();
}

// --- Pointer (Mouse + Touch) ---
function getCanvasPos(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

canvas.addEventListener('pointerdown', (e) => {
  sound.unlock();
  if (game.phase !== 'playing') return;
  const pos = getCanvasPos(e);
  game.pointer.active = true;
  game.pointer.type = e.pointerType || 'mouse';
  game.pointer.x = pos.x;
  game.pointer.y = pos.y;
  game.pointer.grabbing = true;
  game.pointer.justGrabbed = true;
  game.pointer.justReleased = false;
  game.touchRipples.push({ x: pos.x, y: pos.y, r: 10, alpha: 0.85 });
  canvas.setPointerCapture?.(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  if (game.phase !== 'playing') return;
  const pos = getCanvasPos(e);
  game.pointer.prevX = game.pointer.x;
  game.pointer.prevY = game.pointer.y;
  game.pointer.x = pos.x;
  game.pointer.y = pos.y;
  game.pointer.active = true;
});

function releasePointer() {
  if (!game.pointer.grabbing) return;
  game.pointer.grabbing = false;
  game.pointer.justReleased = true;
}

canvas.addEventListener('pointerup', releasePointer);
canvas.addEventListener('pointercancel', releasePointer);

// --- Apply Saved Preferences to UI ---
function applySavedPrefs() {
  sound.setMuted(Boolean(savedPrefs.muted));
  muteEmoji.textContent = sound.muted ? '🔇' : '🔊';

  const v = VEIL_MODES[game.veilIdx] || VEIL_MODES[0];
  veilEl.className = v.cls;
  veilText.textContent = v.label;

  speedText.textContent = SPEED_PROFILES[game.speedKey]?.label || 'Normal';
  handFilterText.textContent = HAND_FILTERS[game.handFilterIdx]?.label || 'Sağ El';
  optCamera.checked = Boolean(game.useCamera);
  optAutosnap.checked = Boolean(game.autoSnap);
  btnAutosnap.classList.toggle('active', Boolean(game.autoSnap));

  document.querySelectorAll('#mode-select .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === game.mode);
  });
  document.querySelectorAll('#speed-select .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.speed === game.speedKey);
  });
}

// --- UI Event Listeners ---
document.querySelectorAll('#mode-select .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#mode-select .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    game.mode = btn.dataset.mode;
    persistPrefs();
  });
});

document.querySelectorAll('#speed-select .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#speed-select .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    game.speedKey = btn.dataset.speed;
    speedText.textContent = SPEED_PROFILES[game.speedKey].label;
    persistPrefs();
  });
});

btnStart.addEventListener('click', startGame);
btnResume.addEventListener('click', togglePause);
btnPause.addEventListener('click', togglePause);
btnPauseHome.addEventListener('click', returnHome);
btnRestart.addEventListener('click', () => {
  sound.unlock();
  resetGameState();
  game.phase = 'playing';
  pauseOverlay.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  showToast('Yeni akış başladı!');
});
btnPauseRestart.addEventListener('click', () => {
  sound.unlock();
  resetGameState();
  game.phase = 'playing';
  pauseOverlay.classList.add('hidden');
  pauseEmoji.textContent = '⏸';
});
btnRetry.addEventListener('click', () => {
  sound.unlock();
  resetGameState();
  game.phase = 'playing';
  gameoverOverlay.classList.add('hidden');
});
btnHome.addEventListener('click', returnHome);

btnHand.addEventListener('click', () => {
  game.handFilterIdx = (game.handFilterIdx + 1) % HAND_FILTERS.length;
  const f = HAND_FILTERS[game.handFilterIdx];
  handFilterText.textContent = f.label;
  tracker.setHandFilter(f.key);
  if (tracker.ready) {
    handStatusText.textContent = tracker._readyMessage();
  }
  persistPrefs();
  showToast(`Aktif El: ${f.label}`);
});

btnAutosnap.addEventListener('click', () => {
  game.autoSnap = !game.autoSnap;
  optAutosnap.checked = game.autoSnap;
  btnAutosnap.classList.toggle('active', game.autoSnap);
  persistPrefs();
  showToast(
    game.autoSnap
      ? 'Oto-Bırak AÇIK (fare/dokunmatik için). Elde elini açarak bırakırsın.'
      : 'Oto-Bırak KAPALI: Bırakarak yerleştir.'
  );
});

btnVeil.addEventListener('click', () => {
  game.veilIdx = (game.veilIdx + 1) % VEIL_MODES.length;
  const v = VEIL_MODES[game.veilIdx];
  veilEl.className = v.cls;
  veilText.textContent = v.label;
  persistPrefs();
});

btnSpeed.addEventListener('click', () => {
  const idx = (SPEED_ORDER.indexOf(game.speedKey) + 1) % SPEED_ORDER.length;
  game.speedKey = SPEED_ORDER[idx];
  speedText.textContent = SPEED_PROFILES[game.speedKey].label;
  persistPrefs();
  showToast(`Akış Hızı: ${SPEED_PROFILES[game.speedKey].label}`);
});

btnFullscreen.addEventListener('click', async () => {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen?.();
      fsEmoji.textContent = '✕';
    } else {
      await document.exitFullscreen?.();
      fsEmoji.textContent = '⛶';
    }
  } catch {
    showToast('Bu tarayıcı tam ekranı desteklemiyor.');
  }
});

document.addEventListener('fullscreenchange', () => {
  fsEmoji.textContent = document.fullscreenElement ? '✕' : '⛶';
  computeLayout();
});

btnMute.addEventListener('click', () => {
  sound.unlock();
  const muted = sound.toggleMute();
  muteEmoji.textContent = muted ? '🔇' : '🔊';
  persistPrefs();
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && (game.phase === 'playing' || game.phase === 'paused')) {
    e.preventDefault();
    togglePause();
  } else if (e.key.toLowerCase() === 'r' && game.phase !== 'menu') {
    resetGameState();
    game.phase = 'playing';
    pauseOverlay.classList.add('hidden');
    gameoverOverlay.classList.add('hidden');
    showToast('Yeniden başlatıldı!');
  } else if (e.key.toLowerCase() === 'm') {
    sound.unlock();
    const muted = sound.toggleMute();
    muteEmoji.textContent = muted ? '🔇' : '🔊';
    persistPrefs();
  }
});

// Initialize
applySavedPrefs();
seedInitialBoard();
updateHud();
