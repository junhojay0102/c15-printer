/*! C15 라벨 프린터 · 수식(위첨자·아래첨자·가로선 분수) 렌더러
 *  DOM 없이 순수 파서·레이아웃만 둔다. 브라우저와 테스트가 같이 쓴다.
 *
 *  C15Math.hasMath(text)          수식 표기가 들어 있는지
 *  C15Math.parseLine(text)        한 줄 → 세그먼트 배열
 *  C15Math.layout(segs, opts)     { ops, width, asc, desc }  (기준선 baseline 상대 좌표)
 *  C15Math.wrap(segs, maxW, opts) 384px 폭에 맞춰 줄바꿈한 줄 배열
 *  C15Math.parseText(text)        여러 줄(\n) → 세그먼트 배열의 배열
 *  C15Math.DEFAULTS               비율·최소 크기 기본값
 *
 *  문법
 *    위첨자   x^2  2^10  x^-1  a^(n+1)  x^{2n}  ω^2  (그리스 문자 뒤에도 붙는다)
 *    아래첨자 a_1  a_n  a_(k+1)  ω_1      (word_list 처럼 낱말 속 밑줄은 건드리지 않는다)
 *    분수     (a)/(b)  (x+1)/(x-1)  \frac{a}{b}  1/2  3/4  x/2  1/ω
 *             날짜 2026/12/13 · URL https://… · 1/2/3 · 남/여 · A/B 는 그대로 둔다.
 *    윗줄(바) \overline{AB}  \bar{ω}  \overline{z}  \bar\omega
 *             bar(AB)  overline(z)
 *             유니코드 결합 윗줄 ω̄ (U+0304) · ω̅ (U+0305) · ā ō (미리 붙은 글자)
 *             → 글자 위에 선을 직접 그린다(폰트가 결합 문자를 못 그려도 선명하다).
 *    기호     \omega \alpha \pi \infty \cdot \pm \le \ge \ne \sqrt … (그리스 문자·기호 이름)
 *
 *  ops
 *    { k:"text", text, x, y, font }   y 는 기준선 오프셋(위가 음수)
 *    { k:"bar",  x, y, w, h }         가로선(분수선·윗줄 모두 2px 안팎)
 */
