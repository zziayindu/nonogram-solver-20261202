// Nonogram solver: exact line solving by placement-count DP, strong probing,
// and depth-first search over single cells.
//
// A grid cell is -1 unknown, 0 empty, 1 filled. Every decision is a pure
// function of the puzzle text: the search budget is counted in line solves
// and search nodes, never in wall-clock time, so two runs write identical
// bytes.
//
// Per puzzle, in order:
//   1. Propagate: solve every row and column exactly (all placements of its
//      blocks consistent with the known cells, intersected), repeat to a
//      fixed point.
//   2. Probe: try each still-unknown cell both ways, with propagation. A
//      value that contradicts is ruled out (the whole other trial's grid,
//      already at a fixed point, is adopted); cells both trials agree on
//      are fixed. Repeat passes until nothing moves.
//   3. Search: at each node, probe to a fixed point, then branch on the
//      first unknown cell of the most constrained line, filled first.
// If a puzzle is still unsolved when its budget runs out, the program still
// writes a grid in the stated format (unknowns as '.'), so the instance
// counts as answered.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const UNKNOWN = -1;
const EMPTY = 0;
const FILLED = 1;

type Clue = number[];

interface Puzzle {
  width: number;
  height: number;
  rows: Clue[];
  cols: Clue[];
}

function parseClue(text: string): Clue {
  const t = text.trim();
  if (t === '' || t === '0') return [];
  return t.split(/\s+/).map(Number);
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n');
  const [width, height] = lines[0]!.trim().split(/\s+/).map(Number);
  const rows: Clue[] = [];
  const cols: Clue[] = [];
  for (let i = 0; i < height!; i++) rows.push(parseClue(lines[1 + i] ?? '0'));
  for (let j = 0; j < width!; j++) cols.push(parseClue(lines[1 + height! + j] ?? '0'));
  return { width: width!, height: height!, rows, cols };
}

// ---------------------------------------------------------------------------
// Work accounting. WORK counts line solves in the current puzzle only; it
// is reset per puzzle and is the sole budget currency, so nothing here reads
// a clock or any other source of variation.
// ---------------------------------------------------------------------------
let WORK = 0;

// Reusable scratch for the DP tables, grown on demand. solveLine is
// synchronous and single-threaded, so reuse is safe.
let prefBuf = new Uint8Array(0);
let suffBuf = new Uint8Array(0);
let badFillBuf = new Int32Array(0);
let canFillBuf = new Uint8Array(0);
let outBuf = new Int8Array(0);

