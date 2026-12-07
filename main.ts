// main.ts — Rubik's Cube solver: two-phase search over six configurations.
//
// Design (Kociemba two-phase, strengthened the way the strong public
// solvers strengthen it):
//   * The phase-1 subgroup G1 (corners and edges oriented, the four slice
//     edges in the slice) is searched on all THREE axes of the cube, not
//     just the U/D axis: the input is turned by whole-cube rotations so a
//     different face pair plays the U/D role, and the solution is turned
//     back afterwards.
//   * The INVERSE cube is solved in every axis as well, and its solution
//     inverted. Six configurations in all; the shortest total wins.
//   * Phase 1 runs IDA* over the 18 face turns with pair pruning tables
//     (twist x flip, twist x slice, flip x slice). Phase 2 finishes inside
//     G1 with its own IDA* over the 10 subgroup turns, bounded by single
//     and pair pruning tables (corner perm, U/D-edge perm, slice perm).
//   * Totals are tried shortest first; once any configuration produces a
//     solution, the rest only search for strictly shorter totals.
//
// Determinism: budgets are NODE COUNTS only. This program never reads the
// wall clock, never uses randomness and never reads the environment for
// variation, so two runs on one set write identical bytes. All tables are
// generated at startup (the repository ships no table files).
//
// Input:  /input/<id>/cube.txt (or $MAKEFUN_INPUT_DIR), a 54-letter facelet
//         string per instance, Kociemba order, faces U R F D L B.
// Output: /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR), moves in the
//         half-turn metric separated by single spaces.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const faceOfMove = (m) => (m / 3) | 0;
const isOpposite = (a, b) => ((a + 3) % 6) === b;
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const invMove = (m) => ((m / 3) | 0) * 3 + (2 - (m % 3));

// ---------------------------------------------------------------------------
// Cubie model. Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7); edges
// UR UF UL UB DR DF DL DB FR FL BL BR (0..11). A turn t applied to state c:
//   next.cp[to] = c.cp[t.cp[to]],  next.co[to] = (c.co[t.cp[to]] + t.co[to]) % 3
//   next.ep[to] = c.ep[t.ep[to]],  next.eo[to] = (c.eo[t.ep[to]] + t.eo[to]) % 2
// ---------------------------------------------------------------------------
const QUARTER = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

