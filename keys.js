/*! C15 라벨 프린터 · API 키 암호화 백업 (v1.1.6)
 *  API 키를 비밀번호로 암호화해 `keys.enc.json` 한 파일로 만들고, 다시 불러온다.
 *  DOM 없이 순수 함수만 둔다. 브라우저와 테스트가 같이 쓴다.
 *
 *  암호 스펙 (v1)
 *    PBKDF2-HMAC-SHA256 600,000회 · 랜덤 salt 16바이트 · AES-256-GCM · 랜덤 iv 12바이트
 *    파일: { v:1, alg:"PBKDF2-SHA256-600000/AES-256-GCM", salt:<base64>, iv:<base64>, ct:<base64> }
 *    평문: { v:1, keys:{gemini,wavespeed} }
 *    (v1.1.5부터 키는 Gemini·WaveSpeedAI 두 개. 예전 백업의 fal·deepinfra 키와 falManualBalance 는
 *     오류 없이 무시하고 복호화하며, 어떤 키를 버렸는지 ignored 로 알려 준다.)
 *
 *  C15Keys.checkPassword(pw)               { ok, reason, weak }
 *  C15Keys.buildPayload(keys)              { v:1, keys:{…} }
 *  C15Keys.hasAnyKey(payload)              키가 1개 이상인지
 *  C15Keys.encryptKeys({ password, keys|payload, subtle?, randomBytes? }) → 봉투 객체
 *  C15Keys.decryptKeys({ password, envelope|text, subtle? }) → 평문 페이로드
 *  C15Keys.parseEnvelope(text|obj)         검증된 봉투 { …, salt/iv/ct: Uint8Array }
 *  C15Keys.toJson(env)                     keys.enc.json 에 넣을 한 줄 JSON
 *  C15Keys.b64encode / b64decode
 *  C15Keys.friendlyError(err)              화면에 보여 줄 짧은 한국어
 *  C15Keys.keysParamOn(search)             주소에 ?keys=1(&keys=1) 이 붙었는지 (1회성 키 설정창 열기)
 *  C15Keys.backupParamOn(search)           주소에 ?backup=1(#backup) 이 붙었는지 (1회성 백업창 열기)
 *  C15Keys.panelVisibility({gemini,wavespeed,query})
 *                                          키 설정창·백업창을 숨길지·펼칠지 (순수 함수 · DOM 없음)
 *
 *  Web Crypto(subtle)는 앱에서는 window.crypto.subtle 을 그대로 쓰고,
 *  테스트(quickjs)에서는 같은 모양의 구현을 { subtle } 로 넣어 검사한다.
 */
