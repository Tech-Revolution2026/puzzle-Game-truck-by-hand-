// Polyomino shapes, vibrant crystal palettes, and smart template carving/matching

export const COLS = 8;
export const ROWS = 6;

export const PALETTES = [
  { name: 'cyan',    main: '#06b6d4', light: '#67e8f9', dark: '#0e7490', glow: 'rgba(34, 211, 238, 0.7)' },
  { name: 'amber',   main: '#f59e0b', light: '#fde68a', dark: '#b45309', glow: 'rgba(251, 191, 36, 0.7)' },
  { name: 'rose',    main: '#f43f5e', light: '#fda4af', dark: '#be123c', glow: 'rgba(244, 63, 94, 0.7)' },
  { name: 'emerald', main: '#10b981', light: '#6ee7b7', dark: '#047857', glow: 'rgba(52, 211, 153, 0.7)' },
  { name: 'violet',  main: '#8b5cf6', light: '#c4b5fd', dark: '#5b21b6', glow: 'rgba(139, 92, 246, 0.7)' },
  { name: 'orange',  main: '#f97316', light: '#fdba74', dark: '#c2410c', glow: 'rgba(249, 115, 22, 0.7)' },
  { name: 'pink',    main: '#ec4899', light: '#f9a8d4', dark: '#9d174d', glow: 'rgba(236, 72, 153, 0.7)' },
];

// Sleek slate-sapphire base blocks for the ready bottom template
export const TEMPLATE_COLOR = {
  name: 'template',
  main: '#273a5e',
  light: '#476599',
  dark: '#16233b',
  glow: 'rgba(96, 165, 250, 0.35)',
};

// Golden lightning bomb special crystal (clears an entire row instantly!)
export const BOMB_COLOR = {
  name: 'bomb',
  main: '#eab308',
  light: '#fef9c3',
  dark: '#854d0e',
  glow: 'rgba(253, 224, 71, 0.95)',
};

// Polyomino shapes (max height 2 so they fit cleanly into our 2-row template bands)
export const SHAPES = [
  // Single-row shapes
  { id: 'I2', cells: [[0, 0], [1, 0]], weight: 1.5 },
  { id: 'I3', cells: [[0, 0], [1, 0], [2, 0]], weight: 1.8 },
  { id: 'I4', cells: [[0, 0], [1, 0], [2, 0], [3, 0]], weight: 0.9 },
  // 2-row shapes
  { id: 'V2', cells: [[0, 0], [0, 1]], weight: 1.0 },
  { id: 'O',  cells: [[0, 0], [1, 0], [0, 1], [1, 1]], weight: 1.6 },
  { id: 'L3a', cells: [[0, 0], [0, 1], [1, 1]], weight: 1.4 },
  { id: 'L3b', cells: [[1, 0], [0, 1], [1, 1]], weight: 1.4 },
  { id: 'L3c', cells: [[0, 0], [1, 0], [0, 1]], weight: 1.1 },
  { id: 'L3d', cells: [[0, 0], [1, 0], [1, 1]], weight: 1.1 },
  { id: 'T_up',   cells: [[1, 0], [0, 1], [1, 1], [2, 1]], weight: 1.4 },
  { id: 'T_down', cells: [[0, 0], [1, 0], [2, 0], [1, 1]], weight: 1.2 },
  { id: 'L4a', cells: [[0, 0], [0, 1], [1, 1], [2, 1]], weight: 1.2 },
  { id: 'L4b', cells: [[2, 0], [0, 1], [1, 1], [2, 1]], weight: 1.2 },
  { id: 'S',   cells: [[1, 0], [2, 0], [0, 1], [1, 1]], weight: 1.1 },
  { id: 'Z',   cells: [[0, 0], [1, 0], [1, 1], [2, 1]], weight: 1.1 },
];

export function normalizeCells(cells) {
  let minX = Infinity;
  let minY = Infinity;
  for (const [x, y] of cells) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
  }
  const shifted = cells.map(([x, y]) => [x - minX, y - minY]);
  shifted.sort((a, b) => (a[1] - b[1]) || (a[0] - b[0]));
  return shifted;
}

export function cellsKey(cells) {
  return normalizeCells(cells).map(([x, y]) => `${x},${y}`).join('|');
}

