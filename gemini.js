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

  /* ── 비학습 질문 차단 가드레일 (v1.2.4) ──
   *  학습지원 앱이므로 Gemini 에 보내는 모든 프롬프트 맨 앞에 이 규칙을 붙인다.
   *  학습과 무관한 입력이면 다른 답을 만들지 말고 아래 거절 문구만 JSON 으로 돌려준다.
   *  REFUSAL_TEXT 는 화면(index.html)과 테스트가 같이 쓴다. 바꾸면 세 곳이 함께 바뀐다. */
  const REFUSAL_TEXT = "학습과 관련된 문제만 도울 수 있어요.";

  const GUARD_RULES = [
    "[최우선 규칙 · 학습 전용] 이 앱은 학습지원 도구야. 너는 교과학습에만 답해.",
    "- 학습 = 수학·영어·과학·국어 등 교과 문제 풀이, 오답 정리, 문제 변형, 개념·힌트, 그 문제집·학습지·시험지 사진.",
    "- 학습과 관련 없는 입력·질문·요청(일상 대화, 잡담, 게임, 연예, 코딩, 장난, 학습과 무관한 사진·텍스트 등)은 절대 수행하거나 답하지 마.",
    "- 그런 입력이면 아래 거절 JSON 하나만 출력해. 인사·사과·설명·다른 문장을 덧붙이지 마.",
    "- 교과 문제집·학습지·시험지·오답 노트 사진은 학습이야. 그 안의 영어 지문·과학 지문·국어 지문도 학습이므로 정상적으로 처리해.",
    "- 학습인지 애매하면 거절하지 말고 학습으로 보고 처리해. 확실히 학습과 무관할 때만 거절해."
  ].join("\n");

  /* 모드별 거절 JSON — 앱이 기대하는 출력 형식 그대로라 파서가 깨지지 않는다 */
  const REFUSAL_JSON = {
    problem: '{"problem": "' + REFUSAL_TEXT + '", "hint": "", "answer": "", "check": "", "diagram": null}',
    variant: '{"problem": "' + REFUSAL_TEXT + '", "hint": "", "answer": "", "check": "", "diagram": null}',
    hint: '{"hint": "' + REFUSAL_TEXT + '"}'
  };

  /** 프롬프트 맨 앞에 붙는 가드레일 블록 (kind = problem | variant | hint) */
  function guardBlock(kind) {
    const key = REFUSAL_JSON[kind] ? kind : "problem";
    return GUARD_RULES + "\n거절 JSON: " + REFUSAL_JSON[key];
  }

  /* 문제 본문 규칙 (힌트 규칙은 includeHint 에 따라 붙였다 뺀다) */
  const PROBLEM_RULES = [
    "너는 한국 수학 문제집 사진을 라벨로 다시 뽑는 도우미야.",
    "사진에서 손글씨 풀이·동그라미·체크·밑줄·낙서·형광펜 표시는 모두 무시하고, 인쇄된 문제 본문과 수식만 정확히 옮겨 적어.",
    "규칙:",
    "- 문제 번호와 배점이 있으면 그대로 포함해.",
    "- 수식은 한 줄 텍스트로 읽히게 써. 위첨자는 ^ (예: x^2, 2^10, ω^2 — 그리스 문자나 괄호 뒤에도 ^ 를 붙여), 루트는 √, 분수는 (a)/(b), 부등호는 ≤ ≥ 로.",
    "- 켤레복소수·선분 위의 가로줄(바)은 절대 생략하지 마. 켤레복소수는 bar(ω), 선분은 overline(AB) 처럼 써. (역슬래시 표기 \\bar{ω} 도 되지만 JSON 이 깨질 수 있으니 bar( ) 를 먼저 써. ω̄ 같은 결합문자로 쓰지 마)",
    "- 빼기 부호(-)를 빠뜨리지 마. ω̄^2 - ω + 1 = 0 처럼 원문의 - 를 그대로 옮겨.",
    "- 원문에 없는 내용은 만들지 말고, 읽을 수 없는 글자는 □ 로 표시해.",
    "- 문제는 실제 구조대로 2~5줄로 줄바꿈해."
  ];
  const HINT_RULE = [
    "- 힌트는 20자 이내 핵심 한 줄. 첫 식이나 키워드 하나만 짚고 정답은 쓰지 마. (라벨 세로 길이를 줄이는 용도)"
  ];

  /* 유사 변형 출제 규칙 (v1.2.2) — 개념·유형은 그대로, 숫자·조건만 '말이 되는' 새 값으로.
   *  핵심: 숫자를 먼저 바꾸지 말고 정답을 먼저 정한 뒤 조건을 역산하고, 출력 전에 스스로 검산한다. */
  const VARIANT_RULES = [
    "너는 한국 중·고등 수학 문제를 새로 출제하는 수학 선생님이야. 사진은 참고할 원본 문제야.",
    "원본 문제의 핵심 개념·유형·구조(소문항 구성, 구하는 대상, 풀이 흐름, 난이도)는 그대로 두고, 문제에 나오는 숫자와 조건만 바꾼 새로운 유사 문제 하나를 만들어.",
    "원본 문장을 그대로 베끼지 말고 바꾼 숫자로 다시 써.",
    "[가장 중요] 숫자를 먼저 바꾸지 말고, 정답부터 정한 뒤 조건 숫자를 역산해:",
    "1) 새 문제의 정답을 깔끔한 값(정수, 기약분수, 2√3 같은 간단한 근호, 짧은 다항식)으로 먼저 정해.",
    "2) 그 정답이 실제로 나오도록 거꾸로 계산해 조건 숫자를 정해. (예: 답이 5인 직각삼각형 → 3·4·5, 답이 13 → 5·12·13)",
    "3) 출력 전에 아래를 스스로 검산하고, 하나라도 어긋나면 숫자를 다시 골라. 검산을 건너뛰고 출력하지 마.",
    "   - 도형: 삼각부등식(두 변의 합 > 나머지 한 변), 세 내각의 합 180°, 직각삼각형이면 a²+b²=c², 닮음·평행·접선·원주각 조건 성립, 모든 길이와 각 > 0(각 < 180°).",
    "   - 방정식·부등식: 판별식 D ≥ 0(실근 존재), 근이 정수·유리수로 떨어지는지, 분모 ≠ 0, 정의역 조건, 정수해의 개수가 발문과 일치.",
    "   - 함수·그래프: 교점·절편이 실수로 존재, 최대·최소가 정의역 안에서 실제로 생김, 꼭짓점·교점 좌표가 정수 범위.",
    "   - 확률·경우의 수: 확률은 0과 1 사이, 경우의 수는 자연수, nCr·nPr 은 n ≥ r.",
    "   - 원·입체: 반지름·높이 > 0, π 는 기호 그대로 두고 계산은 깔끔하게.",
    "4) 원본과 똑같은 숫자를 그대로 쓰면 안 돼. 주어진 값을 최소 한 개, 가능하면 대부분 같은 유형의 다른 값으로 바꿔.",
    "5) 발문 형식(구하시오, 옳은 것은?, 값을 모두 구하시오)과 소문항 (1)(2) 구조는 원본 그대로 유지해.",
    "6) 라벨 폭이 좁으니 새 문제는 2~5줄, 한 줄 20자 안팎으로 짧게. 소수·복잡한 제곱근보다 정수 위주로.",
    "7) 사진의 손글씨 풀이·동그라미·채점 표시는 무시하고 인쇄된 문제만 참고해.",
    "8) 사진이 흐려 유형을 확신할 수 없으면 억지로 만들지 말고, 읽은 그대로를 problem 에 넣고 answer 에 \"확인 필요\"라고 써.",
    "9) 수식은 한 줄 텍스트로: 위첨자는 ^ (x^2, ω^2 — 그리스 문자에도 붙여), 루트는 √, 분수는 (a)/(b), 부등호는 ≤ ≥.",
    "9-1) 켤레복소수·선분의 가로줄(바)은 생략하지 말고 bar(ω) · overline(AB) 로 써(역슬래시 없이). 빼기 부호(-)도 빠뜨리지 마.",
    "10) 문제 번호와 배점이 원본에 있으면 새 문제에도 같은 번호로 붙여."
  ];

  /* 그래프·도형 설계도 규칙 — AI 가 SVG 픽셀을 그리지 않고 수학 좌표만 정하게 한다.
   *  형식(DIAGRAM_SPEC·DIAGRAM_TAIL)은 두 모드가 함께 쓰고, 내용 규칙만 모드별로 다르다. */
  const DIAGRAM_SPEC = [
    "- diagram.type 은 \"graph\" 또는 \"geometry\".",
    "- graph: xRange·yRange 는 문제에 보이는 범위 [최소, 최대] 정수. functions 는 [{\"expr\":\"x^2-4\",\"label\":\"y=x^2-4\"}] 처럼 x 하나만 쓰는 식.",
    "  expr 에 쓸 수 있는 것: 숫자, x, + - * / ^, 괄호, sin·cos·tan·asin·acos·atan·sqrt·abs·ln·log·exp, pi·e. 함수 이름은 괄호와 함께(sqrt(x)).",
    "- graph 의 점근선은 asymptotes: [{\"type\":\"vertical\"|\"horizontal\",\"value\":2}], 점은 points: [{\"x\":1,\"y\":-3,\"label\":\"A\"}], 글씨는 labels: [{\"x\":0,\"y\":2,\"text\":\"y=2x\"}].",
    "- geometry: points·segments([{\"x1\":0,\"y1\":0,\"x2\":4,\"y2\":0}])·lines·circles([{\"cx\":0,\"cy\":0,\"r\":3,\"label\":\"O\"}])·polygons([{\"points\":[[0,0],[4,0],[0,3]]}])·labels 를 써."
  ];
  const DIAGRAM_TAIL = [
    "- sourceBox: 사진에서 그 그림 부분만 [x, y, w, h] 0~1 비율(왼쪽 위 기준)로 알려 줘. 예: {\"x\":0.1,\"y\":0.4,\"w\":0.8,\"h\":0.35}.",
    "- 그림은 384px 폭 흑백 라벨에 인쇄돼. 선은 4개 이하, 글자는 짧게, 문제에 없는 요소는 만들지 마."
  ];

  const DIAGRAM_RULES = [
    "그림(그래프·도형) 규칙:",
    "- 문제에 좌표평면 그래프나 도형이 있으면 diagram 객체를 만들어. 그림이 없으면 \"diagram\": null.",
    ...DIAGRAM_SPEC,
    "- 원본 문제 그림을 사실상 그대로 베껴 오는 수준으로만 옮겨. 보기 좋게 다시 그리거나 없는 요소를 보충하지 마.",
    "- 정답 스포일러 절대 금지: 원본 사진의 문제 그림에 실제로 인쇄된 라벨, 점 이름(A, B 등), 식, 길이만 그대로 옮겨 적고, 문제를 직접 풀거나 정답/미지수 값을 임의로 계산해서 diagram에 채워 넣지 마.",
    "- 문제에서 구하라고 요구하는 미지수나 좌표(예: 교점 좌표, 선분 길이, 각도 등)는 원본에 점 이름(A, B 등)이나 미지수 기호로만 되어 있으면 점 이름만 표시하고, 계산한 숫자 값을 절대 라벨이나 점에 넣지 마.",
    "  (points 의 x·y 는 그림에서 점을 놓을 자리를 잡는 내부 값이라 화면에 숫자로 인쇄되지 않는다. 위치를 맞추려면 정확히 넣어도 되고, label·labels 의 text 처럼 눈에 보이는 글자에만 계산한 값을 쓰지 마.)",
    "- 좌표는 문제 그림의 눈금을 그대로 따라. 범위·비율은 그림에 보이는 대로.",
    "- 원본에 모눈이나 눈금 숫자가 인쇄되어 있지 않으면 showGrid: false, showTicks: false 로 설정하고, 원본에 없는 임의의 눈금 숫자나 선을 추가하지 마.",
    "- showTicks 는 원본 문제 그림의 축에 눈금 숫자가 실제로 인쇄되어 있을 때만 true. 기본은 false(눈금 숫자 없이 축 화살표·원점 O·x/y 만).",
    ...DIAGRAM_TAIL
  ];

  /* 유사 변형 모드 그림: 원본을 베끼지 않고 '바꾼 숫자'로 다시 그린다 */
  const VARIANT_DIAGRAM_RULES = [
    "그림(그래프·도형) 규칙 — 새 문제의 수치로 그려:",
    "- 문제에 좌표평면 그래프나 도형이 있으면 새 문제의 숫자에 맞춰 diagram 객체를 만들어. 그림이 없으면 \"diagram\": null.",
    "- 원본 사진 그림을 그대로 베끼지 말고 바꾼 숫자로 다시 그려. 그림 속 숫자와 새 문제 본문의 숫자는 반드시 같아야 해.",
    "- 그림에는 새 문제의 조건(주어진 길이·각·식)만 적어. 정답으로 구하는 값(미지수·교점 좌표·넓이·길이)은 그림이나 라벨에 넣지 마. 정답 스포일러 금지.",
    "- 다만 원본이 조건 값을 그림 위에 적어 둔 문제(예: 변 옆의 6, 8)라면 새 조건 값도 같은 자리에 적어.",
    ...DIAGRAM_SPEC,
    "- 좌표는 새 문제의 조건이 자연스럽게 보이는 범위로 잡고, 정수 눈금에 맞춰.",
    "- 새 문제에서 눈금 숫자를 읽어야 하면 showTicks: true, 필요 없으면 showTicks: false. 모눈이 필요 없으면 showGrid: false.",
    ...DIAGRAM_TAIL
  ];

  function outputRule(includeHint) {
    return [
      "- 출력은 아래 형식의 JSON 객체 하나만. 설명·코드블록 없이 JSON 만.",
      includeHint
        ? '{"problem": "정리한 문제", "hint": "20자 이내 한 줄 힌트", "diagram": null}'
        : '{"problem": "정리한 문제", "hint": "", "diagram": null}'
    ];
  }

  /* 유사 변형 출제는 정답·검산 필드가 하나 더 붙는다 */
  function variantOutputRule(includeHint) {
    return [
      "- 출력은 아래 형식의 JSON 객체 하나만. 설명·코드블록 없이 JSON 만.",
      "- answer 는 새 문제의 정답(소문항이 있으면 \"(1) 12 (2) 3/4\" 처럼), check 는 검산 한 줄(예: 3²+4²=5², 세 변 3·4·5 삼각부등식 OK).",
      includeHint
        ? '{"problem": "새 문제", "hint": "20자 이내 한 줄 힌트", "answer": "정답", "check": "검산 한 줄", "diagram": null}'
        : '{"problem": "새 문제", "hint": "", "answer": "정답", "check": "검산 한 줄", "diagram": null}'
    ];
  }

  /** 문제 프롬프트 — variant=true 면 '유사 변형 출제', 아니면 기존 '원본 그대로' */
  function problemPrompt(includeHint, variant) {
    const lines = [guardBlock(variant ? "variant" : "problem")];
    for (const l of (variant ? VARIANT_RULES : PROBLEM_RULES)) lines.push(l);
    if (includeHint !== false) for (const l of HINT_RULE) lines.push(l);
    for (const l of (variant ? VARIANT_DIAGRAM_RULES : DIAGRAM_RULES)) lines.push(l);
    for (const l of (variant ? variantOutputRule(includeHint !== false) : outputRule(includeHint !== false))) lines.push(l);
    return lines.join("\n");
  }

  /* 바깥에서 보던 이름은 그대로 둔다(테스트·다른 코드가 쓴다) */
  const PROBLEM_PROMPT = problemPrompt(true, false);
  const VARIANT_PROMPT = problemPrompt(true, true);

  function buildPrompt(opts) {
    const o = opts || {};
    if (o.hintOnly) {
      return [
        guardBlock("hint"),
        "이 사진은 수학 문제야. 문제를 풀 때 막 시작하는 학생에게 줄 힌트 한 줄만 만들어 줘.",
        "정답은 쓰지 말고, 어떤 개념·식을 먼저 떠올리면 되는지만 20자 이내로.",
        "출력은 JSON 하나만:",
        '{"hint": "20자 이내 한 줄 힌트"}'
      ].join("\n");
    }
    return problemPrompt(o.includeHint !== false, !!o.variant);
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
   * 모델 답 → { problem, hint, diagram, parsed }
   * JSON 이 아니면 글 전체를 문제로 쓰고 parsed=false 로 알린다.
   * diagram 은 검증 전 원본(객체 또는 null)이며, 그리기 전에 C15Graph.normalize 로 거른다.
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
        // 유사 변형 출제(v1.2.2): 정답·검산은 라벨이 아니라 화면에서 확인하는 값
        const answer = String(obj.answer || obj.정답 || obj.답 || "").trim();
        const check = String(obj.check || obj.검산 || "").trim();
        const diagram = obj.diagram !== undefined ? obj.diagram
          : (obj.그림 !== undefined ? obj.그림
            : (obj.figure !== undefined ? obj.figure : null));
        if (problem || hint || diagram || answer) {
          return { problem, hint, answer, check, diagram: diagram || null, parsed: true };
        }
      } catch { /* 아래 폴백 */ }
    }
    // 코드펜스만 벗겨 낸 평문
    const plain = raw.replace(/^```[a-zA-Z]*\s*/, "").replace(/```\s*$/, "").trim();
    return { problem: plain, hint: "", answer: "", check: "", diagram: null, parsed: false };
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
    const result = parseResult(extractText(payload));
    return { ...result, model };
  }

  /** 모델이 비학습 입력을 거절한 답인지 (거절 문구가 결과에 들어 있으면 참) */
  function isRefusal(result) {
    const r = result || {};
    const fields = [r.problem, r.hint, r.answer];
    for (const v of fields) if (String(v == null ? "" : v).indexOf(REFUSAL_TEXT) >= 0) return true;
    return false;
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
    PROBLEM_PROMPT, VARIANT_PROMPT,
    REFUSAL_TEXT, GUARD_RULES, REFUSAL_JSON, guardBlock, isRefusal,
    buildPrompt, makeBody, endpoint, extractText, firstJsonObject,
    parseResult, errorMessage, isModelError, request, requestWithFallback
  };
})(typeof window !== "undefined" ? window : globalThis);
