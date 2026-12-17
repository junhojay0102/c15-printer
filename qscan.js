/*! C15 라벨 프린터 · 문제 코드(QR 스캔)
 *  answer-plz(https://junhojay0102.github.io/answer-plz/) 의 공개 문항 데이터에서
 *  QR/코드 하나로 문제·해설 라벨을 만든다. DOM 없이 순수 함수만 두고,
 *  브라우저(index.html)와 테스트(tools/test_features.py)가 같이 쓴다.
 *
 *  C15QScan.normalizeCode("?q=G-08")   → "G-08"   (URL·소문자·붙여쓰기도 받는다)
 *  C15QScan.datasetFor("LT-15")        → { id, label, prefix, url }  | null
 *  C15QScan.findItem(payload, "G-08")  → 문항 객체 | null
 *  C15QScan.labelOf(item, code, part)  → { code, title, body, figure, answer, summary }
 *  C15QScan.decode(imageData, opts)    → Promise<string>  (BarcodeDetector → jsQR 폴백)
 */
(function (root) {
  "use strict";

  const SITE = "https://junhojay0102.github.io/answer-plz/";

  /* 문항 코드 접두어 → 데이터 파일. answer-plz 저장소의 solutions.json(레벨테스트) ·
     wb1_solutions.json(1권 도형) 두 벌이 공개돼 있다. */
  const DATASETS = [
    { id: "wb1", prefix: "G", label: "1권 도형 60제", url: SITE + "wb1_solutions.json" },
    { id: "lt", prefix: "LT", label: "레벨테스트 30제", url: SITE + "solutions.json" }
  ];

  function pad2(n) {
    n = parseInt(n, 10);
    if (!isFinite(n) || n < 0) return "";
    return n < 10 ? "0" + n : String(n);
  }

  /** QR 속 주소 → 문항 코드. ?q=G-08 · ?code=LT-15 · 경로형 URL 모두 받는다. */
  function codeFromUrl(text) {
    const s = String(text == null ? "" : text).trim();
    if (!s) return "";
    let q = null;
    try { q = new URL(s, SITE).searchParams; } catch { q = null; }
    if (q) {
      const v = q.get("q") || q.get("code") || "";
      if (v) return String(v).trim();
    }
    const m = /[?&](?:q|code)=([^&#\s]+)/i.exec(s);
    if (m) {
      try { return decodeURIComponent(m[1]).trim(); } catch { return m[1].trim(); }
    }
    return "";
  }

  /** 사용자가 적은 글자·QR 내용 → 정규화된 코드("G-08" · "LT-15"). 모르면 "". */
  function normalizeCode(raw) {
    let s = String(raw == null ? "" : raw).trim();
    if (!s) return "";
    if (/^https?:/i.test(s) || /[?&](?:q|code)=/i.test(s) || /answer-plz/i.test(s)) {
      s = codeFromUrl(s);
      if (!s) return "";
    }
    s = s.replace(/\s+/g, "").replace(/^[#,]+/, "");
    const m = /^([A-Za-z]{1,3})-?(\d{1,3})$/.exec(s);
    if (!m) return "";
    const prefix = m[1].toUpperCase();
    if (!DATASETS.some((d) => d.prefix === prefix)) return "";
    return prefix + "-" + pad2(m[2]);
  }

  function datasetFor(code) {
    const c = normalizeCode(code);
    if (!c) return null;
    const prefix = c.split("-")[0];
    return DATASETS.filter((d) => d.prefix === prefix)[0] || null;
  }

  function solutionUrl(code) {
    const c = normalizeCode(code);
    return c ? SITE + "?q=" + encodeURIComponent(c) : SITE;
  }

  /** 데이터 파일 payload → 문항 배열 ({items:[…]} · {items:{…}} · 배열 모두) */
  function itemsOf(payload) {
    const p = payload;
    if (!p) return [];
    if (Array.isArray(p)) return p.filter((x) => x && typeof x === "object");
    if (Array.isArray(p.items)) return p.items.filter((x) => x && typeof x === "object");
    if (p.items && typeof p.items === "object") {
      return Object.keys(p.items).map((k) => p.items[k]).filter((x) => x && typeof x === "object");
    }
    if (Array.isArray(p.problems)) return p.problems.filter((x) => x && typeof x === "object");
    return [];
  }

  function findItem(payload, code) {
    const c = normalizeCode(code);
    if (!c) return null;
    const list = itemsOf(payload);
    for (let i = 0; i < list.length; i++) {
      if (normalizeCode(list[i].code) === c) return list[i];
    }
    return null;
  }

  /** item.figure("wb1fig/g01.png") → 절대 주소 */
  function figureUrl(item) {
    const f = String((item && item.figure) || "").trim();
    if (!f) return "";
    if (/^https?:/i.test(f)) return f;
    if (/^data:/i.test(f)) return f;
    return SITE + f.replace(/^\.?\//, "");
  }

  function labelTitle(item, code) {
    const it = item || {};
    const t = String(it.labelTitle || "").trim();
    if (t) return t;
    const c = normalizeCode(code || it.code) || String(it.code || "").trim();
    const summary = String(it.summary || "").trim();
    if (c && summary) return c + " · " + summary;
    return c || summary || "문제 라벨";
  }

  /** 라벨 본문 — part:"label" 은 해설(답+풀이 요약), "question" 은 문제 원문 */
  function labelBody(item, part) {
    const it = item || {};
    if (part === "question") return String(it.question || it.summary || "").trim();
    const body = String(it.labelBody || "").trim();
    if (body) return body;
    const lines = [];
    if (String(it.answer || "").trim()) lines.push("답: " + String(it.answer).trim());
    const steps = Array.isArray(it.steps) ? it.steps : [];
    for (const s of steps) {
      const t = String(s == null ? "" : s).trim();
      if (t) lines.push(t);
    }
    if (!lines.length && String(it.detail || "").trim()) lines.push(String(it.detail).trim());
    return lines.join("\n");
  }

  function labelOf(item, code, part) {
    const it = item || {};
    return {
      code: normalizeCode(code || it.code) || String(it.code || "").trim(),
      title: labelTitle(it, code),
      body: labelBody(it, part),
      figure: figureUrl(it),
      answer: String(it.answer || "").trim(),
      summary: String(it.summary || "").trim()
    };
  }

  /* ---------------- QR 디코드 (BarcodeDetector 없으면 jsQR) ---------------- */

  /**
   * jsQR 은 가로·세로가 8의 배수인 픽셀 배열을 기대한다(아니면 가장자리 영역에서
   * 범위를 넘어간다). 흰색으로 채워 8의 배수로 늘린 새 버퍼를 돌려준다.
   */
  function pad8(img) {
    const iw = Math.max(1, (img && img.width) | 0);
    const ih = Math.max(1, (img && img.height) | 0);
    const src = (img && img.data) || new Uint8ClampedArray(iw * ih * 4);
    const pw = Math.ceil(iw / 8) * 8;
    const ph = Math.ceil(ih / 8) * 8;
    if (pw === iw && ph === ih) return { width: iw, height: ih, data: src };
    const out = new Uint8ClampedArray(pw * ph * 4);
    for (let i = 0; i < out.length; i += 4) {
      out[i] = 255; out[i + 1] = 255; out[i + 2] = 255; out[i + 3] = 255;
    }
    for (let y = 0; y < ih; y++) {
      for (let x = 0; x < iw; x++) {
        const o = (y * pw + x) * 4;
        const i = (y * iw + x) * 4;
        out[o] = src[i]; out[o + 1] = src[i + 1]; out[o + 2] = src[i + 2];
        out[o + 3] = src[i + 3] == null ? 255 : src[i + 3];
      }
    }
    return { width: pw, height: ph, data: out };
  }

  /** jsQR(순수 JS 디코더)로 픽셀 배열 → 글자. 못 읽으면 "" */
  function decodeWithJsQR(img, decoder, opts) {
    const dec = decoder || root.jsQR;
    if (typeof dec !== "function") return "";
    const p = pad8(img);
    let r = null;
    try {
      r = dec(p.data, p.width, p.height, {
        inversionAttempts: (opts && opts.inversionAttempts) || "attemptBoth"
      });
    } catch {
      r = null;
    }
    return r && r.data ? String(r.data) : "";
  }

  /** BarcodeDetector.detect() 결과 배열 → 첫 글자 */
  function parseDetections(list) {
    const arr = list || [];
    for (const d of arr) {
      const v = d && (d.rawValue != null ? d.rawValue : d.rawData);
      if (v) return String(v);
    }
    return "";
  }

  /**
   * 픽셀 배열 → Promise<QR 글자>
   *  1) opts.detector(BarcodeDetector)가 있고 읽으면 그 값
   *  2) 아니면 jsQR 폴백
   *  3) 둘 다 실패하면 한국어 오류를 던진다.
   */
  async function decode(img, opts) {
    const o = opts || {};
    if (o.detector) {
      try {
        const got = parseDetections(await o.detector.detect(o.detectorSource || img));
        if (got) return got;
      } catch { /* 아래 jsQR 로 폴백 */ }
    }
    const text = decodeWithJsQR(img, o.decoder, o);
    if (text) return text;
    throw new Error("QR을 읽지 못했어. QR이 화면 가운데에 크게 오게 다시 맞춰 줘.");
  }

  root.C15QScan = {
    SITE, DATASETS,
    pad2, codeFromUrl, normalizeCode, datasetFor, solutionUrl,
    itemsOf, findItem, figureUrl, labelTitle, labelBody, labelOf,
    pad8, decodeWithJsQR, parseDetections, decode
  };
})(typeof window !== "undefined" ? window : globalThis);
