/**
 * Vector and raster crop-mark recognition ported from Bleedline.
 * Detects printer's crop marks on PDF pages when TrimBox is absent:
 *  1. Vector content-stream analysis (`findCropMarks`)
 *  2. Raster pixel-buffer fallback (`findRasterCropMarks`) for flattened artwork
 * Both share the same 5-rule crop-mark validator (`findCropMarksFromLines`).
 */
import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFStream,
  decodePDFRawStream,
  type PDFObject,
  type PDFPage,
} from 'pdf-lib';

const MM = 72 / 25.4;

type Matrix6 = [number, number, number, number, number, number];
type Point2 = [number, number];

export interface BoxRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface AxisLine {
  /** true = vertical (p is x, a..b is y); false = horizontal (p is y, a..b is x) */
  v: boolean;
  p: number;
  a: number;
  b: number;
  /** Stroke width in pt */
  w: number;
}

export interface CropMarkResult {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  score: number;
}

export interface CropMarkDiag {
  reason?: 'complex' | 'unreadable' | 'ambiguous';
}

export interface CropMarkValidationConfig {
  tol?: number;
  maxW?: number;
  edgeCheck?: (c: BoxRect) => boolean;
}

export type RasterCropMarksCallback = (
  pageIndex: number,
  media: BoxRect,
  diag: CropMarkDiag,
) => Promise<CropMarkResult | null> | CropMarkResult | null;

function mul(m1: Matrix6, m2: Matrix6): Matrix6 {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + b1 * c2,
    a1 * b2 + b1 * d2,
    c1 * a2 + d1 * c2,
    c1 * b2 + d1 * d2,
    e1 * a2 + f1 * c2 + e2,
    e1 * b2 + f1 * d2 + f2,
  ];
}

type TokenOperand = string | number | null;

// Minimal content-stream reader: yields [operator, operands], skipping strings,
// dicts and inline images. Enough to follow paths, q/Q/cm and Do.
function* tokens(d: Uint8Array): Generator<[string, TokenOperand[]]> {
  const n = d.length;
  const ops: TokenOperand[] = [];
  const ws = (c: number) => c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0;
  const delim = (c: number) =>
    ws(c) ||
    c === 40 ||
    c === 41 ||
    c === 60 ||
    c === 62 ||
    c === 91 ||
    c === 93 ||
    c === 47 ||
    c === 37 ||
    c === 123 ||
    c === 125;
  let i = 0;
  while (i < n) {
    const c = d[i];
    if (ws(c)) {
      i++;
      continue;
    }
    if (c === 37) {
      while (i < n && d[i] !== 10 && d[i] !== 13) i++;
      continue;
    }
    if (c === 40) {
      let depth = 0;
      for (; i < n; i++) {
        if (d[i] === 92) {
          i++;
          continue;
        }
        if (d[i] === 40) depth++;
        else if (d[i] === 41 && --depth === 0) {
          i++;
          break;
        }
      }
      ops.push(null);
      continue;
    }
    if (c === 60 && d[i + 1] !== 60) {
      while (i < n && d[i] !== 62) i++;
      i++;
      ops.push(null);
      continue;
    }
    if (c === 60 || c === 62) {
      i += 2;
      ops.push(null);
      continue;
    }
    if (c === 91 || c === 93 || c === 123 || c === 125) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < n && !delim(d[j])) j++;
    const t = String.fromCharCode(...d.subarray(i, j));
    i = j;
    if (c === 47) ops.push(t.slice(1));
    else if (/^[+\-.\d]/.test(t)) ops.push(parseFloat(t));
    else if (t === 'BI') {
      while (
        i < n &&
        !(ws(d[i - 1]) && d[i] === 69 && d[i + 1] === 73 && (i + 2 >= n || ws(d[i + 2])))
      ) {
        i++;
      }
      i += 2;
      ops.length = 0;
    } else {
      yield [t, ops.slice()];
      ops.length = 0;
    }
  }
}

type PathEntry = [Point2, Point2] | { rect: Point2[] };

