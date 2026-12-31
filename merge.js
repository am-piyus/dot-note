// Line-by-line compare and three-way merge. Both sides of a clash are always kept.

// Matching line pairs [i, j] of a and b, longest first run of common lines.
function common(a, b) {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail), y = b.slice(head, b.length - tail);
  const pairs = [];
  for (let i = 0; i < head; i++) pairs.push([i, i]);
  if (x.length && y.length && x.length * y.length <= 4e6) {
    const n = x.length, m = y.length, L = new Uint32Array((n + 1) * (m + 1)), w = m + 1;
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
      L[i * w + j] = x[i] === y[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    for (let i = 0, j = 0; i < n && j < m;) {
      if (x[i] === y[j]) { pairs.push([head + i, head + j]); i++; j++; }
      else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++;
      else j++;
    }
  }
  for (let k = tail; k > 0; k--) pairs.push([a.length - k, b.length - k]);
  return pairs;
}

/** What changed from `before` to `after`: [{type: 'same'|'removed'|'added', lines}] */
export function changes(before, after) {
  const a = before.split("\n"), b = after.split("\n");
  const out = [];
  const push = (type, lines) => {
    if (!lines.length) return;
    const last = out[out.length - 1];
    if (last && last.type === type) last.lines.push(...lines);
    else out.push({ type, lines: [...lines] });
  };
  let i = 0, j = 0;
  for (const [pi, pj] of [...common(a, b), [a.length, b.length]]) {
    push("removed", a.slice(i, pi));
    push("added", b.slice(j, pj));
    if (pi < a.length) push("same", [a[pi]]);
    i = pi + 1; j = pj + 1;
  }
  return out;
}

/** merge3(base, ours, theirs) -> [{lines}] and [{clash: {base, ours, theirs}}] in order */
export function merge3(base, ours, theirs) {
  const o = base.split("\n"), a = ours.split("\n"), b = theirs.split("\n");
  const inA = new Map(common(o, a)), inB = new Map(common(o, b));
  const out = [];
  const keep = (lines) => {
    if (!lines.length) return;
    const last = out[out.length - 1];
    if (last?.lines) last.lines.push(...lines);
    else out.push({ lines: [...lines] });
  };
  const same = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);
  let io = 0, ia = 0, ib = 0;
  const anchors = [];
  for (let k = 0; k < o.length; k++) if (inA.has(k) && inB.has(k)) anchors.push([k, inA.get(k), inB.get(k)]);
  anchors.push([o.length, a.length, b.length]);
  for (const [ko, ka, kb] of anchors) {
    const x = o.slice(io, ko), y = a.slice(ia, ka), z = b.slice(ib, kb);
    if (same(y, x)) keep(z);
    else if (same(z, x) || same(y, z)) keep(y);
    else out.push({ clash: { base: x, ours: y, theirs: z } });
    if (ko < o.length) keep([o[ko]]);
    io = ko + 1; ia = ka + 1; ib = kb + 1;
  }
  return out;
}

export const hasClash = (parts) => parts.some((p) => p.clash);
export const join = (parts, pick) => parts.flatMap((p, i) => p.lines ?? pick(p.clash, i)).join("\n");
