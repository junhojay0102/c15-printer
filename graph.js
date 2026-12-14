/*! C15 라벨 프린터 · AI 그래프·도형 설계도(graph.js)
 *  AI(Gemini)가 그린 SVG 픽셀이 아니라 "수학적 설계도 JSON"을 받아서
 *  384px 폭 흑백 감열지에 맞는 선 굵기·좌표로 직접 계산해 그린다.
 *  DOM 없이 순수 함수만 둔다(index.html 과 테스트가 같이 쓴다).
 *
 *  C15Graph.parse(expr) / evaluate(ast, x) / compile(expr)   안전한 수식 파서(eval 금지)
 *  C15Graph.normalize(raw)        설계도 정리·검증(잘못된 값은 버리고 기본값)
 *  C15Graph.plan(diagram, opts)   { width, height, ops, meta }  그리기 명령 목록
 *  C15Graph.draw(ctx, plan)       plan 을 Canvas 2D 에 그린다
 *  C15Graph.cropBoxPx(norm, w, h) 사진에서 그림 부분만 자를 사각형(픽셀)
 *  C15Graph.summary(diagram)      화면에 보여 줄 짧은 설명
 *  C15Graph.prettyLabel(text)     y=x^2 → y=x² 처럼 위첨자로
 *
 *  설계도(JSON) 형식
 *  {
 *    type: "graph" | "geometry",
 *    xRange: [xmin, xmax], yRange: [ymin, ymax],
 *    functions: [{ expr: "x^2-4", label: "y=x^2-4", style: "solid"|"dashed" }],
 *    asymptotes: [{ type: "vertical"|"horizontal", value: 2 }],
 *    points: [{ x, y, label, open }],
 *    segments: [{ x1, y1, x2, y2, label }],
 *    lines: [{ x1, y1, x2, y2 }],            // 두 점을 지나는 직선(양끝 연장)
 *    circles: [{ cx, cy, r, label }],
 *    polygons: [{ points: [[x,y],...], label, close }],
 *    labels: [{ x, y, text }],
 *    showGrid: true, showAxes: true,
 *    showTicks: false,                      // 축 눈금선·눈금 숫자(정답 스포일러 방지)
 *    sourceBox: { x, y, w, h }               // 원본 사진에서 그림 부분(0~1, 왼쪽 위 기준)
 *  }
 *
 *  눈금 숫자(showTicks)
 *  - 기본값은 false. showAxes 가 켜져 있어도 눈금선·숫자를 찍지 않는다.
 *  - 절편·꼭짓점 좌표를 구하는 문제에서 눈금 숫자가 곧 정답이 되기 때문이다.
 *  - 원본 문제 그림에 눈금이 인쇄된 경우에만 AI 가 showTicks: true 로 켠다.
 *  - 점(points)·글씨(labels)로 지정한 라벨(A, B, y=x^2-4 등)은 그대로 그린다.
 */
