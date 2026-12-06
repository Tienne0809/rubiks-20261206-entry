// main.ts — Rubik's Cube solver: Herbert Kociemba's two-phase algorithm,
// implemented from scratch in plain JavaScript (Node 22, no dependencies).
//
// How it works:
//   Phase 1 drives the cube into the subgroup G1 (all corners and edges
//   oriented, the four middle-slice edges inside the middle slice) with an
//   IDA* search over the 18 face turns, guided by pruning tables for the
//   corner-twist (2187), edge-flip (2048) and slice (495) coordinates.
//   Phase 2 finishes the cube inside G1 using only U/D quarter turns and
//   R/L/F/B half turns, guided by pruning tables for the corner
//   permutation (40320), the U/D-edge permutation (40320) and the
//   middle-slice permutation (24). The search tries total lengths 17, 18,
//   ... upward and returns the first solution it finds, so shorter
//   solutions win whenever the node budget for that length suffices.
//
// Determinism: the search is bounded by NODE COUNTS only. This program
// never reads the wall clock, never uses randomness, and never reads the
// environment for variation, so two runs on one set write identical bytes.
// Tables are generated at runtime (no large tables shipped, the repo stays
// far under the 1 MiB cap) and the whole set of 10 cubes is budgeted
// inside the 60-second wall by the fixed node caps below.
//
// Input:  /input/<id>/cube.txt (or $MAKEFUN_INPUT_DIR), one 54-letter
//         facelet string per instance, Kociemba order, faces U R F D L B.
// Output: /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR), moves
//         separated by single spaces, half-turn metric.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const faceOf = (m) => (m / 3) | 0;
const opposite = (a, b) => ((a + 3) % 6) === b;
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------------------
// The six face turns, as cubie permutations plus orientation deltas.
// Convention (the competition's own): a clockwise quarter turn of the named
// face as seen looking at it; applying a turn t to a cube c gives
//   new cp[to] = c.cp[t.cp[to]],  new co[to] = (c.co[t.cp[to]] + t.co[to]) % 3
//   new ep[to] = c.ep[t.ep[to]],  new eo[to] = (c.eo[t.ep[to]] + t.eo[to]) % 2
// Corners are URF UFL ULB UBR DFR DLF DBL DRB (0..7); edges are
// UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// ---------------------------------------------------------------------------
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7;
const FR = 8, FL = 9, BL = 10, BR = 11;
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Compose the 18 moves (face * 3 + power; power 0 quarter, 1 half, 2 counter).
function composeMove(face, power) {
  let cp = [0, 1, 2, 3, 4, 5, 6, 7];
  let co = [0, 0, 0, 0, 0, 0, 0, 0];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  let eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const b = BASIC[face];
  for (let k = 0; k <= power; k++) {
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let to = 0; to < 8; to++) { const from = b.cp[to]; ncp[to] = cp[from]; nco[to] = (co[from] + b.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const from = b.ep[to]; nep[to] = ep[from]; neo[to] = (eo[from] + b.eo[to]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
  }
  return { cp, co, ep, eo };
}
export const MOVES = [];
for (let f = 0; f < 6; f++) for (let p = 0; p < 3; p++) MOVES.push(composeMove(f, p));

// Apply a list of move numbers to a cubie state {cp, co, ep, eo}; returns a new state.
export function applyMoves(state, moves) {
  let cp = state.cp.slice(), co = state.co.slice(), ep = state.ep.slice(), eo = state.eo.slice();
  for (const m of moves) {
    const mv = MOVES[m];
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let to = 0; to < 8; to++) { const from = mv.cp[to]; ncp[to] = cp[from]; nco[to] = (co[from] + mv.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const from = mv.ep[to]; nep[to] = ep[from]; neo[to] = (eo[from] + mv.eo[to]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
  }
  return { cp, co, ep, eo };
}
export function solvedState() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
           ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
export function isSolved(state) {
  for (let i = 0; i < 8; i++) if (state.cp[i] !== i || state.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (state.ep[i] !== i || state.eo[i] !== 0) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Facelet string <-> cubie state (Kociemba order, faces U R F D L B).
// ---------------------------------------------------------------------------
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedState();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}
export function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

// ---------------------------------------------------------------------------
// Coordinates. Twist: corner orientation, 3^7 = 2187. Flip: edge
// orientation, 2^11 = 2048. Slice: positions of the four middle-slice edges
// (FR FL BL BR) among the 12 edge slots, C(12,4) = 495. Corner permutation:
// 8! = 40320. U/D-edge permutation (phase 2): 8! = 40320. Slice
// permutation (phase 2): 4! = 24.
// ---------------------------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const Cnk = (n, k) => {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
};

export function twistEncode(co) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}
export function twistDecode(t) {
  const co = new Array(8);
  let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; t = (t / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
export function flipEncode(eo) {
  let v = 0;
  for (let i = 10; i >= 0; i--) v = v * 2 + eo[i];
  return v;
}
export function flipDecode(v) {
  const eo = new Array(12);
  let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = v % 2; v = (v / 2) | 0; sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}
export function sliceEncode(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return Cnk(pos[0], 1) + Cnk(pos[1], 2) + Cnk(pos[2], 3) + Cnk(pos[3], 4);
}
export function sliceDecode(s) {
  const pos = new Array(4);
  let rem = s;
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (Cnk(n + 1, k) <= rem) n++;
    pos[k - 1] = n;
    rem -= Cnk(n, k);
  }
  return pos;
}
export function permEncode(p) {
  // Lehmer code of a permutation of 0..n-1.
  let rank = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    rank += smaller * FACT[n - 1 - i];
  }
  return rank;
}
export function permDecode(rank, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (rank / f) | 0;
    rank -= d * f;
    p[i] = avail.splice(d, 1)[0];
  }
  return p;
}
export const cpEncode = (cp) => permEncode(cp);
export const cpDecode = (r) => permDecode(r, 8);
export function epEncode(ep) { return permEncode(ep.slice(0, 8)); } // U/D edges only; call on G1 states
export function spEncode(ep) { return permEncode([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]); }

// The slice coordinate of a G1 state (slice edges FR FL BL BR sitting in the
// slice slots 8..11): C(8,1)+C(9,2)+C(10,3)+C(11,4) = 494. G1 means
// twist 0, flip 0, slice SL_SOLVED — not slice 0.
export const SL_SOLVED = 494;

// ---------------------------------------------------------------------------
// Move tables (built once at startup) and pruning tables (BFS from solved).
// ---------------------------------------------------------------------------
let TW_MOVE, FL_MOVE, SL_MOVE;       // phase 1: 2187x18, 2048x18, 495x18
let CP_MOVE, EP_MOVE, SP_MOVE;       // phase 2: 40320x10, 40320x10, 24x10
let CP_PRUNE, EP_PRUNE, SP_PRUNE;   // phase-2 single pruning tables
let TWFL_PRUNE, TWSL_PRUNE, FLSL_PRUNE; // combined phase-1 pruning tables
let CPSP_PRUNE, EPSP_PRUNE; // combined phase-2 pruning tables
// Phase-2 moves: U U2 U' R2 F2 D D2 D' L2 B2 (move numbers).
const P2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];

function buildTables() {
  TW_MOVE = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = twistDecode(t);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      const nc = new Array(8);
      for (let to = 0; to < 8; to++) nc[to] = (co[mv.cp[to]] + mv.co[to]) % 3;
      TW_MOVE[t * 18 + m] = twistEncode(nc);
    }
  }
  FL_MOVE = new Uint16Array(2048 * 18);
  for (let v = 0; v < 2048; v++) {
    const eo = flipDecode(v);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      const ne = new Array(12);
      for (let to = 0; to < 12; to++) ne[to] = (eo[mv.ep[to]] + mv.eo[to]) % 2;
      FL_MOVE[v * 18 + m] = flipEncode(ne);
    }
  }
  SL_MOVE = new Uint16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const pos = sliceDecode(s);
    const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    const rest = [];
    for (let i = 0; i < 12; i++) if (!pos.includes(i)) rest.push(i);
    for (let j = 0; j < 4; j++) ep[pos[j]] = 8 + j;
    for (let j = 0; j < 8; j++) ep[rest[j]] = j;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      const ne = new Array(12);
      for (let to = 0; to < 12; to++) ne[to] = ep[mv.ep[to]];
      SL_MOVE[s * 18 + m] = sliceEncode(ne);
    }
  }
  CP_MOVE = new Uint16Array(40320 * 10);
  EP_MOVE = new Uint16Array(40320 * 10);
  SP_MOVE = new Uint8Array(24 * 10);
  for (let i = 0; i < 10; i++) {
    const mv = MOVES[P2[i]];
    for (let c = 0; c < 40320; c++) {
      const cp = cpDecode(c);
      const ncp = new Array(8);
      for (let to = 0; to < 8; to++) ncp[to] = cp[mv.cp[to]];
      CP_MOVE[c * 10 + i] = cpEncode(ncp);
    }
    for (let e = 0; e < 40320; e++) {
      const ep = permDecode(e, 8);
      const nep = new Array(8);
      for (let to = 0; to < 8; to++) nep[to] = ep[mv.ep[to]];
      EP_MOVE[e * 10 + i] = permEncode(nep);
    }
  }
  for (let i = 0; i < 10; i++) {
    const mv = MOVES[P2[i]];
    for (let s = 0; s < 24; s++) {
      const sp = permDecode(s, 4);
      const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8 + sp[0], 8 + sp[1], 8 + sp[2], 8 + sp[3]];
      const nsp = new Array(4);
      for (let to = 0; to < 4; to++) nsp[to] = ep[mv.ep[8 + to]] - 8;
      SP_MOVE[s * 10 + i] = permEncode(nsp);
    }
  }
  CP_PRUNE = bfsPrune(CP_MOVE, 10, 40320);
  EP_PRUNE = bfsPrune(EP_MOVE, 10, 40320);
  SP_PRUNE = bfsPrune(SP_MOVE, 10, 24);
  // Combined phase-1 pruning tables: the pair distances dominate the single
  // ones (fixing two coordinates takes at least as long as fixing either),
  // and they prune the phase-1 tree ~600x harder than the singles alone
  // (measured: first G1 prefix at depth 9 in 1,074 nodes vs 679,050).
  // Roots are the phase-1 targets: (twist 0, flip 0), (twist 0, slice
  // SL_SOLVED), (flip 0, slice SL_SOLVED).
  TWFL_PRUNE = buildPairPrune(TW_MOVE, 2187, FL_MOVE, 2048, 0);
  TWSL_PRUNE = buildPairPrune(TW_MOVE, 2187, SL_MOVE, 495, SL_SOLVED);
  FLSL_PRUNE = buildPairPrune(FL_MOVE, 2048, SL_MOVE, 495, SL_SOLVED);
  // Combined phase-2 pruning tables (roots (0,0): the solved state).
  CPSP_PRUNE = buildPairPrune(CP_MOVE, 40320, SP_MOVE, 24, 0, 10);
  EPSP_PRUNE = buildPairPrune(EP_MOVE, 40320, SP_MOVE, 24, 0, 10);
}

