/*! C15 라벨 프린터 · 유료 AI 이미지 복원 (WaveSpeedAI · GPT Image 2.5 Flare Edit)
 *  API 키는 호출할 때마다 인자로 받는다. 이 파일에는 키가 없다.
 *  DOM 없이 fetch 를 주입해서 쓸 수 있다(index.html 과 테스트가 같이 쓴다).
 *
 *  v1.1.5: fal.ai → WaveSpeedAI 로 교체.
 *    POST https://api.wavespeed.ai/api/v3/openai/gpt-image-2.5-flare/edit
 *         Authorization: Bearer <key> · Content-Type: application/json
 *         { prompt, images:[이미지 URL], quality, resolution, output_format, enable_base64_output }
 *    GET  https://api.wavespeed.ai/api/v3/predictions/{id}/result   (2초 간격 폴링)
 *         data.status: completed 만 성공 · failed/cancelled/timeout/deleted 는 실패
 *    POST https://api.wavespeed.ai/api/v3/media/upload/binary      (multipart file)
 *         → data.download_url : GPT Image 의 images 는 '이미지 URL'만 받아서 사진을 먼저 올린다.
 *    GET  https://api.wavespeed.ai/api/v3/balance → data.balance (USD)
 *
 *  C15Restore.MODELS                 복원 모델 1종(제공자·모델 id·1장당 예상 원화)
 *  C15Restore.RESTORE_PROMPT         필기만 지우고 인쇄 내용은 살리는 프롬프트
 *  C15Restore.buildWaveSpeedBody()   요청 본문
 *  C15Restore.parseSubmit() / parseResult()   응답 해석
 *  C15Restore.errorMessage(status, body)      한국어 오류 안내
 *  C15Restore.uploadImage() / submit() / pollResult() / requestWaveSpeed() / edit()
 *  C15Restore.wavespeedBalance()     남은 잔액(달러) 조회
 *  C15Restore.loadUsage() / recordUsage()   이 기기 사용 횟수·누적 추정액
 */
