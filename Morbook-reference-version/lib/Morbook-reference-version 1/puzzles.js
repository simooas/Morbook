// Puzzle builders made in code (no AI): word search, maze, matching order.
// Deterministic: the same seed always gives the same puzzle, so the student page
// and the answer key always agree.

export function rng(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s) {
  let h = 2166136261;
  for (const ch of String(s)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const cleanWord = (w) => String(w || "").toUpperCase().replace(/[^A-Z]/g, "");

// Words go across, down and (if allowed) diagonally; never backwards for young grades.
export function wordSearch(words, seed, { size, diagonal = true } = {}) {
  const list = [...new Set(words.map(cleanWord).filter((w) => w.length >= 2))];
  const longest = Math.max(0, ...list.map((w) => w.length));
  const n = Math.min(Math.max(size || 0, longest, 8), 16);
  const rand = rng(seed);
  const grid = Array.from({ length: n }, () => Array(n).fill(""));
  const dirs = [[0, 1], [1, 0], ...(diagonal ? [[1, 1]] : [])];
  const placements = [];
  const skipped = [];
  for (const word of [...list].sort((a, b) => b.length - a.length)) {
    let placed = false;
    for (let attempt = 0; attempt < 400 && !placed; attempt++) {
      const [dr, dc] = dirs[Math.floor(rand() * dirs.length)];
      const r = Math.floor(rand() * (n - dr * (word.length - 1)));
      const c = Math.floor(rand() * (n - dc * (word.length - 1)));
      let ok = true;
      for (let i = 0; i < word.length && ok; i++) {
        const cell = grid[r + dr * i][c + dc * i];
        if (cell && cell !== word[i]) ok = false;
      }
      if (!ok) continue;
      for (let i = 0; i < word.length; i++) grid[r + dr * i][c + dc * i] = word[i];
      placements.push({ word, r, c, dr, dc });
      placed = true;
    }
    if (!placed) skipped.push(word);
  }
  const A = "ABCDEFGHIJKLMNOPRSTUVWY";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (!grid[r][c]) grid[r][c] = A[Math.floor(rand() * A.length)];
  return { grid, size: n, placements, words: list.filter((w) => !skipped.includes(w)), skipped };
}

// Counts how many times a word appears (in the allowed directions): used by tests and QA.
export function countWord(grid, word, diagonal = true) {
  const n = grid.length;
  const dirs = [[0, 1], [1, 0], ...(diagonal ? [[1, 1]] : [])];
  let count = 0;
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++)
      for (const [dr, dc] of dirs) {
        let i = 0;
        while (i < word.length) {
          const rr = r + dr * i;
          const cc = c + dc * i;
          if (rr >= n || cc >= n || grid[rr][cc] !== word[i]) break;
          i++;
        }
        if (i === word.length) count++;
      }
  return count;
}

// Perfect maze (exactly one path between any two cells), entry top-left, exit bottom-right.
export function maze(cols, rows, seed) {
  const rand = rng(seed);
  const cells = Array.from({ length: rows }, () => Array.from({ length: cols }, () => ({ n: true, e: true, s: true, w: true, v: false })));
  const stack = [[0, 0]];
  cells[0][0].v = true;
  const moves = [[-1, 0, "n", "s"], [0, 1, "e", "w"], [1, 0, "s", "n"], [0, -1, "w", "e"]];
  while (stack.length) {
    const [r, c] = stack[stack.length - 1];
    const options = moves.filter(([dr, dc]) => {
      const rr = r + dr;
      const cc = c + dc;
      return rr >= 0 && cc >= 0 && rr < rows && cc < cols && !cells[rr][cc].v;
    });
    if (!options.length) {
      stack.pop();
      continue;
    }
    const [dr, dc, a, b] = options[Math.floor(rand() * options.length)];
    cells[r][c][a] = false;
    cells[r + dr][c + dc][b] = false;
    cells[r + dr][c + dc].v = true;
    stack.push([r + dr, c + dc]);
  }
  // Solve with BFS.
  const prev = new Map();
  const key = (r, c) => r * cols + c;
  const q = [[0, 0]];
  prev.set(0, null);
  while (q.length) {
    const [r, c] = q.shift();
    if (r === rows - 1 && c === cols - 1) break;
    for (const [dr, dc, a] of moves) {
      if (cells[r][c][a]) continue;
      const k = key(r + dr, c + dc);
      if (prev.has(k)) continue;
      prev.set(k, [r, c]);
      q.push([r + dr, c + dc]);
    }
  }
  const path = [];
  let cur = [rows - 1, cols - 1];
  while (cur) {
    path.unshift(cur);
    cur = prev.get(key(cur[0], cur[1]));
  }
  return { cols, rows, cells, path };
}

// Right-hand column order for a matching page; never leaves an item in its own row.
export function matchingOrder(count, seed) {
  if (count < 2) return [0];
  const rand = rng(seed);
  for (let tries = 0; tries < 50; tries++) {
    const order = [...Array(count).keys()];
    for (let i = count - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    if (order.every((v, i) => v !== i)) return order;
  }
  return [...Array(count).keys()].map((i) => (i + 1) % count);
}