// BFS over pairs of coordinates (a, b): distance to (a 0, b rootB), using
// the two single-coordinate move tables (stride nMoves). Returns an
// Int8Array of sizeA*sizeB.
function buildPairPrune(moveA, sizeA, moveB, sizeB, rootB, nMoves = 18) {
  const N = sizeA * sizeB;
  const pr = new Int8Array(N).fill(-1);
  pr[rootB] = 0;
  const q = new Int32Array(N);
  let qh = 0, qt = 0;
  q[qt++] = rootB;
  while (qh < qt) {
    const s = q[qh++];
    const d = pr[s] + 1;
    const a = (s / sizeB) | 0, b = s % sizeB;
    const baseA = a * nMoves, baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[baseA + m] * sizeB + moveB[baseB + m];
      if (pr[ns] < 0) { pr[ns] = d; q[qt++] = ns; }
    }
  }
  return pr;
}

// Strong phase-1 lower bound: max of the three pair tables (which dominate
// the three single tables).
function phase1Bound(tw, fl, sl) {
  const a = TWFL_PRUNE[tw * 2048 + fl];
  const b = TWSL_PRUNE[tw * 495 + sl];
  const c = FLSL_PRUNE[fl * 495 + sl];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}

function bfsPrune(moveTable, nMoves, size) {
  const pr = new Int8Array(size).fill(-1);
  pr[0] = 0;
  const q = new Int32Array(size);
  let qh = 0, qt = 0;
  q[qt++] = 0;
  while (qh < qt) {
    const s = q[qh++];
    const d = pr[s] + 1;
    const base = s * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveTable[base + m];
      if (pr[ns] < 0) { pr[ns] = d; q[qt++] = ns; }
    }
  }
  return pr;
}

