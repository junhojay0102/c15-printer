/*! C15 라벨 프린터 · 유료 AI 이미지 복원 (DeepInfra · fal.ai)
 *  API 키는 호출할 때마다 인자로 받는다. 이 파일에는 키가 없다.
 *  DOM 없이 fetch / FormData 를 주입해서 쓸 수 있다(index.html 과 테스트가 같이 쓴다).
 *
 *  C15Restore.MODELS                 복원 모델 4종(제공자·모델 id·1장당 예상 원화)
 *  C15Restore.RESTORE_PROMPT         필기만 지우고 인쇄 내용은 살리는 프롬프트
 *  C15Restore.deepInfraSize(w, h)    입력 사진 비율에 맞춘 출력 크기
 *  C15Restore.buildDeepInfraFields() / buildFalBody()   요청 폼·본문
 *  C15Restore.parseDeepInfra() / parseFal()             응답에서 이미지 추출
 *  C15Restore.errorMessage(provider, status, body)      한국어 오류 안내
 *  C15Restore.requestDeepInfra() / requestFal() / edit()
 *  C15Restore.falBalance()           fal.ai 남은 크레딧(달러) 조회
 *  C15Restore.loadUsage() / recordUsage()   이 기기 사용 횟수·누적 추정액
 */
(function (root) {
  "use strict";

  const USD_KRW = 1325;      // 예상 원화 표시용 환율(2026-12 기준). 화면 원화는 부가세 10% 포함 추정액
  const FAL_USD_PER_IMAGE = 0.022;  // GPT Image 2.5 medium + 1024 참조 1장 어림값

  const DEEPINFRA_URL = "https://api.deepinfra.com/v1/openai/images/edits";
  const DEEPINFRA_URL_ALT = "https://api.deepinfra.com/v1/images/edits";
  const FAL_URL = "https://fal.run/openai/gpt-image-2.5/flare/edit";
  const FAL_QUEUE_URL = "https://queue.fal.run/openai/gpt-image-2.5/flare/edit";
  const FAL_BILLING_URL = "https://api.fal.ai/v1/account/billing?expand=credits";
  const FAL_LEGACY_BALANCE_URL = "https://rest.alpha.fal.ai/billing/user_balance";

  /** 복원 모델 4종. krw 는 1장당 예상 금액(세금 포함 원화, 화면 표시용).
   *  note: 화면에 같이 보여 주는 특성·장단점 요약 */
  const MODELS = [
    {
      id: "klein9b", provider: "deepinfra",
      model: "black-forest-labs/FLUX-2-klein-9b",
      label: "FLUX.2 Klein 9B (DeepInfra · 후불 약 22원/장)",
      short: "FLUX.2 Klein 9B", krw: 22, usd: 0.015,
      note: {
        provider: "DeepInfra · 선불 0원 후불",
        tags: ["최저가", "초고속"],
        pros: "가장 싸고 빠름. 가벼운 낙서·얼룩·형광펜 지우기에 충분.",
        cons: "미세한 수식·작은 한글이 몽개지거나 획이 바뀔 수 있어."
      }
    },
    {
      id: "qwen", provider: "deepinfra",
      model: "Qwen/Qwen-Image-3.0-Pro",
      label: "Qwen Image Edit (DeepInfra · 후불 약 54원/장)",
      short: "Qwen Image Edit", krw: 54, usd: 0.0372,
      note: {
        provider: "DeepInfra · 선불 0원 후불",
        tags: ["비율 유지"],
        pros: "원본 비율·구도를 잘 지킴. 한글·수식이 무난하게 남아.",
        cons: "필기가 여러 군데 복잡하게 많으면 지우는 정밀도가 떨어져."
      }
    },
    {
      id: "flux2pro", provider: "deepinfra",
      model: "black-forest-labs/FLUX-2-pro",
      label: "FLUX.2 Pro (DeepInfra · 후불 약 66원/장)",
      short: "FLUX.2 Pro", krw: 66, usd: 0.045,
      note: {
        provider: "DeepInfra · 선불 0원 후불",
        tags: ["도형·그래프"],
        pros: "도형·그래프 선·좌표축을 정밀하게 살림. 복잡한 페이지에 강함.",
        cons: "단가가 가장 높고, 아주 작은 한글은 흐려질 수 있어."
      }
    },
    {
      id: "gpt25m", provider: "fal",
      model: "openai/gpt-image-2.5/flare/edit",
      label: "GPT Image 2.5 Medium (fal.ai · 선불 약 32원/장)",
      short: "GPT Image 2.5 Medium", krw: 32, usd: FAL_USD_PER_IMAGE,
      note: {
        provider: "fal.ai · 선불 $1 충전",
        tags: ["한글·지시"],
        pros: "복잡한 필기 제거 지시를 잘 따르고 한글 보존이 가장 좋아.",
        cons: "선불 충전이 필요하고 크레딧은 1년 뒤 만료돼."
      }
    }
  ];

  const RESTORE_PROMPT = [
    "이 사진은 한국 수학 문제집(교재) 페이지를 찍은 것이다.",
    "손글씨 필기·풀이·밑줄·동그라미·체크·채점 표시·형광펜 자국·낙서만 깨끗하게 지워라.",
    "인쇄된 문제 텍스트·한글·수식·도형·그래프 선·좌표축·숫자는 왜곡하거나 바꾸지 말고 그대로 또렷하게 복원해라.",
    "배경은 순수한 흰색, 인쇄 내용은 진한 검정으로. 사진의 그림자·기울기·얼룩은 없애라.",
    "원본에 없는 내용을 새로 그리거나 글자를 바꾸지 마라."
  ].join(" ");

  function modelById(id) {
    for (let i = 0; i < MODELS.length; i++) if (MODELS[i].id === id) return MODELS[i];
    return MODELS[0];
  }

  function providerOf(id) {
    return modelById(id).provider;
  }

  /** 모델 특성 요약 카드용 정보 */
  function modelInfo(id) {
    const m = modelById(id);
    return m.note || { provider: m.provider, tags: [], pros: "", cons: "" };
  }

  /* ---------- base64 ---------- */
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

  /** base64(데이터 URI 접두어 허용) → Uint8Array */
  function b64ToBytes(input) {
    let s = String(input == null ? "" : input);
    const comma = s.indexOf(",");
    if (s.slice(0, 5) === "data:" && comma >= 0) s = s.slice(comma + 1);
    s = s.replace(/[\s=]+/g, "");
    const out = new Uint8Array(Math.floor(s.length * 3 / 4));
    let acc = 0, bits = 0, n = 0;
    for (let i = 0; i < s.length; i++) {
      const v = B64.indexOf(s[i]);
      if (v < 0) continue;
      acc = (acc << 6) | v;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out[n++] = (acc >> bits) & 0xFF;
      }
    }
    return out.subarray(0, n);
  }

  function dataUri(base64, mime) {
    const b = String(base64 || "");
    if (b.slice(0, 5) === "data:") return b;
    return "data:" + (mime || "image/png") + ";base64," + b;
  }

  /* ---------- 요청 만들기 ---------- */
  /** 입력 비율에 맞춰 DeepInfra 출력 크기를 고른다(글씨가 찌그러지지 않게) */
  function deepInfraSize(w, h) {
    const width = Number(w) || 0, height = Number(h) || 0;
    if (!width || !height) return "1024x1024";
    const r = width / height;
    if (r > 1.15) return "1536x1024";
    if (r < 0.87) return "1024x1536";
    return "1024x1024";
  }

  /** multipart 필드(순서대로). 실제 파일은 image 로 따로 붙인다. */
  function buildDeepInfraFields(opts) {
    const o = opts || {};
    return [
      ["model", String(o.model || MODELS[0].model)],
      ["prompt", String(o.prompt || RESTORE_PROMPT)],
      ["n", "1"],
      ["response_format", "b64_json"],
      ["size", String(o.size || "1024x1024")]
    ];
  }

  /** fal.ai 편집 요청 본문. quality medium = "GPT Image 2.5 Medium" */
  function buildFalBody(opts) {
    const o = opts || {};
    return {
      prompt: String(o.prompt || RESTORE_PROMPT),
      image_urls: [String(o.imageUrl || o.imageDataUri || "")],
      image_size: "auto",
      quality: o.quality || "medium",
      num_images: 1,
      output_format: "png",
      sync_mode: true
    };
  }

  /* ---------- 응답 파싱 ---------- */
  /** DeepInfra { data:[{b64_json|url}] } → { base64 } | { url } */
  function parseDeepInfra(payload) {
    const p = payload || {};
    const item = (p.data && p.data[0]) || null;
    if (!item) {
      const detail = p.detail ? (typeof p.detail === "string" ? p.detail : JSON.stringify(p.detail)) : "";
      throw new Error("DeepInfra가 이미지를 보내지 않았어." + (detail ? " (" + detail.slice(0, 140) + ")" : ""));
    }
    if (item.b64_json) return { base64: String(item.b64_json), mime: "image/png", revised: item.revised_prompt || "" };
    if (item.url) return { url: String(item.url) };
    throw new Error("DeepInfra 응답에 이미지가 없어. (b64_json·url 모두 없음)");
  }

  /** fal { images:[{url|data URI}] } → { url } 또는 { base64 } */
  function parseFal(payload) {
    const p = payload || {};
    const item = (p.images && p.images[0]) || null;
    if (!item) {
      const detail = p.detail ? (typeof p.detail === "string" ? p.detail : JSON.stringify(p.detail)) : "";
      throw new Error("fal.ai가 이미지를 보내지 않았어." + (detail ? " (" + detail.slice(0, 140) + ")" : ""));
    }
    const url = String(item.url || "");
    if (!url) throw new Error("fal.ai 응답에 이미지 주소가 없어.");
    if (url.slice(0, 5) === "data:") {
      const comma = url.indexOf(",");
      return { base64: url.slice(comma + 1), mime: item.content_type || "image/png" };
    }
    return { url, mime: item.content_type || "image/png" };
  }

  function splitDataUri(uri) {
    const s = String(uri || "");
    if (s.slice(0, 5) !== "data:") return { base64: s, mime: "image/png" };
    const comma = s.indexOf(",");
    const head = s.slice(5, comma).split(";");
    return { base64: s.slice(comma + 1), mime: head[0] || "image/png" };
  }

  /* ---------- 오류 안내 ---------- */
  function bodyText(status, body) {
    const t = String(body == null ? "" : body);
    try {
      const j = JSON.parse(t);
      if (j && j.detail) return typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail);
      if (j && j.error) {
        if (typeof j.error === "string") return j.error;
        if (j.error.message) return String(j.error.message);
      }
    } catch { /* 평문 */ }
    return t.slice(0, 200);
  }

  function errorMessage(provider, status, body) {
    const detail = bodyText(status, body);
    const tail = detail ? " (" + detail.replace(/\s+/g, " ").slice(0, 140) + ")" : "";
    const fal = provider === "fal";
    const where = fal
      ? "fal.ai 키를 fal.ai/dashboard/keys 에서 다시 확인해 줘."
      : "DeepInfra 키를 deepinfra.com/dash/api_keys 에서 다시 확인해 줘.";
    if (status === 400 || status === 422) {
      return (fal ? "fal.ai" : "DeepInfra") + "가 요청 형식을 거부했어. 사진을 다시 올려 한 번 더 시도해 줘." + tail;
    }
    if (status === 401) {
      return (fal ? "fal.ai" : "DeepInfra") + " API 키가 올바르지 않아. " + where + tail;
    }
    if (status === 402 || status === 403) {
      if (/exhaust|balance|locked|top up|quota|credit/i.test(detail)) {
        return (fal
          ? "fal.ai 잔액이 모자라거나 계정이 잠겼어. fal.ai/dashboard/billing 에서 충전해 줘."
          : "DeepInfra 사용 한도·잔액 문제야. deepinfra.com/dashboard 에서 확인해 줘.") + tail;
      }
      if (fal && /access denied|permission|403/i.test(detail)) {
        return "이 fal.ai 키에는 결제·잔액 권한이 없어. fal.ai/dashboard/keys 에서 FULL·BILLING 키를 만들어 써 줘." + tail;
      }
      return (fal ? "fal.ai" : "DeepInfra") + " 권한·잔액 문제로 거부됐어. " + where + tail;
    }
    if (status === 404) {
      return "이 모델 이름을 찾지 못했어. 앱을 새로 고친 뒤 다시 시도해 줘." + tail;
    }
    if (status === 413) return "사진이 너무 커. 자르기로 문제 부분만 남기고 다시 시도해 줘." + tail;
    if (status === 429) {
      return (fal ? "fal.ai" : "DeepInfra") + " 요청이 몰렸어. 10~30초 뒤에 다시 시도해 줘." + tail;
    }
    if (status >= 500) {
      return (fal ? "fal.ai" : "DeepInfra") + " 서버가 잠시 붐비고 있어. 10~20초 뒤에 다시 시도해 줘." + tail;
    }
    return (fal ? "fal.ai" : "DeepInfra") + " 오류(" + status + ")." + tail;
  }

  async function readJson(res, provider) {
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(errorMessage(provider || res.provider, res.status, text));
      err.status = res.status;
      throw err;
    }
    if (!text) return {};
    try { return JSON.parse(text); }
    catch { throw new Error("응답을 해석하지 못했어. 잠시 뒤 다시 시도해 줘."); }
  }

  /* ---------- 호출 ---------- */
  /** DeepInfra: multipart/form-data (image 파일 + model, prompt, size, response_format) */
  async function requestDeepInfra(opts) {
    const o = opts || {};
    const apiKey = String(o.apiKey || "").trim();
    if (!apiKey) throw new Error("DeepInfra API 키가 없어. deepinfra.com/dash/api_keys 에서 만들어 저장해 줘.");
    const fetchImpl = o.fetchImpl || root.fetch;
    const FormDataImpl = o.FormDataImpl || root.FormData;
    const BlobImpl = o.BlobImpl || root.Blob;
    if (!fetchImpl) throw new Error("이 브라우저에서는 네트워크 요청을 할 수 없어.");
    if (!FormDataImpl) throw new Error("이 브라우저에서는 파일 업로드(FormData)를 할 수 없어.");

    const mime = o.mime || "image/png";
    const bytes = b64ToBytes(o.imageBase64 || o.image || "");
    if (!bytes.length) throw new Error("보낼 사진이 비어 있어. 사진을 다시 올려 줘.");

    const form = new FormDataImpl();
    const fields = buildDeepInfraFields({
      model: o.model,
      prompt: o.prompt,
      size: o.size || deepInfraSize(o.width, o.height)
    });
    for (let i = 0; i < fields.length; i++) form.append(fields[i][0], fields[i][1]);
    const blob = BlobImpl ? new BlobImpl([bytes], { type: mime }) : bytes;
    form.append("image", blob, "label." + (mime.indexOf("jpeg") >= 0 ? "jpg" : "png"));

    let res;
    let lastStatus = 0;
    const urls = [DEEPINFRA_URL, DEEPINFRA_URL_ALT];
    for (let i = 0; i < urls.length; i++) {
      try {
        res = await fetchImpl(urls[i], {
          method: "POST",
          headers: { Authorization: "Bearer " + apiKey },
          body: form
        });
      } catch (e) {
        throw new Error("DeepInfra에 연결하지 못했어. 인터넷 연결을 확인해 줘. (" + (e && e.message ? e.message : e) + ")");
      }
      lastStatus = res.status;
      // 주소만 다를 수 있으니 404 면 다른 경로로 한 번 더
      if (res.status !== 404) break;
    }
    const payload = await readJson(res, "deepinfra");
    return { ...parseDeepInfra(payload), provider: "deepinfra", model: o.model || MODELS[0].model, status: lastStatus };
  }

  /** fal.ai: JSON (image_urls 에 data URI) → { images:[{url}] } */
  async function requestFal(opts) {
    const o = opts || {};
    const apiKey = String(o.apiKey || "").trim();
    if (!apiKey) throw new Error("fal.ai API 키가 없어. fal.ai/dashboard/keys 에서 만들어 저장해 줘.");
    const fetchImpl = o.fetchImpl || root.fetch;
    if (!fetchImpl) throw new Error("이 브라우저에서는 네트워크 요청을 할 수 없어.");
    const imageUrl = o.imageUrl || dataUri(o.imageBase64 || o.image, o.mime || "image/png");
    if (!imageUrl || imageUrl === "data:image/png;base64,") throw new Error("보낼 사진이 비어 있어. 사진을 다시 올려 줘.");

    const body = buildFalBody({
      prompt: o.prompt,
      imageUrl,
      quality: o.quality
    });
    let res;
    try {
      res = await fetchImpl(o.url || FAL_URL, {
        method: "POST",
        headers: { Authorization: "Key " + apiKey, "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
    } catch (e) {
      throw new Error("fal.ai에 연결하지 못했어. 인터넷 연결을 확인해 줘. (" + (e && e.message ? e.message : e) + ")");
    }
    res.provider = "fal";
    const payload = await readJson(res, "fal");
    return { ...parseFal(payload), provider: "fal", model: o.model || "openai/gpt-image-2.5/flare/edit" };
  }

  /** 모델 id 만 보고 알맞은 제공자로 보낸다. */
  async function edit(opts) {
    const o = opts || {};
    const m = modelById(o.modelId);
    const imageBase64 = o.imageBase64 || splitDataUri(o.imageDataUri || "").base64;
    const mime = o.mime || splitDataUri(o.imageDataUri || "").mime || "image/jpeg";
    if (m.provider === "fal") return requestFal({ ...o, model: m.model, imageBase64, mime });
    return requestDeepInfra({ ...o, model: m.model, imageBase64, mime });
  }

  /** 결과가 url 이면 받아 와서 base64 로 만든다(브라우저 CORS 허용 확인됨). */
  async function fetchImageBase64(opts) {
    const o = opts || {};
    const fetchImpl = o.fetchImpl || root.fetch;
    const res = await fetchImpl(o.url);
    if (!res.ok) throw new Error("복원된 이미지를 내려받지 못했어(" + res.status + "). 다시 시도해 줘.");
    const blob = await res.blob();
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
    const b64 = (root.btoa || btoa)(bin);
    return { base64: b64, mime: blob.type || "image/png" };
  }

  /* ---------- fal.ai 잔액 ---------- */
  function parseBalance(payload) {
    const p = payload || {};
    const asNum = (v) => {
      const n = typeof v === "number" ? v : Number(String(v == null ? "" : v).replace(/[^0-9.\-]/g, ""));
      return isFinite(n) ? n : null;
    };
    if (p.credits && p.credits.current_balance != null) return asNum(p.credits.current_balance);
    if (p.current_balance != null) return asNum(p.current_balance);
    if (p.balance != null) return asNum(p.balance);
    if (p.data && p.data.credits && p.data.credits.current_balance != null) return asNum(p.data.credits.current_balance);
    if (typeof p === "number" || typeof p === "string") return asNum(p);
    return null;
  }

  /**
   * fal.ai 남은 크레딧(달러). 공식 문서 엔드포인트(api.fal.ai/v1/account/billing?expand=credits)를
   * 먼저 보고, 권한이 없으면 rest.alpha.fal.ai/billing/user_balance 를 한 번 더 시도한다.
   * 둘 다 안 되면 usd:null 과 이유를 돌려준다(지어내지 않는다).
   */
  async function falBalance(opts) {
    const o = opts || {};
    const apiKey = String(o.apiKey || "").trim();
    if (!apiKey) return { usd: null, reason: "nokey" };
    const fetchImpl = o.fetchImpl || root.fetch;
    if (!fetchImpl) return { usd: null, reason: "nofetch" };

    const attempts = [
      { url: FAL_BILLING_URL, source: "billing" },
      { url: FAL_LEGACY_BALANCE_URL, source: "user_balance" }
    ];
    let last = { usd: null, reason: "unavailable" };
    for (let i = 0; i < attempts.length; i++) {
      const a = attempts[i];
      let res;
      try {
        res = await fetchImpl(a.url, { method: "GET", headers: { Authorization: "Key " + apiKey } });
      } catch (e) {
        last = { usd: null, reason: "network", detail: String(e && e.message ? e.message : e) };
        continue;
      }
      const text = await res.text();
      if (res.ok) {
        let payload = null;
        try { payload = JSON.parse(text); } catch { payload = null; }
        const usd = parseBalance(payload != null ? payload : text);
        if (usd != null) return { usd, source: a.source };
        last = { usd: null, reason: "format", detail: String(text).slice(0, 120) };
        continue;
      }
      last = { usd: null, reason: "status", status: res.status, detail: bodyText(res.status, text).slice(0, 140) };
      if (res.status === 401) break;  // 키 자체가 틀리면 다른 주소도 같다
    }
    return last;
  }

  function imagesLeft(usd, perImageUsd) {
    const n = Number(usd);
    const per = Number(perImageUsd) > 0 ? Number(perImageUsd) : FAL_USD_PER_IMAGE;
    if (!isFinite(n) || n <= 0) return 0;
    return Math.floor(n / per);
  }

  /* ---------- 이 기기 사용 기록 ---------- */
  const USAGE_KEY = "c15_restore_usage_v1";

  function emptyUsage() {
    return { byModel: {}, count: 0, krw: 0, falCount: 0, falKrw: 0 };
  }

  function loadUsage(storage) {
    try {
      const raw = storage ? storage.getItem(USAGE_KEY) : null;
      if (!raw) return emptyUsage();
      const o = JSON.parse(raw);
      const u = emptyUsage();
      u.count = Number(o.count) || 0;
      u.krw = Number(o.krw) || 0;
      u.falCount = Number(o.falCount) || 0;
      u.falKrw = Number(o.falKrw) || 0;
      const by = o.byModel || {};
      for (const k in by) {
        if (!Object.prototype.hasOwnProperty.call(by, k)) continue;
        u.byModel[k] = { n: Number(by[k].n) || 0, krw: Number(by[k].krw) || 0 };
      }
      return u;
    } catch {
      return emptyUsage();
    }
  }

  function recordUsage(storage, modelId, krw, provider) {
    const u = loadUsage(storage);
    const m = modelById(modelId);
    const cost = Number(krw) || m.krw;
    const id = m.id;
    const cur = u.byModel[id] || { n: 0, krw: 0 };
    u.byModel[id] = { n: cur.n + 1, krw: cur.krw + cost };
    u.count += 1;
    u.krw += cost;
    if ((provider || m.provider) === "fal") {
      u.falCount += 1;
      u.falKrw += cost;
    }
    try { if (storage) storage.setItem(USAGE_KEY, JSON.stringify(u)); } catch { /* 저장 실패는 무시 */ }
    return u;
  }

  root.C15Restore = {
    USD_KRW, FAL_USD_PER_IMAGE,
    DEEPINFRA_URL, DEEPINFRA_URL_ALT, FAL_URL, FAL_QUEUE_URL, FAL_BILLING_URL, FAL_LEGACY_BALANCE_URL,
    MODELS, RESTORE_PROMPT, USAGE_KEY,
    modelById, providerOf, modelInfo,
    b64ToBytes, dataUri, splitDataUri,
    deepInfraSize, buildDeepInfraFields, buildFalBody,
    parseDeepInfra, parseFal, errorMessage,
    requestDeepInfra, requestFal, edit, fetchImageBase64,
    parseBalance, falBalance, imagesLeft,
    emptyUsage, loadUsage, recordUsage
  };
})(typeof window !== "undefined" ? window : globalThis);