(function (root) {
  "use strict";

  const VERSION = 1;
  const ALG = "PBKDF2-SHA256-600000/AES-256-GCM";
  const ITERATIONS = 600000;
  const SALT_LEN = 16;
  const IV_LEN = 12;
  const KEY_LEN = 32;          // AES-256
  const TAG_LEN = 16;          // AES-GCM 인증 태그
  const MIN_PASSWORD = 10;
  const MAX_PASSWORD = 256;
  const KEY_NAMES = ["gemini", "wavespeed"];
  const LEGACY_KEY_NAMES = ["fal", "deepinfra"];   // 예전 백업에만 있던 키: 읽을 때 조용히 버린다
  const MAX_KEY_LEN = 4096;

  function fail(code, message) {
    const e = new Error(message);
    e.name = "C15KeysError";
    e.code = code;
    throw e;
  }

  /* ---------- UTF-8 (TextEncoder 없이) ---------- */
  function utf8Encode(str) {
    const s = String(str == null ? "" : str);
    const out = [];
    for (let i = 0; i < s.length; i++) {
      let c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        const d = s.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) {
          c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
          i++;
        }
      }
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return new Uint8Array(out);
  }

  function utf8Decode(bytes) {
    const a = bytes || new Uint8Array(0);
    let out = "";
    for (let i = 0; i < a.length;) {
      const b = a[i];
      let c;
      if (b < 0x80) { c = b; i += 1; }
      else if ((b & 0xe0) === 0xc0 && i + 1 < a.length) {
        c = ((b & 0x1f) << 6) | (a[i + 1] & 63); i += 2;
      } else if ((b & 0xf0) === 0xe0 && i + 2 < a.length) {
        c = ((b & 0x0f) << 12) | ((a[i + 1] & 63) << 6) | (a[i + 2] & 63); i += 3;
      } else if ((b & 0xf8) === 0xf0 && i + 3 < a.length) {
        c = ((b & 0x07) << 18) | ((a[i + 1] & 63) << 12) | ((a[i + 2] & 63) << 6) | (a[i + 3] & 63); i += 4;
      } else { c = 0xfffd; i += 1; }
      if (c > 0x10ffff) c = 0xfffd;
      if (c >= 0x10000) {
        c -= 0x10000;
        out += String.fromCharCode(0xd800 + (c >> 10), 0xdc00 + (c & 0x3ff));
      } else {
        out += String.fromCharCode(c);
      }
    }
    return out;
  }

  /* ---------- base64 (btoa 없이, quickjs 테스트 포함) ---------- */
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

  function b64encode(bytes) {
    const a = bytes || new Uint8Array(0);
    let out = "";
    for (let i = 0; i < a.length; i += 3) {
      const b0 = a[i];
      const has1 = i + 1 < a.length;
      const has2 = i + 2 < a.length;
      const b1 = has1 ? a[i + 1] : 0;
      const b2 = has2 ? a[i + 2] : 0;
      out += B64[b0 >> 2] +
        B64[((b0 & 3) << 4) | (b1 >> 4)] +
        (has1 ? B64[((b1 & 15) << 2) | (b2 >> 6)] : "=") +
        (has2 ? B64[b2 & 63] : "=");
    }
    return out;
  }

  function b64decode(str) {
    let s = String(str == null ? "" : str).replace(/\s+/g, "");
    if (!s) fail("b64_empty", "base64 값이 비어 있어.");
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(s)) fail("b64_bad", "base64 문자가 아닌 값이 섞여 있어(파일이 잘렸는지 확인해 줘).");
    s = s.replace(/=+$/, "");
    if (s.length % 4 === 1) fail("b64_bad", "base64 길이가 맞지 않아(파일이 잘렸는지 확인해 줘).");
    const out = [];
    let buf = 0, bits = 0;
    for (let i = 0; i < s.length; i++) {
      const idx = B64.indexOf(s[i]);
      if (idx < 0) fail("b64_bad", "base64 문자가 아니야.");
      buf = (buf << 6) | idx;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out.push((buf >> bits) & 0xff);
        buf &= (1 << bits) - 1;
      }
    }
    return new Uint8Array(out);
  }

  function hex(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
    return s;
  }

  /* ---------- 비밀번호 ---------- */
  function checkPassword(pw) {
    const s = String(pw == null ? "" : pw);
    if (!s) return { ok: false, reason: "비밀번호를 먼저 넣어 줘.", weak: false };
    if (s.length < MIN_PASSWORD) {
      return { ok: false, reason: "비밀번호는 10자 이상이어야 해(지금 " + s.length + "자).", weak: false };
    }
    if (s.length > MAX_PASSWORD) {
      return { ok: false, reason: "비밀번호가 너무 길어(256자 이하로).", weak: false };
    }
    const weak = !(/[A-Za-z]/.test(s) && /[0-9]/.test(s));
    return {
      ok: true,
      reason: weak ? "영문과 숫자를 섞으면 더 좋아(지금도 쓸 수 있어)." : "",
      weak: weak,
    };
  }

  /* ---------- 평문 페이로드 ---------- */
  function buildPayload(keys) {
    const src = keys || {};
    const out = { v: VERSION, keys: {} };
    for (let i = 0; i < KEY_NAMES.length; i++) {
      const n = KEY_NAMES[i];
      const raw = src[n];
      const v = String(raw == null ? "" : raw).trim();
      if (v) out.keys[n] = v;
    }
    return out;
  }

  function hasAnyKey(payload) {
    if (!payload || !payload.keys) return false;
    for (let i = 0; i < KEY_NAMES.length; i++) if (payload.keys[KEY_NAMES[i]]) return true;
    return false;
  }

  function normalizePayload(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) fail("payload", "키 묶음이 JSON 객체가 아니야(손상됐어).");
    if (obj.v !== VERSION) fail("payload_v", "키 파일 버전(" + obj.v + ")이 이 앱(v" + VERSION + ")과 달라.");
    if (!obj.keys || typeof obj.keys !== "object" || Array.isArray(obj.keys)) fail("payload_keys", "keys 항목이 없어(손상됐어).");
    const out = { v: VERSION, keys: {} };
    for (let i = 0; i < KEY_NAMES.length; i++) {
      const n = KEY_NAMES[i];
      const raw = obj.keys[n];
      if (raw == null) continue;
      if (typeof raw !== "string") fail("payload_key_type", n + " 키가 문자열이 아니야(손상됐어).");
      const v = raw.trim();
      if (v.length > MAX_KEY_LEN) fail("payload_key_long", n + " 키가 너무 길어(손상됐어).");
      if (v) out.keys[n] = v;
    }
    // 예전 백업의 fal·deepinfra 키는 값 검사 없이 버리고, 무엇을 버렸는지만 알려 준다.
    const ignored = [];
    for (let j = 0; j < LEGACY_KEY_NAMES.length; j++) {
      const n = LEGACY_KEY_NAMES[j];
      const raw = obj.keys[n];
      if (typeof raw === "string" && raw.trim()) ignored.push(n);
    }
    if (ignored.length) out.ignored = ignored;
    return out;
  }

  /* ---------- 봉투(keys.enc.json) ---------- */
  function parseEnvelope(input) {
    let obj = input;
    if (typeof input === "string") {
      const text = input.trim();
      if (!text) fail("env_empty", "암호문이 비어 있어.");
      try { obj = JSON.parse(text); }
      catch { fail("env_json", "JSON으로 읽을 수 없어(복사가 잘렸거나 다른 파일이야)."); }
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) fail("env_shape", "암호문 형식이 아니야(JSON 객체가 아님).");
    if (obj.v !== VERSION) fail("env_v", "지원하지 않는 파일 버전이야(v" + obj.v + ").");
    if (obj.alg !== ALG) fail("env_alg", "암호 방식 표기(" + obj.alg + ")가 이 앱과 달라.");
    const salt = b64decode(obj.salt);
    const iv = b64decode(obj.iv);
    const ct = b64decode(obj.ct);
    if (salt.length !== SALT_LEN) fail("env_salt", "salt가 " + SALT_LEN + "바이트가 아니야(손상됐어).");
    if (iv.length !== IV_LEN) fail("env_iv", "iv가 " + IV_LEN + "바이트가 아니야(손상됐어).");
    if (ct.length < TAG_LEN + 1) fail("env_ct", "암호문이 너무 짧아(손상됐어).");
    return { v: VERSION, alg: ALG, salt: salt, iv: iv, ct: ct };
  }

  function toJson(env) {
    if (!env || typeof env !== "object") fail("env_shape", "저장할 암호문이 없어.");
    return JSON.stringify({
      v: VERSION,
      alg: ALG,
      salt: String(env.salt),
      iv: String(env.iv),
      ct: String(env.ct),
    });
  }

  /* ---------- Web Crypto ---------- */
  function resolveSubtle(opts) {
    const s = (opts && opts.subtle) || (root.crypto && root.crypto.subtle);
    if (!s || typeof s.importKey !== "function") {
      fail("nocrypto", "이 브라우저에서는 암호화를 쓸 수 없어. HTTPS(또는 localhost)에서 열어 줘.");
    }
    return s;
  }

  function resolveRandom(opts) {
    if (opts && typeof opts.randomBytes === "function") return opts.randomBytes;
    return function (n) {
      const c = root.crypto;
      if (!c || typeof c.getRandomValues !== "function") fail("nocrypto", "이 브라우저에서는 난수를 만들 수 없어(Web Crypto 필요).");
      const a = new Uint8Array(n);
      c.getRandomValues(a);
      return a;
    };
  }

  async function deriveAesKey(subtle, password, salt, usages) {
    const pwBytes = utf8Encode(password);
    const base = await subtle.importKey("raw", pwBytes, "PBKDF2", false, ["deriveBits"]);
    const bits = await subtle.deriveBits(
      { name: "PBKDF2", salt: salt, iterations: ITERATIONS, hash: "SHA-256" },
      base,
      KEY_LEN * 8
    );
    return subtle.importKey("raw", new Uint8Array(bits), { name: "AES-GCM" }, false, usages);
  }

  async function encryptKeys(opts) {
    const o = opts || {};
    const password = String(o.password == null ? "" : o.password);
    const chk = checkPassword(password);
    if (!chk.ok) fail("password", chk.reason);

    const payload = o.payload || buildPayload(o.keys);
    const clean = normalizePayload(payload);
    if (!hasAnyKey(clean)) fail("empty", "이 기기에 저장된 키가 없어. 먼저 키를 저장한 뒤 백업해 줘.");

    const subtle = resolveSubtle(o);
    const rnd = resolveRandom(o);
    const salt = rnd(SALT_LEN);
    const iv = rnd(IV_LEN);
    if (!salt || salt.length !== SALT_LEN) fail("random", "salt 길이가 맞지 않아.");
    if (!iv || iv.length !== IV_LEN) fail("random", "iv 길이가 맞지 않아.");

    const key = await deriveAesKey(subtle, password, new Uint8Array(salt), ["encrypt"]);
    const plain = utf8Encode(JSON.stringify(clean));
    let ct;
    try {
      ct = await subtle.encrypt({ name: "AES-GCM", iv: new Uint8Array(iv) }, key, plain);
    } catch (e) {
      fail("encrypt", "암호화에 실패했어: " + (e && e.message ? e.message : String(e)));
    }
    return {
      v: VERSION,
      alg: ALG,
      salt: b64encode(new Uint8Array(salt)),
      iv: b64encode(new Uint8Array(iv)),
      ct: b64encode(new Uint8Array(ct)),
    };
  }

  async function decryptKeys(opts) {
    const o = opts || {};
    const password = String(o.password == null ? "" : o.password);
    if (!password) fail("password", "비밀번호를 넣어 줘.");
    const env = parseEnvelope(o.envelope != null ? o.envelope : o.text);
    const subtle = resolveSubtle(o);

    let plain;
    try {
      const key = await deriveAesKey(subtle, password, env.salt, ["decrypt"]);
      plain = await subtle.decrypt({ name: "AES-GCM", iv: env.iv }, key, env.ct);
    } catch (e) {
      if (e && e.code) throw e;
      fail("decrypt", "비밀번호가 틀렸거나 파일이 손상됐어. 다시 확인해 줘.");
    }

    let obj;
    try { obj = JSON.parse(utf8Decode(new Uint8Array(plain))); }
    catch { fail("payload_json", "복호화는 됐는데 내용이 JSON이 아니야(손상됐어)."); }
    // 예전 백업(fal·deepinfra 만)이어도 오류 없이 돌려준다. 쓰는 키가 없으면 ignored 로 알 수 있다.
    return normalizePayload(obj);
  }

  /* ---------- 키 설정창 표시 여부 (순수 · DOM 없음) ----------
   * 키가 저장되어 있으면 설정창을 숨기고, 없을 때만 보여 준다.
   * 주소에 keys=1 이 붙은 로드에서만(1회성) 키가 있어도 보여 주고 펼친다.
   *   ?keys=1 · &keys=1 · ?keys  → 켜짐 / ?keys=0 · keys=false · keys=off → 꺼짐
   */
  function paramOn(search, name) {
    const s = String(search == null ? "" : search);
    const re = new RegExp("(?:^|[?&#])" + name + "(?:=([^&#]*))?", "gi");
    let m, val = null;
    while ((m = re.exec(s)) !== null) val = m[1] == null ? "" : m[1];
    if (val === null) return false;
    const v = String(val).trim().toLowerCase();
    return v !== "0" && v !== "false" && v !== "off" && v !== "no";
  }

  /** ?keys=1(&keys=1, #keys) : 키 설정창까지 강제로 연다(수정·삭제용) */
  function keysParamOn(search) {
    return paramOn(search, "keys");
  }

  /** ?backup=1(&backup=1, #backup) : 키 암호화 백업·불러오기 창만 연다(일회성 링크용) */
  function backupParamOn(search) {
    return paramOn(search, "backup");
  }

  /**
   * 키 설정창·백업창을 숨길지·펼칠지 계산한다(순수 함수).
   *  - 키가 이 기기에 저장되어 있으면 그 설정창은 숨긴다.
   *  - 백업·불러오기 창도 키가 하나라도 있으면 숨긴다(평소 화면에서 빠진다).
   *  - 주소에 ?keys=1 이 붙으면 키 설정창까지, ?backup=1 이 붙으면 백업창을 1회성으로 연다.
   */
  function panelVisibility(opts) {
    const o = opts || {};
    const query = o.query == null ? "" : o.query;
    const keysOn = keysParamOn(query);
    const backupOn = backupParamOn(query);
    const forced = keysOn;
    const backupForced = keysOn || backupOn;
    const has = function (v) { return String(v == null ? "" : v).trim().length > 0; };
    const one = function (key) {
      const saved = has(key);
      return { saved: saved, hidden: saved && !forced, open: forced };
    };
    const anySaved = has(o.gemini) || has(o.wavespeed);
    return {
      forced: forced,
      backupForced: backupForced,
      backupOnly: backupOn && !keysOn,
      gemini: one(o.gemini),
      wavespeed: one(o.wavespeed),
      backup: { saved: anySaved, hidden: anySaved && !backupForced, open: backupForced }
    };
  }

  function friendlyError(err) {
    if (!err) return "알 수 없는 오류";
    if (err.name === "C15KeysError" || err.code) return err.message;
    const msg = String(err.message || err);
    if (/OperationError|decrypt/i.test(msg)) return "비밀번호가 틀렸거나 파일이 손상됐어. 다시 확인해 줘.";
    return msg;
  }

  root.C15Keys = {
    VERSION: VERSION,
    ALG: ALG,
    ITERATIONS: ITERATIONS,
    SALT_LEN: SALT_LEN,
    IV_LEN: IV_LEN,
    KEY_LEN: KEY_LEN,
    MIN_PASSWORD: MIN_PASSWORD,
    KEY_NAMES: KEY_NAMES,
    LEGACY_KEY_NAMES: LEGACY_KEY_NAMES,
    checkPassword: checkPassword,
    keysParamOn: keysParamOn,
    backupParamOn: backupParamOn,
    panelVisibility: panelVisibility,
    buildPayload: buildPayload,
    hasAnyKey: hasAnyKey,
    normalizePayload: normalizePayload,
    parseEnvelope: parseEnvelope,
    toJson: toJson,
    encryptKeys: encryptKeys,
    decryptKeys: decryptKeys,
    friendlyError: friendlyError,
    utf8Encode: utf8Encode,
    utf8Decode: utf8Decode,
    b64encode: b64encode,
    b64decode: b64decode,
    hex: hex,
  };
})(typeof window !== "undefined" ? window : globalThis);