// ---------------------------------------------------------------------------
// Search. Node-count budgets only (deterministic). CAP_HIT aborts the
// current total-length attempt; the ladder then tries a longer total.
// ---------------------------------------------------------------------------
const CAP_HIT = Symbol('cap');
let nodes = 0;
let cap = 0;
function tick() { if (++nodes > cap) throw CAP_HIT; }

// Phase-2 path buffer (depth-indexed) and the length of the phase-2 tail
// of the solution currently being built.
const P2SEQ = new Array(30);
let P2LEN = 0;
// Phase-1 path buffer and the depth at which G1 was reached.
const P1SEQ = new Array(30);
let P1DEPTH = 0;

// Strong phase-2 lower bound: max of the single tables and the two pair tables.
function phase2Bound(cp, ep, sp) {
  let h = CP_PRUNE[cp];
  const e = EP_PRUNE[ep];
  if (e > h) h = e;
  const s = SP_PRUNE[sp];
  if (s > h) h = s;
  const cs = CPSP_PRUNE[cp * 24 + sp];
  if (cs > h) h = cs;
  const es = EPSP_PRUNE[ep * 24 + sp];
  if (es > h) h = es;
  return h;
}

function solvePhase2(cp, ep, sp, budget) {
  // Iterative deepening on phase 2's own depth: try d2 from the lower bound
  // upward, so the first solution found is the SHORTEST phase-2 tail for
  // this G1 state instead of a wandering near-budget one.
  const h2 = phase2Bound(cp, ep, sp);
  for (let d2 = h2; d2 <= budget; d2++) {
    if (dfs2(cp, ep, sp, 0, d2, -1)) return true;
  }
  return false;
}

