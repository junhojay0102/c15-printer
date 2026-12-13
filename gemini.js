/*! C15 라벨 프린터 · Gemini Flash 연동 (REST 직접 호출)
 *  API 키는 호출할 때마다 인자로 받는다. 이 파일에는 키가 없다.
 *  DOM 없이 fetch 만 주입해서 쓸 수 있다(index.html 과 테스트가 같이 쓴다).
 */
(function (root) {
  "use strict";

  const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models/";
  // 2026-12-13 기준 활성 무료 티어 모델. 2.5 Flash 계열은 2026-10-20 은퇴(no longer available).
  const DEFAULT_MODEL = "gemini-3.5-flash-lite";
  const MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash", "gemini-flash-latest"];

  const PROBLEM_PROMPT = [
    "너는 한국 수학 문제집 사진을 라벨로 다시 뽑는 도우미야.",
    "사진에서 손글씨 풀이·동그라미·체크·밑줄·낙서·형광펜 표시는 모두 무시하고, 인쇄된 문제 본문과 수식만 정확히 옮겨 적어.",
    "규칙:",
    "- 문제 번호와 배점이 있으면 그대로 포함해.",
    "- 수식은 한 줄 텍스트로 읽히게 써. 위첨자는 ^ (예: x^2, 2^10), 루트는 √, 분수는 (a)/(b), 부등호는 ≤ ≥ 로.",
    "- 원문에 없는 내용은 만들지 말고, 읽을 수 없는 글자는 □ 로 표시해.",
    "- 문제는 실제 구조대로 2~5줄로 줄바꿈해.",
    "- 힌트는 20자 이내 핵심 한 줄. 첫 식이나 키워드 하나만 짚고 정답은 쓰지 마. (라벨 세로 길이를 줄이는 용도)",
    "- 출력은 아래 형식의 JSON 객체 하나만. 설명·코드블록 없이 JSON 만.",
    '{"problem": "정리한 문제", "hint": "20자 이내 한 줄 힌트"}'
  ].join("\n");

  const WORDS_PROMPT = [
    "이 사진은 영어 단어장(단어와 뜻이 적힌 시험지·노트)이야.",
    "사진에서 단어와 그 핵심 뜻만 뽑아 줘. 예문·발음기호·품사 설명은 버리고 뜻은 15자 이내로 짧게.",
    "손글씨·체크·밑줄 표시는 무시하고 인쇄된 단어만. 읽을 수 없는 단어는 넣지 마.",
    "- 순서는 사진에 나온 그대로.",
    "- 같은 단어는 한 번만.",
    "- 출력은 아래 형식의 JSON 객체 하나만. 설명·코드블록 없이 JSON 만.",
    '{"words": [{"word": "apple", "meaning": "사과"}]}'
  ].join("\n");

  function buildPrompt(opts) {
    const o = opts || {};
    if (o.words) return WORDS_PROMPT;
    if (o.hintOnly) {
      return [
        "이 사진은 수학 문제야. 문제를 풀 때 막 시작하는 학생에게 줄 힌트 한 줄만 만들어 줘.",
        "정답은 쓰지 말고, 어떤 개념·식을 먼저 떠올리면 되는지만 20자 이내로.",
        "출력은 JSON 하나만:",
        '{"hint": "20자 이내 한 줄 힌트"}'
      ].join("\n");
    }
    if (o.includeHint === false) {
      return PROBLEM_PROMPT.replace('- 힌트는 20자 이내 핵심 한 줄. 첫 식이나 키워드 하나만 짚고 정답은 쓰지 마. (라벨 세로 길이를 줄이는 용도)\n', "")
        .replace('{"problem": "정리한 문제", "hint": "20자 이내 한 줄 힌트"}', '{"problem": "정리한 문제", "hint": ""}');
    }
    return PROBLEM_PROMPT;
  }

  function makeBody(opts) {
    const o = opts || {};
    const parts = [{ text: String(o.prompt || "") }];
    if (o.imageBase64) {
      parts.push({ inline_data: { mime_type: o.mime || "image/png", data: String(o.imageBase64) } });
    }
    // Gemini 3.x(3.1/3.5/3.6) 호환:
    //  - temperature·topP·topK 는 deprecated(무시되고, 다음 세대엔 400). 보내지 않는다.
    //  - thinkingConfig(thinking_budget)도 보내지 않는다. 3.x 는 thinkingLevel 이고
    //    둘을 같이 보내면 400 INVALID_ARGUMENT. 3.5 Flash-Lite 기본값(MINIMAL)이
    //    JSON 추출에 적합하다.
    //  - responseMimeType: "application/json" 은 그대로 지원된다.
    return {
      contents: [{ role: "user", parts }],
      generationConfig: {
        maxOutputTokens: 2048,
        responseMimeType: "application/json"
      }
    };
  }

  function endpoint(model) {
    return API_BASE + encodeURIComponent(model || DEFAULT_MODEL) + ":generateContent";
  }

  /** Gemini 응답 JSON → 모델이 쓴 텍스트 */
  function extractText(payload) {
    const p = payload || {};
    if (p.promptFeedback && p.promptFeedback.blockReason) {
      throw new Error("Gemini가 이 사진을 처리하지 않았어 (차단 사유: " + p.promptFeedback.blockReason + "). 다른 사진으로 다시 해 봐.");
    }
    const cand = (p.candidates || [])[0];
    if (!cand) throw new Error("Gemini가 빈 답을 보냈어. 잠시 뒤 다시 시도해 줘.");
    const parts = (cand.content && cand.content.parts) || [];
    const text = parts.map((x) => (x && typeof x.text === "string" ? x.text : "")).join("").trim();
    if (!text) {
      const reason = cand.finishReason || "";
      throw new Error("Gemini 답이 비어 있어" + (reason ? " (finishReason: " + reason + ")" : "") + ". 다시 시도해 줘.");
    }
    return text;
  }

  /** 코드펜스·앞뒤 설명이 섞여도 첫 JSON 객체를 뽑아낸다 */
  function firstJsonObject(text) {
    const s = String(text || "");
    for (let i = 0; i < s.length; i++) {
      if (s[i] !== "{") continue;
      let depth = 0, inStr = false, esc = false;
      for (let j = i; j < s.length; j++) {
        const c = s[j];
        if (inStr) {
          if (esc) esc = false;
          else if (c === "\\") esc = true;
          else if (c === '"') inStr = false;
        } else if (c === '"') inStr = true;
        else if (c === "{") depth++;
        else if (c === "}") {
          depth--;
          if (depth === 0) return s.slice(i, j + 1);
        }
      }
    }
    return null;
  }

  /**
   * 모델 답 → { problem, hint, parsed }
   * JSON 이 아니면 글 전체를 문제로 쓰고 parsed=false 로 알린다.
   */
  function parseResult(text) {
    const raw = String(text || "").trim();
    if (!raw) throw new Error("Gemini 답이 비어 있어. 다시 시도해 줘.");
    const jsonSrc = firstJsonObject(raw);
    if (jsonSrc) {
      try {
        const obj = JSON.parse(jsonSrc);
        const problem = String(obj.problem || obj.문제 || obj.question || "").trim();
        const hint = String(obj.hint || obj.힌트 || "").trim();
        if (problem || hint) return { problem, hint, parsed: true };
      } catch { /* 아래 폴백 */ }
    }
    // 코드펜스만 벗겨 낸 평문
    const plain = raw.replace(/^```[a-zA-Z]*\s*/, "").replace(/```\s*$/, "").trim();
    return { problem: plain, hint: "", parsed: false };
  }

  /**
   * 단어장 답 → { words: [{ word, meaning }], parsed, text }
   * JSON 이 아니면 words=[] · text 에 원문을 담아 호출한 쪽이 C15Words.parse 로 폴백한다.
   */
  function parseWordsResult(text) {
    const raw = String(text || "").trim();
    if (!raw) throw new Error("Gemini 답이 비어 있어. 다시 시도해 줘.");
    const jsonSrc = firstJsonObject(raw);
    let arr = null;
    if (jsonSrc) {
      try {
        const obj = JSON.parse(jsonSrc);
        if (Array.isArray(obj)) arr = obj;
        else if (obj && typeof obj === "object") arr = obj.words || obj.단어 || obj.list || obj.items || null;
      } catch { /* 아래 폴백 */ }
    } else {
      // 최상위가 객체가 아니라 배열만 온 경우도 받아 준다
      try {
        const obj = JSON.parse(raw);
        if (Array.isArray(obj)) arr = obj;
      } catch { /* 평문 폴백 */ }
    }
    const words = [];
    const seen = Object.create(null);
    if (Array.isArray(arr)) {
      for (const it of arr) {
        let word = "", meaning = "";
        if (typeof it === "string") word = it;
        else if (it && typeof it === "object") {
          word = String(it.word || it.단어 || it.en || it.english || "");
          meaning = String(it.meaning || it.뜻 || it.ko || it.korean || "");
        }
        word = word.trim();
        meaning = meaning.trim();
        if (!word) continue;
        const key = word.toLowerCase();
        if (seen[key]) continue;
        seen[key] = 1;
        words.push({ word, meaning });
      }
    }
    return { words, parsed: words.length > 0, text: words.length ? "" : raw };
  }

  function bodyMessage(status, bodyText) {
    const t = String(bodyText || "");
    try {
      const j = JSON.parse(t);
      if (j && j.error && j.error.message) return String(j.error.message);
    } catch { /* 평문 */ }
    return t.slice(0, 200);
  }

  /** 상태 코드 → 사용자가 바로 알 수 있는 한국어 안내 */
  function errorMessage(status, bodyText) {
    const detail = bodyMessage(status, bodyText);
    const has = (re) => re.test(detail);
    const tail = detail ? " (" + detail.replace(/\s+/g, " ").slice(0, 140) + ")" : "";
    if (status === 400) {
      if (has(/api key|API_KEY|key not valid|invalid key/i)) {
        return "Gemini API 키가 올바르지 않은 것 같아. aistudio.google.com/apikey 에서 키를 다시 확인해 줘."
          + tail;
      }
      if (/no longer available|not found|deprecated|not supported|unsupported/i.test(detail)) {
        return "이 모델은 지금 쓸 수 없어(모델이 바뀌었을 수 있어). 다른 모델도 자동으로 시도했지만 모두 실패했어." + tail;
      }
      return "Gemini 요청 형식이 맞지 않았어. 사진을 다시 올려서 한 번 더 시도해 줘." + tail;
    }
    if (status === 401 || status === 403) {
      return "이 API 키로는 이 모델을 쓸 수 없어(권한·지역 제한). AI Studio에서 새 키를 만들어 봐." + tail;
    }
    if (status === 404) {
      return "이 모델 이름을 찾지 못했어(은퇴·개편). 다른 모델로도 안 돼서 멈췄어. 잠시 뒤 다시 시도해 줘." + tail;
    }
    if (status === 429) {
      return "Gemini 무료 사용량(분당·일일 한도)을 넘었어. 1~2분 뒤에 다시 시도해 줘." + tail;
    }
    if (status === 413) return "사진이 너무 커. 자르기로 문제 부분만 남기고 다시 시도해 줘." + tail;
    if (status === 500 || status === 502 || status === 503 || status === 504) {
      return "Gemini 서버가 잠시 붐비고 있어. 10~20초 뒤에 다시 시도해 줘." + tail;
    }
    return "Gemini 오류(" + status + ")." + tail;
  }

  /** 다시 다른 모델로 시도할 만한 오류인지 (모델 은퇴·이름 변경·권한/한도) */
  const MODEL_SWITCH_RE = /no longer available|not found|deprecated|not supported|unsupported|permission|does not have access/i;

  function isModelError(status, detail) {
    if (status === 404) return true;
    if (status === 400 || status === 403 || status === 410) return MODEL_SWITCH_RE.test(String(detail || ""));
    return false;
  }

  async function request(opts) {
    const o = opts || {};
    const apiKey = String(o.apiKey || "").trim();
    if (!apiKey) throw new Error("Gemini API 키가 없어. AI Studio에서 무료 키를 만들어 붙여 넣어 줘.");
    const model = o.model || DEFAULT_MODEL;
    const fetchImpl = o.fetchImpl || root.fetch;
    if (!fetchImpl) throw new Error("이 브라우저에서는 네트워크 요청을 할 수 없어.");
    let res;
    try {
      res = await fetchImpl(endpoint(model), {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(makeBody(o))
      });
    } catch (e) {
      throw new Error("Gemini에 연결하지 못했어. 인터넷 연결을 확인해 줘. (" + (e && e.message ? e.message : e) + ")");
    }
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(errorMessage(res.status, text));
      err.status = res.status;
      err.detail = bodyMessage(res.status, text);
      err.body = text;
      throw err;
    }
    let payload;
    try { payload = JSON.parse(text); } catch { throw new Error("Gemini 답을 해석하지 못했어. 다시 시도해 줘."); }
    const result = o.parseWords
      ? parseWordsResult(extractText(payload))
      : parseResult(extractText(payload));
    return { ...result, model };
  }

  /** 고른 모델 → 다른 모델 순서로 자동 폴백 (모델 없음/한도 초과일 때) */
  async function requestWithFallback(opts) {
    const o = opts || {};
    const first = o.model || DEFAULT_MODEL;
    const order = [first].concat(MODELS.filter((m) => m !== first));
    let lastErr = null;
    for (const model of order) {
      try {
        const r = await request({ ...o, model });
        return { ...r, fallback: model !== first, tried: model };
      } catch (e) {
        lastErr = e;
        const retryable = isModelError(e.status, e.detail) || e.status === 429;
        if (!retryable) throw e;
      }
    }
    throw lastErr || new Error("Gemini 호출에 실패했어.");
  }

  root.C15Gemini = {
    API_BASE, DEFAULT_MODEL, MODELS,
    buildPrompt, makeBody, endpoint, extractText, firstJsonObject,
    parseResult, parseWordsResult, errorMessage, isModelError, request, requestWithFallback
  };
})(typeof window !== "undefined" ? window : globalThis);