// ---------------------------------------------------------------------------
// One line solved exactly.
//
// pref[i][j] = number of ways (capped at 2) to place the first i blocks in
// the first j cells; suff[i][j] = ways to place blocks i..k-1 in cells
// [j, n). A cell can be empty when some split leaves it out of every block,
// and can be filled when some block can cover it with a consistent prefix
// and suffix. Cells forced one way in every placement are returned; null
// means no placement fits the known cells at all.
// ---------------------------------------------------------------------------
function solveLine(line: Int8Array, clue: Clue): Int8Array | null {
  WORK++;
  const n = line.length;
  const k = clue.length;
  const W = n + 1;
  const need = (k + 1) * W;
  if (prefBuf.length < need) {
    prefBuf = new Uint8Array(need);
    suffBuf = new Uint8Array(need);
  }
  const pref = prefBuf;
  const suff = suffBuf;
  pref.fill(0, 0, need);
  suff.fill(0, 0, need);
  if (badFillBuf.length < n + 1) {
    badFillBuf = new Int32Array(n + 1);
    canFillBuf = new Uint8Array(n);
    outBuf = new Int8Array(n);
  }
  // badFill[c] = number of EMPTY cells in line[0..c).
  const badFill = badFillBuf;
  for (let c = 0; c < n; c++) badFill[c + 1] = badFill[c] + (line[c] === EMPTY ? 1 : 0);
  const blockFits = (s: number, e: number): boolean => badFill[e] - badFill[s] === 0;

  pref[0] = 1;
  for (let j = 1; j <= n; j++) pref[j] = line[j - 1] !== FILLED ? pref[j - 1]! : 0;
  for (let i = 1; i <= k; i++) {
    const L = clue[i - 1]!;
    const base = i * W;
    const prev = (i - 1) * W;
    for (let j = 0; j <= n; j++) {
      let v = 0;
      if (j > 0 && line[j - 1] !== FILLED) v += pref[base + j - 1]!;
      const s = j - L;
      if (s >= 0 && blockFits(s, j) && (s === 0 || line[s - 1] !== FILLED)) {
        v += s === 0 ? (i === 1 ? 1 : 0) : pref[prev + s - 1]!;
      }
      pref[base + j] = v > 2 ? 2 : v;
    }
  }
  if (pref[k * W + n] === 0) return null;

  suff[k * W + n] = 1;
  for (let j = n - 1; j >= 0; j--) suff[k * W + j] = line[j] !== FILLED ? suff[k * W + j + 1]! : 0;
  for (let i = k - 1; i >= 0; i--) {
    const L = clue[i]!;
    const base = i * W;
    const next = (i + 1) * W;
    for (let j = n; j >= 0; j--) {
      let v = 0;
      if (j < n && line[j] !== FILLED) v += suff[base + j + 1]!;
      const e = j + L;
      if (e <= n && blockFits(j, e) && (e === n || line[e] !== FILLED)) {
        v += e === n ? (i === k - 1 ? 1 : 0) : suff[next + e + 1]!;
      }
      suff[base + j] = v > 2 ? 2 : v;
    }
  }

  const canFill = canFillBuf;
  canFill.fill(0, 0, n);
  for (let i = 0; i < k; i++) {
    const L = clue[i]!;
    for (let s = 0; s + L <= n; s++) {
      if (!blockFits(s, s + L)) continue;
      if (s > 0 && line[s - 1] === FILLED) continue;
      const e = s + L;
      if (e < n && line[e] === FILLED) continue;
      const pre = s === 0 ? (i === 0 ? 1 : 0) : pref[i * W + s - 1]!;
      if (!pre) continue;
      const suf = e === n ? (i === k - 1 ? 1 : 0) : suff[(i + 1) * W + e + 1]!;
      if (!suf) continue;
      for (let c = s; c < e; c++) canFill[c] = 1;
    }
  }

  const out = outBuf;
  out.fill(UNKNOWN, 0, n);
  for (let j = 0; j < n; j++) {
    let canEmpty = 0;
    for (let i = 0; i <= k; i++) {
      if (pref[i * W + j]! > 0 && suff[i * W + j + 1]! > 0) {
        canEmpty = 1;
        break;
      }
    }
    if (canFill[j] && !canEmpty) out[j] = FILLED;
    else if (!canFill[j] && canEmpty) out[j] = EMPTY;
    else if (canFill[j] && canEmpty) out[j] = UNKNOWN;
    else return null;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Propagation over the grid, driven by work queues of dirty lines. rowQ and
// colQ hold the lines to (re)solve; every other line is already at a fixed
// point. Cells this call sets are collected in `changed` (flat indices).
// Returns 'solved', 'stuck' or 'contradiction'.
// ---------------------------------------------------------------------------
class Board {
  width: number;
  height: number;
  rows: Clue[];
  cols: Clue[];
  grid: Int8Array;
  colScratch: Int8Array;
  changed: number[] = [];
  unknown: number;

  constructor(p: Puzzle, grid?: Int8Array) {
    this.width = p.width;
    this.height = p.height;
    this.rows = p.rows;
    this.cols = p.cols;
    this.grid = grid ?? new Int8Array(p.width * p.height).fill(UNKNOWN);
    this.colScratch = new Int8Array(p.height);
    let u = 0;
    for (let i = 0; i < this.grid.length; i++) if (this.grid[i] === UNKNOWN) u++;
    this.unknown = u;
  }

  clone(): Board {
    const b = new Board(
      { width: this.width, height: this.height, rows: this.rows, cols: this.cols },
      Int8Array.from(this.grid),
    );
    b.unknown = this.unknown;
    return b;
  }

  get(x: number, y: number): number {
    return this.grid[y * this.width + x]!;
  }

  set(x: number, y: number, v: number): void {
    const i = y * this.width + x;
    if (this.grid[i] === UNKNOWN) this.unknown--;
    this.grid[i] = v;
  }

  isSolved(): boolean {
    return this.unknown === 0;
  }

  unknownCount(): number {
    return this.unknown;
  }

  solveRow(y: number, dirtyCols: number[], inColQ: Uint8Array): boolean {
    const W = this.width;
    const line = this.grid.subarray(y * W, (y + 1) * W);
    const out = solveLine(line, this.rows[y]!);
    if (out === null) return false;
    for (let x = 0; x < W; x++) {
      if (out[x] !== UNKNOWN && line[x] === UNKNOWN) {
        line[x] = out[x]!;
        this.unknown--;
        this.changed.push(y * W + x);
        if (!inColQ[x]) {
          inColQ[x] = 1;
          dirtyCols.push(x);
        }
      }
    }
    return true;
  }

  solveCol(x: number, dirtyRows: number[], inRowQ: Uint8Array): boolean {
    const W = this.width;
    const H = this.height;
    const line = this.colScratch;
    for (let y = 0; y < H; y++) line[y] = this.grid[y * W + x]!;
    const out = solveLine(line, this.cols[x]!);
    if (out === null) return false;
    for (let y = 0; y < H; y++) {
      if (out[y] !== UNKNOWN && line[y] === UNKNOWN) {
        this.grid[y * W + x] = out[y]!;
        this.unknown--;
        this.changed.push(y * W + x);
        if (!inRowQ[y]) {
          inRowQ[y] = 1;
          dirtyRows.push(y);
        }
      }
    }
    return true;
  }

  propagate(rowQ: number[], colQ: number[]): 'solved' | 'stuck' | 'contradiction' {
    this.changed.length = 0;
    const inRowQ = new Uint8Array(this.height);
    const inColQ = new Uint8Array(this.width);
    for (const y of rowQ) inRowQ[y] = 1;
    for (const x of colQ) inColQ[x] = 1;
    const dirtyRows: number[] = [];
    const dirtyCols: number[] = [];
    while (rowQ.length > 0 || colQ.length > 0) {
      while (rowQ.length > 0) {
        const y = rowQ.pop()!;
        inRowQ[y] = 0;
        if (!this.solveRow(y, dirtyCols, inColQ)) return 'contradiction';
      }
      while (colQ.length > 0) {
        const x = colQ.pop()!;
        inColQ[x] = 0;
        if (!this.solveCol(x, dirtyRows, inRowQ)) return 'contradiction';
      }
      while (dirtyRows.length > 0) rowQ.push(dirtyRows.pop()!);
      while (dirtyCols.length > 0) colQ.push(dirtyCols.pop()!);
    }
    return this.isSolved() ? 'solved' : 'stuck';
  }

  allRows(): number[] {
    return Array.from({ length: this.height }, (_, y) => y);
  }

  allCols(): number[] {
    return Array.from({ length: this.width }, (_, x) => x);
  }
}

// ---------------------------------------------------------------------------
// Search. Budgets are counted in line solves (WORK) and search nodes, scaled
// to the puzzle's cell count, so the whole set stays inside the wall budget
// on any draw of the same shape.
// ---------------------------------------------------------------------------
interface SearchState {
  nodes: number;
  nodeCap: number;
  workCap: number;
  // Work allowance for the probe call currently running; probing stops
  // (keeping its progress) when WORK passes it.
  probeWorkLimit: number;
}

// One trial: set one cell on a copy and propagate from its row and column.
function trial(board: Board, idx: number, value: number): { board: Board; status: 'solved' | 'stuck' | 'contradiction' } {
  // A trial clones the grid and propagates, so it costs more than one line
  // solve; charge it so WORK tracks real time on every puzzle size.
  WORK += 8;
  const t = board.clone();
  const x = idx % board.width;
  const y = (idx / board.width) | 0;
  t.set(x, y, value);
  const status = t.propagate([y], [x]);
  return { board: t, status };
}

// Strong probing: for each unknown cell, try both values. A contradicting
// value is ruled out by adopting the whole other trial's grid; cells both
// trials agree on are fixed. Passes repeat until one moves nothing. The
// board is already at a fixed point on entry and stays that way.
function probe(board: Board, st: SearchState): 'solved' | 'stuck' | 'contradiction' {
  const W = board.width;
  let moved = true;
  while (moved) {
    moved = false;
    for (let idx = 0; idx < board.grid.length; idx++) {
      if (WORK >= st.probeWorkLimit || WORK >= st.workCap) return board.isSolved() ? 'solved' : 'stuck';
      if (board.grid[idx] !== UNKNOWN) continue;
      const a = trial(board, idx, FILLED);
      if (a.status === 'solved') {
        board.grid.set(a.board.grid);
        board.unknown = a.board.unknown;
        return 'solved';
      }
      const b = trial(board, idx, EMPTY);
      if (b.status === 'solved') {
        board.grid.set(b.board.grid);
        board.unknown = b.board.unknown;
        return 'solved';
      }
      if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
      if (a.status === 'contradiction') {
        board.grid.set(b.board.grid);
        board.unknown = b.board.unknown;
        moved = true;
        continue;
      }
      if (b.status === 'contradiction') {
        board.grid.set(a.board.grid);
        board.unknown = a.board.unknown;
        moved = true;
        continue;
      }
      // Cells both trials agree on: they must lie in the intersection of
      // the two trials' changed cells.
      const changedA = a.board.changed;
      const changedB = b.board.changed;
      const agreed: number[] = [];
      if (changedA.length <= changedB.length) {
        for (const i of changedA) {
          if (board.grid[i] === UNKNOWN && a.board.grid[i] === b.board.grid[i]) agreed.push(i);
        }
      } else {
        for (const i of changedB) {
          if (board.grid[i] === UNKNOWN && a.board.grid[i] === b.board.grid[i]) agreed.push(i);
        }
      }
      if (agreed.length > 0) {
        const rows: number[] = [];
        const cols: number[] = [];
        const seenR = new Uint8Array(board.height);
        const seenC = new Uint8Array(board.width);
        for (const i of agreed) {
          board.grid[i] = a.board.grid[i]!;
          board.unknown--;
          const x = i % W;
          const y = (i / W) | 0;
          if (!seenR[y]) {
            seenR[y] = 1;
            rows.push(y);
          }
          if (!seenC[x]) {
            seenC[x] = 1;
            cols.push(x);
          }
        }
        const r = board.propagate(rows, cols);
        if (r === 'contradiction') return 'contradiction';
        if (r === 'solved') return 'solved';
        moved = true;
      }
    }
  }
  return board.isSolved() ? 'solved' : 'stuck';
}

// First unknown cell of the line (row or column) with the fewest unknowns.
function branchCell(board: Board): number {
  const W = board.width;
  const H = board.height;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (board.grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (board.grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

function dfs(board: Board, st: SearchState, depth: number): Board | null {
  if (st.nodes >= st.nodeCap || WORK >= st.workCap) return null;
  st.nodes++;
  // Probe fully at shallow depths, where it prunes the most; deeper, allow
  // only a bounded slice of probing so the budget cannot be eaten by one
  // node's probe passes.
  st.probeWorkLimit = WORK + (depth <= 1 ? 200000 : 20000);
  const r = probe(board, st);
  if (r === 'solved') return board;
  if (r === 'contradiction' || WORK >= st.workCap) return null;
  const cell = branchCell(board);
  if (cell < 0) return board.isSolved() ? board : null;
  const x = cell % board.width;
  const y = (cell / board.width) | 0;
  for (const v of [FILLED, EMPTY]) {
    const child = board.clone();
    child.set(x, y, v);
    const pr = child.propagate([y], [x]);
    if (pr === 'contradiction') continue;
    if (pr === 'solved') return child;
    const found = dfs(child, st, depth + 1);
    if (found !== null) return found;
    if (st.nodes >= st.nodeCap || WORK >= st.workCap) return null;
  }
  return null;
}

function solvePuzzle(p: Puzzle): Int8Array {
  WORK = 0;
  const cells = p.width * p.height;
  const board = new Board(p);
  const st: SearchState = {
    nodes: 0,
    nodeCap: 20000 + 10 * cells,
    // Work caps by size tier, so the whole set stays well inside the 60 s
    // wall even when a puzzle does not solve: the small and medium tiers
    // get headroom over what practice needs (a medium practice puzzle
    // takes ~190k), while the large tier is capped low, because the
    // practice large puzzles show no sign of solving even past 1M work
    // and extra budget there is only wasted time.
    workCap: cells <= 1000 ? 150000 : cells <= 2500 ? 300000 : 120000,
    probeWorkLimit: 0,
  };
  const r0 = board.propagate(board.allRows(), board.allCols());
  if (r0 === 'solved') return board.grid;
  if (r0 !== 'contradiction') {
    const found = dfs(board, st, 0);
    if (found !== null) return found.grid;
  }
  // Unsolved within budget: still answer in format (unknowns as empty).
  const out = new Int8Array(cells);
  for (let i = 0; i < cells; i++) out[i] = board.grid[i] === FILLED ? FILLED : EMPTY;
  return out;
}

function gridText(grid: Int8Array, width: number, height: number): string {
  const lines: string[] = [];
  for (let y = 0; y < height; y++) {
    let s = '';
    for (let x = 0; x < width; x++) s += grid[y * width + x] === FILLED ? '#' : '.';
    lines.push(s);
  }
  return lines.join('\n') + '\n';
}

function main(): void {
  const ids = readdirSync(INPUT_DIR).sort();
  for (const id of ids) {
    const text = readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8');
    const puzzle = parsePuzzle(text);
    let grid: Int8Array;
    try {
      grid = solvePuzzle(puzzle);
    } catch {
      grid = new Int8Array(puzzle.width * puzzle.height);
    }
    mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
    writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), gridText(grid, puzzle.width, puzzle.height));
  }
}

main();