function composeTurn(face, power) {
  let cp = [0, 1, 2, 3, 4, 5, 6, 7], co = [0, 0, 0, 0, 0, 0, 0, 0];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const b = QUARTER[face];
  for (let k = 0; k <= power; k++) {
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let to = 0; to < 8; to++) { const fr = b.cp[to]; ncp[to] = cp[fr]; nco[to] = (co[fr] + b.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const fr = b.ep[to]; nep[to] = ep[fr]; neo[to] = (eo[fr] + b.eo[to]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
  }
  return { cp, co, ep, eo };
}
const MOVES = [];
for (let f = 0; f < 6; f++) for (let p = 0; p < 3; p++) MOVES.push(composeTurn(f, p));

function applyTurns(state, turns) {
  let cp = state.cp.slice(), co = state.co.slice(), ep = state.ep.slice(), eo = state.eo.slice();
  for (const m of turns) {
    const mv = MOVES[m];
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let to = 0; to < 8; to++) { const fr = mv.cp[to]; ncp[to] = cp[fr]; nco[to] = (co[fr] + mv.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const fr = mv.ep[to]; nep[to] = ep[fr]; neo[to] = (eo[fr] + mv.eo[to]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
  }
  return { cp, co, ep, eo };
}
const solvedState = () => ({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
function isSolvedState(s) {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}
// The inverse state: applying it after s (or s after it) gives the solved cube.
function invertState(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[s.cp[i]] = i; co[s.cp[i]] = (3 - s.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[s.ep[i]] = i; eo[s.ep[i]] = s.eo[i]; }
  return { cp, co, ep, eo };
}
const invertTurns = (turns) => turns.slice().reverse().map(invMove);

// ---------------------------------------------------------------------------
// Facelet string <-> cubie state (Kociemba order, faces U R F D L B).
// ---------------------------------------------------------------------------
const at = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [at('U', 9), at('R', 1), at('F', 3)], [at('U', 7), at('F', 1), at('L', 3)],
  [at('U', 1), at('L', 1), at('B', 3)], [at('U', 3), at('B', 1), at('R', 3)],
  [at('D', 3), at('F', 9), at('R', 7)], [at('D', 1), at('L', 9), at('F', 7)],
  [at('D', 7), at('B', 9), at('L', 7)], [at('D', 9), at('R', 9), at('B', 7)],
];
const EDGE_FACELET = [
  [at('U', 6), at('R', 2)], [at('U', 8), at('F', 2)], [at('U', 4), at('L', 2)], [at('U', 2), at('B', 2)],
  [at('D', 6), at('R', 8)], [at('D', 2), at('F', 8)], [at('D', 4), at('L', 8)], [at('D', 8), at('B', 8)],
  [at('F', 6), at('R', 4)], [at('F', 4), at('L', 6)], [at('B', 6), at('L', 4)], [at('B', 4), at('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s) {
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
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}
function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

// ---------------------------------------------------------------------------
// Whole-cube rotations, used to point the phase-1 subgroup at each of the
// three axes. A rotation is a signed permutation matrix M on (x, y, z) with
// x = R, y = U, z = F. Each facelet gets a 3D position and an outward
// normal from its place in the net; M carries (position, normal) to a new
// facelet slot, which yields a permutation of the 54 letters. A clockwise
// turn of a face of the rotated cube is the clockwise turn of the matching
// face of the original cube (proper rotations preserve orientation), so a
// solution found in the rotated frame maps back by relabelling faces.
// ---------------------------------------------------------------------------
function faceletFrame() {
  // Per face: its normal, and how the in-face index i (0..8, row-major in
  // the net) maps to the two remaining coordinates.
  const frames = [];
  const defs = [
    { n: [0, 1, 0], a: (i) => (i % 3) - 1, b: (i) => -1 + ((i / 3) | 0), ax: 0, bx: 2 },   // U: x, then z
    { n: [1, 0, 0], a: (i) => 1 - ((i / 3) | 0), b: (i) => 1 - (i % 3), ax: 1, bx: 2 },   // R: y, then z
    { n: [0, 0, 1], a: (i) => (i % 3) - 1, b: (i) => 1 - ((i / 3) | 0), ax: 0, bx: 1 },   // F: x, then y
    { n: [0, -1, 0], a: (i) => (i % 3) - 1, b: (i) => 1 - ((i / 3) | 0), ax: 0, bx: 2 },  // D: x, then z
    { n: [-1, 0, 0], a: (i) => 1 - ((i / 3) | 0), b: (i) => -1 + (i % 3), ax: 1, bx: 2 }, // L: y, then z
    { n: [0, 0, -1], a: (i) => 1 - (i % 3), b: (i) => 1 - ((i / 3) | 0), ax: 0, bx: 1 },  // B: x, then y
  ];
  for (let f = 0; f < 6; f++) {
    const d = defs[f];
    for (let i = 0; i < 9; i++) {
      const p = [0, 0, 0];
      p[d.ax] = d.a(i);
      p[d.bx] = d.b(i);
      for (let k = 0; k < 3; k++) if (d.n[k] !== 0) p[k] = d.n[k];
      frames.push({ p, n: d.n });
    }
  }
  return frames;
}
const FRAMES = faceletFrame();
const frameKey = (p, n) => p.join(',') + '|' + n.join(',');
const FRAME_INDEX = new Map(FRAMES.map((fr, idx) => [frameKey(fr.p, fr.n), idx]));
const matVec = (M, v) => [
  M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2],
  M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2],
  M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2],
];
const FACE_NORMAL = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function rotationMaps(M) {
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) {
    const j = FRAME_INDEX.get(frameKey(matVec(M, FRAMES[i].p), matVec(M, FRAMES[i].n)));
    perm[j] = i; // the letter at slot i travels to slot j
  }
  // faceBack[f2] = the original face whose turn matches a turn of face f2
  // in the rotated frame: the face whose normal M sends to f2's normal.
  const faceBack = new Array(6);
  for (let f = 0; f < 6; f++) {
    const target = FACE_NORMAL[f];
    for (let g = 0; g < 6; g++) {
      const mg = matVec(M, FACE_NORMAL[g]);
      if (mg[0] === target[0] && mg[1] === target[1] && mg[2] === target[2]) faceBack[f] = g;
    }
  }
  // The rotation moves the centres too, and the facelet parser demands
  // fixed centres, so the rotated string's letters are renamed: a sticker
  // coloured for face g sits on face colMap[g] after the rotation and is
  // renamed to that face's letter. colMap inverts faceBack.
  const colMap = new Array(6);
  for (let f = 0; f < 6; f++) colMap[faceBack[f]] = f;
  const letterMap = {};
  for (let g = 0; g < 6; g++) letterMap['URFDLB'[g]] = 'URFDLB'[colMap[g]];
  return { perm, faceBack, letterMap };
}
// Identity, quarter turn about the R-L axis (the F/B pair becomes the
// phase-1 axis), quarter turn about the F-B axis (the R/L pair becomes it).
const ROTATIONS = [
  rotationMaps([[1, 0, 0], [0, 1, 0], [0, 0, 1]]),
  rotationMaps([[1, 0, 0], [0, 0, -1], [0, 1, 0]]),
  rotationMaps([[0, 1, 0], [-1, 0, 0], [0, 0, 1]]),
];
function rotateFacelets(s, rot) {
  const out = new Array(54);
  for (let j = 0; j < 54; j++) out[j] = rot.letterMap[s[rot.perm[j]]];
  return out.join('');
}
const mapBackTurns = (turns, faceBack) => turns.map((m) => faceBack[faceOfMove(m)] * 3 + (m % 3));

// ---------------------------------------------------------------------------
// Coordinates. Twist 3^7 = 2187, flip 2^11 = 2048, slice (positions of the
// four slice edges) C(12,4) = 495, corner permutation 8! = 40320, U/D-edge
// permutation 8! = 40320, slice permutation 4! = 24.
// ---------------------------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const Cnk = (n, k) => {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
};
function twistEncode(co) { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; }
function twistDecode(t) {
  const co = new Array(8);
  let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; t = (t / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipEncode(eo) { let v = 0; for (let i = 10; i >= 0; i--) v = v * 2 + eo[i]; return v; }
function flipDecode(v) {
  const eo = new Array(12);
  let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = v % 2; v = (v / 2) | 0; sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}
function sliceEncode(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return Cnk(pos[0], 1) + Cnk(pos[1], 2) + Cnk(pos[2], 3) + Cnk(pos[3], 4);
}
function sliceDecode(s) {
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
function permEncode(p) {
  let rank = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    rank += smaller * FACT[n - 1 - i];
  }
  return rank;
}
function permDecode(rank, n) {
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
const SLICE_HOME = 494; // slice coordinate when the slice edges sit in slots 8..11

// ---------------------------------------------------------------------------
// Move tables and pruning tables (all generated at startup).
// ---------------------------------------------------------------------------
let TWm, FLm, SLm;                 // phase 1: coord x 18
let CPm, EPm, SPm;                 // phase 2: coord x 10
let TWFLp, TWSLp, FLSLp;           // phase-1 pair pruning tables
let CPp, EPp, SPp, CPSPp, EPSPp;   // phase-2 pruning tables
const P2MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16]; // U U2 U' R2 F2 D D2 D' L2 B2

function coordMoveTable(size, decode, applyCoord, nMoves, moveIdx) {
  const table = new Uint16Array(size * nMoves);
  for (let c = 0; c < size; c++) {
    const state = decode(c);
    for (let i = 0; i < nMoves; i++) table[c * nMoves + i] = applyCoord(state, MOVES[moveIdx(i)]);
  }
  return table;
}
function bfsPrune(moveTable, nMoves, size, root) {
  const pr = new Int8Array(size).fill(-1);
  pr[root] = 0;
  const q = new Int32Array(size);
  let qh = 0, qt = 0;
  q[qt++] = root;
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
function pairPrune(moveA, sizeA, moveB, sizeB, rootB, nMoves) {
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
function buildTables() {
  TWm = coordMoveTable(2187, twistDecode, (co, mv) => {
    const nc = new Array(8);
    for (let to = 0; to < 8; to++) nc[to] = (co[mv.cp[to]] + mv.co[to]) % 3;
    return twistEncode(nc);
  }, 18, (i) => i);
  FLm = coordMoveTable(2048, flipDecode, (eo, mv) => {
    const ne = new Array(12);
    for (let to = 0; to < 12; to++) ne[to] = (eo[mv.ep[to]] + mv.eo[to]) % 2;
    return flipEncode(ne);
  }, 18, (i) => i);
  SLm = coordMoveTable(495, (s) => {
    const pos = sliceDecode(s);
    const ep = new Array(12);
    const rest = [];
    for (let i = 0; i < 12; i++) if (!pos.includes(i)) rest.push(i);
    for (let j = 0; j < 4; j++) ep[pos[j]] = 8 + j;
    for (let j = 0; j < 8; j++) ep[rest[j]] = j;
    return ep;
  }, (ep, mv) => {
    const ne = new Array(12);
    for (let to = 0; to < 12; to++) ne[to] = ep[mv.ep[to]];
    return sliceEncode(ne);
  }, 18, (i) => i);
  CPm = coordMoveTable(40320, (r) => permDecode(r, 8), (cp, mv) => {
    const ncp = new Array(8);
    for (let to = 0; to < 8; to++) ncp[to] = cp[mv.cp[to]];
    return permEncode(ncp);
  }, 10, (i) => P2MOVES[i]);
  EPm = coordMoveTable(40320, (r) => permDecode(r, 8), (ep, mv) => {
    const nep = new Array(8);
    for (let to = 0; to < 8; to++) nep[to] = ep[mv.ep[to]];
    return permEncode(nep);
  }, 10, (i) => P2MOVES[i]);
  SPm = coordMoveTable(24, (r) => permDecode(r, 4), (sp, mv) => {
    const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8 + sp[0], 8 + sp[1], 8 + sp[2], 8 + sp[3]];
    const nsp = new Array(4);
    for (let to = 0; to < 4; to++) nsp[to] = ep[mv.ep[8 + to]] - 8;
    return permEncode(nsp);
  }, 10, (i) => P2MOVES[i]);
  TWFLp = pairPrune(TWm, 2187, FLm, 2048, 0, 18);
  TWSLp = pairPrune(TWm, 2187, SLm, 495, SLICE_HOME, 18);
  FLSLp = pairPrune(FLm, 2048, SLm, 495, SLICE_HOME, 18);
  CPp = bfsPrune(CPm, 10, 40320, 0);
  EPp = bfsPrune(EPm, 10, 40320, 0);
  SPp = bfsPrune(SPm, 10, 24, 0);
  CPSPp = pairPrune(CPm, 40320, SPm, 24, 0, 10);
  EPSPp = pairPrune(EPm, 40320, SPm, 24, 0, 10);
}
function phase1Bound(tw, fl, sl) {
  const a = TWFLp[tw * 2048 + fl];
  const b = TWSLp[tw * 495 + sl];
  const c = FLSLp[fl * 495 + sl];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}
function phase2Bound(cp, ep, sp) {
  let h = CPp[cp];
  const e = EPp[ep];
  if (e > h) h = e;
  const s = SPp[sp];
  if (s > h) h = s;
  const cs = CPSPp[cp * 24 + sp];
  if (cs > h) h = cs;
  const es = EPSPp[ep * 24 + sp];
  if (es > h) h = es;
  return h;
}

// ---------------------------------------------------------------------------
// Search. One node counter per cube, shared by all four configurations
// (two phase-1 axes x cube/inverse; the third axis never improved a single
// practice cube and was cut). CAPOUT aborts the whole cube when its node
// budget is spent; CFGCAP aborts one configuration when its own allowance
// is spent; RUNGCAP aborts only the current phase-1 depth so one hard
// depth cannot eat the budget the other depths need.
// ---------------------------------------------------------------------------
const CAPOUT = Symbol('capout');
const CFGCAP = Symbol('cfgcap');
const RUNGCAP = Symbol('rungcap');
let gNodes = 0;
let gCap = 0;
let gCfgStart = 0;
let gCfgLimit = 0;
let gRungStart = 0;
let gRungLimit = 0;
const RUNG_NODES = 15000000;
function tick() {
  ++gNodes;
  if (gNodes > gCap) throw CAPOUT;
  if (gCfgLimit > 0 && gNodes - gCfgStart > gCfgLimit) throw CFGCAP;
  if (gRungLimit > 0 && gNodes - gRungStart > gRungLimit) throw RUNGCAP;
}

const P1SEQ = new Array(32);
const P2SEQ = new Array(32);
let P2LEN = 0;

function dfs2(cp, ep, sp, depth, limit, lastFace) {
  tick();
  if (cp === 0 && ep === 0 && sp === 0) { P2LEN = depth; return true; }
  if (depth === limit) return false;
  if (phase2Bound(cp, ep, sp) > limit - depth) return false;
  for (let i = 0; i < 10; i++) {
    const m = P2MOVES[i];
    const face = faceOfMove(m);
    if (face === lastFace) continue;
    if (lastFace >= 0 && isOpposite(face, lastFace) && face < lastFace) continue;
    P2SEQ[depth] = m;
    if (dfs2(CPm[cp * 10 + i], EPm[ep * 10 + i], SPm[sp * 10 + i], depth + 1, limit, face)) return true;
  }
  return false;
}
function solvePhase2(cp, ep, sp, limit) {
  const h = phase2Bound(cp, ep, sp);
  for (let d = h; d <= limit; d++) {
    if (dfs2(cp, ep, sp, 0, d, -1)) return true;
  }
  return false;
}
function dfs1(tw, fl, sl, depth, d1, lastFace, totalLimit, srcState) {
  tick();
  if (depth === d1) {
    if (tw !== 0 || fl !== 0 || sl !== SLICE_HOME) return false;
    const cube = applyTurns(srcState, P1SEQ.slice(0, d1));
    const cp = permEncode(cube.cp);
    const ep = permEncode(cube.ep.slice(0, 8));
    const sp = permEncode([cube.ep[8] - 8, cube.ep[9] - 8, cube.ep[10] - 8, cube.ep[11] - 8]);
    return solvePhase2(cp, ep, sp, totalLimit - d1);
  }
  if (phase1Bound(tw, fl, sl) > d1 - depth) return false;
  for (let m = 0; m < 18; m++) {
    const face = faceOfMove(m);
    if (face === lastFace) continue;
    if (lastFace >= 0 && isOpposite(face, lastFace) && face < lastFace) continue;
    P1SEQ[depth] = m;
    if (dfs1(TWm[tw * 18 + m], FLm[fl * 18 + m], SLm[sl * 18 + m], depth + 1, d1, face, totalLimit, srcState)) return true;
  }
  return false;
}
// Shortest two-phase solution for one configuration state with length
// strictly below limit, or null when none is found within the node
// budget. Phase 1 is enumerated once per depth d1 (not once per total):
// at each depth the phase-2 budget is whatever room the current limit
// leaves, and every success tightens the limit for the depths after it.
function solveConfig(state, limit) {
  const tw0 = twistEncode(state.co);
  const fl0 = flipEncode(state.eo);
  const sl0 = sliceEncode(state.ep);
  const h1 = phase1Bound(tw0, fl0, sl0);
  let found = null;
  for (let d1 = h1; d1 <= 12; d1++) {
    if (d1 >= limit) break;
    gRungStart = gNodes;
    gRungLimit = RUNG_NODES;
    try {
      // First success at this depth is the first endpoint whose phase 2
      // fits; later endpoints can be shorter still, so re-run with the
      // tightened limit while it keeps improving (bounded passes).
      let passes = 0;
      while (passes < 3 && dfs1(tw0, fl0, sl0, 0, d1, -1, limit - 1, state)) {
        found = P1SEQ.slice(0, d1).concat(P2SEQ.slice(0, P2LEN));
        limit = found.length;
        passes++;
        if (limit <= 15) break;
      }
    } catch (e) {
      if (e !== RUNGCAP) throw e;
    }
  }
  return found;
}
// Safety net, practically unreachable: a plain first-solution two-phase
// pass (first G1 endpoint, then the shortest phase-2 finish up to 24).
function solveFallback(state) {
  gRungLimit = 0;
  const tw0 = twistEncode(state.co);
  const fl0 = flipEncode(state.eo);
  const sl0 = sliceEncode(state.ep);
  const h1 = phase1Bound(tw0, fl0, sl0);
  for (let d1 = h1; d1 <= 12; d1++) {
    if (dfs1(tw0, fl0, sl0, 0, d1, -1, d1 + 24, state)) {
      return P1SEQ.slice(0, d1).concat(P2SEQ.slice(0, P2LEN));
    }
  }
  return null;
}

const CUBE_NODES = 44000000; // per cube across all configurations; calibrated on the practice set
const CFG_NODES = [0, 14000000, 13000000, 10000000]; // per configuration; 0 = bounded only by the cube budget
function solveCube(faceStr) {
  const base = fromFacelets(faceStr);
  if (base === null) return null;
  if (isSolvedState(base)) return [];
  let best = null;
  gNodes = 0;
  gCap = CUBE_NODES;
  let spent = false;
  let cfg = 0;
  for (let axis = 0; axis < 2 && !spent; axis++) {
    const rot = ROTATIONS[axis];
    const turned = fromFacelets(rotateFacelets(faceStr, rot));
    if (turned === null) continue;
    for (let inv = 0; inv < 2; inv++, cfg++) {
      const state = inv === 1 ? invertState(turned) : turned;
      gCfgStart = gNodes;
      gCfgLimit = CFG_NODES[cfg];
      let sol = null;
      try {
        sol = solveConfig(state, best === null ? 23 : best.length);
      } catch (e) {
        if (e === CAPOUT) { spent = true; break; }
        if (e !== CFGCAP) throw e;
      }
      if (sol !== null) {
        let full = inv === 1 ? invertTurns(sol) : sol;
        full = mapBackTurns(full, rot.faceBack);
        if (best === null || full.length < best.length) best = full;
        if (best.length <= 15) return best;
      }
    }
  }
  if (best === null) {
    gNodes = 0;
    gCap = Number.MAX_SAFE_INTEGER;
    gCfgLimit = 0;
    const sol = solveFallback(base);
    if (sol !== null) best = sol;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Entry point: answer every instance in one run.
// ---------------------------------------------------------------------------
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildTables();
for (const entry of readdirSync(INPUT_DIR, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
  if (!entry.isDirectory()) continue;
  const id = entry.name;
  let turns = [];
  try {
    const faceStr = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
    const sol = solveCube(faceStr);
    if (sol !== null) turns = sol;
  } catch {
    turns = []; // an unreadable instance still gets a well-formed answer file
  }
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), turns.map(moveName).join(' ') + '\n');
}