(function (root) {
  "use strict";

  const DEFAULTS = {
    fsize: 17,
    weight: 600,        // 본문 굵기
    smallWeight: 700,   // 지수·분수는 작아서 조금 더 굵게(감열지 번짐 방지)
    supScale: 0.66,     // 지수 크기 비율
    subScale: 0.66,     // 아래첨자 크기 비율
    fracScale: 0.92,    // 분자·분모 크기 비율
    minSup: 12,         // 최소 글자 크기(px)
    minSub: 12,
    minFrac: 13,
    supRise: 0.45,      // 기준선 위로 올리는 양(em)
    subDrop: 0.22,      // 기준선 아래로 내리는 양(em)
    axis: 0.32,         // 분수선 높이(기준선 위, em)
    gap: 0.14,          // 분수선과 분자·분모 사이 여백(em)
    barThickness: 2,    // 가로 분수선 두께(px, 1.5~2 유지)
    overThickness: 2,   // 윗줄(바·오버라인) 두께(px, 1.5~2 유지)
    overGap: 0.08,      // 글자 위와 윗줄 사이 여백(em)
    maxPartChars: 24,   // 분자·분모로 볼 최대 길이
    ascRatio: 0.80,     // 글자 위쪽 높이(em)
    descRatio: 0.26     // 글자 아래쪽 깊이(em)
  };

  const NUM_TOKEN = /(\d{1,2}|\d?[a-z\u0370-\u03FF])$/;      // 슬래시 앞 분자 후보
  const DEN_TOKEN = /^(\d{1,2}|\d?[a-z\u0370-\u03FF])/;      // 슬래시 뒤 분모 후보

  /* 위첨자·아래첨자를 받아 줄 수 있는 앞 글자 — 영문·숫자·그리스 문자·결합문자·닫는 괄호.
   *  예전에는 [0-9A-Za-z)\]\]] 만 봐서 ω^2 · π^2 가 그대로 ω^2 로 찍혔다(v1.2.6 버그). */
  const SCRIPT_BASE = /[0-9A-Za-z\u00C0-\u024F\u0370-\u03FF\u1F00-\u1FFF\u0300-\u036F\]\)\}]/;
  function canCarryScript(ch) { return !!ch && SCRIPT_BASE.test(ch); }

  /* 결합 윗줄 문자 — 폰트가 못 그리는 경우가 많아 캔버스 선으로 바꾼다 */
  const COMBINING_BAR = /[\u0304\u0305]/;   // macron(ω̄) · overline(ω̅)
  function isCombiningBar(ch) { return !!ch && COMBINING_BAR.test(ch); }
  function isCombining(ch) { return !!ch && /[\u0300-\u036F]/.test(ch); }

  /* 미리 붙어 있는(조합형) 글자 → 기본 글자 + 윗줄 */
  const MACRON_LETTER = {
    "ā": "a", "ē": "e", "ī": "i", "ō": "o", "ū": "u", "ȳ": "y",
    "Ā": "A", "Ē": "E", "Ī": "I", "Ō": "O", "Ū": "U", "Ȳ": "Y"
  };

  /* LaTeX 이름 → 글자. 여기 없는 이름은 원문(\name) 그대로 둔다. */
  const SYMBOL_MACRO = {
    omega: "ω", Omega: "Ω", alpha: "α", beta: "β", gamma: "γ", delta: "δ", Delta: "Δ",
    epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", Theta: "Θ",
    iota: "ι", kappa: "κ", lambda: "λ", Lambda: "Λ", mu: "μ", nu: "ν", xi: "ξ",
    pi: "π", Pi: "Π", rho: "ρ", sigma: "σ", Sigma: "Σ", tau: "τ", upsilon: "υ",
    phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", Psi: "Ψ",
    cdot: "·", times: "×", div: "÷", pm: "±", mp: "∓", ne: "≠", neq: "≠",
    le: "≤", leq: "≤", ge: "≥", geq: "≥", approx: "≈", infty: "∞",
    angle: "∠", triangle: "△", circ: "°", degree: "°", because: "∵", therefore: "∴",
    rightarrow: "→", Rightarrow: "⇒", leftrightarrow: "↔", sqrt: "√",
    quad: " ", qquad: "  ", ",": ",", ";": ";", "%": "%", "$": "$"
  };

  function fontFor(size, weight) {
    return (weight || DEFAULTS.weight) + " " + Math.round(size) + "px Pretendard, sans-serif";
  }

  function ascOf(fs) { return fs * DEFAULTS.ascRatio; }
  function descOf(fs) { return fs * DEFAULTS.descRatio; }

  function smallSize(fs, scale, min) {
    return Math.max(min, Math.round(fs * scale));
  }

  /** 여는 괄호 start 에서 짝이 맞는 닫는 괄호까지. { inner, end } */
  function balanced(s, start, open, close) {
    let depth = 0;
    for (let i = start; i < s.length; i++) {
      const c = s[i];
      if (c === "\\") { i++; continue; }
      if (c === open) depth++;
      else if (c === close) {
        depth--;
        if (depth === 0) return { inner: s.slice(start + 1, i), end: i + 1 };
      }
    }
    return null;
  }

  function skipSpaces(s, i) {
    while (i < s.length && (s[i] === " " || s[i] === "\t")) i++;
    return i;
  }

  /* ---------- 파싱 ---------- */

  /** \frac{a}{b} — i 는 백슬래시 위치 */
  function matchFracMacro(s, i, depth) {
    const m = /^\\frac\s*\{/.exec(s.slice(i));
    if (!m) return null;
    const a = balanced(s, i + m[0].length - 1, "{", "}");
    if (!a) return null;
    let j = skipSpaces(s, a.end);
    if (s[j] !== "{") return null;
    const b = balanced(s, j, "{", "}");
    if (!b) return null;
    if (!a.inner.trim() || !b.inner.trim()) return null;
    if (a.inner.length > DEFAULTS.maxPartChars || b.inner.length > DEFAULTS.maxPartChars) return null;
    return { num: parseSegments(a.inner, depth + 1), den: parseSegments(b.inner, depth + 1), end: b.end };
  }

  /** (분자)/(분모) */
  function matchParenFrac(s, i, depth) {
    const a = balanced(s, i, "(", ")");
    if (!a) return null;
    let j = skipSpaces(s, a.end);
    if (s[j] !== "/") return null;
    j = skipSpaces(s, j + 1);
    if (s[j] !== "(") return null;
    const b = balanced(s, j, "(", ")");
    if (!b) return null;
    if (!a.inner.trim() || !b.inner.trim()) return null;
    if (a.inner.length > DEFAULTS.maxPartChars || b.inner.length > DEFAULTS.maxPartChars) return null;
    return { num: parseSegments(a.inner, depth + 1), den: parseSegments(b.inner, depth + 1), end: b.end };
  }

  /**
   * 1/2 · 3/4 · x/2 · 2x/3 같은 단항 분수. i 는 "/" 위치, buf 는 지금까지 쌓인 글자.
   * 날짜(2026/12/13)·URL·1/2/3·남/여·A/B 는 걸리지 않게 막는다.
   */
  function matchPlainFrac(s, i, buf) {
    const numM = NUM_TOKEN.exec(buf);
    if (!numM) return null;
    const numTok = numM[1];
    const before = buf.slice(0, buf.length - numTok.length);
    const prev = before ? before[before.length - 1] : "";
    if (prev && /[A-Za-z0-9./]/.test(prev)) return null;   // 2026/… · abc/… · https://…
    const rest = s.slice(i + 1);
    const denM = DEN_TOKEN.exec(rest);
    if (!denM) return null;
    let denTok = denM[1];
    // 분모에 붙은 결합문자(1/ω̄)까지 분모 안으로 넣는다
    while (denTok.length < rest.length && isCombining(rest[denTok.length])) denTok += rest[denTok.length];
    const after = rest.slice(denTok.length);
    if (after && /[0-9/]/.test(after[0])) return null;      // 1/2/3 · 1/234
    if (after && after[0] === ".") return null;
    return {
      num: parseSegments(numTok, 2),
      den: parseSegments(denTok, 2),
      end: i + 1 + denTok.length,
      cut: numTok.length                                  // buf 에서 잘라낼 길이
    };
  }

  /** \overline{AB} · \bar{ω} · \bar\omega · \overline X — i 는 백슬래시 위치 */
  function matchOverMacro(s, i, depth) {
    const m = /^\\(?:overline|bar|widebar)\s*/.exec(s.slice(i));
    if (!m) return null;
    const at = i + m[0].length;
    if (at >= s.length) return null;
    if (s[at] === "{") {
      const b = balanced(s, at, "{", "}");
      if (!b || !b.inner.trim()) return null;
      if (b.inner.length > DEFAULTS.maxPartChars) return null;
      return { items: parseSegments(b.inner, depth + 1), end: b.end };
    }
    // \bar\omega 처럼 다음이 매크로 이름일 때
    const mac = /^\\[A-Za-z]+/.exec(s.slice(at));
    if (mac) {
      const name = mac[0].slice(1);
      if (!SYMBOL_MACRO[name]) return null;
      return { items: [{ k: "text", text: SYMBOL_MACRO[name] }], end: at + mac[0].length };
    }
    // \overline{ 없이 \overline AB 처럼 다음 한 글자
    const one = nextCluster(s, at);
    if (!one || /^\s+$/.test(one.text)) return null;
    return { items: [{ k: "text", text: one.text }], end: one.end };
  }

  /** bar(AB) · overline(z) · overline{AB} — 괄호·중괄호 형태. i 는 b/o 위치 */
  function matchOverParen(s, i, depth) {
    if (i > 0 && /[A-Za-z0-9]/.test(s[i - 1])) return null;   // 낱말 속 bar( 는 건드리지 않는다
    const m = /^(?:overline|bar)\s*/.exec(s.slice(i));
    if (!m) return null;
    const at = i + m[0].length;
    if (s[at] === "{") {
      const b = balanced(s, at, "{", "}");
      if (!b || !b.inner.trim()) return null;
      if (b.inner.length > DEFAULTS.maxPartChars) return null;
      return { items: parseSegments(b.inner, depth + 1), end: b.end };
    }
    if (s[at] !== "(") return null;
    const b = balanced(s, at, "(", ")");
    if (!b || !b.inner.trim()) return null;
    if (b.inner.length > DEFAULTS.maxPartChars) return null;
    return { items: parseSegments(b.inner, depth + 1), end: b.end };
  }

  /** \omega · \pi · \le … 이름 하나. i 는 백슬래시 위치 */
  function matchSymbolMacro(s, i) {
    const m = /^\\([A-Za-z]+|[%,;$])/.exec(s.slice(i));
    if (!m) return null;
    const ch = SYMBOL_MACRO[m[1]];
    if (ch === undefined) return null;
    return { text: ch, end: i + m[0].length };
  }

  /** i 부터 한 글자(뒤에 붙는 결합문자 포함) */
  function nextCluster(s, i) {
    if (i >= s.length) return null;
    let j = i + 1;
    while (j < s.length && isCombining(s[j])) j++;
    return { text: s.slice(i, j), end: j };
  }

  /** buf 끝의 한 글자(결합문자 포함)를 떼어 낸다 → { head, cluster } */
  function splitLastCluster(buf) {
    if (!buf) return null;
    let i = buf.length;
    while (i > 0 && isCombining(buf[i - 1])) i--;
    if (i <= 0) return null;                       // 결합문자만 있으면 그릴 곳이 없다
    const cluster = buf.slice(i - 1);
    if (/^\s+$/.test(cluster)) return null;         // 공백 위에는 그리지 않는다
    return { head: buf.slice(0, i - 1), cluster: cluster };
  }

  /** ^ 뒤 지수 — i 는 ^ 위치 */
  function matchScript(s, i, mark) {
    let j = i + 1;
    if (j >= s.length) return null;
    if (s[j] === "{") {
      const a = balanced(s, j, "{", "}");
      if (!a || !a.inner.trim()) return null;
      return { text: a.inner.trim(), end: a.end };
    }
    if (s[j] === "(") {
      const a = balanced(s, j, "(", ")");
      if (!a || !a.inner.trim()) return null;
      return { text: a.inner.trim(), end: a.end };
    }
    const rest = s.slice(j);
    if (mark === "^") {
      const m = /^[-+]?\d{1,4}/.exec(rest) || /^[-+]?[A-Za-z]/.exec(rest);
      if (!m) return null;
      return { text: m[0], end: j + m[0].length };
    }
    const m = /^\d{1,2}/.exec(rest) || /^[A-Za-z]/.exec(rest);
    if (!m) return null;
    return { text: m[0], end: j + m[0].length };
  }

  /** 한 줄 문자열 → 세그먼트 배열 */
  function parseSegments(text, depth) {
    const d = depth || 0;
    // JSON 에서 "\\bar" 를 잘못 이스케이프하면 \b(백스페이스)가 들어온다 → b 로 되돌린다
    const s = String(text == null ? "" : text).replace(/\u0008/g, "b");
    const segs = [];
    let buf = "";
    const flush = () => {
      if (buf) { segs.push({ k: "text", text: buf }); buf = ""; }
    };
    let i = 0;
    while (i < s.length) {
      const ch = s[i];

      if (ch === "\\") {
        const ov = matchOverMacro(s, i, d);
        if (ov) { flush(); segs.push({ k: "over", items: ov.items }); i = ov.end; continue; }
      }
      if (ch === "\\" && d < 2) {
        const f = matchFracMacro(s, i, d);
        if (f) { flush(); segs.push({ k: "frac", num: f.num, den: f.den }); i = f.end; continue; }
        const sym = matchSymbolMacro(s, i);
        if (sym) { flush(); segs.push({ k: "text", text: sym.text }); i = sym.end; continue; }
      }
      if (ch === "b" || ch === "o") {
        const ov = matchOverParen(s, i, d);
        if (ov) { flush(); segs.push({ k: "over", items: ov.items }); i = ov.end; continue; }
      }
      if (ch === "(" && d < 2) {
        const f = matchParenFrac(s, i, d);
        if (f) { flush(); segs.push({ k: "frac", num: f.num, den: f.den }); i = f.end; continue; }
      }
      if (ch === "/" && d < 2) {
        const f = matchPlainFrac(s, i, buf);
        if (f) {
          buf = buf.slice(0, buf.length - f.cut);
          flush();
          segs.push({ k: "frac", num: f.num, den: f.den });
          i = f.end;
          continue;
        }
      }
      /* 결합 윗줄(ω̄) — 앞 글자(없으면 다음 글자) 위로 올려 선을 긋는다 */
      if (isCombiningBar(ch)) {
        const part = splitLastCluster(buf);
        if (part) {
          buf = part.head;
          flush();
          segs.push({ k: "over", items: [{ k: "text", text: part.cluster }] });
          i++;
          continue;
        }
        const nx = nextCluster(s, i + 1);
        if (nx && !/^\s+$/.test(nx.text)) {
          flush();
          segs.push({ k: "over", items: [{ k: "text", text: nx.text }] });
          i = nx.end;
          continue;
        }
        i++;                                   // 그릴 글자가 없으면 버린다
        continue;
      }
      /* 미리 붙은 글자(ā ō Ō …) → 기본 글자 + 윗줄 */
      if (MACRON_LETTER[ch]) {
        flush();
        segs.push({ k: "over", items: [{ k: "text", text: MACRON_LETTER[ch] }] });
        i++;
        continue;
      }
      if (ch === "^" && s[i - 1] !== "\\" && canCarryScript(s[i - 1])) {
        const sc = matchScript(s, i, "^");
        if (sc) { flush(); segs.push({ k: "sup", text: sc.text }); i = sc.end; continue; }
      }
      if (ch === "_" && canCarryScript(s[i - 1]) && !canCarryScript(s[i - 2])) {
        const sc = matchScript(s, i, "_");
        if (sc) { flush(); segs.push({ k: "sub", text: sc.text }); i = sc.end; continue; }
      }
      buf += ch;
      i++;
    }
    flush();
    return segs;
  }

  function parseLine(text) { return parseSegments(text, 0); }

  function parseText(text) {
    return String(text == null ? "" : text).split("\n").map((ln) => parseSegments(ln, 0));
  }

  function hasMath(text) {
    return parseSegments(text, 0).some((seg) => seg.k !== "text");
  }

  /* ---------- 레이아웃 ---------- */

  function shift(op, dx, dy) {
    if (op.k === "bar") return { k: "bar", x: op.x + dx, y: op.y + dy, w: op.w, h: op.h };
    return { k: "text", text: op.text, x: op.x + dx, y: op.y + dy, font: op.font };
  }

  /** 분자·분모 안에 윗줄(over)이 있는지 — 있으면 분수선과 윗줄이 붙어 보이지 않게 간격을 더 준다 */
  function containsOver(segs) {
    return (segs || []).some((s) => s.k === "over" ||
      (s.k === "frac" && (containsOver(s.num) || containsOver(s.den))));
  }

  /**
   * 세그먼트 배열 → { ops, width, asc, desc }
   * opts: { fsize, weight, measure(text, font) }
   */
  function layoutSegs(segs, fs, o, depth) {
    const ops = [];
    const m = o.measure;
    const weight = o.weight;
    let x = 0;
    let asc = ascOf(fs);
    let desc = descOf(fs);

    for (const seg of segs) {
      if (seg.k === "text") {
        const font = fontFor(fs, weight);
        ops.push({ k: "text", text: seg.text, x: x, y: 0, font: font });
        x += m(seg.text, font);
      } else if (seg.k === "sup" || seg.k === "sub") {
        const isSup = seg.k === "sup";
        const sfs = isSup ? smallSize(fs, o.supScale, o.minSup) : smallSize(fs, o.subScale, o.minSub);
        const font = fontFor(sfs, o.smallWeight);
        const dy = isSup ? -Math.round(fs * o.supRise) : Math.round(fs * o.subDrop);
        ops.push({ k: "text", text: seg.text, x: x, y: dy, font: font });
        if (isSup) asc = Math.max(asc, -dy + ascOf(sfs));
        else desc = Math.max(desc, dy + descOf(sfs));
        x += m(seg.text, font);
      } else if (seg.k === "frac" && depth < 2) {
        const pfs = smallSize(fs, o.fracScale, o.minFrac);
        const partO = Object.assign({}, o, { weight: o.smallWeight });
        const num = layoutSegs(seg.num || [], pfs, partO, depth + 1);
        const den = layoutSegs(seg.den || [], pfs, partO, depth + 1);
        const barH = o.barThickness;
        const side = 2;                                  // 분수 좌우 여백(앞뒤 글자와 붙지 않게)
        const inner = Math.max(num.width, den.width);
        const w = inner + side * 2;
        const axis = -Math.round(fs * o.axis);
        // 1/ω̄ 처럼 분자·분모에 윗줄이 있으면 분수선과 간격을 2px 더 떼어 두 줄로 읽히게 한다
        const gap = Math.max(2, Math.round(fs * o.gap)) +
          ((containsOver(seg.num) || containsOver(seg.den)) ? 2 : 0);
        const barY = axis - Math.round(barH / 2);
        const numBase = Math.round(barY - gap - num.desc);
        const denBase = Math.round(barY + barH + gap + den.asc);
        const dxNum = x + side + Math.round((inner - num.width) / 2);
        const dxDen = x + side + Math.round((inner - den.width) / 2);
        for (const op of num.ops) ops.push(shift(op, dxNum, numBase));
        ops.push({ k: "bar", x: x + side, y: barY, w: inner, h: barH });
        for (const op of den.ops) ops.push(shift(op, dxDen, denBase));
        asc = Math.max(asc, -numBase + num.asc);
        desc = Math.max(desc, denBase + den.desc);
        x += w;
      } else if (seg.k === "over" && depth < 3) {
        /* 윗줄(바·오버라인) — 글자 위에 선을 직접 그린다. 폰트의 결합문자(ω̄)에 기대지 않는다. */
        const inner = layoutSegs(seg.items || [], fs, o, depth + 1);
        const th = Math.max(1.5, Math.round(o.overThickness || DEFAULTS.overThickness));
        const gap = Math.max(1, Math.round(fs * (o.overGap == null ? DEFAULTS.overGap : o.overGap)));
        // 글자의 실제 윗변을 알려 주면(브라우저 measureBox) 그 위에 붙인다. 모르면 어센더 기준.
        let glyphAsc = inner.asc;
        if (typeof o.measureBox === "function") {
          const box = o.measureBox(segText(seg.items || []), fontFor(fs, weight));
          if (box && box.asc > 0) glyphAsc = box.asc;
        }
        const top = -Math.round(glyphAsc + gap + th);     // 기준선 기준(위가 음수)
        for (const op of inner.ops) ops.push(shift(op, x, 0));
        const w = Math.max(4, Math.round(inner.width));
        ops.push({ k: "bar", x: Math.round(x), y: top, w: w, h: th });
        asc = Math.max(asc, -top);
        x += inner.width;
      } else {
        // 너무 깊은 중첩은 원문 그대로
        const plain = seg.k === "frac"
          ? "(" + segText(seg.num) + ")/(" + segText(seg.den) + ")"
          : (seg.k === "over" ? segText(seg.items) : "?" + (seg.text || ""));
        const font = fontFor(fs, weight);
        ops.push({ k: "text", text: plain, x: x, y: 0, font: font });
        x += m(plain, font);
      }
    }
    return { ops: ops, width: x, asc: asc, desc: desc };
  }

  function segText(segs) {
    return (segs || []).map((s) => {
      if (s.k === "over") return segText(s.items);
      if (s.k === "text" || s.k === "sup" || s.k === "sub") return s.text;
      return "(" + segText(s.num) + ")/(" + segText(s.den) + ")";
    }).join("");
  }

  function layout(segs, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const fs = o.fsize = Math.max(8, Math.round(o.fsize || DEFAULTS.fsize));
    const measure = typeof o.measure === "function" ? o.measure : defaultMeasure;
    o.measure = measure;
    return layoutSegs(segs || [], fs, o, 0);
  }

  /** 폭이 좁은 환경(테스트)용 대략 자폭 */
  function defaultMeasure(text, font) {
    const m = /(\d+(?:\.\d+)?)px/.exec(font || "");
    const px = m ? parseFloat(m[1]) : 17;
    let w = 0;
    for (const ch of String(text)) w += /[\uac00-\ud7af\u3131-\u318e]/.test(ch) ? px : px * 0.56;
    return w;
  }

  /* ---------- 줄바꿈 ---------- */

  function unitOfSeg(seg, fs, o) {
    return { segs: [seg], lay: layoutSegs([seg], fs, o, 0), space: false };
  }

  function unitOfText(ch, fs, o) {
    return {
      segs: [{ k: "text", text: ch }],
      lay: layoutSegs([{ k: "text", text: ch }], fs, o, 0),
      space: ch === " "
    };
  }

  /** 글자 단위로 쪼개되 지수·아래첨자는 앞 글자에 붙이고 분수는 통째로 둔다 */
  function toUnits(segs, fs, o) {
    const units = [];
    for (const seg of segs) {
      if (seg.k === "text") {
        for (const ch of seg.text) units.push(unitOfText(ch, fs, o));
      } else if ((seg.k === "sup" || seg.k === "sub") && units.length) {
        const last = units[units.length - 1];
        last.segs.push(seg);
        last.lay = layoutSegs(last.segs, fs, o, 0);
      } else {
        units.push(unitOfSeg(seg, fs, o));
      }
    }
    return units;
  }

  function buildLine(units) {
    const ops = [];
    let x = 0;
    let asc = 0;
    let desc = 0;
    for (const u of units) {
      for (const op of u.lay.ops) ops.push(shift(op, x, 0));
      x += u.lay.width;
      asc = Math.max(asc, u.lay.asc);
      desc = Math.max(desc, u.lay.desc);
    }
    return { k: "math", ops: ops, width: x, asc: asc, desc: desc };
  }

  /**
   * 세그먼트 배열 → [{ ops, width, asc, desc }] (폭 maxW 이내로 줄바꿈)
   * opts: { fsize, weight, measure }
   */
  function wrap(segs, maxW, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const fs = o.fsize = Math.max(8, Math.round(o.fsize || DEFAULTS.fsize));
    o.measure = typeof o.measure === "function" ? o.measure : defaultMeasure;
    const width = Math.max(40, maxW || 360);
    const units = toUnits(segs || [], fs, o);
    const lines = [];
    let cur = [];
    let curW = 0;
    const push = () => { if (cur.length) { lines.push(buildLine(cur)); cur = []; curW = 0; } };

    for (const u of units) {
      if (cur.length && curW + u.lay.width > width) {
        // 마지막 공백에서 끊는다(영문 문장이 단어 중간에서 잘리지 않게)
        let cut = -1;
        for (let k = cur.length - 1; k >= 0; k--) if (cur[k].space) { cut = k; break; }
        if (cut > 0) {
          const rest = cur.slice(cut + 1);
          cur = cur.slice(0, cut);
          push();
          for (const r of rest) { cur.push(r); curW += r.lay.width; }
          if (curW + u.lay.width > width) push();
        } else {
          push();
        }
      }
      if (!cur.length && u.space) continue;     // 줄 앞 공백은 버린다
      cur.push(u);
      curW += u.lay.width;
    }
    push();
    if (!lines.length) lines.push({ k: "math", ops: [], width: 0, asc: ascOf(fs), desc: descOf(fs) });
    return lines;
  }

  root.C15Math = {
    DEFAULTS: DEFAULTS,
    fontFor: fontFor,
    parseLine: parseLine,
    parseText: parseText,
    hasMath: hasMath,
    layout: layout,
    wrap: wrap,
    defaultMeasure: defaultMeasure
  };
})(typeof window !== "undefined" ? window : globalThis);