export function getShapeBounds(cells) {
  let maxX = 0;
  let maxY = 0;
  for (const [x, y] of cells) {
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { w: maxX + 1, h: maxY + 1 };
}

export function pickPalette(excludeName = null) {
  const pool = excludeName ? PALETTES.filter((p) => p.name !== excludeName) : PALETTES;
  return pool[Math.floor(Math.random() * pool.length)];
}

function makeTemplateCell() {
  return {
    kind: 'template',
    palette: TEMPLATE_COLOR,
    bornAt: performance.now(),
    dropOffset: 0,
  };
}

let nextSlotId = 1;

/**
 * Generates a 2-row carved template band (rows rTop and rTop+1) or 1-row band.
 * Returns { gridRows, slots } where each slot is a guaranteed matching puzzle cavity.
 */
export function buildTemplateRows(rowCount = 2, startRow = 0, existingLastColor = null) {
  const band = Array.from({ length: rowCount }, () =>
    Array.from({ length: COLS }, () => makeTemplateCell())
  );
  const occupiedHole = Array.from({ length: rowCount }, () =>
    Array(COLS).fill(false)
  );
  const slots = [];

  const targetHoles = rowCount === 2 ? (Math.random() < 0.55 ? 3 : 4) : 2;
  const candidateShapes = SHAPES.filter((s) => {
    const { h } = getShapeBounds(s.cells);
    return h <= rowCount;
  });

  let lastColor = existingLastColor;

  const tryPlaceHole = (shape, requireBottom = false) => {
    const { w, h } = getShapeBounds(shape.cells);
    const maxCol = COLS - w;
    const maxRow = rowCount - h;
    const attempts = 22;

    for (let i = 0; i < attempts; i++) {
      const col = Math.floor(Math.random() * (maxCol + 1));
      const row = requireBottom ? maxRow : Math.floor(Math.random() * (maxRow + 1));

      // Check overlap + leave crisp 0-1 col breathing room when possible
      let ok = true;
      for (const [dx, dy] of shape.cells) {
        const rr = row + dy;
        const cc = col + dx;
        if (occupiedHole[rr][cc]) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;

      // Avoid carving out so many cells in a row that <2 template blocks remain
      const rowRemCount = Array(rowCount).fill(0);
      for (let r = 0; r < rowCount; r++) {
        for (let c = 0; c < COLS; c++) {
          if (band[r][c] !== null) rowRemCount[r]++;
        }
      }
      for (const [, dy] of shape.cells) {
        rowRemCount[row + dy]--;
      }
      if (rowRemCount.some((cnt) => cnt < 1)) continue;

      // Carve hole!
      const palette = pickPalette(lastColor);
      lastColor = palette.name;
      const slotId = nextSlotId++;
      for (const [dx, dy] of shape.cells) {
        const rr = row + dy;
        const cc = col + dx;
        band[rr][cc] = null;
        occupiedHole[rr][cc] = true;
      }
      slots.push({
        slotId,
        shapeId: shape.id,
        cells: normalizeCells(shape.cells),
        col,
        row: startRow + row,
        palette,
      });
      return true;
    }
    return false;
  };

  // Weighted random pick
  const pickWeighted = (list) => {
    const total = list.reduce((acc, s) => acc + s.weight, 0);
    let r = Math.random() * total;
    for (const s of list) {
      r -= s.weight;
      if (r <= 0) return s;
    }
    return list[0];
  };

  for (let i = 0; i < targetHoles; i++) {
    const shape = pickWeighted(candidateShapes);
    tryPlaceHole(shape, i < 2);
  }

  // Fallback: guarantee at least one hole in every row of the band so rows are solvable & exciting
  for (let r = 0; r < rowCount; r++) {
    const hasEmpty = band[r].some((c) => c === null);
    if (!hasEmpty) {
      const bar = SHAPES[0]; // I2
      const col = Math.floor(Math.random() * (COLS - 1));
      const palette = pickPalette(lastColor);
      lastColor = palette.name;
      const slotId = nextSlotId++;
      for (const [dx, dy] of bar.cells) {
        band[r + dy][col + dx] = null;
        occupiedHole[r + dy][col + dx] = true;
      }
      slots.push({
        slotId,
        shapeId: bar.id,
        cells: normalizeCells(bar.cells),
        col,
        row: startRow + r,
        palette,
      });
    }
  }

  return { band, slots, lastColor };
}

/**
 * Checks if a shape can be legally placed with origin (col, row) on the grid.
 */
export function canPlace(grid, cells, col, row) {
  for (const [dx, dy] of cells) {
    const c = col + dx;
    const r = row + dy;
    if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return false;
    if (grid[r][c] !== null) return false;
  }
  return true;
}

/**
 * Finds valid multi-cell (>= 2 cells) placements on the clean open board.
 * Prioritizes pieces that help fill the most-occupied rows so rows complete smoothly!
 */
export function findFitCandidates(grid) {
  const candidates = [];

  // Count filled cells per row to prefer helping nearly-complete rows
  const rowFill = grid.map((row) => row.filter((c) => c !== null).length);

  // Pick a healthy shuffled subset of multi-cell shapes (NEVER 1x1!)
  const pool = [...SHAPES].sort(() => Math.random() - 0.5);

  for (const shape of pool) {
    if (shape.cells.length < 2) continue;
    let bestRowScore = -1;
    let bestSpot = null;

    for (let r = ROWS - 1; r >= 0; r--) {
      for (let c = 0; c < COLS; c++) {
        if (!canPlace(grid, shape.cells, c, r)) continue;

        // Calculate how close this placement brings its rows to completion
        let rowScore = 0;
        let wouldCompleteRow = false;
        const touchedRows = new Set(shape.cells.map(([, dy]) => r + dy));
        for (const tr of touchedRows) {
          const addedInRow = shape.cells.filter(([, dy]) => r + dy === tr).length;
          const after = rowFill[tr] + addedInRow;
          rowScore += after * 2;
          if (after === COLS) wouldCompleteRow = true;
        }
        if (wouldCompleteRow) rowScore += 25;
        // Gentle preference for lower rows for clean stacking
        rowScore += r * 0.6;

        if (rowScore > bestRowScore) {
          bestRowScore = rowScore;
          bestSpot = { col: c, row: r, wouldCompleteRow };
        }
      }
    }

    if (bestSpot) {
      candidates.push({
        slotId: null,
        shapeId: shape.id,
        cells: normalizeCells(shape.cells),
        col: bestSpot.col,
        row: bestSpot.row,
        palette: pickPalette(),
        priority: bestRowScore + shape.weight * 2 + Math.random() * 4,
        wouldCompleteRow: bestSpot.wouldCompleteRow,
      });
    }
  }

  candidates.sort((a, b) => b.priority - a.priority);
  return candidates;
}

/**
 * Returns indices of rows that would become completely full if `cells` were placed at (col, row).
 */
export function getCompletedRowsPreview(grid, cells, col, row) {
  const touched = new Set(cells.map(([, dy]) => row + dy));
  const full = [];
  for (const r of touched) {
    if (r < 0 || r >= ROWS) continue;
    let filled = 0;
    for (let c = 0; c < COLS; c++) {
      const covered = cells.some(([dx, dy]) => col + dx === c && row + dy === r);
      if (grid[r][c] !== null || covered) filled++;
    }
    if (filled === COLS) full.push(r);
  }
  return full;
}

/**
 * Finds the best magnetic snap placement for a grabbed piece near board coords (colFloat, rowFloat).
 */
export function findBestSnap(grid, piece, colFloat, rowFloat, snapRadiusCells = 1.15) {
  let best = null;
  let bestScore = Infinity;

  const minC = Math.max(0, Math.floor(colFloat - 2));
  const maxC = Math.min(COLS - 1, Math.ceil(colFloat + 2));
  const minR = Math.max(0, Math.floor(rowFloat - 2));
  const maxR = Math.min(ROWS - 1, Math.ceil(rowFloat + 2));

  for (let r = minR; r <= maxR; r++) {
    for (let c = minC; c <= maxC; c++) {
      if (!canPlace(grid, piece.cells, c, r)) continue;
      const dist = Math.hypot(c - colFloat, r - rowFloat);
      if (dist > snapRadiusCells) continue;

      // Exact matching target slot gets a gentle magnetic priority boost!
      const isTargetSlot =
        piece.targetSlotId !== null &&
        piece.targetCol === c &&
        piece.targetRow === r;

      const score = dist - (isTargetSlot ? 0.45 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = { col: c, row: r, dist, isTargetSlot };
      }
    }
  }

  return best;
}