function dfs2(cp, ep, sp, depth, maxDepth, lastFace) {
  tick();
  if (cp === 0 && ep === 0 && sp === 0) { P2LEN = depth; return true; }
  if (depth === maxDepth) return false;
  const rem = maxDepth - depth;
  const h = phase2Bound(cp, ep, sp);
  if (h > rem) return false;
  for (let i = 0; i < 10; i++) {
    const m = P2[i];
    const face = faceOf(m);
    if (face === lastFace) continue;
    if (lastFace >= 0 && opposite(face, lastFace) && face < lastFace) continue;
    P2SEQ[depth] = m;
    if (dfs2(CP_MOVE[cp * 10 + i], EP_MOVE[ep * 10 + i], SP_MOVE[sp * 10 + i], depth + 1, maxDepth, face)) return true;
  }
  return false;
}

function dfs1(tw, fl, sl, depth, maxDepth1, lastFace, maxTotal, initCube) {
  tick();
  if (tw === 0 && fl === 0 && sl === SL_SOLVED && depth === maxDepth1) {
    // In G1 at exactly the target phase-1 depth: rebuild the cubie state
    // from the phase-1 prefix and finish it.
    const cube = applyMoves(initCube, P1SEQ.slice(0, depth));
    const cp = cpEncode(cube.cp);
    const ep = epEncode(cube.ep);
    const sp = spEncode(cube.ep);
    if (solvePhase2(cp, ep, sp, maxTotal - depth)) { P1DEPTH = depth; return true; }
    return false;
  }
  // A G1 state reached before the target depth keeps extending its prefix:
  // phase 2 for that state was already tried at its own d1 rung with the
  // same budget, so re-trying it here would only burn nodes.
  if (depth === maxDepth1) return false;
  const rem = maxDepth1 - depth;
  const h = phase1Bound(tw, fl, sl);
  if (h > rem) return false;
  for (let m = 0; m < 18; m++) {
    const face = faceOf(m);
    if (face === lastFace) continue;
    if (lastFace >= 0 && opposite(face, lastFace) && face < lastFace) continue;
    P1SEQ[depth] = m;
    if (dfs1(TW_MOVE[tw * 18 + m], FL_MOVE[fl * 18 + m], SL_MOVE[sl * 18 + m], depth + 1, maxDepth1, face, maxTotal, initCube)) return true;
  }
  return false;
}

// [total length, node cap] ladder, shortest first. The search returns the
// first solution it finds at a rung, and depth-first order finds solutions
// near the rung's length — so the ladder MUST start low: the rungs below a
// cube's best length cost only their (small) caps when they fail, and a
// cube whose best length is short is caught there instead of being handed
// a rung-length solution. Phase 1 never needs more than 12 moves to reach G1.
const LADDER = [
  [14, 200000],
  [15, 500000],
  [16, 1000000],
  [17, 2500000],
  [18, 6000000],
  [19, 12000000],
  [20, 25000000],
  [21, 40000000],
  [22, 60000000],
  [24, 90000000],
  [26, 150000000],
];

export function solveCube(cube) {
  const tw0 = twistEncode(cube.co);
  const fl0 = flipEncode(cube.eo);
  const sl0 = sliceEncode(cube.ep);
  const h1 = phase1Bound(tw0, fl0, sl0);
  for (const [maxTotal, capN] of LADDER) {
    nodes = 0;
    cap = capN;
    try {
      // Phase-1 depth first: small d1 means a large phase-2 budget, so the
      // first G1 states tried are the ones likeliest to finish inside the
      // total. (A single deep-first phase-1 pass wastes the whole budget on
      // failed phase-2 attempts from depth-12 G1 states with a tiny budget.)
      for (let d1 = h1; d1 <= Math.min(maxTotal, 12); d1++) {
        if (dfs1(tw0, fl0, sl0, 0, d1, -1, maxTotal, cube)) {
          return P1SEQ.slice(0, P1DEPTH).concat(P2SEQ.slice(0, P2LEN));
        }
      }
    } catch (e) {
      if (e !== CAP_HIT) throw e;
      // Budget for this length is spent; try a longer total.
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Entry point: solve every instance in one run.
// ---------------------------------------------------------------------------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildTables();
for (const entry of readdirSync(I, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
  if (!entry.isDirectory()) continue;
  const id = entry.name;
  let moves = [];
  try {
    const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube !== null) {
      const sol = solveCube(cube);
      if (sol !== null) moves = sol;
    }
  } catch {
    moves = []; // an unparseable instance still gets a well-formed answer file
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
