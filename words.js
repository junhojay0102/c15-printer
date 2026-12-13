/*! C15 라벨 프린터 · 영단어 라벨 (파싱 · 레이아웃)
 *  DOM 없이 순수 함수만 둔다. 브라우저와 테스트가 같이 쓴다.
 *
 *  C15Words.parse(text)            여러 줄 단어장 → [{ word, meaning }]
 *  C15Words.toLines(items)         [{ word, meaning }] → "apple - 사과" 줄들
 *  C15Words.plan(items, opts)      { style, height, ops }  (ops 는 캔버스 그리기 명령)
 *  C15Words.STYLES                 ["list", "cards"]
 *
 *  plan ops:
 *    { k: "text", text, x, y, font, align }
 *    { k: "box",  x, y, size }                 체크박스 네모
 *    { k: "dot",  x0, y, x1, gap, len }        얇은 점선
 *    { k: "cut",  y }                          ✂ 절취선
 */
(function (root) {
  "use strict";

  const STYLES = ["list", "cards"];

  /* ---------- 파싱 ---------- */
  const BULLET = /^[\s•·*※◦‣]+/;
  const NUMBERING = /^\d{1,3}\s*[.)]\s+/;
  const hasHangul = (s) => /[\uac00-\ud7af\u3131-\u318e]/.test(s);
  const looksWord = (s) => /^[A-Za-z][A-Za-z'’.\- ]*$/.test(s);

  /** 줄 하나를 { word, meaning } 로. 구분자는 콜론·탭·두 칸 이상·쉼표·슬래시·" - " 순서로 본다. */
  function parseLine(raw) {
    let line = String(raw == null ? "" : raw).replace(/\u00a0/g, " ").trim();
    if (!line) return null;
    line = line.replace(BULLET, "").replace(NUMBERING, "").trim();
    if (!line) return null;

    const pairs = [
      /\s*[:：]\s*/,          // apple : 사과
      /\t+/,                   // apple<TAB>사과
      /\s{2,}/,                // apple   사과
      /\s*[,，]\s*/,           // apple, 사과
      /\s+[/|]\s+/,            // apple / 사과
      /\s+[-–—]\s+/,           // apple - 사과
    ];
    for (const re of pairs) {
      const m = re.exec(line);
      if (!m || m.index <= 0) continue;
      const word = line.slice(0, m.index).trim();
      const meaning = line.slice(m.index + m[0].length).trim();
      if (word && meaning) return { word, meaning };
      if (word && !meaning) return { word, meaning: "" };
    }

    // 붙여 쓴 "apple-사과" (오른쪽에 한글이 있을 때만 하이픈을 구분자로 인정)
    let m = /^([A-Za-z][A-Za-z'’.\- ]*?)\s*[-–—]\s*(.+)$/.exec(line);
    if (m && hasHangul(m[2]) && m[1].trim()) {
      return { word: m[1].trim(), meaning: m[2].trim() };
    }

    // "apple 사과" — 앞은 영단어, 뒤에 한글이 있을 때만
    m = /^([A-Za-z][A-Za-z'’.\-]*)\s+(\S.*)$/.exec(line);
    if (m && hasHangul(m[2])) return { word: m[1].trim(), meaning: m[2].trim() };

    // 구분자가 없으면 통째로 단어 (뜻 없이 출력)
    return { word: line, meaning: "" };
  }

  /** 여러 줄 → [{ word, meaning }]. 같은 단어는 한 번만(먼저 나온 뜻을 살리고 빈 뜻은 채운다). */
  function parse(text) {
    const out = [];
    const index = new Map();
    for (const raw of String(text == null ? "" : text).split(/\r?\n/)) {
      const item = parseLine(raw);
      if (!item) continue;
      const key = item.word.toLowerCase();
      if (index.has(key)) {
        const prev = out[index.get(key)];
        if (!prev.meaning && item.meaning) prev.meaning = item.meaning;
        continue;
      }
      index.set(key, out.length);
      out.push(item);
    }
    return out;
  }

  function toLines(items) {
    return (items || [])
      .filter((it) => it && (it.word || it.meaning))
      .map((it) => (it.meaning ? `${it.word} - ${it.meaning}` : String(it.word || "")))
      .join("\n");
  }

  /* ---------- 글자 폭 ---------- */
  /** 캔버스 없이 쓰는 근사 측정 (한글·CJK 1em, 나머지 0.56em) */
  function defaultMeasure(text, font) {
    const m = /(\d+(?:\.\d+)?)px/.exec(String(font || ""));
    const size = m ? parseFloat(m[1]) : 12;
    let w = 0;
    for (const ch of String(text == null ? "" : text)) {
      w += /[\u1100-\u11ff\u2e80-\u9fff\ua960-\ua97f\uac00-\ud7af\uff00-\uff60]/.test(ch) ? size : size * 0.56;
    }
    return w;
  }

  /** 폭에 맞춰 줄바꿈 (한글은 글자 단위, 영문은 낱말 단위 우선) */
  function wrapByMeasure(text, maxW, font, measure) {
    const s = String(text == null ? "" : text);
    if (!s) return [];
    const tokens = s.split(/(\s+)/).filter((t) => t !== "");
    const lines = [];
    let cur = "";
    const push = () => { if (cur.trim()) lines.push(cur.trim()); cur = ""; };
    for (const tk of tokens) {
      if (!cur && /^\s+$/.test(tk)) continue;
      if (measure(cur + tk, font) <= maxW) { cur += tk; continue; }
      if (cur.trim()) { push(); if (/^\s+$/.test(tk)) continue; cur = tk; }
      // 낱말 하나가 폭보다 길면 글자로 자른다
      if (measure(cur, font) > maxW) {
        let piece = "";
        for (const ch of cur) {
          if (measure(piece + ch, font) > maxW && piece) { lines.push(piece); piece = ch; }
          else piece += ch;
        }
        cur = piece;
      }
    }
    push();
    return lines.length ? lines : [s];
  }

  /* ---------- 레이아웃 ---------- */
  const W = 384;

  function planList(items, o, measure) {
    const pad = o.pad;
    const width = o.width;
    const maxW = width - pad * 2;
    const ops = [];
    let y = pad;

    if (o.title) {
      ops.push({ k: "text", text: o.title, x: pad, y, font: "800 13px Pretendard, sans-serif", align: "left" });
      y += 18;
      ops.push({ k: "dot", x0: pad, y, x1: width - pad, gap: 5, len: 3 });
      y += 8;
    }

    const base = o.wordSize || 16;
    const meanBase = o.meanSize || 13;
    const boxSize = 11;
    const indent = pad + boxSize + 7;
    const limit = maxW - (indent - pad);

    items.forEach((item, i) => {
      let ws = base;
      let font = `800 ${ws}px Pretendard, sans-serif`;
      while (ws > 11 && measure(item.word || "", font) > limit) {
        ws -= 1;
        font = `800 ${ws}px Pretendard, sans-serif`;
      }
      const wordW = Math.min(measure(item.word || "", font), limit);
      const lineH = Math.max(Math.round(base * 1.35), ws + 5);

      ops.push({ k: "box", x: pad, y: y + Math.round((lineH - boxSize) / 2) - 1, size: boxSize });
      ops.push({ k: "text", text: item.word || "", x: indent, y, font, align: "left" });

      if (item.meaning) {
        const mFont = `600 ${meanBase}px Pretendard, sans-serif`;
        const room = width - pad - (indent + wordW + 10);
        if (measure(item.meaning, mFont) <= room) {
          ops.push({ k: "text", text: item.meaning, x: width - pad, y: y + Math.max(0, ws - meanBase + 1), font: mFont, align: "right" });
        } else {
          const lines = wrapByMeasure(item.meaning, maxW - (indent - pad), mFont, measure).slice(0, 3);
          lines.forEach((ln) => {
            y += lineH;
            ops.push({ k: "text", text: ln, x: indent, y, font: mFont, align: "left" });
          });
        }
      }
      y += lineH + 1;
      if (i < items.length - 1) {
        ops.push({ k: "dot", x0: pad, y, x1: width - pad, gap: 5, len: 2 });
        y += 7;
      }
    });

    return { style: "list", height: Math.max(96, y + pad), ops };
  }

  function planCards(items, o, measure) {
    const pad = o.pad;
    const width = o.width;
    const maxW = width - pad * 2;
    const ops = [];
    let y = pad;

    if (o.title) {
      ops.push({ k: "text", text: o.title, x: pad, y, font: "800 13px Pretendard, sans-serif", align: "left" });
      y += 18;
      ops.push({ k: "dot", x0: pad, y, x1: width - pad, gap: 5, len: 3 });
      y += 8;
    }

    const base = o.wordSize || 26;
    const meanBase = o.meanSize || 13;

    items.forEach((item, i) => {
      let ws = base;
      let font = `800 ${ws}px Pretendard, sans-serif`;
      while (ws > 14 && measure(item.word || "", font) > maxW) {
        ws -= 1;
        font = `800 ${ws}px Pretendard, sans-serif`;
      }
      ops.push({ k: "text", text: item.word || "", x: Math.round(width / 2), y, font, align: "center" });
      y += ws + 7;

      // 반 접어 뜻을 가리는 접는 선
      ops.push({ k: "dot", x0: pad, y, x1: width - pad, gap: 6, len: 3 });
      y += 8;

      if (item.meaning) {
        const mFont = `600 ${meanBase}px Pretendard, sans-serif`;
        const lines = wrapByMeasure(item.meaning, maxW, mFont, measure).slice(0, 3);
        lines.forEach((ln) => {
          ops.push({ k: "text", text: ln, x: Math.round(width / 2), y, font: mFont, align: "center" });
          y += Math.round(meanBase * 1.55);
        });
      }
      y += 6;

      if (i < items.length - 1) {
        ops.push({ k: "cut", y });
        y += 14;
      }
    });

    return { style: "cards", height: Math.max(96, y + pad), ops };
  }

  /**
   * items → { style, height, ops }
   * opts: { style:"list"|"cards", width:384, pad:12, title:"", wordSize, meanSize, measure(text,font) }
   */
  function plan(items, opts) {
    const o = Object.assign({}, opts || {});
    o.style = STYLES.indexOf(o.style) >= 0 && o.style !== "list" ? "cards" : "list";
    o.width = Math.max(120, Math.round(o.width || W));
    o.pad = o.pad == null ? 12 : Math.max(0, o.pad);
    const measure = typeof o.measure === "function" ? o.measure : defaultMeasure;
    const list = (items || []).filter((it) => it && (it.word || it.meaning));
    if (!list.length) return { style: o.style, height: 0, ops: [] };
    return o.style === "cards" ? planCards(list, o, measure) : planList(list, o, measure);
  }

  root.C15Words = { STYLES, parse, parseLine, toLines, plan, wrapByMeasure, defaultMeasure };
})(typeof window !== "undefined" ? window : globalThis);