// Every visible, axis-aligned stroked line (and hairline-thin filled rect) in page space.
// Returns { lines } or { error: 'complex' | 'unreadable' }.
function collectLines(
  page: PDFPage,
): { lines: AxisLine[]; error?: undefined } | { error: 'complex' | 'unreadable'; lines?: undefined } {
  const N = (s: string) => PDFName.of(s);
  const ctx = page.doc.context;
  const lines: AxisLine[] = [];
  let budget = 400000;
  let error: 'complex' | 'unreadable' | null = null;

  const bytesOf = (s: PDFObject): Uint8Array => {
    if (s instanceof PDFRawStream) return decodePDFRawStream(s).decode();
    if (s instanceof PDFStream) return s.getContents();
    throw new Error('Unreadable stream');
  };
  const nameOf = (o: PDFObject | undefined) => (o instanceof PDFName ? o.asString() : '');

  // Optional content (layers): what the default configuration hides.
  const ocp = page.doc.catalog.lookupMaybe(N('OCProperties'), PDFDict);
  const cfg = ocp && ocp.lookupMaybe(N('D'), PDFDict);
  const groupSet = (k: string): Set<PDFObject | undefined> => {
    const arr = cfg && cfg.lookupMaybe(N(k), PDFArray);
    return new Set(arr ? arr.asArray().map((r) => ctx.lookup(r)) : []);
  };
  const offSet = groupSet('OFF');
  const onSet = groupSet('ON');
  const baseOff = Boolean(cfg) && nameOf(cfg?.lookup(N('BaseState'))) === '/OFF';
  const ocgOn = (g: PDFObject) => (baseOff ? onSet.has(g) : !offSet.has(g));

  function evalVE(arr: PDFArray, depth: number): boolean | null {
    if (depth > 10) return null;
    const items = arr.asArray();
    const op = nameOf(items[0]);
    const vals: boolean[] = [];
    for (const it of items.slice(1)) {
      const o = ctx.lookup(it);
      if (o instanceof PDFArray) {
        const r = evalVE(o, depth + 1);
        if (r === null) return null;
        vals.push(r);
      } else if (o instanceof PDFDict) {
        vals.push(ocgOn(o));
      }
    }
    if (op === '/And') return vals.every(Boolean);
    if (op === '/Or') return vals.some(Boolean);
    if (op === '/Not') return vals.length ? !vals[0] : null;
    return null;
  }

  function visible(o: PDFObject | undefined): boolean {
    if (!ocp || !(o instanceof PDFDict)) return true;
    const t = nameOf(o.lookup(N('Type')));
    if (t === '/OCG') return ocgOn(o);
    if (t !== '/OCMD') return true;
    const ve = o.lookup(N('VE'));
    if (ve instanceof PDFArray) {
      const r = evalVE(ve, 0);
      if (r !== null) return r;
    }
    const g = o.lookup(N('OCGs'));
    const groups = g instanceof PDFArray ? g.asArray().map((r) => ctx.lookup(r)) : [g];
    const on = groups.filter((x): x is PDFDict => x instanceof PDFDict).map(ocgOn);
    if (!on.length) return true;
    switch (nameOf(o.lookup(N('P')))) {
      case '/AllOn':
        return on.every(Boolean);
      case '/AnyOff':
        return on.some((x) => !x);
      case '/AllOff':
        return on.every((x) => !x);
      default:
        return on.some(Boolean);
    }
  }

  function add(p: Point2, q: Point2, w: number, clip: BoxRect | null) {
    const dx = Math.abs(p[0] - q[0]);
    const dy = Math.abs(p[1] - q[1]);
    if (Math.max(dx, dy) < 0.15) return;
    let l: AxisLine;
    if (dx < 0.15) {
      l = { v: true, p: (p[0] + q[0]) / 2, a: Math.min(p[1], q[1]), b: Math.max(p[1], q[1]), w };
    } else if (dy < 0.15) {
      l = { v: false, p: (p[1] + q[1]) / 2, a: Math.min(p[0], q[0]), b: Math.max(p[0], q[0]), w };
    } else {
      return;
    }
    if (clip) {
      const [plo, phi, lo, hi] = l.v
        ? [clip.x0, clip.x1, clip.y0, clip.y1]
        : [clip.y0, clip.y1, clip.x0, clip.x1];
      if (l.p < plo - 0.5 || l.p > phi + 0.5) return;
      l.a = Math.max(l.a, lo);
      l.b = Math.min(l.b, hi);
      if (l.b - l.a < 0.15) return;
    }
    lines.push(l);
  }

  function run(
    datas: Uint8Array[],
    res: PDFDict | null,
    ctm: Matrix6,
    depth: number,
    hiddenIn: boolean,
    clip: BoxRect | null,
  ) {
    const stack: [Matrix6, number][] = [];
    const mc: boolean[] = [];
    let lw = 1;
    let hidden = hiddenIn;
    let path: PathEntry[] = [];
    let cur: Point2 | null = null;
    let start: Point2 | null = null;

    const pt = (x: number, y: number): Point2 => [
      ctm[0] * x + ctm[2] * y + ctm[4],
      ctm[1] * x + ctm[3] * y + ctm[5],
    ];
    const seg = (a: Point2, c: Point2) => path.push([a, c]);
    const num = (v: TokenOperand): v is number => typeof v === 'number' && Number.isFinite(v);

    for (const data of datas) {
      for (const [op, a] of tokens(data)) {
        if (--budget < 0) {
          error = 'complex';
          return;
        }
        switch (op) {
          case 'q':
            stack.push([ctm, lw]);
            break;
          case 'Q':
            if (stack.length) {
              const popped = stack.pop()!;
              ctm = popped[0];
              lw = popped[1];
            }
            break;
          case 'cm':
            if (a.length === 6 && a.every(num)) {
              ctm = mul(a as unknown as Matrix6, ctm);
            }
            break;
          case 'w':
            if (num(a[0])) lw = Math.abs(a[0]);
            break;
          case 'gs': {
            const eg = res && res.lookupMaybe(N('ExtGState'), PDFDict);
            const g = eg && typeof a[0] === 'string' ? eg.lookup(N(a[0])) : null;
            const v = g instanceof PDFDict ? g.lookup(N('LW')) : null;
            if (v instanceof PDFNumber) lw = Math.abs(v.asNumber());
            break;
          }
          case 'BMC':
            mc.push(false);
            break;
          case 'BDC': {
            let h = false;
            if (a[0] === 'OC' && typeof a[1] === 'string') {
              const props = res && res.lookupMaybe(N('Properties'), PDFDict);
              h = !visible(props ? props.lookup(N(a[1])) : undefined);
            }
            mc.push(h);
            hidden = hiddenIn || mc.includes(true);
            break;
          }
          case 'EMC':
            mc.pop();
            hidden = hiddenIn || mc.includes(true);
            break;
          case 'm':
            if (num(a[0]) && num(a[1])) {
              cur = start = pt(a[0], a[1]);
            }
            break;
          case 'l':
            if (num(a[0]) && num(a[1])) {
              const p = pt(a[0], a[1]);
              if (cur) seg(cur, p);
              cur = p;
            }
            break;
          case 'c':
            if (num(a[4]) && num(a[5])) cur = pt(a[4], a[5]);
            break;
          case 'v':
          case 'y':
            if (num(a[2]) && num(a[3])) cur = pt(a[2], a[3]);
            break;
          case 'h':
            if (cur && start) seg(cur, start);
            cur = start;
            break;
          case 're':
            if (num(a[0]) && num(a[1]) && num(a[2]) && num(a[3])) {
              const [x, y, w, h] = [a[0], a[1], a[2], a[3]];
              const p: Point2[] = [pt(x, y), pt(x + w, y), pt(x + w, y + h), pt(x, y + h)];
              path.push({ rect: p });
              cur = start = p[0];
            }
            break;
          case 'S':
          case 's':
          case 'B':
          case 'B*':
          case 'b':
          case 'b*':
          case 'f':
          case 'F':
          case 'f*':
          case 'n': {
            const stroked = /^[SsBb]/.test(op);
            const filled = op !== 'S' && op !== 's' && op !== 'n';
            const width = lw * Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2]));
            if (!hidden) {
              for (const p of path) {
                if ('rect' in p) {
                  if (stroked) {
                    for (let k = 0; k < 4; k++) add(p.rect[k], p.rect[(k + 1) % 4], width, clip);
                    continue;
                  }
                  if (!filled) continue;
                  const xs = p.rect.map((q) => q[0]);
                  const ys = p.rect.map((q) => q[1]);
                  const x0 = Math.min(...xs);
                  const x1 = Math.max(...xs);
                  const y0 = Math.min(...ys);
                  const y1 = Math.max(...ys);
                  if (x1 - x0 < 1.5 && y1 - y0 > 2) {
                    add([(x0 + x1) / 2, y0], [(x0 + x1) / 2, y1], x1 - x0, clip);
                  } else if (y1 - y0 < 1.5 && x1 - x0 > 2) {
                    add([x0, (y0 + y1) / 2], [x1, (y0 + y1) / 2], y1 - y0, clip);
                  }
                } else if (stroked) {
                  add(p[0], p[1], width, clip);
                }
              }
            }
            path = [];
            cur = start = null;
            break;
          }
          case 'Do': {
            if (!res || typeof a[0] !== 'string') break;
            const xd = res.lookupMaybe(N('XObject'), PDFDict);
            const x = xd && xd.lookup(N(a[0]));
            if (!(x instanceof PDFRawStream)) break;
            if (nameOf(x.dict.lookup(N('Subtype'))) !== '/Form') break;
            if (depth > 6) {
              error = 'unreadable';
              return;
            }
            if (!visible(x.dict.lookup(N('OC')))) break;
            const fm = x.dict.lookupMaybe(N('Matrix'), PDFArray);
            const m: Matrix6 =
              fm && fm.size() === 6
                ? (fm.asArray().map((v) => (v instanceof PDFNumber ? v.asNumber() : 0)) as Matrix6)
                : [1, 0, 0, 1, 0, 0];
            const fctm = mul(m, ctm);
            let fclip = clip;
            const bb = x.dict.lookupMaybe(N('BBox'), PDFArray);
            if (bb && bb.size() === 4) {
              const [bx0, by0, bx1, by1] = bb
                .asArray()
                .map((v) => (v instanceof PDFNumber ? v.asNumber() : 0));
              const t = (u: number, w: number): Point2 => [
                fctm[0] * u + fctm[2] * w + fctm[4],
                fctm[1] * u + fctm[3] * w + fctm[5],
              ];
              const cs = [t(bx0, by0), t(bx1, by0), t(bx1, by1), t(bx0, by1)];
              const r: BoxRect = {
                x0: Math.min(...cs.map((c) => c[0])),
                x1: Math.max(...cs.map((c) => c[0])),
                y0: Math.min(...cs.map((c) => c[1])),
                y1: Math.max(...cs.map((c) => c[1])),
              };
              fclip = clip
                ? {
                    x0: Math.max(r.x0, clip.x0),
                    x1: Math.min(r.x1, clip.x1),
                    y0: Math.max(r.y0, clip.y0),
                    y1: Math.min(r.y1, clip.y1),
                  }
                : r;
              if (fclip.x1 <= fclip.x0 || fclip.y1 <= fclip.y0) break;
            }
            let data: Uint8Array;
            try {
              data = bytesOf(x);
            } catch {
              error = 'unreadable';
              return;
            }
            const formRes = x.dict.lookupMaybe(N('Resources'), PDFDict) ?? res;
            run([data], formRes, fctm, depth + 1, hidden, fclip);
            if (error) return;
            break;
          }
          default:
        }
      }
    }
  }

  const c = page.node.Contents();
  const streams: PDFObject[] = !c
    ? []
    : c instanceof PDFArray
      ? c.asArray().map((r) => ctx.lookup(r)!).filter(Boolean)
      : [c];
  const datas: Uint8Array[] = [];
  for (const s of streams) {
    try {
      datas.push(bytesOf(s));
    } catch {
      return { error: 'unreadable' };
    }
  }
  const res = ctx.lookup(page.node.getInheritableAttribute(N('Resources')));
  run(datas, res instanceof PDFDict ? res : null, [1, 0, 0, 1, 0, 0], 0, false, null);
  return error ? { error } : { lines };
}