(function (root) {
  "use strict";

  const USD_KRW = 1325;               // 예상 원화 표시용 환율(2026-12 기준). 화면 원화는 부가세 10% 포함 추정액
  const WS_USD_PER_IMAGE = 0.039;     // GPT Image 2.5 Flare Edit · medium · 1k · 참조 1장 = $0.039

  const WS_BASE = "https://api.wavespeed.ai/api/v3";
  const WS_MODEL = "openai/gpt-image-2.5-flare/edit";
  const WS_SUBMIT_URL = WS_BASE + "/" + WS_MODEL;
  const WS_UPLOAD_URL = WS_BASE + "/media/upload/binary";
  const WS_BALANCE_URL = WS_BASE + "/balance";
  const WS_QUALITY = "medium";
  const WS_RESOLUTION = "1k";
  const WS_POLL_MS = 2000;            // 문서 권장: 같은 작업을 2초보다 자주 묻지 않는다
  const WS_TIMEOUT_MS = 180000;       // 3분까지 기다리고, 그 뒤엔 이력 확인을 안내
  const WS_KEY_PAGE = "https://wavespeed.ai/accesskey";
  const WS_TOPUP_PAGE = "https://wavespeed.ai/top-up";
  const WS_HISTORY_PAGE = "https://wavespeed.ai/history";

  /** 결과 조회 주소 */
  function resultUrl(id) {
    return WS_BASE + "/predictions/" + encodeURIComponent(String(id || "")) + "/result";
  }

  /** 복원 모델. krw 는 1장당 예상 금액(세금 포함 원화, 화면 표시용).
   *  note: 화면에 같이 보여 주는 특성·장단점 요약 */
  const MODELS = [
    {
      id: "ws25m", provider: "wavespeed",
      model: WS_MODEL,
      label: "GPT Image 2.5 Medium (WaveSpeedAI · 가입 $1 무료 · 약 57원/장)",
      short: "GPT Image 2.5 Medium", krw: Math.round(WS_USD_PER_IMAGE * 1.1 * USD_KRW), usd: WS_USD_PER_IMAGE,
      note: {
        provider: "WaveSpeedAI · 가입 시 $1 무료 크레딧",
        tags: ["한글·지시", "필기 제거"],
        pros: "복잡한 필기 제거 지시를 잘 따르고 한글 보존이 좋아. 가입하면 $1가 바로 들어와서 25장 정도를 공짜로 써 볼 수 있어.",
        cons: "무료 크레딧을 다 쓰면 충전이 필요해. 1장당 약 57원($0.039)."
      }
    }
  ];

  const RESTORE_PROMPT = [
    "이 작업은 오직 학습지·시험지·교과서·노트의 수학/교과 문제에서 손글씨·낙서를 제거해 깨끗한 문제 원본을 복원하기 위한 것이다.",
    "학습 자료가 아닌 사진은 불필요한 변형 없이 그대로 유지하라.",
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

  function splitDataUri(uri) {
    const s = String(uri || "");
    if (s.slice(0, 5) !== "data:") return { base64: s, mime: "image/png" };
    const comma = s.indexOf(",");
    const head = s.slice(5, comma).split(";");
    return { base64: s.slice(comma + 1), mime: head[0] || "image/png" };
  }

  function extOf(mime) {
    const m = String(mime || "").toLowerCase();
    if (m.indexOf("jpeg") >= 0 || m.indexOf("jpg") >= 0) return ".jpg";
    if (m.indexOf("webp") >= 0) return ".webp";
    return ".png";
  }

  /* ---------- 요청 만들기 ---------- */
  /** GPT Image 2.5 Flare Edit 요청 본문. images 는 '이미지 URL' 배열만 받는다.
   *  enable_base64_output: 결과를 URL 대신 바로 base64 로 받아 CORS·다운로드 한 단계를 줄인다. */
  function buildWaveSpeedBody(opts) {
    const o = opts || {};
    return {
      prompt: String(o.prompt || RESTORE_PROMPT),
      images: [String(o.imageUrl || "")],
      quality: o.quality || WS_QUALITY,
      resolution: o.resolution || WS_RESOLUTION,
      output_format: o.outputFormat || "png",
      enable_base64_output: true
    };
  }

  /* ---------- 응답 파싱 ---------- */
  /** 제출 응답 { code, message, data:{ id, status, urls:{get} } } → { id, status, url } */
  function parseSubmit(payload) {
    const p = payload || {};
    const d = p.data || p;
    const id = String((d && d.id) || "");
    if (!id) {
      const msg = String(p.message || d.message || p.error || d.error || "");
      throw new Error("WaveSpeedAI가 작업 번호를 주지 않았어." + (msg ? " (" + msg.slice(0, 140) + ")" : ""));
    }
    return { id, status: String(d.status || ""), url: (d.urls && d.urls.get) || resultUrl(id) };
  }

  /** 결과 outputs → { url } 또는 { base64, mime } (enable_base64_output 이면 접두어 없는 base64) */
  function parseOutput(outputs) {
    const list = Array.isArray(outputs) ? outputs : [];
    const first = list.length ? list[0] : null;
    let s = "";
    if (typeof first === "string") s = first;
    else if (first && typeof first === "object") s = String(first.url || first.base64 || first.output || "");
    if (!s) throw new Error("WaveSpeedAI가 이미지를 보내지 않았어. 다시 시도해 줘.");
    if (/^https?:\/\//i.test(s)) return { url: s };
    if (s.slice(0, 5) === "data:") {
      const comma = s.indexOf(",");
      return { base64: s.slice(comma + 1), mime: s.slice(5, s.indexOf(";")) || "image/png" };
    }
    return { base64: s, mime: "image/png" };
  }

  /** 결과에 실제 청구액이 실려 오면 그 값을, 없으면 null.
   *  (공식 문서의 result 응답 필드에는 비용이 없어 보통 null → 화면은 모델 단가로 계산한다.
   *   사용량·청구 API(POST /user/usage_stats · /billings)는 별도라 이 호출에서는 쓰지 않는다.) */
  function parseCost(d) {
    const o = d || {};
    const cands = [
      o.cost, o.cost_usd, o.price, o.price_usd, o.charge,
      o.billing && o.billing.cost, o.billing && o.billing.amount,
      o.usage && o.usage.cost, o.usage && o.usage.cost_usd
    ];
    for (let i = 0; i < cands.length; i++) {
      const v = cands[i];
      if (v == null) continue;
      const n = typeof v === "number" ? v : Number(String(v).replace(/[^0-9.\-]/g, ""));
      if (isFinite(n) && n >= 0) return n;
    }
    return null;
  }

  /** 결과 응답 → { status, url?, base64?, costUsd?, error } (completed 일 때만 이미지가 들어 있다) */
  function parseResult(payload) {
    const p = payload || {};
    const d = p.data || p;
    const status = String((d && d.status) || "").toLowerCase();
    if (status === "completed") {
      const out = parseOutput(d.outputs);
      return { status: status, url: out.url, base64: out.base64, mime: out.mime, costUsd: parseCost(d), error: "" };
    }
    return { status: status, costUsd: null, error: String((d && d.error) || p.message || "") };
  }

  /** 업로드 응답 → download_url */
  function parseUpload(payload) {
    const p = payload || {};
    const d = p.data || p;
    return String((d && (d.download_url || d.url)) || "");
  }

  const FINAL_FAIL = { failed: 1, cancelled: 1, timeout: 1, deleted: 1 };

  /* ---------- 오류 안내 ---------- */
  function bodyText(status, body) {
    const t = String(body == null ? "" : body);
    try {
      const j = JSON.parse(t);
      if (j && j.message) return String(j.message);
      if (j && j.detail) return typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail);
      if (j && j.error) return typeof j.error === "string" ? j.error : String(j.error.message || JSON.stringify(j.error));
    } catch { /* 평문 */ }
    return t.slice(0, 200);
  }

  function errorMessage(status, body) {
    const detail = bodyText(status, body);
    const tail = detail ? " (" + detail.replace(/\s+/g, " ").slice(0, 140) + ")" : "";
    if (status === 400 || status === 422) {
      return "WaveSpeedAI가 요청 형식을 거부했어. 사진을 다시 올려 한 번 더 시도해 줘." + tail;
    }
    if (status === 401) {
      return "WaveSpeedAI API 키가 올바르지 않아. " + WS_KEY_PAGE + " 에서 키를 다시 확인해 줘." + tail;
    }
    if (status === 402) {
      return "WaveSpeedAI 크레딧이 모자라. " + WS_TOPUP_PAGE + " 에서 충전해 줘." + tail;
    }
    if (status === 403) {
      if (/balance|credit|insufficient|quota/i.test(detail)) {
        return "WaveSpeedAI 잔액이 모자라. " + WS_TOPUP_PAGE + " 에서 충전해 줘." + tail;
      }
      return "이 키로는 이 요청을 할 수 없어(권한·IP 허용목록). " + WS_KEY_PAGE + " 에서 키를 다시 만들어 써 줘." + tail;
    }
    if (status === 404) {
      return "이 모델·작업을 찾지 못했어. 앱을 새로 고친 뒤 다시 시도해 줘." + tail;
    }
    if (status === 413) return "사진이 너무 커. 자르기로 문제 부분만 남기고 다시 시도해 줘." + tail;
    if (status === 429) {
      return "WaveSpeedAI 요청이 몰렸어. 10~30초 뒤에 다시 시도해 줘." + tail;
    }
    if (status >= 500) {
      return "WaveSpeedAI 서버가 잠시 붐비고 있어. 10~20초 뒤에 다시 시도해 줘." + tail;
    }
    return "WaveSpeedAI 오류(" + status + ")." + tail;
  }

  async function readJson(res) {
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(errorMessage(res.status, text));
      err.status = res.status;
      throw err;
    }
    if (!text) return {};
    try { return JSON.parse(text); }
    catch { throw new Error("응답을 해석하지 못했어. 잠시 뒤 다시 시도해 줘."); }
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      if (typeof root.setTimeout === "function") root.setTimeout(resolve, ms);
      else resolve();
    });
  }

  function now() {
    return (root.Date && typeof root.Date.now === "function") ? root.Date.now() : 0;
  }

  function needKey(o) {
    const apiKey = String((o && o.apiKey) || "").trim();
    if (!apiKey) throw new Error("WaveSpeedAI API 키가 없어. " + WS_KEY_PAGE + " 에서 만들어 저장해 줘.");
    return apiKey;
  }

  function needFetch(o) {
    const fetchImpl = (o && o.fetchImpl) || root.fetch;
    if (!fetchImpl) throw new Error("이 브라우저에서는 네트워크 요청을 할 수 없어.");
    return fetchImpl;
  }

  /* ---------- 1) 사진 올리기 (images 는 URL 만 받는다) ---------- */
  function defaultForm(bytes, mime, filename) {
    const FD = root.FormData, BlobC = root.Blob;
    if (!FD || !BlobC) return null;
    const fd = new FD();
    fd.append("file", new BlobC([bytes], { type: mime || "image/jpeg" }), filename);
    return fd;
  }

  /** POST {BASE}/media/upload/binary (multipart `file`) → { url, filename }
   *  WaveSpeedAI 저장소는 7일 뒤 지워지고, 받은 주소를 images 에 그대로 넣는다.
   *  Content-Type 은 FormData 가 boundary 와 함께 스스로 정하게 둔다(직접 넣으면 preflight 가 깨진다). */
  async function uploadImage(opts) {
    const o = opts || {};
    const apiKey = needKey(o);
    const fetchImpl = needFetch(o);
    const mime = o.mime || "image/jpeg";
    const bytes = b64ToBytes(o.imageBase64 || o.image || "");
    if (!bytes.length) throw new Error("보낼 사진이 비어 있어. 사진을 다시 올려 줘.");
    const filename = o.filename || ("c15-" + String(now()) + extOf(mime));
    const form = o.formImpl ? o.formImpl(bytes, mime, filename) : defaultForm(bytes, mime, filename);
    if (!form) throw new Error("이 브라우저에서는 사진을 올릴 수 없어(FormData 없음).");

    let res;
    try {
      res = await fetchImpl(WS_UPLOAD_URL, {
        method: "POST",
        headers: { Authorization: "Bearer " + apiKey },
        body: form
      });
    } catch (e) {
      throw new Error("WaveSpeedAI에 사진을 올리지 못했어. 인터넷 연결을 확인해 줘. (" + (e && e.message ? e.message : e) + ")");
    }
    const payload = await readJson(res);
    const url = parseUpload(payload);
    if (!url) throw new Error("사진을 올렸는데 주소가 오지 않았어. 다시 시도해 줘.");
    return { url, filename };
  }

  /* ---------- 2) 작업 제출 ---------- */
  /** POST {BASE}/openai/gpt-image-2.5-flare/edit → { id, status, url } */
  async function submit(opts) {
    const o = opts || {};
    const apiKey = needKey(o);
    const fetchImpl = needFetch(o);
    const imageUrl = String(o.imageUrl || "");
    if (!imageUrl) throw new Error("보낼 사진 주소가 없어. 사진을 다시 올려 줘.");
    const body = buildWaveSpeedBody({
      prompt: o.prompt, imageUrl: imageUrl, quality: o.quality, resolution: o.resolution, outputFormat: o.outputFormat
    });
    let res;
    try {
      res = await fetchImpl(o.url || WS_SUBMIT_URL, {
        method: "POST",
        headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
    } catch (e) {
      // 제출은 자동 재시도하지 않는다: 끊겨도 작업이 만들어졌을 수 있어 두 번 청구될 수 있다.
      throw new Error("WaveSpeedAI에 연결하지 못했어. 작업이 이미 만들어졌을 수 있으니 " + WS_HISTORY_PAGE +
        " 를 먼저 확인하고, 없을 때만 다시 실행해 줘. (" + (e && e.message ? e.message : e) + ")");
    }
    const payload = await readJson(res);
    return parseSubmit(payload);
  }

  /* ---------- 3) 결과 기다리기 ---------- */
  /** GET {BASE}/predictions/{id}/result 를 2초 간격으로 묻는다.
   *  completed → { status, url|base64 } · failed/cancelled/timeout/deleted → 오류
   *  429·5xx·끊김은 폴링을 이어 가고, 제한 시간(기본 3분)이 지나면 이력 확인을 안내한다. */
  async function pollResult(opts) {
    const o = opts || {};
    const apiKey = needKey(o);
    const fetchImpl = needFetch(o);
    const id = String(o.id || "");
    if (!id) throw new Error("기다릴 작업 번호가 없어. 다시 실행해 줘.");
    const url = o.url || resultUrl(id);
    const interval = Number(o.intervalMs) > 0 ? Number(o.intervalMs) : WS_POLL_MS;
    const limit = Number(o.timeoutMs) > 0 ? Number(o.timeoutMs) : WS_TIMEOUT_MS;
    const wait = typeof o.wait === "function" ? o.wait : sleep;
    const t0 = now();
    let attempts = 0;

    for (;;) {
      attempts++;
      let res = null, netErr = null;
      try {
        res = await fetchImpl(url, { method: "GET", headers: { Authorization: "Bearer " + apiKey } });
      } catch (e) {
        netErr = e;
      }

      if (netErr) {
        // 끊긴 연결은 작업 실패가 아니다 → 계속 묻는다.
        if (now() - t0 >= limit) {
          throw new Error("결과를 기다리다 시간이 다 됐어(연결 끊김). " + WS_HISTORY_PAGE + " 에서 결과를 확인해 줘.");
        }
        await wait(interval);
        continue;
      }

      if (res.ok) {
        const payload = await readJson(res);
        const r = parseResult(payload);
        if (r.status === "completed") {
          return { status: r.status, url: r.url, base64: r.base64, mime: r.mime, costUsd: r.costUsd, id: id, attempts: attempts };
        }
        if (FINAL_FAIL[r.status]) {
          const why = r.error ? " (" + r.error.slice(0, 140) + ")" : "";
          const err = new Error("WaveSpeedAI가 복원을 끝내지 못했어(" + r.status + ")." + why + " 크레딧이 청구됐는지는 " + WS_HISTORY_PAGE + " 에서 확인해 줘.");
          err.status = r.status;
          throw err;
        }
        // created · processing 등은 계속 기다린다.
      } else if (res.status === 429 || res.status >= 500) {
        // 일시 오류(요청 폭주·서버 혼잡)는 폴링을 이어 간다.
      } else {
        const text = await res.text();
        const err = new Error(errorMessage(res.status, text));
        err.status = res.status;
        throw err;
      }

      if (now() - t0 >= limit) {
        throw new Error("아직 만드는 중이야(제한 시간 초과). 잠시 뒤 " + WS_HISTORY_PAGE + " 에서 결과를 확인해 줘.");
      }
      await wait(interval);
    }
  }

  /* ---------- 한 번에: 올리기 → 제출 → 기다리기 ---------- */
  async function requestWaveSpeed(opts) {
    const o = opts || {};
    const apiKey = needKey(o);
    const fetchImpl = needFetch(o);
    const onStep = typeof o.onStep === "function" ? o.onStep : function () {};

    let uploadUrl = String(o.imageUrl || "");
    if (!uploadUrl) {
      onStep("upload");
      const up = await uploadImage({
        apiKey: apiKey, imageBase64: o.imageBase64 || o.image, mime: o.mime,
        filename: o.filename, fetchImpl: fetchImpl, formImpl: o.formImpl
      });
      uploadUrl = up.url;
    }

    onStep("submit");
    const s = await submit({
      apiKey: apiKey, prompt: o.prompt, imageUrl: uploadUrl, quality: o.quality,
      resolution: o.resolution, outputFormat: o.outputFormat, url: o.submitUrl, fetchImpl: fetchImpl
    });

    onStep("poll");
    const r = await pollResult({
      apiKey: apiKey, id: s.id, url: s.url, fetchImpl: fetchImpl,
      intervalMs: o.intervalMs, timeoutMs: o.timeoutMs, wait: o.wait
    });

    return {
      status: r.status, url: r.url, base64: r.base64, mime: r.mime || "image/png",
      costUsd: r.costUsd != null ? r.costUsd : null,
      provider: "wavespeed", model: o.model || WS_MODEL,
      predictionId: s.id, uploadUrl: uploadUrl, attempts: r.attempts
    };
  }

  /** 모델 id 만 보고 알맞은 제공자로 보낸다(지금은 WaveSpeedAI 하나). */
  async function edit(opts) {
    const o = opts || {};
    const m = modelById(o.modelId);
    const imageBase64 = o.imageBase64 || splitDataUri(o.imageDataUri || "").base64;
    const mime = o.mime || splitDataUri(o.imageDataUri || "").mime || "image/jpeg";
    return requestWaveSpeed({ ...o, model: m.model, imageBase64: imageBase64, mime: mime });
  }

  /** 결과가 url 이면 받아 와서 base64 로 만든다(enable_base64_output 이 막힌 경우 대비). */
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

  /* ---------- 잔액 ---------- */
  function parseBalance(payload) {
    const p = payload || {};
    const asNum = function (v) {
      const n = typeof v === "number" ? v : Number(String(v == null ? "" : v).replace(/[^0-9.\-]/g, ""));
      return isFinite(n) ? n : null;
    };
    if (p.data && p.data.balance != null) return asNum(p.data.balance);
    if (p.balance != null) return asNum(p.balance);
    if (p.data && p.data.credits && p.data.credits.current_balance != null) return asNum(p.data.credits.current_balance);
    if (typeof p === "number" || typeof p === "string") return asNum(p);
    return null;
  }

  /** GET {BASE}/balance → { usd, source:"balance" } · 실패하면 usd:null 과 이유(지어내지 않는다). */
  async function wavespeedBalance(opts) {
    const o = opts || {};
    const apiKey = String(o.apiKey || "").trim();
    if (!apiKey) return { usd: null, reason: "nokey" };
    const fetchImpl = o.fetchImpl || root.fetch;
    if (!fetchImpl) return { usd: null, reason: "nofetch" };

    let res;
    try {
      res = await fetchImpl(WS_BALANCE_URL, { method: "GET", headers: { Authorization: "Bearer " + apiKey } });
    } catch (e) {
      return { usd: null, reason: "network", detail: String(e && e.message ? e.message : e) };
    }
    const text = await res.text();
    if (!res.ok) {
      return { usd: null, reason: "status", status: res.status, detail: bodyText(res.status, text).slice(0, 140) };
    }
    let payload = null;
    try { payload = JSON.parse(text); } catch { payload = null; }
    const usd = parseBalance(payload != null ? payload : text);
    if (usd == null) return { usd: null, reason: "format", detail: String(text).slice(0, 120) };
    return { usd: usd, source: "balance" };
  }

  function imagesLeft(usd, perImageUsd) {
    const n = Number(usd);
    const per = Number(perImageUsd) > 0 ? Number(perImageUsd) : WS_USD_PER_IMAGE;
    if (!isFinite(n) || n <= 0) return 0;
    return Math.floor(n / per);
  }

  /* ---------- 이 기기 사용 기록 ---------- */
  const USAGE_KEY = "c15_restore_usage_v1";

  function emptyUsage() {
    return { byModel: {}, count: 0, krw: 0, wsCount: 0, wsKrw: 0 };
  }

  function loadUsage(storage) {
    try {
      const raw = storage ? storage.getItem(USAGE_KEY) : null;
      if (!raw) return emptyUsage();
      const o = JSON.parse(raw);
      const u = emptyUsage();
      u.count = Number(o.count) || 0;
      u.krw = Number(o.krw) || 0;
      // v1.1.5 이전 기록(fal.ai 시절)은 falCount/falKrw 였다 → 같은 뜻으로 이어 센다.
      u.wsCount = Number(o.wsCount != null ? o.wsCount : o.falCount) || 0;
      u.wsKrw = Number(o.wsKrw != null ? o.wsKrw : o.falKrw) || 0;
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
    if ((provider || m.provider) === "wavespeed") {
      u.wsCount += 1;
      u.wsKrw += cost;
    }
    try { if (storage) storage.setItem(USAGE_KEY, JSON.stringify(u)); } catch { /* 저장 실패는 무시 */ }
    return u;
  }

  root.C15Restore = {
    USD_KRW, WS_USD_PER_IMAGE,
    WS_BASE, WS_MODEL, WS_SUBMIT_URL, WS_UPLOAD_URL, WS_BALANCE_URL,
    WS_QUALITY, WS_RESOLUTION, WS_POLL_MS, WS_TIMEOUT_MS,
    WS_KEY_PAGE, WS_TOPUP_PAGE, WS_HISTORY_PAGE,
    MODELS, RESTORE_PROMPT, USAGE_KEY, FINAL_FAIL,
    modelById, providerOf, modelInfo,
    b64ToBytes, dataUri, splitDataUri, extOf, resultUrl,
    buildWaveSpeedBody, parseSubmit, parseResult, parseOutput, parseUpload, parseCost, errorMessage,
    uploadImage, submit, pollResult, requestWaveSpeed, edit, fetchImageBase64,
    parseBalance, wavespeedBalance, imagesLeft,
    emptyUsage, loadUsage, recordUsage
  };
})(typeof window !== "undefined" ? window : globalThis);
