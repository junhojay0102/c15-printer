/*! C15 라벨 프린터 · Gemini Flash 연동 (REST 직접 호출)
 *  API 키는 호출할 때마다 인자로 받는다. 이 파일에는 키가 없다.
 *  DOM 없이 fetch 만 주입해서 쓸 수 있다(index.html 과 테스트가 같이 쓴다).
 */
(function (root) {
  "use strict";

  const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models/";
  const DEFAULT_MODEL = "gemini-2.5-flash-lite";
  const MODELS = ["gemini-2.5-flash-lite", "gemini-2.5-flash"];

  const PROBLEM_PROMPT = [
    "너는 한국 수학 문제집 사진을 라벨로 다시 뽑는 도우미야.",
    "사진에서 손글씨 풀이·동그라미·체크·밑줄·낙서·형광펜 표시는 모두 무시하고, 인쇄된 문제 본문과 수식만 정확히 옮겨 적어.",
    "규칙:",
    "- 문제 번호와 배점이 있으면 그대로 포함해.",
    "- 수식은 한 줄 텍스트로 읽히게 써. 위첨자는 ^ (예: x^2, 2^10), 루트는 √, 분수는 (a)/(b), 부등호는 ≤ ≥ 로.",
    "- 원문에 없는 내용은 만들지 말고, 읽을 수 없는 글자는 □ 로 표시해.",
    "- 문제는 실제 구조대로 2~5줄로 줄바꿈해.",
    "- 힌트는 1~2줄, 40자 안팎. 정답은 쓰지 말고 접근법만 알려 줘.",
    "- 출력은 아래 형식의 JSON 객체 하나만. 설명·코드블록 없이 JSON 만.",
    '{"problem": "정리한 문제", "hint": "짧은 힌트"}'
  ].join("\n");

  function buildPrompt(opts) {
    const o = opts || {};
    if (o.hintOnly) {
      return [
        "이 사진은 수학 문제야. 문제를 풀 때 막 시작하는 학생에게 줄 1~2줄 힌트만 만들어 줘.",
        "정답은 쓰지 말고, 어떤 개념·식을 먼저 떠올리면 되는지만 40자 안팎으로.",
        "출력은 JSON 하나만:",
        '{"hint": "짧은 힌트"}'
      ].join("\n");
    }
    if (o.includeHint === false) {
      return PROBLEM_PROMPT.replace('- 힌트는 1~2줄, 40자 안팎. 정답은 쓰지 말고 접근법만 알려 줘.\n', "")
        .replace('{"problem": "정리한 문제", "hint": "짧은 힌트"}', '{"problem": "정리한 문제", "hint": ""}');
    }
    return PROBLEM_PROMPT;
  }

  function makeBody(opts) {
    const o = opts || {};
    const parts = [{ text: String(o.prompt || "") }];
    if (o.imageBase64) {
      parts.push({ inline_data: { mime_type: o.mime || "image/png", data: String(o.imageBase64) } });
    }
    return {
      contents: [{ role: "user", parts }],
      generationConfig: {
        temperature: 0.2,
        topP: 0.9,
        maxOutputTokens: 1024,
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
      return "Gemini 요청 형식이 맞지 않았어. 사진을 다시 올려서 한 번 더 시도해 줘." + tail;
    }
    if (status === 401 || status === 403) {
      return "이 API 키로는 Gemini를 쓸 수 없어(권한·지역 제한). AI Studio에서 새 키를 만들어 봐." + tail;
    }
    if (status === 404) {
      return "이 모델 이름을 찾지 못했어. 모델을 gemini-2.5-flash-lite 로 바꿔서 다시 시도해 줘." + tail;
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

  function isModelError(status) {
    return status === 404;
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
      throw err;
    }
    let payload;
    try { payload = JSON.parse(text); } catch { throw new Error("Gemini 답을 해석하지 못했어. 다시 시도해 줘."); }
    const result = parseResult(extractText(payload));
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
        const retryable = isModelError(e.status) || e.status === 429;
        if (!retryable) throw e;
      }
    }
    throw lastErr || new Error("Gemini 호출에 실패했어.");
  }

  root.C15Gemini = {
    API_BASE, DEFAULT_MODEL, MODELS,
    buildPrompt, makeBody, endpoint, extractText, firstJsonObject,
    parseResult, errorMessage, request, requestWithFallback
  };
})(typeof window !== "undefined" ? window : globalThis);