interface LineGroup {
  p: number;
  sum: number;
  ls: AxisLine[];
  byB: AxisLine[];
  byA: AxisLine[];
}

/**
 * Validate a set of axis-aligned line segments against the 5 crop-mark rules.
 * Returns { x0, y0, x1, y1, score } in page space (score = 7 or 8), or null.
 * `diag.reason` is set to 'complex' or 'ambiguous' when that's why.
 */
export function findCropMarksFromLines(
  all: AxisLine[],
  media: BoxRect,
  diag: CropMarkDiag = {},
  cfg: CropMarkValidationConfig = {},
): CropMarkResult | null {
  const tol = cfg.tol != null ? cfg.tol : 0.15;
  const minL = 2 * MM;
  const maxL = 40 * MM;
  const reach = 25 * MM;
  const maxW = cfg.maxW != null ? cfg.maxW : 1.5;
  const edgeTol = 0.5;
  const conc = 0.5 * MM;

  // Mark-like: 2-40 mm long and no heavier than maxW (rule 5).
  const V: AxisLine[] = [];
  const H: AxisLine[] = [];
  for (const l of all) {
    if (l.b - l.a >= minL && l.b - l.a <= maxL && l.w <= maxW) {
      (l.v ? V : H).push(l);
    }
  }
  const marky = V.concat(H);

  // All lines (any length or weight) by position, for the "trim edge drawn" check.
  const byP = (L: AxisLine[]) => L.slice().sort((p, q) => p.p - q.p);
  const allV = byP(all.filter((l) => l.v));
  const allH = byP(all.filter((l) => !l.v));

  // Candidate edges: positions with at least one mark-like line.
  const groups = (L: AxisLine[], lo: number, hi: number): LineGroup[] => {
    const gs: LineGroup[] = [];
    for (const l of byP(L)) {
      const g = gs[gs.length - 1];
      if (g && Math.abs(l.p - g.p) < tol) {
        g.ls.push(l);
        g.sum += l.p;
        g.p = g.sum / g.ls.length;
      } else {
        gs.push({ p: l.p, sum: l.p, ls: [l], byA: [], byB: [] });
      }
    }
    return gs.filter((g) => g.p > lo && g.p < hi);
  };

  const W = media.x1 - media.x0;
  const Hh = media.y1 - media.y0;
  const mcx = (media.x0 + media.x1) / 2;
  const mcy = (media.y0 + media.y1) / 2;
  const xs = groups(V, media.x0, media.x1);
  const ys = groups(H, media.y0, media.y1);

  // Pairs that could pass rule 4: at least half the page across, centred within 10%.
  const pairs = (gs: LineGroup[], size: number, mid: number): [LineGroup, LineGroup][] => {
    const out: [LineGroup, LineGroup][] = [];
    for (let i = 0; i < gs.length; i++) {
      for (let k = i + 1; k < gs.length; k++) {
        const lo = gs[i];
        const hi = gs[k];
        if (hi.p - lo.p >= 0.5 * size && Math.abs((lo.p + hi.p) / 2 - mid) <= 0.1 * size) {
          out.push([lo, hi]);
        }
      }
    }
    return out;
  };
  const xp = pairs(xs, W, mcx);
  const yp = pairs(ys, Hh, mcy);
  if (xp.length * yp.length > 2e6) {
    diag.reason = 'complex';
    return null;
  }

  // Binary search: first index in `arr` (sorted by key) whose key is >= v.
  const lower = (arr: AxisLine[], key: 'p' | 'a' | 'b', v: number) => {
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid][key] < v) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  for (const g of xs.concat(ys)) {
    g.byB = g.ls.slice().sort((p, q) => p.b - q.b);
    g.byA = g.ls.slice().sort((p, q) => p.a - q.a);
  }

  const pick = (g: LineGroup, lo: number, hi: number): [AxisLine | null, AxisLine | null] => {
    const i = lower(g.byB, 'b', lo + tol + 1e-9) - 1;
    const before = i >= 0 && g.byB[i].b >= lo - reach ? g.byB[i] : null;
    const k = lower(g.byA, 'a', hi - tol);
    const after = k < g.byA.length && g.byA[k].a <= hi + reach ? g.byA[k] : null;
    return [before, after];
  };

  // Rule 2: total length of lines drawn along an edge, between its corners.
  const drawn = (sorted: AxisLine[], p: number, lo: number, hi: number) => {
    const iv: [number, number][] = [];
    for (let i = lower(sorted, 'p', p - edgeTol); i < sorted.length; i++) {
      const l = sorted[i];
      if (l.p > p + edgeTol) break;
      const a = Math.max(l.a, lo);
      const b = Math.min(l.b, hi);
      if (b > a) iv.push([a, b]);
    }
    iv.sort((u, w) => u[0] - w[0]);
    let sum = 0;
    let end = -Infinity;
    for (const [a, b] of iv) {
      if (b > end) {
        sum += b - Math.max(a, end);
        end = b;
      }
    }
    return sum;
  };

  const inOpen = (v: number, lo: number, hi: number) => v > lo + tol && v < hi - tol;
  const outside = (v: number, lo: number, hi: number) => v < lo - tol || v > hi + tol;

  // Rule 3: a mark-like line that starts outside the rectangle and ends inside it.
  const crossesIn = (c: BoxRect) =>
    marky.some((l) => {
      const [plo, phi, lo, hi] = l.v ? [c.x0, c.x1, c.y0, c.y1] : [c.y0, c.y1, c.x0, c.x1];
      if (!inOpen(l.p, plo, phi)) return false;
      return (
        (inOpen(l.a, lo, hi) && outside(l.b, lo, hi)) ||
        (inOpen(l.b, lo, hi) && outside(l.a, lo, hi))
      );
    });

  const wholly = (l: AxisLine, c: BoxRect) => {
    const [plo, phi, lo, hi] = l.v ? [c.x0, c.x1, c.y0, c.y1] : [c.y0, c.y1, c.x0, c.x1];
    return l.p <= plo + tol || l.p >= phi - tol || l.b <= lo + tol || l.a >= hi - tol;
  };

  interface Candidate {
    c: BoxRect;
    score: number;
    used: AxisLine[];
    ok: boolean;
  }

  const cands: Candidate[] = [];
  for (const [L, R] of xp) {
    for (const [B, T] of yp) {
      const c: BoxRect = { x0: L.p, x1: R.p, y0: B.p, y1: T.p };
      const used = [
        ...pick(L, c.y0, c.y1),
        ...pick(R, c.y0, c.y1),
        ...pick(B, c.x0, c.x1),
        ...pick(T, c.x0, c.x1),
      ].filter((l): l is AxisLine => l !== null);
      if (used.length < 7) continue;
      const area = (c.x1 - c.x0) * (c.y1 - c.y0);
      const ok =
        area >= 0.5 * W * Hh &&
        drawn(allH, c.y0, c.x0, c.x1) <= 2 * MM &&
        drawn(allH, c.y1, c.x0, c.x1) <= 2 * MM &&
        drawn(allV, c.x0, c.y0, c.y1) <= 2 * MM &&
        drawn(allV, c.x1, c.y0, c.y1) <= 2 * MM &&
        !crossesIn(c) &&
        (!cfg.edgeCheck || cfg.edgeCheck(c));
      cands.push({ c, score: used.length, used, ok });
    }
  }

  const valid = cands.filter((e) => e.ok);
  if (!valid.length) return null;
  const top = Math.max(...valid.map((e) => e.score));
  const tops = valid.filter((e) => e.score === top);

  const contains = (o: BoxRect, i: BoxRect) =>
    o.x0 <= i.x0 + tol && o.y0 <= i.y0 + tol && o.x1 >= i.x1 - tol && o.y1 >= i.y1 - tol;
  const same = (p: BoxRect, q: BoxRect) =>
    Math.abs(p.x0 - q.x0) <= tol &&
    Math.abs(p.y0 - q.y0) <= tol &&
    Math.abs(p.x1 - q.x1) <= tol &&
    Math.abs(p.y1 - q.y1) <= tol;
  const centred = (p: BoxRect, q: BoxRect) =>
    Math.abs(p.x0 + p.x1 - q.x0 - q.x1) / 2 <= conc &&
    Math.abs(p.y0 + p.y1 - q.y0 - q.y1) / 2 <= conc;

  const inner = tops.find((e) => tops.every((o) => contains(o.c, e.c)));
  const outer = tops.find((e) => tops.every((o) => contains(e.c, o.c)));
  if (!inner || !outer || !centred(inner.c, outer.c)) {
    diag.reason = 'ambiguous';
    return null;
  }

  for (const e of cands) {
    if (e === inner || same(e.c, inner.c) || !contains(inner.c, e.c) || !centred(e.c, inner.c)) {
      continue;
    }
    if (e.used.every((l) => wholly(l, inner.c))) {
      diag.reason = 'ambiguous';
      return null;
    }
  }

  const { x0, y0, x1, y1 } = inner.c;
  return { x0, y0, x1, y1, score: top };
}