(function (root) {
  "use strict";

  const VERSION = "1.0.0";
  const PAPER_WIDTH = 384;

  /* 감열지(200dpi) 선 굵기·글자 크기 — 1px 선은 끊겨 보이므로 최소 1.5px 을 쓴다 */
  const STYLE = {
    axis: 2,
    curve: 2.5,
    guide: 1.5,
    shape: 2,
    dot: 3,
    tick: 1.5,
    label: 13,
    labelSmall: 10.5,
    font: "Pretendard, sans-serif"
  };

  const LIMITS = {
    functions: 4,
    asymptotes: 6,
    points: 14,
    segments: 12,
    lines: 6,
    circles: 6,
    polygons: 4,
    labels: 14,
    abs: 1e6,
    minSpan: 0.4
  };

  function GraphError(message) {
    const e = new Error(message);
    e.name = "C15GraphError";
    return e;
  }

  /* ==================== 안전한 수식 파서 ==================== */
  /*
   * eval·Function() 을 쓰지 않는다. 토큰 → AST → 값 계산만 한다.
   * 허용: 숫자, x, pi·e, + - * / ^, 괄호, 함수(sin/cos/tan/asin/acos/atan/
   *      sqrt/abs/ln/log/exp/floor/ceil/round)
   * 그 밖의 이름·기호는 오류로 돌려준다(속성 접근·대입·쉼표 등 전부 거부).
   */
  const FUNCS = {
    sin: Math.sin, cos: Math.cos, tan: Math.tan,
    asin: Math.asin, acos: Math.acos, atan: Math.atan,
    sqrt: Math.sqrt, abs: Math.abs, ln: Math.log, log: Math.log10,
    exp: Math.exp, floor: Math.floor, ceil: Math.ceil, round: Math.round
  };
  const CONSTS = { pi: Math.PI, e: Math.E };
  const MAX_EXPR_LEN = 160;

  function tokenize(src) {
    const s = String(src == null ? "" : src)
      .replace(/√/g, "sqrt")
      .replace(/π/g, "pi")
      .replace(/×/g, "*")
      .replace(/÷/g, "/")
      .replace(/−/g, "-")
      .trim();
    if (!s) throw GraphError("식이 비어 있어.");
    if (s.length > MAX_EXPR_LEN) throw GraphError("식이 너무 길어(160자 이하).");
    const out = [];
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (c === " " || c === "\t" || c === "\n") { i++; continue; }
      if (c >= "0" && c <= "9" || c === ".") {
        let j = i;
        while (j < s.length && ((s[j] >= "0" && s[j] <= "9") || s[j] === ".")) j++;
        // 1.2.3 같은 잘못된 숫자 거부
        const raw = s.slice(i, j);
        if ((raw.match(/\./g) || []).length > 1) throw GraphError("숫자가 이상해: " + raw);
        out.push({ t: "num", v: Number(raw) });
        i = j;
        continue;
      }
      if (/[a-zA-Z_]/.test(c)) {
        let j = i;
        while (j < s.length && /[a-zA-Z_0-9]/.test(s[j])) j++;
        out.push({ t: "name", v: s.slice(i, j).toLowerCase() });
        i = j;
        continue;
      }
      if ("+-*/^()".indexOf(c) >= 0) {
        out.push({ t: c });
        i++;
        continue;
      }
      throw GraphError("식에 쓸 수 없는 글자야: " + c);
    }
    return out;
  }

  /** tokens → AST (recursive descent) */
  function parse(expr) {
    const tokens = tokenize(expr);
    let pos = 0;
    const peek = () => tokens[pos];
    const eat = (t) => {
      const tok = tokens[pos];
      if (!tok || tok.t !== t) throw GraphError("식이 맞지 않아: " + String(expr).slice(0, 40));
      pos++;
      return tok;
    };

    function exprNode() {
      let node = termNode();
      for (;;) {
        const tok = peek();
        if (!tok || (tok.t !== "+" && tok.t !== "-")) break;
        pos++;
        node = { k: tok.t, a: node, b: termNode() };
      }
      return node;
    }

    function termNode() {
      let node = unaryNode();
      for (;;) {
        const tok = peek();
        if (!tok) break;
        if (tok.t === "*" || tok.t === "/") {
          pos++;
          node = { k: tok.t, a: node, b: unaryNode() };
          continue;
        }
        // 암시적 곱셈: 2x, 3(x+1), x(x-1), 2 sqrt(x)
        const implicit = tok.t === "num" || tok.t === "name" ||
          (tok.t === "(" && node);
        if (implicit) {
          node = { k: "*", a: node, b: unaryNode() };
          continue;
        }
        break;
      }
      return node;
    }

    function unaryNode() {
      const tok = peek();
      if (tok && (tok.t === "+" || tok.t === "-")) {
        pos++;
        return { k: "u" + tok.t, a: unaryNode() };
      }
      return powerNode();
    }

    function powerNode() {
      const base = primaryNode();
      const tok = peek();
      if (tok && tok.t === "^") {
        pos++;
        // 오른쪽 결합: 2^3^2 = 2^(3^2). 지수의 부호도 허용: 2^-1
        return { k: "^", a: base, b: unaryNode() };
      }
      return base;
    }

    function primaryNode() {
      const tok = peek();
      if (!tok) throw GraphError("식이 끝나지 않았어(괄호 확인).");
      if (tok.t === "num") { pos++; return { k: "num", v: tok.v }; }
      if (tok.t === "(") {
        pos++;
        const node = exprNode();
        eat(")");
        return node;
      }
      if (tok.t === "name") {
        pos++;
        const name = tok.v;
        if (name === "x") return { k: "x" };
        if (Object.prototype.hasOwnProperty.call(CONSTS, name)) return { k: "num", v: CONSTS[name] };
        if (Object.prototype.hasOwnProperty.call(FUNCS, name)) {
          // sin(x) 처럼 괄호를 쓰는 게 원칙이지만, AI 가 sin x 로 쓴 경우도 받아 준다.
          if (peek() && peek().t === "(") {
            pos++;
            const arg = exprNode();
            eat(")");
            return { k: "fn", f: name, a: arg };
          }
          return { k: "fn", f: name, a: unaryNode() };
        }
        throw GraphError("쓸 수 없는 이름이야: " + name);
      }
      throw GraphError("식에 예상하지 못한 기호가 있어: " + tok.t);
    }

    const ast = exprNode();
    if (pos !== tokens.length) throw GraphError("식 뒤에 남는 부분이 있어.");
    return ast;
  }

  function evaluate(astOrExpr, x) {
    const ast = typeof astOrExpr === "string" ? parse(astOrExpr) : astOrExpr;
    const xv = Number(x);
    function ev(n) {
      switch (n.k) {
        case "num": return n.v;
        case "x": return xv;
        case "+": return ev(n.a) + ev(n.b);
        case "-": return ev(n.a) - ev(n.b);
        case "*": return ev(n.a) * ev(n.b);
        case "/": return ev(n.a) / ev(n.b);
        case "^": return Math.pow(ev(n.a), ev(n.b));
        case "u-": return -ev(n.a);
        case "u+": return +ev(n.a);
        case "fn": return FUNCS[n.f](ev(n.a));
        default: throw GraphError("식을 계산할 수 없어.");
      }
    }
    return ev(ast);
  }

  function compile(expr) {
    const ast = parse(expr);
    return {
      src: String(expr),
      ast,
      at: function (x) { return evaluate(ast, x); }
    };
  }

  /* ==================== 값 정리 도우미 ==================== */
  function num(v, def) {
    const n = typeof v === "number" ? v : Number(String(v == null ? "" : v).trim());
    if (!isFinite(n)) return def;
    return Math.max(-LIMITS.abs, Math.min(LIMITS.abs, n));
  }

  function bool(v, def) {
    if (v === true || v === "true" || v === 1 || v === "1") return true;
    if (v === false || v === "false" || v === 0 || v === "0") return false;
    return def;
  }

  function pair(range, def, minSpan) {
    let a = def[0], b = def[1];
    if (Array.isArray(range) && range.length >= 2) {
      a = num(range[0], def[0]);
      b = num(range[1], def[1]);
    }
    if (a === b) { a = def[0]; b = def[1]; }
    if (a > b) { const t = a; a = b; b = t; }
    const span = b - a;
    if (span < minSpan) {
      const mid = (a + b) / 2;
      a = mid - minSpan / 2;
      b = mid + minSpan / 2;
    }
    return [a, b];
  }

  function list(v, n) {
    if (!Array.isArray(v)) return [];
    return v.slice(0, n);
  }

  function cleanText(v, max) {
    let s = String(v == null ? "" : v).replace(/[\r\n\t]+/g, " ").trim();
    if (!s) return "";
    return s.length > (max || 24) ? s.slice(0, max || 24) : s;
  }

  /** y=x^2 → y=x² · sqrt(x) → √x · * 제거 (그래프 라벨용) */
  const SUP = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "-": "⁻" };
  function prettyLabel(text) {
    let s = String(text == null ? "" : text);
    s = s.replace(/\*/g, "·");
    s = s.replace(/\^(-?\d+)/g, function (m, d) {
      return String(d).split("").map(function (c) { return SUP[c] || c; }).join("");
    });
    s = s.replace(/sqrt\(([^()]*)\)/g, "√($1)");
    s = s.replace(/pi/g, "π");
    return s.replace(/\s+/g, " ").trim();
  }

  /* ==================== normalize ==================== */
  /**
   * AI 가 준 설계도(객체 또는 JSON 문자열)를 검증해 그릴 수 있는 형태로 만든다.
   * 그릴 게 없으면 null.
   */
  function normalize(raw) {
    let src = raw;
    if (typeof src === "string") {
      const t = src.trim();
      if (!t) return null;
      try { src = JSON.parse(t); } catch { return null; }
    }
    if (!src || typeof src !== "object" || Array.isArray(src)) return null;

    const typeRaw = String(src.type || src.kind || "").toLowerCase();
    const d = {
      type: typeRaw === "geometry" ? "geometry" : "graph",
      xRange: null,
      yRange: null,
      functions: [],
      asymptotes: [],
      points: [],
      segments: [],
      lines: [],
      circles: [],
      polygons: [],
      labels: [],
      showGrid: bool(src.showGrid != null ? src.showGrid : src.grid, true),
      showAxes: bool(src.showAxes != null ? src.showAxes : src.axes, true),
      /* 눈금 숫자는 원본에 인쇄된 경우에만. 기본은 꺼서 정답을 스포하지 않는다 */
      showTicks: bool(src.showTicks != null ? src.showTicks
        : (src.showTickLabels != null ? src.showTickLabels : src.ticks), false),
      sourceBox: null,
      meta: {}
    };

    const funcs = list(src.functions, LIMITS.functions);
    for (const f of funcs) {
      const rawExpr = typeof f === "string" ? f : (f && (f.expr || f.expression || f.formula));
      const expr = String(rawExpr == null ? "" : rawExpr).trim();
      if (!expr) continue;
      let comp = null;
      try { comp = compile(expr); } catch { continue; }
      const style = f && String(f.style || "").toLowerCase() === "dashed" ? "dashed" : "solid";
      d.functions.push({
        expr,
        at: comp.at,
        label: cleanText(f && (f.label || f.name), 28) || prettyLabel("y=" + expr),
        style
      });
    }

    for (const a of list(src.asymptotes, LIMITS.asymptotes)) {
      if (a == null) continue;
      if (typeof a === "string") {
        // "x=2" / "y=1" 형태도 받아 준다
        const m = /^\s*([xy])\s*=\s*(-?[\d.]+)\s*$/i.exec(a);
        if (!m) continue;
        const v = num(m[2], null);
        if (v == null) continue;
        d.asymptotes.push({ type: m[1].toLowerCase() === "x" ? "vertical" : "horizontal", value: v });
        continue;
      } else {
        const kind = String(a.type || a.kind || "").toLowerCase();
        const v = num(a.value != null ? a.value : (a.x != null ? a.x : a.y), null);
        if (v == null) continue;
        const vertical = kind.indexOf("vert") === 0 || (a.x != null && a.y == null);
        d.asymptotes.push({ type: vertical ? "vertical" : "horizontal", value: v });
      }
    }

    for (const p of list(src.points, LIMITS.points)) {
      if (!p) continue;
      const xy = Array.isArray(p) ? { x: p[0], y: p[1] } : p;
      const x = num(xy.x, null), y = num(xy.y, null);
      if (x == null || y == null) continue;
      d.points.push({ x, y, label: cleanText(xy.label || xy.name, 12), open: bool(xy.open, false) });
    }

    for (const s of list(src.segments, LIMITS.segments)) {
      if (!s) continue;
      const seg = Array.isArray(s)
        ? { x1: s[0], y1: s[1], x2: s[2], y2: s[3] }
        : s;
      const x1 = num(seg.x1, null), y1 = num(seg.y1, null);
      const x2 = num(seg.x2, null), y2 = num(seg.y2, null);
      if (x1 == null || y1 == null || x2 == null || y2 == null) continue;
      d.segments.push({ x1, y1, x2, y2, label: cleanText(seg.label, 12) });
    }

    for (const l of list(src.lines, LIMITS.lines)) {
      if (!l) continue;
      const ln = Array.isArray(l) ? { x1: l[0], y1: l[1], x2: l[2], y2: l[3] } : l;
      const x1 = num(ln.x1, null), y1 = num(ln.y1, null);
      const x2 = num(ln.x2, null), y2 = num(ln.y2, null);
      if (x1 == null || y1 == null || x2 == null || y2 == null) continue;
      if (x1 === x2 && y1 === y2) continue;
      d.lines.push({ x1, y1, x2, y2 });
    }

    for (const c of list(src.circles, LIMITS.circles)) {
      if (!c) continue;
      const cx = num(c.cx != null ? c.cx : c.x, null);
      const cy = num(c.cy != null ? c.cy : c.y, null);
      const r = num(c.r != null ? c.r : c.radius, null);
      if (cx == null || cy == null || r == null || r <= 0) continue;
      d.circles.push({ cx, cy, r, label: cleanText(c.label, 12) });
    }

    for (const poly of list(src.polygons, LIMITS.polygons)) {
      if (!poly) continue;
      const pts = list(Array.isArray(poly) ? poly : poly.points, 20).map(function (p) {
        const xy = Array.isArray(p) ? { x: p[0], y: p[1] } : p || {};
        const x = num(xy.x, null), y = num(xy.y, null);
        return x == null || y == null ? null : [x, y];
      }).filter(Boolean);
      if (pts.length < 2) continue;
      d.polygons.push({
        points: pts,
        label: cleanText(Array.isArray(poly) ? "" : poly.label, 12),
        close: bool(Array.isArray(poly) ? true : poly.close, true)
      });
    }

    for (const lb of list(src.labels, LIMITS.labels)) {
      if (!lb) continue;
      const x = num(lb.x, null), y = num(lb.y, null);
      const text = cleanText(lb.text || lb.label, 20);
      if (x == null || y == null || !text) continue;
      d.labels.push({ x, y, text });
    }

    const box = src.sourceBox || src.figureBox || src.cropBox;
    if (box && typeof box === "object") {
      const bx = num(box.x, null), by = num(box.y, null);
      const bw = num(box.w != null ? box.w : box.width, null);
      const bh = num(box.h != null ? box.h : box.height, null);
      if (bx != null && by != null && bw != null && bh != null && bw > 0 && bh > 0) {
        const clamp01 = (v) => Math.max(0, Math.min(1, v));
        const cx = clamp01(bx), cy = clamp01(by);
        d.sourceBox = {
          x: cx,
          y: cy,
          w: Math.max(0.02, Math.min(1 - cx, bw)),
          h: Math.max(0.02, Math.min(1 - cy, bh))
        };
      }
    }

    const drawable = d.functions.length + d.points.length + d.segments.length +
      d.lines.length + d.circles.length + d.polygons.length + d.labels.length;
    if (!drawable) return null;

    if (src.xRange || src.xrange || src.domain) {
      d.xRange = pair(src.xRange || src.xrange || src.domain, [-5, 5], LIMITS.minSpan);
    } else if (d.type === "geometry") {
      // 도형은 AI 가 범위를 안 줬을 때 실제 좌표에 맞춰 여백만 조금 둔다
      d.xRange = padRange(autoXExtent(d), 0.08);
    } else {
      d.xRange = [-5, 5];
    }
    if (src.yRange || src.yrange || src.range) {
      d.yRange = pair(src.yRange || src.yrange || src.range, [-5, 5], LIMITS.minSpan);
    } else if (d.type === "graph" && d.functions.length) {
      d.yRange = autoYRange(d);
    } else {
      d.yRange = padRange(autoExtent(d), 0.1);
    }
    if (d.type === "geometry") {
      d.showGrid = bool(src.showGrid != null ? src.showGrid : src.grid, false);
    }
    return d;
  }

  function padRange(r, frac) {
    const span = r[1] - r[0];
    return [r[0] - span * frac, r[1] + span * frac];
  }

  function autoYRange(d) {
    let lo = Infinity, hi = -Infinity;
    const [x0, x1] = d.xRange;
    const n = 120;
    for (const f of d.functions) {
      for (let i = 0; i <= n; i++) {
        const x = x0 + (x1 - x0) * i / n;
        let y;
        try { y = f.at(x); } catch { y = NaN; }
        if (!isFinite(y)) continue;
        if (y < lo) lo = y;
        if (y > hi) hi = y;
      }
    }
    for (const p of d.points) { if (p.y < lo) lo = p.y; if (p.y > hi) hi = p.y; }
    if (!isFinite(lo) || !isFinite(hi)) return [-5, 5];
    if (hi - lo < LIMITS.minSpan) { lo -= 1; hi += 1; }
    const pad = (hi - lo) * 0.12;
    return [lo - pad, hi + pad];
  }

  function autoXExtent(d) {
    let lo = Infinity, hi = -Infinity;
    const take = (v) => { if (v < lo) lo = v; if (v > hi) hi = v; };
    for (const p of d.points) take(p.x);
    for (const s of d.segments) { take(s.x1); take(s.x2); }
    for (const l of d.lines) { take(l.x1); take(l.x2); }
    for (const c of d.circles) { take(c.cx - c.r); take(c.cx + c.r); }
    for (const poly of d.polygons) for (const p of poly.points) take(p[0]);
    if (!isFinite(lo) || !isFinite(hi)) return [-5, 5];
    if (hi - lo < LIMITS.minSpan) { lo -= 1; hi += 1; }
    return [lo, hi];
  }

  /** y 값만 모아 [최소, 최대] (패딩 없음) */
  function autoExtent(d) {
    let lo = Infinity, hi = -Infinity;
    const take = (v) => { if (v < lo) lo = v; if (v > hi) hi = v; };
    for (const p of d.points) take(p.y);
    for (const s of d.segments) { take(s.y1); take(s.y2); }
    for (const l of d.lines) { take(l.y1); take(l.y2); }
    for (const c of d.circles) { take(c.cy - c.r); take(c.cy + c.r); }
    for (const poly of d.polygons) for (const p of poly.points) take(p[1]);
    if (!isFinite(lo) || !isFinite(hi)) return [-5, 5];
    if (hi - lo < LIMITS.minSpan) { lo -= 1; hi += 1; }
    return [lo, hi];
  }

  /* ==================== plan (그리기 명령) ==================== */
  function fontStr(size, weight) {
    return (weight || 700) + " " + size + "px " + STYLE.font;
  }

  /**
   * diagram → { width, height, ops, meta }
   * ops 는 좌표가 이미 픽셀로 바뀐 그리기 명령 목록이다(테스트가 그대로 검사한다).
   */
  function plan(diagram, opts) {
    const o = opts || {};
    const width = Math.max(120, Math.round(o.width || PAPER_WIDTH - 2 * (o.pad == null ? 0 : o.pad)));
    const d = diagram && diagram.functions ? diagram : normalize(diagram);
    if (!d) return null;

    const [x0, x1] = d.xRange;
    const [y0, y1] = d.yRange;
    const xSpan = Math.max(1e-6, x1 - x0);
    const ySpan = Math.max(1e-6, y1 - y0);

    const inset = o.inset == null ? 8 : o.inset;
    const innerW = Math.max(40, width - inset * 2);   // 실제로 그림이 들어가는 폭
    const minH = o.minHeight == null ? 120 : o.minHeight;
    // 같은 단위가 같은 길이가 되게 맞추되 라벨 용지가 너무 길어지지 않게 자른다
    let totalH = Math.round(innerW * ySpan / xSpan) + inset * 2;
    totalH = Math.max(minH, Math.min(o.maxHeight == null ? 320 : o.maxHeight, totalH));
    const innerH = Math.max(20, totalH - inset * 2);

    const sx = d.type === "geometry" ? 0 : innerW / xSpan;
    let sy = Math.min(innerW / xSpan, innerH / ySpan);   // 도형은 찌그러지면 안 된다
    if (d.type !== "geometry") sy = innerH / ySpan;

    const height = d.type === "geometry"
      ? Math.round(Math.max(minH, ySpan * sy) + inset * 2)
      : totalH;
    const sxUse = d.type === "geometry" ? sy : sx;
    const ox = inset + (d.type === "geometry" ? Math.max(0, (innerW - xSpan * sxUse) / 2) : 0);
    const oy = inset + (d.type === "geometry" ? Math.max(0, (height - inset * 2 - ySpan * sy) / 2) : 0);

    const px = (x) => ox + (x - x0) * sxUse;
    const py = (y) => oy + (y1 - y) * sy;

    const ops = [];
    const push = (op) => { ops.push(op); return op; };
    const clipY = height - inset;
    const clipX = width - inset;

    /* --- 격자 (1칸 = 정수 단위) --- */
    const gridStep = niceStep(Math.max(xSpan, ySpan));
    if (d.showGrid) {
      for (let x = Math.ceil(x0 / gridStep) * gridStep; x <= x1 + 1e-9; x += gridStep) {
        const gx = px(x);
        push({ k: "dotline", x0: gx, y0: inset, x1: gx, y1: clipY, w: 1, gap: 4 });
      }
      for (let y = Math.ceil(y0 / gridStep) * gridStep; y <= y1 + 1e-9; y += gridStep) {
        const gy = py(y);
        push({ k: "dotline", x0: inset, y0: gy, x1: clipX, y1: gy, w: 1, gap: 4 });
      }
    }

    /* --- 축 + (원본에 눈금이 있을 때만) 눈금 숫자 --- */
    const ax = px(Math.max(x0, Math.min(x1, 0)));   // y축 위치
    const ay = py(Math.max(y0, Math.min(y1, 0)));   // x축 위치
    if (d.showAxes) {
      push({ k: "arrow", x0: inset, y0: ay, x1: width - inset, y1: ay, w: STYLE.axis });     // x축
      push({ k: "arrow", x0: ax, y0: height - inset, x1: ax, y1: inset, w: STYLE.axis });    // y축
      const tick = 3;
      /* 눈금은 원본 문제 그림에 인쇄돼 있을 때(showTicks)만. 기본은 숫자를 찍지 않는다 */
      if (d.showTicks) {
        for (let x = Math.ceil(x0 / gridStep) * gridStep; x <= x1 + 1e-9; x += gridStep) {
          if (Math.abs(x) < 1e-9) continue;
          const gx = px(x);
          if (gx < inset + 2 || gx > clipX - 2) continue;
          push({ k: "line", x0: gx, y0: ay - tick, x1: gx, y1: ay + tick, w: STYLE.tick });
          push({
            k: "text", x: gx, y: Math.min(clipY - 2, ay + tick + 2), text: fmtTick(x),
            font: fontStr(STYLE.labelSmall, 600), align: "center", baseline: "top"
          });
        }
        for (let y = Math.ceil(y0 / gridStep) * gridStep; y <= y1 + 1e-9; y += gridStep) {
          if (Math.abs(y) < 1e-9) continue;
          const gy = py(y);
          if (gy < inset + 2 || gy > clipY - 2) continue;
          push({ k: "line", x0: ax - tick, y0: gy, x1: ax + tick, y1: gy, w: STYLE.tick });
          const tx = ax - tick - 2;
          push({
            k: "text", x: Math.max(inset + 1, tx), y: gy, text: fmtTick(y),
            font: fontStr(STYLE.labelSmall, 600), align: "right", baseline: "middle"
          });
        }
      }
      // 원점 O
      if (x0 < 0 && x1 > 0 && y0 < 0 && y1 > 0) {
        push({
          k: "text", x: ax - 3, y: ay + 2, text: "O",
          font: fontStr(STYLE.labelSmall, 700), align: "right", baseline: "top"
        });
      }
      push({
        k: "text", x: width - inset, y: ay - 3, text: "x",
        font: fontStr(STYLE.labelSmall, 700), align: "right", baseline: "bottom"
      });
      push({
        k: "text", x: ax + 3, y: inset, text: "y",
        font: fontStr(STYLE.labelSmall, 700), align: "left", baseline: "top"
      });
    }

    /* --- 점선 보조선(점근선) --- */
    for (const a of d.asymptotes) {
      if (a.type === "vertical") {
        if (a.value < x0 || a.value > x1) continue;
        const gx = px(a.value);
        push({ k: "dash", x0: gx, y0: inset, x1: gx, y1: clipY, w: STYLE.guide, dash: [6, 4] });
      } else {
        if (a.value < y0 || a.value > y1) continue;
        const gy = py(a.value);
        push({ k: "dash", x0: inset, y0: gy, x1: clipX, y1: gy, w: STYLE.guide, dash: [6, 4] });
      }
    }

    /* --- 직선(무한 연장) --- */
    for (const ln of d.lines) {
      const dx = ln.x2 - ln.x1, dy = ln.y2 - ln.y1;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      const k = 4 * Math.max(xSpan, ySpan) / len;
      push({
        k: "line",
        x0: px(ln.x1 - dx * k), y0: py(ln.y1 - dy * k),
        x1: px(ln.x2 + dx * k), y1: py(ln.y2 + dy * k),
        w: STYLE.shape
      });
    }

    /* --- 선분 --- */
    for (const s of d.segments) {
      push({ k: "line", x0: px(s.x1), y0: py(s.y1), x1: px(s.x2), y1: py(s.y2), w: STYLE.shape });
      if (s.label) {
        push({
          k: "text", x: (px(s.x1) + px(s.x2)) / 2, y: (py(s.y1) + py(s.y2)) / 2 - 3,
          text: s.label, font: fontStr(STYLE.label), align: "center", baseline: "bottom"
        });
      }
    }

    /* --- 삼각형·사각형 같은 다각형 --- */
    for (const poly of d.polygons) {
      const pts = poly.points.map(function (p) { return [px(p[0]), py(p[1])]; });
      push({ k: "poly", pts, close: poly.close !== false, w: STYLE.curve });
      if (poly.label) {
        let cx = 0, cy = 0;
        for (const p of pts) { cx += p[0]; cy += p[1]; }
        push({
          k: "text", x: cx / pts.length, y: cy / pts.length, text: poly.label,
          font: fontStr(STYLE.label), align: "center", baseline: "middle"
        });
      }
    }

    /* --- 원 --- */
    for (const c of d.circles) {
      const rpx = c.r * Math.min(sxUse, sy);
      push({ k: "circle", cx: px(c.cx), cy: py(c.cy), r: rpx, w: STYLE.shape });
      if (c.label) {
        push({
          k: "text", x: px(c.cx), y: py(c.cy) + rpx + 2, text: c.label,
          font: fontStr(STYLE.label), align: "center", baseline: "top"
        });
      }
    }

    /* --- 함수 그래프 --- */
    for (const f of d.functions) {
      const stepPx = 1;                          // 1px 마다 표본
      const n = Math.max(2, Math.round(innerW / stepPx));
      const segs = [];
      let cur = [];
      let prev = null;                           // { wx, wy, inside }
      const flush = () => { if (cur.length > 1) segs.push(cur); cur = []; };
      // 위·아래 경계를 지나는 자리를 보간해 곡선을 캔버스 안에서 끊는다
      const edgePoint = (a, b, edgeY) => {
        const t = (edgeY - a.wy) / (b.wy - a.wy);
        return [px(a.wx + (b.wx - a.wx) * t), py(edgeY)];
      };
      for (let i = 0; i <= n; i++) {
        const wx = x0 + xSpan * i / n;
        let wy;
        try { wy = f.at(wx); } catch { wy = NaN; }
        const finite = isFinite(wy);
        // 값이 갑자기 튀면(점근선) 선을 끊는다
        const jump = finite && prev && isFinite(prev.wy) && Math.abs(wy - prev.wy) > ySpan * 1.5;
        const inside = finite && wy >= y0 && wy <= y1;
        if (jump) flush();
        if (inside) {
          if (!cur.length && prev && isFinite(prev.wy) && !prev.inside && !jump) {
            const edgeY = wy > prev.wy ? y0 : y1;
            cur.push(edgePoint(prev, { wx, wy }, edgeY));
          }
          cur.push([px(wx), py(wy)]);
        } else {
          if (cur.length && prev && prev.inside && finite) {
            const edgeY = wy > y1 ? y1 : y0;
            cur.push(edgePoint(prev, { wx, wy }, edgeY));
          }
          flush();
        }
        prev = { wx, wy, inside };
      }
      flush();
      for (const s of segs) {
        push({ k: "path", pts: s, w: STYLE.curve, dash: f.style === "dashed" ? [7, 4] : null });
      }
      const pos = segmentsLabelPos(segs);
      if (pos) {
        // 오른쪽 끝에 붙으면 글자가 잘리므로 그때는 오른쪽 정렬로 안쪽에 쓴다
        const right = pos[0] > width * 0.55;
        push({
          k: "text",
          x: right ? Math.min(clipX - 2, pos[0] + 4) : Math.max(inset + 2, pos[0] + 4),
          y: Math.max(inset + 12, Math.min(clipY - 2, pos[1] - 4)),
          text: prettyLabel(f.label), font: fontStr(STYLE.label),
          align: right ? "right" : "left", baseline: "bottom"
        });
      }
    }

    /* --- 점 --- */
    for (const p of d.points) {
      const gx = px(p.x), gy = py(p.y);
      push({ k: "dot", cx: gx, cy: gy, r: STYLE.dot, open: !!p.open });
      if (p.label) {
        const pright = gx > width - 18;   // 오른쪽 끝에 붙은 점 이름만 안쪽으로
        push({
          k: "text", x: pright ? gx - 4 : gx + 4, y: Math.max(inset + 12, gy - 3), text: p.label,
          font: fontStr(STYLE.label), align: pright ? "right" : "left", baseline: "bottom"
        });
      }
    }

    /* --- 글자 --- */
    for (const lb of d.labels) {
      push({
        k: "text", x: px(lb.x), y: py(lb.y), text: lb.text,
        font: fontStr(STYLE.label), align: "center", baseline: "middle"
      });
    }

    return {
      width,
      height,
      ops,
      meta: {
        type: d.type,
        xRange: d.xRange,
        yRange: d.yRange,
        sx: round2(sxUse),
        sy: round2(sy),
        ox: round2(ox),
        oy: round2(oy),
        functions: d.functions.length,
        points: d.points.length,
        segments: d.segments.length,
        circles: d.circles.length,
        polygons: d.polygons.length,
        gridStep
      }
    };
  }

  function round2(v) { return Math.round(v * 100) / 100; }

  /** 눈금 간격: 범위가 넓으면 2·5·10 칸으로 키운다 */
  function niceStep(span) {
    if (span <= 10) return 1;
    if (span <= 20) return 2;
    if (span <= 50) return 5;
    return Math.max(1, Math.round(span / 8));
  }

  function fmtTick(v) {
    const r = Math.round(v * 100) / 100;
    return String(r);
  }

  /** 곡선 라벨 자리: 가장 긴 조각의 오른쪽 끝 */
  function segmentsLabelPos(segs) {
    let best = null;
    for (const s of segs) if (!best || s.length > best.length) best = s;
    if (!best || !best.length) return null;
    return best[best.length - 1];
  }

  /* ==================== draw ==================== */
  /** plan 의 ops 를 Canvas 2D 문맥에 그린다(흑백). */
  function draw(ctx, p) {
    if (!ctx || !p) return;
    ctx.save();
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, p.width, p.height);
    ctx.strokeStyle = "#000";
    ctx.fillStyle = "#000";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const op of p.ops) {
      switch (op.k) {
        case "line":
          ctx.lineWidth = op.w || 2;
          ctx.beginPath();
          ctx.moveTo(op.x0, op.y0);
          ctx.lineTo(op.x1, op.y1);
          ctx.stroke();
          break;
        case "dash":
          ctx.lineWidth = op.w || 1.5;
          ctx.setLineDash(op.dash || [6, 4]);
          ctx.beginPath();
          ctx.moveTo(op.x0, op.y0);
          ctx.lineTo(op.x1, op.y1);
          ctx.stroke();
          ctx.setLineDash([]);
          break;
        case "dotline": {
          ctx.lineWidth = 1;
          const gap = op.gap || 4;
          const dx = op.x1 - op.x0, dy = op.y1 - op.y0;
          const len = Math.sqrt(dx * dx + dy * dy) || 1;
          const ux = dx / len, uy = dy / len;
          for (let d = 0; d < len; d += gap) {
            ctx.beginPath();
            ctx.arc(op.x0 + ux * d, op.y0 + uy * d, 0.5, 0, Math.PI * 2);
            ctx.fill();
          }
          break;
        }
        case "arrow": {
          const dx = op.x1 - op.x0, dy = op.y1 - op.y0;
          const len = Math.sqrt(dx * dx + dy * dy) || 1;
          const ux = dx / len, uy = dy / len;
          ctx.lineWidth = op.w || 2;
          ctx.beginPath();
          ctx.moveTo(op.x0, op.y0);
          ctx.lineTo(op.x1, op.y1);
          ctx.stroke();
          const head = 5.5, wing = 3.2;
          ctx.beginPath();
          ctx.moveTo(op.x1, op.y1);
          ctx.lineTo(op.x1 - ux * head - uy * wing, op.y1 - uy * head + ux * wing);
          ctx.lineTo(op.x1 - ux * head + uy * wing, op.y1 - uy * head - ux * wing);
          ctx.closePath();
          ctx.fill();
          break;
        }
        case "path": {
          if (!op.pts || op.pts.length < 2) break;
          ctx.lineWidth = op.w || 2.5;
          if (op.dash) ctx.setLineDash(op.dash);
          ctx.beginPath();
          ctx.moveTo(op.pts[0][0], op.pts[0][1]);
          for (let i = 1; i < op.pts.length; i++) ctx.lineTo(op.pts[i][0], op.pts[i][1]);
          ctx.stroke();
          if (op.dash) ctx.setLineDash([]);
          break;
        }
        case "poly": {
          if (!op.pts || op.pts.length < 2) break;
          ctx.lineWidth = op.w || 2.5;
          ctx.beginPath();
          ctx.moveTo(op.pts[0][0], op.pts[0][1]);
          for (let i = 1; i < op.pts.length; i++) ctx.lineTo(op.pts[i][0], op.pts[i][1]);
          if (op.close !== false) ctx.closePath();
          ctx.stroke();
          break;
        }
        case "circle":
          ctx.lineWidth = op.w || 2;
          ctx.beginPath();
          ctx.arc(op.cx, op.cy, Math.max(0.5, op.r), 0, Math.PI * 2);
          ctx.stroke();
          break;
        case "dot":
          ctx.beginPath();
          ctx.arc(op.cx, op.cy, op.r || 3, 0, Math.PI * 2);
          if (op.open) {
            ctx.fillStyle = "#fff";
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.fillStyle = "#000";
          } else {
            ctx.fill();
          }
          break;
        case "text":
          ctx.font = op.font || fontStr(STYLE.label);
          ctx.textAlign = op.align || "left";
          ctx.textBaseline = op.baseline || "top";
          ctx.fillText(op.text, op.x, op.y);
          break;
        default:
          break;
      }
    }
    ctx.restore();
  }

  /* ==================== 사진 그림 상자 ==================== */
  /** 0~1 비율 상자 → 사진 픽셀 사각형(경계 안으로 자름) */
  function cropBoxPx(box, w, h) {
    const width = Math.max(1, Math.round(w));
    const height = Math.max(1, Math.round(h));
    const b = box || {};
    const clamp01 = (v, def) => {
      const n = Number(v);
      return isFinite(n) ? Math.max(0, Math.min(1, n)) : def;
    };
    const x = clamp01(b.x, 0), y = clamp01(b.y, 0);
    const bw = Math.max(0.02, clamp01(b.w, 1));
    const bh = Math.max(0.02, clamp01(b.h, 1));
    const px = Math.round(x * width);
    const py = Math.round(y * height);
    return {
      x: Math.min(width - 1, px),
      y: Math.min(height - 1, py),
      w: Math.max(1, Math.min(width - px, Math.round(bw * width))),
      h: Math.max(1, Math.min(height - py, Math.round(bh * height)))
    };
  }

  /* ==================== 화면 설명 ==================== */
  function shapeName(n) {
    if (n === 3) return "삼각형";
    if (n === 4) return "사각형";
    if (n === 5) return "오각형";
    return "다각형";
  }

  function summary(diagram) {
    const d = diagram && diagram.functions ? diagram : normalize(diagram);
    if (!d) return "";
    const parts = [];
    if (d.functions.length) {
      parts.push(d.functions.map(function (f) { return prettyLabel(f.label); }).join(", "));
    }
    if (d.polygons.length) {
      parts.push(d.polygons.length === 1 ? shapeName(d.polygons[0].points.length) : "다각형 " + d.polygons.length + "개");
    }
    if (d.circles.length) parts.push("원 " + d.circles.length + "개");
    if (d.segments.length) parts.push("선분 " + d.segments.length + "개");
    if (d.lines.length) parts.push("직선 " + d.lines.length + "개");
    if (!parts.length && d.points.length) parts.push("점 " + d.points.length + "개");
    const range = "x " + fmtTick(d.xRange[0]) + "~" + fmtTick(d.xRange[1]) +
      " · y " + fmtTick(d.yRange[0]) + "~" + fmtTick(d.yRange[1]);
    return (d.type === "geometry" ? "도형" : "그래프") + " · " + (parts.join(" · ") || "그림") + " · " + range;
  }

  root.C15Graph = {
    VERSION, PAPER_WIDTH, STYLE, LIMITS,
    tokenize, parse, evaluate, compile,
    normalize, plan, draw, cropBoxPx, summary,
    prettyLabel, niceStep, padRange
  };
})(typeof window !== "undefined" ? window : globalThis);
