import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function parse(text) {
  const lines = text.trim().split(/\r?\n/);
  const [width, height] = lines[0].trim().split(/\s+/).map(Number);
  const clues = lines.slice(1, height + width + 1).map(s =>
    s.trim().split(/\s+/).map(Number).filter(n => n > 0));
  return { width, height, clues };
}

export function solve(puzzle) {
  const { width: w, height: h, clues } = puzzle;
  const state = new Uint8Array(w * h); // 0 unknown, 1 filled, 2 empty
  const area = state.length;
  const maxLen = Math.max(w, h);
  const maxClues = Math.ceil(maxLen / 2);
  const cells = new Uint8Array(maxLen);
  const emptyPrefix = new Int16Array(maxLen + 1);
  const forward = new Uint8Array((maxLen + 1) * (maxClues + 1));
  const backward = new Uint8Array((maxLen + 1) * (maxClues + 1));
  const coverDelta = new Int16Array(maxLen + 1);
  const emptyPossible = new Uint8Array(maxLen);
  const changedCells = new Uint32Array(state.length);
  const queue = new Int32Array(2 * area + h + w + 4);
  const queued = new Uint8Array(h + w);
  const trail = new Uint32Array(area);
  const diffIdxA = new Uint32Array(area);
  const diffValA = new Uint8Array(area);
  const probeStamp = new Int32Array(area);
  const probeVal = new Uint8Array(area);
  let probeStampCur = 0;
  const bestState = new Uint8Array(area);
  const consensusCells = new Uint32Array(area);
  const consensusValues = new Uint8Array(area);
  const rowUnknown = new Int16Array(h);
  const colUnknown = new Int16Array(w);
  const candidates = [];
  const rowClues = new Uint8Array(h);
  const colClues = new Uint8Array(w);
  const lineCache = new Map();
  let cacheHits = 0;
  let trailTop = 0;
  let lineCalls = 0;
  let probeCount = 0;
  let nodes = 0;
  let budgetStop = false;
  let probesExhausted = false;
  let bestFilled = 0;
  const large = area >= 2400;
  const lineBudget = large ? 1500000 : area >= 1800 ? 2000000 : area >= 1200 ? 100000 : 30000;
  const probeCap = Math.min(area, large ? 384 : 768);
  const nodeBudget = large ? 3000 : 1500;
  for (let y = 0; y < h; y++) rowClues[y] = clues[y].length;
  for (let x = 0; x < w; x++) colClues[x] = clues[h + x].length;

  function assign(index, value) {
    if (state[index] !== 0) return false;
    state[index] = value;
    trail[trailTop++] = index;
    return true;
  }

  function rollback(mark) {
    while (trailTop > mark) state[trail[--trailTop]] = 0;
  }

  function solveLine(row, line) {
    if (++lineCalls > lineBudget) { budgetStop = true; return -1; }
    const len = row ? w : h;
    const nums = clues[row ? line : h + line];
    const count = nums.length;
    const stride = count + 1;
    const states = (len + 1) * stride;
    for (let p = 0; p <= len; p++) {
      const idx = row ? line * w + p : p * w + line;
      cells[p] = p === len ? 0 : state[idx];
    }
    const lineId = row ? line : h + line;
    const key = lineId + ':' + String.fromCharCode(...cells.subarray(0, len));
    const cached = lineCache.get(key);
    if (cached !== undefined) {
      cacheHits++;
      let changes = 0;
      for (let p = 0; p < len; p++) {
        const value = cached.charCodeAt(p);
        if (state[row ? line * w + p : p * w + line] === 0 && value !== 0) {
          const idx = row ? line * w + p : p * w + line;
          assign(idx, value);
          changedCells[changes++] = idx;
        }
      }
      return changes;
    }
    emptyPrefix[0] = 0;
    for (let p = 0; p < len; p++) emptyPrefix[p + 1] = emptyPrefix[p] + (cells[p] === 2 ? 1 : 0);
    forward.fill(0, 0, states);
    backward.fill(0, 0, states);
    coverDelta.fill(0, 0, len + 1);
    emptyPossible.fill(0, 0, len);
    forward[0] = 1;
    for (let p = 0; p <= len; p++) {
      for (let j = 0; j <= count; j++) {
        const here = p * stride + j;
        if (!forward[here]) continue;
        if (p < len && cells[p] !== 1) {
          const next = (p + 1) * stride + j;
          forward[next] = 1;
        }
        if (j === count) continue;
        const block = nums[j];
        const end = p + block;
        const next = end + (j + 1 < count ? 1 : 0);
        if (end > len || next > len) continue;
        if (emptyPrefix[end] !== emptyPrefix[p]) continue;
        if (j + 1 < count && cells[end] === 1) continue;
        const dest = next * stride + j + 1;
        forward[dest] = 1;
      }
    }
    backward[len * stride + count] = 1;
    for (let p = len; p >= 0; p--) {
      for (let j = count; j >= 0; j--) {
        const here = p * stride + j;
        if (p < len && cells[p] !== 1 && backward[(p + 1) * stride + j]) backward[here] = 1;
        if (j === count) continue;
        const block = nums[j];
        const end = p + block;
        const next = end + (j + 1 < count ? 1 : 0);
        if (end <= len && next <= len && emptyPrefix[end] === emptyPrefix[p] &&
            (j + 1 === count || cells[end] !== 1) && backward[next * stride + j + 1])
          backward[here] = 1;
      }
    }
    if (!forward[len * stride + count]) return -1;

    let changes = 0;
    for (let p = 0; p <= len; p++) {
      for (let j = 0; j <= count; j++) {
        const here = p * stride + j;
        if (!forward[here]) continue;
        if (p < len && cells[p] !== 1 && backward[(p + 1) * stride + j]) emptyPossible[p] = 1;
        if (j === count) continue;
        const end = p + nums[j];
        const next = end + (j + 1 < count ? 1 : 0);
        if (end > len || next > len || emptyPrefix[end] !== emptyPrefix[p] ||
            (j + 1 < count && cells[end] === 1) || !backward[next * stride + j + 1]) continue;
        coverDelta[p]++;
        coverDelta[end]--;
        if (j + 1 < count) emptyPossible[end] = 1;
      }
    }
    let active = 0;
    for (let p = 0; p < len; p++) {
      active += coverDelta[p];
      const canEmpty = emptyPossible[p] !== 0;
      const idx = row ? line * w + p : p * w + line;
      if (state[idx] === 0) {
        if (active > 0 && !canEmpty) { assign(idx, 1); changedCells[changes++] = idx; }
        else if (active === 0 && canEmpty) { assign(idx, 2); changedCells[changes++] = idx; }
        else if (active === 0 && !canEmpty) return -1;
      }
    }
    if (lineCache.size < 50000) {
      for (let p = 0; p < len; p++) {
        const idx = row ? line * w + p : p * w + line;
        cells[p] = state[idx];
      }
      lineCache.set(key, String.fromCharCode(...cells.subarray(0, len)));
    }
    return changes;
  }

  function propagate(seed = -1, manySeeds = 0) {
    const total = h + w;
    let head = 0, tail = 0;
    const add = id => { if (!queued[id]) { queued[id] = 1; queue[tail++] = id; } };
    queued.fill(0);
    if (seed < 0) {
      for (let y = 0; y < h; y++) add(y);
      for (let x = 0; x < w; x++) add(h + x);
    } else if (manySeeds) {
      for (let i = 0; i < manySeeds; i++) {
        const idx = consensusCells[i];
        add(Math.floor(idx / w));
        add(h + idx % w);
      }
    } else {
      add(Math.floor(seed / w));
      add(h + seed % w);
    }
    while (head < tail) {
      const id = queue[head++];
      queued[id] = 0;
      const row = id < h;
      const line = row ? id : id - h;
      const changed = solveLine(row, line);
      if (changed < 0) { queued.fill(0); return false; }
      if (changed) {
        for (let i = 0; i < changed; i++) {
          const idx = changedCells[i];
          if (row) add(h + idx % w);
          else add(Math.floor(idx / w));
        }
      }
    }
    return true;
  }

  function updateBest() {
    let filled = 0;
    for (let i = 0; i < area; i++) if (state[i]) filled++;
    if (filled > bestFilled) { bestFilled = filled; bestState.set(state); }
  }

  function makeCandidates(probeOrder = false) {
    rowUnknown.fill(0);
    colUnknown.fill(0);
    for (let i = 0; i < area; i++) if (state[i] === 0) {
      rowUnknown[Math.floor(i / w)]++;
      colUnknown[i % w]++;
    }
    candidates.length = 0;
    for (let i = 0; i < area; i++) if (state[i] === 0) candidates.push(i);
    if (probeOrder) {
      // Ascending cell order keeps probe selection stable and spreads probes over the grid.
    } else {
      candidates.sort((a, b) =>
        rowUnknown[Math.floor(a / w)] + colUnknown[a % w] -
        rowUnknown[Math.floor(b / w)] - colUnknown[b % w] || a - b);
    }
  }

  function propagateAndProbe() {
    if (!propagate()) return false;
    let probesLeft = probeCap;
    while (!budgetStop) {
      makeCandidates(false);
      if (!candidates.length) return true;
      let deduction = false;
      for (let c = 0; c < candidates.length; c++) {
        const index = candidates[c];
        if (state[index] !== 0) continue;
        if (probesLeft <= 0) return true;
        probesLeft--;
        probeCount++;
        const mark = trailTop;
        assign(index, 1);
        const filledOk = propagate(index);
        if (budgetStop) { rollback(mark); return false; }
        if (!filledOk) {
          rollback(mark);
          assign(index, 2);
          if (!propagate(index)) return false;
          deduction = true;
          updateBest();
          continue;
        }
        let nA = 0;
        for (let t = mark; t < trailTop; t++) {
          const idx = trail[t];
          diffIdxA[nA] = idx;
          diffValA[nA++] = state[idx];
        }
        rollback(mark);
        assign(index, 2);
        const emptyOk = propagate(index);
        if (budgetStop) { rollback(mark); return false; }
        if (!emptyOk) {
          rollback(mark);
          assign(index, 1);
          if (!propagate(index)) return false;
          deduction = true;
          updateBest();
          continue;
        }
        probeStampCur++;
        for (let i = 0; i < nA; i++) {
          probeStamp[diffIdxA[i]] = probeStampCur;
          probeVal[diffIdxA[i]] = diffValA[i];
        }
        let common = 0;
        for (let t = mark; t < trailTop; t++) {
          const idx = trail[t];
          if (probeStamp[idx] === probeStampCur && probeVal[idx] === state[idx]) {
            consensusCells[common] = idx;
            consensusValues[common++] = state[idx];
          }
        }
        rollback(mark);
        if (common) {
          for (let i = 0; i < common; i++) assign(consensusCells[i], consensusValues[i]);
          if (!propagate(consensusCells[0], common)) return false;
          deduction = true;
          updateBest();
        }
      }
      if (!deduction) return true;
    }
    return false;
  }

  function chooseBranch() {
    makeCandidates();
    if (!candidates.length) return -1;
    return candidates[0];
  }

  function search() {
    if (budgetStop || !propagateAndProbe()) return false;
    updateBest();
    const branch = chooseBranch();
    if (branch < 0) return true;
    if (++nodes > nodeBudget) { budgetStop = true; return false; }
    for (const value of [1, 2]) {
      const mark = trailTop;
      assign(branch, value);
      if (search()) return true;
      rollback(mark);
      if (budgetStop) return false;
    }
    return false;
  }

  // ---- Row-by-row search with column-automaton forward checking ----
  // For the large random-noise puzzles, line propagation settles almost
  // nothing and cell probing thrashes; assigning whole rows while every
  // column's block automaton (plus a suffix-sum fit bound) is checked at
  // each cell is far stronger. Deterministic: fixed row/cell/value order
  // and a work-unit budget, never the clock.
  const colSuf = [];
  const rowSuf = [];
  for (let x = 0; x < w; x++) {
    const clue = clues[h + x];
    const suf = new Int32Array(clue.length + 1);
    for (let j = clue.length - 1; j >= 0; j--) suf[j] = suf[j + 1] + clue[j];
    colSuf.push(suf);
  }
  for (let y = 0; y < h; y++) {
    const clue = clues[y];
    const suf = new Int32Array(clue.length + 1);
    for (let j = clue.length - 1; j >= 0; j--) suf[j] = suf[j + 1] + clue[j];
    rowSuf.push(suf);
  }
  const colJ = new Int32Array(w);
  const colR = new Int32Array(w);
  const saveJ = new Int32Array(h * w);
  const saveR = new Int32Array(h * w);
  const rowWorkBudget = large ? 12000000 : 8000000;
  let rowWork = 0;
  let rowStop = false;

  function colNeed(x, j, r) {
    const clue = clues[h + x];
    const k = clue.length;
    if (r > 0) {
      let need = clue[j] - r;
      const rem = k - j - 1;
      if (rem > 0) need += 1 + colSuf[x][j + 1] + (rem - 1);
      return need;
    }
    if (j >= k) return 0;
    return colSuf[x][j] + (k - j - 1);
  }

  function rowNeed(y, j, r) {
    const clue = clues[y];
    const k = clue.length;
    if (r > 0) {
      let need = clue[j] - r;
      const rem = k - j - 1;
      if (rem > 0) need += 1 + rowSuf[y][j + 1] + (rem - 1);
      return need;
    }
    if (j >= k) return 0;
    return rowSuf[y][j] + (k - j - 1);
  }

  function dfsRow(y, base) {
    if (y === h) {
      for (let x = 0; x < w; x++) {
        const clue = clues[h + x];
        const k = clue.length;
        const ok = colR[x] === 0 ? colJ[x] === k
          : colJ[x] === k - 1 && colR[x] === clue[colJ[x]];
        if (!ok) return false;
      }
      return true;
    }
    const off = y * w;
    for (let x = 0; x < w; x++) { saveJ[off + x] = colJ[x]; saveR[off + x] = colR[x]; }
    const mark = trailTop;
    if (dfsCells(y, 0, 0, 0, base)) return true;
    rollback(mark);
    for (let x = 0; x < w; x++) { colJ[x] = saveJ[off + x]; colR[x] = saveR[off + x]; }
    return false;
  }

  function dfsCells(y, x, rj, rr, base) {
    if (rowStop) return false;
    if (++rowWork > rowWorkBudget) { rowStop = true; return false; }
    const clue = clues[y];
    const k = clue.length;
    if (x === w) {
      const okEnd = rr === 0 ? rj === k : rj === k - 1 && rr === clue[rj];
      if (!okEnd) return false;
      return dfsRow(y + 1, base);
    }
    const idx = y * w + x;
    const fixed = base[idx];
    const remRows = h - 1 - y;
    const remCells = w - 1 - x;
    const cclue = clues[h + x];
    const ck = cclue.length;
    const cj = colJ[x];
    const cr = colR[x];
    for (let vi = 0; vi < 2; vi++) {
      const v = vi === 0 ? 1 : 2;
      if (fixed !== 0 && v !== fixed) continue;
      let nj = rj, nr = rr;
      if (v === 2) {
        if (rr > 0) {
          if (rr !== clue[rj]) continue;
          nj = rj + 1; nr = 0;
        }
      } else {
        if (rr > 0) {
          if (rr + 1 > clue[rj]) continue;
          nr = rr + 1;
        } else {
          if (rj >= k) continue;
          nr = 1;
        }
      }
      if (rowNeed(y, nj, nr) > remCells) continue;
      let ncj = cj, ncr = cr;
      if (v === 2) {
        if (cr > 0) {
          if (cr !== cclue[cj]) continue;
          ncj = cj + 1; ncr = 0;
        }
      } else {
        if (cr > 0) {
          if (cr + 1 > cclue[cj]) continue;
          ncr = cr + 1;
        } else {
          if (cj >= ck) continue;
          ncr = 1;
        }
      }
      if (colNeed(x, ncj, ncr) > remRows) continue;
      const mark = trailTop;
      if (state[idx] === 0) assign(idx, v);
      colJ[x] = ncj; colR[x] = ncr;
      if (dfsCells(y, x + 1, nj, nr, base)) return true;
      colJ[x] = cj; colR[x] = cr;
      rollback(mark);
      if (rowStop) return false;
    }
    return false;
  }

  function solveRows(base) {
    colJ.fill(0);
    colR.fill(0);
    rowWork = 0;
    rowStop = false;
    return dfsRow(0, base);
  }

  propagate();
  trailTop = 0;
  updateBest();
  let solved = false;
  if (large) {
    const base = state.slice();
    solved = solveRows(base);
  } else {
    solved = search();
  }
  console.error(JSON.stringify({ w, h, lineCalls, cacheHits, probeCount, nodes, rowWork, bestFilled, solved, budgetStop }));
  if (solved && !state.includes(0)) return state;
  return bestState;
}

export function run() {
  const input = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const output = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (let k = 1; k <= 10; k++) {
    const id = 'i' + String(k).padStart(3, '0');
    const puzzle = parse(readFileSync(join(input, id, 'puzzle.txt'), 'utf8'));
    const grid = solve(puzzle);
    let text = '';
    for (let y = 0; y < puzzle.height; y++) {
      for (let x = 0; x < puzzle.width; x++)
        text += grid[y * puzzle.width + x] === 1 ? '#' : '.';
      text += '\n';
    }
    mkdirSync(join(output, id), { recursive: true });
    writeFileSync(join(output, id, 'solution.txt'), text);
  }
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file:').href) run();