/**
 * Look for vector printer's crop marks on a pdf-lib page.
 * Returns { x0, y0, x1, y1, score } in page space (score = 7 or 8), or null.
 */
export function findCropMarks(
  page: PDFPage,
  media: BoxRect,
  diag: CropMarkDiag = {},
): CropMarkResult | null {
  const got = collectLines(page);
  if (got.error) {
    diag.reason = got.error;
    return null;
  }
  return findCropMarksFromLines(got.lines, media, diag);
}

interface ActiveRun {
  u0: number;
  u1: number;
  sumC: number;
  sumW: number;
  count: number;
}

/**
 * Look for rasterised crop marks in an RGBA (or RGB) pixel buffer covering `viewBox` (defaults
 * to `media`), top-down row-major. Scans the four corner margins for thin dark strokes isolated
 * on light background and validates them with the same rules as `findCropMarks`.
 */
export function findRasterCropMarks(
  pixels: Uint8ClampedArray | Uint8Array | null | undefined,
  pxW: number,
  pxH: number,
  media: BoxRect,
  diag: CropMarkDiag = {},
  viewBox: BoxRect = media,
): CropMarkResult | null {
  if (!pixels || pxW < 64 || pxH < 64) return null;
  const stride = pixels.length === pxW * pxH * 3 ? 3 : 4;
  if (pixels.length < pxW * pxH * stride) return null;
  const vbW = viewBox.x1 - viewBox.x0;
  const vbH = viewBox.y1 - viewBox.y0;
  if (!(vbW > 0 && vbH > 0)) return null;
  const ptPerPxX = vbW / pxW;
  const ptPerPxY = vbH / pxH;
  // Too coarse (< ~72 dpi) to tell thin crop marks from borders reliably.
  if (ptPerPxX > 1.1 || ptPerPxY > 1.1) return null;

  const lum = (x: number, y: number): number => {
    const i = (y * pxW + x) * stride;
    const l = (pixels[i] * 77 + pixels[i + 1] * 150 + pixels[i + 2] * 29) >> 8;
    if (stride === 3) return l;
    const a = pixels[i + 3];
    return a === 255 ? l : 255 - (((255 - l) * a) >> 8);
  };

  const DARK = 210;
  const BG = 200;
  const CONTRAST = 50;
  const minL = 2 * MM;
  const maxL = 40 * MM;
  const maxW = 1.65;
  const sx = Math.min(pxW, Math.ceil(pxW * 0.36));
  const sy = Math.min(pxH, Math.ceil(pxH * 0.36));
  const xZones: [number, number][] = sx * 2 >= pxW ? [[0, pxW]] : [[0, sx], [pxW - sx, pxW]];
  const yZones: [number, number][] = sy * 2 >= pxH ? [[0, pxH]] : [[0, sy], [pxH - sy, pxH]];
  const lines: AxisLine[] = [];

  // Scan one corner box for vertical (vert=true) or horizontal (vert=false) isolated thin dark strokes.
  const scanBox = (vert: boolean, x0: number, x1: number, y0: number, y1: number) => {
    const u0 = vert ? y0 : x0;
    const u1 = vert ? y1 : x1;
    const v0 = vert ? x0 : y0;
    const v1 = vert ? x1 : y1;
    const vMax = vert ? pxW : pxH;
    const ptAcross = vert ? ptPerPxX : ptPerPxY;
    const ptAlong = vert ? ptPerPxY : ptPerPxX;
    const maxSpan = Math.max(4, Math.ceil(1.5 / ptAcross) + 2);
    const getL = vert ? (u: number, v: number) => lum(v, u) : (u: number, v: number) => lum(u, v);
    const active: ActiveRun[] = [];

    const flush = (r: ActiveRun) => {
      const lenPx = r.u1 - r.u0 + 1;
      const lenPt = lenPx * ptAlong;
      if (lenPt < minL || lenPt > maxL) return;
      if (r.count / lenPx < 0.85) return;
      const avgW = (r.sumW / r.count) * ptAcross;
      if (avgW > maxW) return;
      const c = r.sumC / r.count;
      if (vert) {
        lines.push({
          v: true,
          p: viewBox.x0 + c * ptPerPxX,
          a: viewBox.y1 - (r.u1 + 1) * ptPerPxY,
          b: viewBox.y1 - r.u0 * ptPerPxY,
          w: avgW,
        });
      } else {
        lines.push({
          v: false,
          p: viewBox.y1 - c * ptPerPxY,
          a: viewBox.x0 + r.u0 * ptPerPxX,
          b: viewBox.x0 + (r.u1 + 1) * ptPerPxX,
          w: avgW,
        });
      }
    };

    for (let u = u0; u < u1; u++) {
      // Retire runs that have not been extended recently.
      for (let i = active.length - 1; i >= 0; i--) {
        if (u - active[i].u1 > 2) {
          flush(active[i]);
          active.splice(i, 1);
        }
      }
      let v = Math.max(2, v0);
      const vEnd = Math.min(vMax - 2, v1);
      while (v < vEnd) {
        if (getL(u, v) >= DARK) {
          v++;
          continue;
        }
        const rStart = v;
        let minVal = 255;
        while (v < vEnd && getL(u, v) < DARK) {
          const val = getL(u, v);
          if (val < minVal) minVal = val;
          v++;
        }
        const rEnd = v - 1;
        const span = rEnd - rStart + 1;
        if (span > maxSpan) continue;
        // Require light background immediately flanking both sides of the stroke.
        const leftBg = Math.max(getL(u, rStart - 1), getL(u, rStart - 2));
        const rightBg = Math.max(getL(u, rEnd + 1), getL(u, rEnd + 2));
        const flank = Math.min(leftBg, rightBg);
        if (flank < BG || minVal > flank - CONTRAST) continue;
        const bg = (leftBg + rightBg) / 2;
        let sumWt = 0;
        let sumPos = 0;
        for (let k = rStart; k <= rEnd; k++) {
          const wt = Math.max(0, bg - getL(u, k));
          sumWt += wt;
          sumPos += wt * (k + 0.5);
        }
        if (!(sumWt > 0)) continue;
        const c = sumPos / sumWt;
        const effW = sumWt / Math.max(1, bg - minVal);
        // Match to an existing active run at the same cross-position.
        let best: ActiveRun | null = null;
        let bestD = 1.25;
        for (const r of active) {
          if (r.u1 === u) continue;
          const d = Math.abs(c - r.sumC / r.count);
          if (d < bestD) {
            bestD = d;
            best = r;
          }
        }
        if (best) {
          best.u1 = u;
          best.sumC += c;
          best.sumW += effW;
          best.count++;
        } else {
          active.push({ u0: u, u1: u, sumC: c, sumW: effW, count: 1 });
        }
      }
    }
    for (const r of active) flush(r);
  };

  for (const [x0, x1] of xZones) {
    for (const [y0, y1] of yZones) {
      scanBox(true, x0, x1, y0, y1);
      scanBox(false, x0, x1, y0, y1);
    }
  }
  if (lines.length < 7) return null;

  // Pixel-level Rule 2: reject candidates that have a thin isolated line drawn along a trim edge
  // (like a dieline or box border). Filled artwork blocks touching the trim are dark on one side,
  // not flanked by light pixels on both sides, so they are allowed.
  const edgeDrawn = (vert: boolean, p: number, lo: number, hi: number): boolean => {
    const ptAcross = vert ? ptPerPxX : ptPerPxY;
    const ptAlong = vert ? ptPerPxY : ptPerPxX;
    const maxHalf = Math.max(2, Math.ceil(1.5 / ptAcross / 2) + 2);
    const pv = vert
      ? Math.round((p - viewBox.x0) / ptPerPxX - 0.5)
      : Math.round((viewBox.y1 - p) / ptPerPxY - 0.5);
    const vMax = vert ? pxW : pxH;
    if (pv < maxHalf + 1 || pv >= vMax - maxHalf - 1) return false;
    const uStart = Math.max(
      0,
      Math.ceil(vert ? (viewBox.y1 - hi) / ptPerPxY : (lo - viewBox.x0) / ptPerPxX),
    );
    const uEnd = Math.min(
      vert ? pxH : pxW,
      Math.floor(vert ? (viewBox.y1 - lo) / ptPerPxY : (hi - viewBox.x0) / ptPerPxX),
    );
    const getL = vert ? (u: number, v: number) => lum(v, u) : (u: number, v: number) => lum(u, v);
    const limit = Math.ceil((2 * MM) / ptAlong);
    let hits = 0;
    for (let u = uStart; u < uEnd; u++) {
      let minCore = 255;
      for (let d = -1; d <= 1; d++) {
        const val = getL(u, pv + d);
        if (val < minCore) minCore = val;
      }
      if (minCore >= DARK) continue;
      let leftBg = 0;
      let rightBg = 0;
      for (let d = 2; d <= maxHalf + 1; d++) {
        const lv = getL(u, pv - d);
        const rv = getL(u, pv + d);
        if (lv > leftBg) leftBg = lv;
        if (rv > rightBg) rightBg = rv;
      }
      const flank = Math.min(leftBg, rightBg);
      if (flank >= BG && minCore <= flank - CONTRAST) {
        if (++hits > limit) return true;
      }
    }
    return false;
  };

  const edgeCheck = (c: BoxRect) =>
    !edgeDrawn(false, c.y0, c.x0, c.x1) &&
    !edgeDrawn(false, c.y1, c.x0, c.x1) &&
    !edgeDrawn(true, c.x0, c.y0, c.y1) &&
    !edgeDrawn(true, c.x1, c.y0, c.y1);

  const tol = Math.max(0.5, 1.5 * Math.max(ptPerPxX, ptPerPxY));
  return findCropMarksFromLines(lines, media, diag, { tol, maxW, edgeCheck });
}
