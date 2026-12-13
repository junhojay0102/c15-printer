#!/usr/bin/env python3
"""C15 라벨 프린터 · 새 기능 단위 테스트 (QR 생성 · 스캔 보정 · Gemini 파싱 · 이전 인쇄)

    python3 tools/test_features.py

- quickjs 로 qr.js / scan.js / gemini.js / history.js 를 그대로 불러 검사한다. (필수)
- segno 가 있으면 QR 행렬을 표준 구현과 대조한다. (선택)
- OpenCV(cv2) 가 있으면 만든 QR을 실제로 스캔해 글자가 되돌아오는지 본다. (선택)
- index.html / sw.js 의 버전·탭 구성을 검사한다.
"""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
VERSION = "2026.12.13.3"
CACHE = "c15-printer-v8"

JS_BOOT = r"""
var __out = [];
globalThis.check = function (name, cond, detail) {
  __out.push({ name: name, ok: !!cond, detail: detail == null ? "" : String(detail) });
};
var check = globalThis.check;

function rgbaFromGray(w, h, fn) {
  var d = new Uint8ClampedArray(w * h * 4);
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      var v = fn(x, y), p = (y * w + x) * 4;
      d[p] = d[p + 1] = d[p + 2] = Math.max(0, Math.min(255, v | 0));
      d[p + 3] = 255;
    }
  }
  return { width: w, height: h, data: d };
}
function grayAt(img, x, y) { return img.data[(y * img.width + x) * 4]; }
function share(img, pred) {
  var n = 0, hit = 0;
  for (var y = 0; y < img.height; y++) for (var x = 0; x < img.width; x++) {
    n++; if (pred(grayAt(img, x, y), x, y)) hit++;
  }
  return hit / n;
}
function fakeStorage(limit) {
  var data = {};
  return {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
    setItem: function (k, v) {
      var next = {}, total = 0, x;
      for (x in data) next[x] = data[x];
      next[k] = String(v);
      for (x in next) total += next[x].length;
      if (limit && total > limit) {
        var e = new Error("QuotaExceededError");
        e.name = "QuotaExceededError";
        throw e;
      }
      data = next;
    },
    removeItem: function (k) { delete data[k]; }
  };
}
function jsonPayload(obj) { return JSON.stringify(obj); }
function completion(text) {
  return { candidates: [{ content: { parts: [{ text: text }] } }] };
}
"""

JS_TESTS = r"""
(function () {
  var QR = globalThis.C15QR, SC = globalThis.C15Scan, G = globalThis.C15Gemini, H = globalThis.C15History;
  if (!QR || !SC || !G || !H) {
    check("모듈 로드(qr·scan·gemini·history)", false, [!!QR, !!SC, !!G, !!H].join(","));
    return JSON.stringify(__out);
  }

  /* ---------------- QR ---------------- */
  check("QR v1-M 용량 14바이트", QR.capacityBytes(1, "M") === 14, QR.capacityBytes(1, "M"));
  check("QR v1-L/Q/H 용량 17/11/7", QR.capacityBytes(1, "L") === 17 && QR.capacityBytes(1, "Q") === 11 && QR.capacityBytes(1, "H") === 7,
    [QR.capacityBytes(1, "L"), QR.capacityBytes(1, "Q"), QR.capacityBytes(1, "H")].join("/"));
  check("QR v40-L 용량 2953", QR.capacityBytes(40, "L") === 2953, QR.capacityBytes(40, "L"));

  var q1 = QR.encode("HELLO", { ecc: "M", version: 1, mask: 0 });
  check("QR v1 크기 21×21", q1.size === 21 && q1.modules.length === 441, q1.size);
  var darkAt = function (q, x, y) { return q.modules[y * q.size + x] === 1; };
  check("파인더 패턴(좌상 7×7)", darkAt(q1, 0, 0) && darkAt(q1, 6, 6) && darkAt(q1, 3, 3) && darkAt(q1, 1, 1) === false,
    [darkAt(q1, 0, 0), darkAt(q1, 6, 6), darkAt(q1, 3, 3), darkAt(q1, 1, 1)].join(","));
  check("파인더 분리 여백(7,7 흰색)", !darkAt(q1, 7, 7));
  var timingOk = true;
  for (var i = 8; i < 13; i++) if (darkAt(q1, i, 6) !== (i % 2 === 0)) timingOk = false;
  check("타이밍 패턴(y=6 교대)", timingOk);

  var url = "https://junhojay0102.github.io/c15-printer/";
  var qUrl = QR.encode(url, { ecc: "M" });
  check("URL 자동 버전(<=6) · 크기 일치", qUrl.version <= 6 && qUrl.size === qUrl.version * 4 + 17, "v" + qUrl.version);
  check("마스크 자동 선택 0~7", qUrl.mask >= 0 && qUrl.mask <= 7, qUrl.mask);

  var q2 = QR.encode("공수1 복소수 해설", { ecc: "M" });
  check("한글 UTF-8 바이트 길이 24", QR._internal.utf8Bytes("공수1 복소수 해설").length === 24,
    QR._internal.utf8Bytes("공수1 복소수 해설").length);
  check("한글 QR 자동 버전", q2.version >= 2 && q2.size === q2.version * 4 + 17, "v" + q2.version);

  var sizes = [];
  for (var m = 0; m < 8; m++) {
    var qm = QR.encode("MASK-TEST", { ecc: "M", version: 2, mask: m });
    sizes.push(qm.modules.join(""));
  }
  var uniq = {};
  sizes.forEach(function (s) { uniq[s] = 1; });
  check("마스크 8종 모두 다름", Object.keys(uniq).length === 8, Object.keys(uniq).length);
  check("같은 입력 = 같은 출력(결정적)", QR.encode("ABC", { ecc: "M" }).modules.join("") === QR.encode("ABC", { ecc: "M" }).modules.join(""));

  var threw = false;
  try { QR.encode("x".repeat(4000), { ecc: "H" }); } catch (e) { threw = /너무 길/.test(e.message); }
  check("용량 초과 한국어 오류", threw);
  var threw2 = false;
  try { QR.encode("abc", { ecc: "X" }); } catch (e) { threw2 = true; }
  check("잘못된 ECC 거부", threw2);

  var q7 = QR.encode("x".repeat(100), { ecc: "L", version: 7, mask: 3 });
  var verOk = true;
  for (var k = 0; k < 18; k++) {
    var a = q7.size - 11 + (k % 3), b = Math.floor(k / 3);
    if (darkAt(q7, a, b) !== darkAt(q7, b, a)) verOk = false;
  }
  check("버전 정보(7+) 대칭 배치", verOk);

  /* ---------------- 스캔 보정 ---------------- */
  var src = rgbaFromGray(2, 3, function (x, y) { return [10, 20, 30, 40, 50, 60][y * 2 + x]; });
  var cw = SC.rotate90(src, 1);
  check("rotate90 시계 방향 크기 3×2", cw.width === 3 && cw.height === 2, cw.width + "×" + cw.height);
  check("rotate90 시계 방향 픽셀", grayAt(cw, 0, 0) === 50 && grayAt(cw, 2, 0) === 10 && grayAt(cw, 0, 1) === 60 && grayAt(cw, 2, 1) === 20,
    [grayAt(cw, 0, 0), grayAt(cw, 2, 0), grayAt(cw, 0, 1), grayAt(cw, 2, 1)].join(","));
  var ccw = SC.rotate90(src, -1);
  check("rotate90 반시계 픽셀", grayAt(ccw, 0, 0) === 20 && grayAt(ccw, 2, 0) === 60 && grayAt(ccw, 0, 1) === 10,
    [grayAt(ccw, 0, 0), grayAt(ccw, 2, 0), grayAt(ccw, 0, 1)].join(","));
  var back = SC.rotate90(SC.rotate90(SC.rotate90(SC.rotate90(src, 1), 1), 1), 1);
  var same = back.width === src.width && back.height === src.height;
  for (var p = 0; same && p < src.data.length; p++) if (back.data[p] !== src.data[p]) same = false;
  check("90° 네 번 = 원본", same);

  var big = rgbaFromGray(100, 200, function (x, y) { return (x + y) % 255; });
  var cropped = SC.cropPercent(big, { left: 10, right: 20, top: 5, bottom: 15 });
  check("cropPercent 크기 70×160", cropped.width === 70 && cropped.height === 160, cropped.width + "×" + cropped.height);
  check("cropPercent 시작점", grayAt(cropped, 0, 0) === grayAt(big, 10, 10), grayAt(cropped, 0, 0) + " vs " + grayAt(big, 10, 10));
  var over = SC.cropPercent(big, { left: 80, right: 80, top: 80, bottom: 80 });
  check("과한 자르기 최소 1px 유지", over.width >= 1 && over.height >= 1, over.width + "×" + over.height);

  // 그림자 있는 종이 + 검은 글씨
  var paper = rgbaFromGray(240, 240, function (x, y) {
    var bg = 90 + x * 0.62;                       // 왼쪽은 어둡고 오른쪽은 밝은 그림자
    if (x >= 100 && x < 150 && y >= 100 && y < 150) return 30;
    return bg;
  });
  var doc = SC.processScan(paper, { mode: "document", strength: 60 });
  var bgWhite = share(doc, function (v, x, y) {
    if (x >= 100 && x < 150 && y >= 100 && y < 150) return true; // 글씨 영역 제외
    return v === 255;
  });
  var inkBlack = share(doc, function (v) { return v === 0; });
  var squareBlack = true;
  for (var yy = 110; yy < 140; yy++) for (var xx = 110; xx < 140; xx++) if (grayAt(doc, xx, yy) !== 0) squareBlack = false;
  check("문서 스캔: 그림자 배경 흰색", bgWhite > 0.97, (bgWhite * 100).toFixed(2) + "%");
  check("문서 스캔: 글씨 검정 유지", squareBlack && inkBlack > 0.005, (inkBlack * 100).toFixed(2) + "% 검정");

  var pencilImg = rgbaFromGray(80, 20, function (x, y) {
    if ($pencilDark(x, y)) return 60;
    return x < 40 ? 205 : 235;                    // 연한 샤프 205, 종이 235
  });
  function $pencilDark(x, y) { return y >= 8 && y < 12 && x >= 30 && x < 34; }
  var pen = SC.processScan(pencilImg, { mode: "pencil", strength: 60 });
  var lightLeft = 0, lightTotal = 0;
  for (var py = 0; py < 20; py++) for (var px = 0; px < 40; px++) {
    if ($pencilDark(px, py)) continue;
    lightTotal++; if (grayAt(pen, px, py) !== 255) lightLeft++;
  }
  check("필기 지우기: 연한 샤프(205) 흰색", lightLeft === 0, lightLeft + "/" + lightTotal + " 남음");
  check("필기 지우기: 진한 획(60) 유지", grayAt(pen, 31, 9) === 0, grayAt(pen, 31, 9));

  var grad = rgbaFromGray(64, 64, function (x, y) { return x * 4; });
  var dithered = SC.processScan(grad, { mode: "dither", strength: 40 });
  var onlyBW = share(dithered, function (v) { return v === 0 || v === 255; });
  var mean = 0;
  for (var q = 0; q < dithered.data.length; q += 4) mean += dithered.data[q];
  mean /= (dithered.data.length / 4);
  check("디더링: 0/255 만", onlyBW === 1, onlyBW);
  check("디더링: 평균 보존", Math.abs(mean - 126) < 12, mean.toFixed(1));

  var speck = rgbaFromGray(9, 9, function (x, y) { return (x === 4 && y === 4) ? 0 : 255; });
  var cleaned = SC.despeckle(SC.grayOf(speck), 9, 9, 2);
  check("티끌 제거", cleaned[4 * 9 + 4] === 255, cleaned[4 * 9 + 4]);

  var flat = rgbaFromGray(4, 4, function () { return 120; });
  var small = SC.resize(flat, 2, 2);
  check("축소 평균 유지", grayAt(small, 0, 0) === 120 && small.width === 2, grayAt(small, 0, 0));
  var wide = SC.toWidth(rgbaFromGray(100, 200, function () { return 255; }), 384);
  check("toWidth 384×768", wide.width === 384 && wide.height === 768, wide.width + "×" + wide.height);
  check("inkRatio 흰 종이 0", SC.inkRatio(rgbaFromGray(10, 10, function () { return 255; })) === 0);

  /* ---------------- Gemini (동기 부분) ---------------- */
  var prompt = G.buildPrompt({ includeHint: true });
  check("프롬프트: 손글씨 무시 지시", /손글씨/.test(prompt) && /무시/.test(prompt));
  check("프롬프트: JSON 형식 요구", /\{"problem"/.test(prompt) && /hint/.test(prompt));
  var promptNoHint = G.buildPrompt({ includeHint: false });
  check("프롬프트: 힌트 제외", !/힌트는 1~2줄/.test(promptNoHint), promptNoHint.slice(-40));
  check("프롬프트: 힌트만 모드", /힌트/.test(G.buildPrompt({ hintOnly: true })) && !/problem/.test(G.buildPrompt({ hintOnly: true })));

  var body = G.makeBody({ prompt: "p", imageBase64: "QUJD", mime: "image/png" });
  check("요청 본문 inline_data", body.contents[0].parts[1].inline_data.data === "QUJD" && body.contents[0].parts[1].inline_data.mime_type === "image/png");
  check("요청 본문 JSON 응답 모드", body.generationConfig.responseMimeType === "application/json");
  check("모델 주소", G.endpoint("gemini-2.5-flash") === "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent", G.endpoint("gemini-2.5-flash"));

  var fenced = G.parseResult("```json\n{\"problem\": \"x^2=4\", \"hint\": \"인수분해\"}\n```");
  check("코드펜스 JSON 파싱", fenced.parsed && fenced.problem === "x^2=4" && fenced.hint === "인수분해");
  var noisy = G.parseResult("좋아요, 결과입니다:\n{\"problem\":\"a+b\",\"hint\":\"합\"} 감사합니다");
  check("앞뒤 설명 섞인 JSON", noisy.parsed && noisy.problem === "a+b");
  var braceInString = G.parseResult('{"problem":"집합 {1,2}의 원소","hint":"개수"}');
  check("문자열 안 중괄호 처리", braceInString.problem === "집합 {1,2}의 원소", braceInString.problem);
  var plain = G.parseResult("2x + 3 = 7 을 풀어라");
  check("평문 폴백", plain.parsed === false && /2x/.test(plain.problem));
  var koreanKeys = G.parseResult('{"문제":"문제 본문","힌트":"힌트 본문"}');
  check("한글 키 허용", koreanKeys.problem === "문제 본문" && koreanKeys.hint === "힌트 본문");
  var emptyThrew = false;
  try { G.parseResult("   "); } catch (e) { emptyThrew = true; }
  check("빈 답 거부", emptyThrew);

  check("400 키 오류 안내", /API 키/.test(G.errorMessage(400, '{"error":{"message":"API key not valid"}}')));
  check("429 한도 안내", /사용량/.test(G.errorMessage(429, '{"error":{"message":"quota exceeded"}}')));
  check("404 모델 안내", /모델/.test(G.errorMessage(404, '{"error":{"message":"model not found"}}')));
  check("503 혼잡 안내", /잠시/.test(G.errorMessage(503, '{"error":{"message":"overloaded"}}')));
  check("기타 오류 상태 노출", /Gemini 오류\(418\)/.test(G.errorMessage(418, "teapot")), G.errorMessage(418, "teapot"));

  /* ---------------- 이전 인쇄 ---------------- */
  var st = fakeStorage(0);
  var png = "data:image/png;base64," + "A".repeat(80);
  for (var h = 1; h <= 25; h++) H.add(st, { title: "라벨 " + h, png: png, w: 384, h: 384, ts: 1000 + h });
  var list = H.list(st);
  check("이전 인쇄 20건 유지", list.length === 20, list.length);
  check("이전 인쇄 최신 순", list[0].title === "라벨 25" && list[19].title === "라벨 6", list[0].title + "~" + list[19].title);
  var ids = {}; list.forEach(function (x) { ids[x.id] = 1; });
  check("이전 인쇄 id 중복 없음", Object.keys(ids).length === 20);
  var afterRemove = H.remove(st, list[0].id);
  check("이전 인쇄 삭제", afterRemove.length === 19 && !afterRemove.some(function (x) { return x.id === list[0].id; }));

  var quotaSt = fakeStorage(700);   // 20건이 다 안 들어가는 용량
  var dropped = 0, last = null;
  for (var z = 1; z <= 10; z++) {
    last = H.add(quotaSt, { title: "q" + z, png: png });
    dropped += last.dropped;
  }
  check("용량 초과 시 오래된 것부터 폐기", last.list.length < 10 && dropped > 0 && last.entry.title === "q10",
    "남은 " + last.list.length + " · 버림 " + dropped);
  var missingPng = false;
  try { H.add(fakeStorage(0), { title: "no png" }); } catch (e) { missingPng = /이미지/.test(e.message); }
  check("미리보기 없는 기록 거부", missingPng);
  check("제목 자동 생성", H.titleFrom(["", "  공수1   복소수  ", "x"], "기본") === "공수1 복소수", H.titleFrom(["", "  공수1   복소수  "], "기본"));
  check("제목 fallback", H.titleFrom(["", "  "], "기본") === "기본");
  var garbage = fakeStorage(0);
  garbage.setItem("c15_history_v1", "[{\"png\":\"javascript:alert(1)\"},{\"png\":\"data:image/png;base64,AA\"}]");
  check("잘못된 기록 무시", H.list(garbage).length === 1, H.list(garbage).length);

  /* ---------------- 비동기 Gemini 호출 ---------------- */
  globalThis.__asyncDone = false;
  globalThis.__asyncErr = null;
  (async function () {
    try {
      var calls = [];
      var okFetch = function (url, init) {
        calls.push({ url: url, init: init });
        return Promise.resolve({
          ok: true, status: 200,
          text: function () { return Promise.resolve(jsonPayload(completion('{"problem":"x^2=4","hint":"인수분해"}'))) }
        });
      };
      var r = await G.request({ apiKey: "test-key", model: "gemini-2.5-flash-lite", prompt: "p", imageBase64: "QUJD", mime: "image/png", fetchImpl: okFetch });
      check("request 파싱", r.problem === "x^2=4" && r.hint === "인수분해", r.problem);
      check("요청 주소·모델", calls[0].url.indexOf("gemini-2.5-flash-lite:generateContent") > 0, calls[0].url);
      check("헤더 x-goog-api-key", calls[0].init.headers["x-goog-api-key"] === "test-key");
      check("본문 이미지 전송", JSON.parse(calls[0].init.body).contents[0].parts[1].inline_data.data === "QUJD");

      var n400 = 0;
      var f400 = function () {
        n400++;
        return Promise.resolve({ ok: false, status: 400, text: function () { return Promise.resolve('{"error":{"message":"API key not valid"}}') } });
      };
      var caught400 = null;
      try { await G.requestWithFallback({ apiKey: "k", prompt: "p", fetchImpl: f400 }); } catch (e) { caught400 = e; }
      check("400 즉시 실패(폴백 없음)", caught400 && /API 키/.test(caught400.message) && n400 === 1, caught400 && caught400.message);

      var urls = [];
      var f404 = function (url) {
        urls.push(url);
        var ok = urls.length > 1;
        return Promise.resolve({
          ok: ok, status: ok ? 200 : 404,
          text: function () {
            return Promise.resolve(ok
              ? jsonPayload(completion('{"problem":"p","hint":"h"}'))
              : '{"error":{"message":"model not found"}}');
          }
        });
      };
      var r2 = await G.requestWithFallback({ apiKey: "k", model: "gemini-2.5-flash-lite", prompt: "p", fetchImpl: f404 });
      check("404 → 다른 모델 자동 폴백", r2.model === "gemini-2.5-flash" && r2.fallback === true && urls.length === 2, r2.model);

      var n429 = 0;
      var f429 = function () {
        n429++;
        var ok = n429 > 1;
        return Promise.resolve({
          ok: ok, status: ok ? 200 : 429,
          text: function () { return Promise.resolve(ok ? jsonPayload(completion('{"hint":"h"}')) : '{"error":{"message":"quota"}}') }
        });
      };
      var r3 = await G.requestWithFallback({ apiKey: "k", prompt: "p", fetchImpl: f429 });
      check("429 → 재시도 후 성공", r3.fallback === true && n429 === 2);

      var noKey = null;
      try { await G.request({ apiKey: "", prompt: "p", fetchImpl: okFetch }); } catch (e) { noKey = e; }
      check("키 없이 호출 거부", noKey && /API 키/.test(noKey.message), noKey && noKey.message);

      var netErr = null;
      try { await G.request({ apiKey: "k", prompt: "p", fetchImpl: function () { return Promise.reject(new Error("Failed to fetch")); } }); }
      catch (e) { netErr = e; }
      check("네트워크 오류 한국어 안내", netErr && /연결/.test(netErr.message), netErr && netErr.message);

      var blockErr = null;
      try { G.extractText({ promptFeedback: { blockReason: "SAFETY" } }); } catch (e) { blockErr = e; }
      check("차단 응답 안내", blockErr && /차단/.test(blockErr.message));
      globalThis.__asyncDone = true;
    } catch (e) {
      globalThis.__asyncErr = String(e && e.message ? e.message : e);
      globalThis.__asyncDone = true;
    }
  })();

  return JSON.stringify(__out);
})()
"""


def drain(ctx, limit=500):
    for _ in range(limit):
        try:
            if not ctx.execute_pending_job():
                break
        except Exception:
            break


def qr_reference_checks(ctx, results):
    """표준 구현(qrcode)과 행렬을 통째로 대조한다 — 패딩·인터리브·마스크·포맷 정보까지."""
    try:
        import qrcode
        from qrcode.util import QRData, MODE_8BIT_BYTE
    except ImportError:
        print("  · qrcode 없음 → 표준 행렬 대조는 건너뜀 (pip install qrcode)")
        return

    levels = {
        "L": qrcode.constants.ERROR_CORRECT_L,
        "M": qrcode.constants.ERROR_CORRECT_M,
        "Q": qrcode.constants.ERROR_CORRECT_Q,
        "H": qrcode.constants.ERROR_CORRECT_H,
    }

    def mine(text, version, ecc, mask):
        ctx.set("__qr_text", text)
        ctx.set("__qr_opts", json.dumps({"version": version, "ecc": ecc, "mask": mask}))
        raw = ctx.eval(
            "(function(){var r=C15QR.encode(__qr_text, JSON.parse(__qr_opts));"
            "return JSON.stringify({size:r.size, modules:Array.prototype.slice.call(r.modules)});})()"
        )
        return json.loads(raw)

    def ref(text, version, ecc, mask):
        q = qrcode.QRCode(version=version, error_correction=levels[ecc], mask_pattern=mask, border=0)
        q.add_data(QRData(text.encode("utf-8"), mode=MODE_8BIT_BYTE), optimize=0)
        q.make(fit=False)
        return [[1 if v else 0 for v in row] for row in q.get_matrix()]

    total = bad = 0
    # 모든 버전·오류정정 수준의 용량 한계 (테이블·RS·인터리브 검증)
    for ver in range(1, 41):
        for ecc in "LMQH":
            cap = ctx.eval(f"C15QR.capacityBytes({ver}, '{ecc}')")
            if cap <= 0:
                continue
            text = "A" * cap
            m = mine(text, ver, ecc, 0)
            total += 1
            mat = [m["modules"][y * m["size"]:(y + 1) * m["size"]] for y in range(m["size"])]
            if mat != ref(text, ver, ecc, 0):
                bad += 1
                print(f"    qrcode 불일치 v{ver}-{ecc} mask0")
    # 여러 버전에서 8개 마스크 전부 + 한글(UTF-8)
    for ver in (1, 2, 5, 10, 20):
        for ecc in "LMQH":
            cap = ctx.eval(f"C15QR.capacityBytes({ver}, '{ecc}')")
            for mask in range(8):
                for text in ("QR-MASK-V" + str(ver), "공수1 복소수"):
                    if len(text.encode("utf-8")) > cap:
                        continue
                    m = mine(text, ver, ecc, mask)
                    total += 1
                    mat = [m["modules"][y * m["size"]:(y + 1) * m["size"]] for y in range(m["size"])]
                    if mat != ref(text, ver, ecc, mask):
                        bad += 1
                        if bad < 8:
                            print(f"    qrcode 불일치 v{ver}-{ecc} mask{mask} {text[:8]}")
    results.append((f"qrcode 표준 행렬 대조 ({total}건)", bad == 0, f"불일치 {bad}건"))


def qr_opencv_checks(ctx, results):
    try:
        import numpy as np
        import cv2
    except ImportError:
        print("  · OpenCV 없음 → 실제 QR 스캔 검증은 건너뜀 (pip install opencv-python-headless)")
        return
    det = cv2.QRCodeDetector()
    texts = [
        "https://junhojay0102.github.io/c15-printer/",
        "공수1 복소수 해설",
        "TXT 휴닝카이 2026 콘서트",
        "010-7156-8746",
    ]
    ok = 0
    fails = []
    for text in texts:
        for ecc in ("L", "M", "Q", "H"):
            ctx.set("__qr_text", text)
            ctx.set("__qr_ecc", ecc)
            raw = ctx.eval(
                "(function(){var r=C15QR.encode(__qr_text,{ecc:__qr_ecc});"
                "return JSON.stringify({size:r.size,version:r.version,mask:r.mask,modules:Array.prototype.slice.call(r.modules)});})()"
            )
            q = json.loads(raw)
            n, scale, border = q["size"], 8, 4
            img = np.full(((n + border * 2) * scale, (n + border * 2) * scale), 255, np.uint8)
            for y in range(n):
                for x in range(n):
                    if q["modules"][y * n + x]:
                        img[(y + border) * scale:(y + border + 1) * scale,
                            (x + border) * scale:(x + border + 1) * scale] = 0
            val, _, _ = det.detectAndDecode(img)
            if val == text:
                ok += 1
            else:
                fails.append(f"{ecc}:{text[:12]}")
    results.append((f"OpenCV QR 실제 스캔 ({len(texts) * 4}건)", not fails, ", ".join(fails) if fails else "전부 복원"))


def file_checks(results):
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    sw = (ROOT / "sw.js").read_text(encoding="utf-8")
    manifest = (ROOT / "manifest.json").read_text(encoding="utf-8")

    results.append(("index APP_VERSION", f'APP_VERSION = "{VERSION}"' in html, VERSION))
    results.append(("footer 버전 표기", f'v{VERSION}' in html, VERSION))
    results.append(("sw 캐시 이름", f'CACHE = "{CACHE}"' in sw, CACHE))
    results.append(("sw CODE_VERSION", f'CODE_VERSION = "{VERSION}"' in sw, VERSION))
    for mod in ("qr.js", "scan.js", "gemini.js", "history.js", "protocol.js"):
        results.append((f"script 로드 {mod}", f'./{mod}?v={VERSION}' in html, ""))
    results.append(("sw precache 새 모듈", all(f'./{m}?v=' in sw for m in ("qr.js", "scan.js", "gemini.js", "history.js")), ""))

    tabs = re.findall(r'<button class="tab[^"]*" data-tab="([a-z]+)"', html)
    results.append(("탭 4개 순서", tabs == ["ai", "image", "text", "history"], " → ".join(tabs)))
    first_panel = re.search(r'<div id="panel-([a-z]+)" class="panel active"', html)
    results.append(("첫 화면 = AI 탭", bool(first_panel) and first_panel.group(1) == "ai", first_panel.group(1) if first_panel else "없음"))
    results.append(("공수1 오답 프리셋 UI 제거", "오답 라벨" not in html and "labels.json" not in html, ""))
    results.append(("preset-list 제거", "preset-list" not in html and "preset-item" not in html, ""))
    results.append(("사진 찍기 입력", 'capture="environment"' in html, ""))
    results.append(("Gemini 키 입력", 'id="ai-key-input"' in html and 'type="password"' in html, ""))
    results.append(("API 키는 localStorage 만", "localStorage" in html and "c15_gemini_key" in html, ""))
    results.append(("AI Studio 링크", "aistudio.google.com/apikey" in html, ""))
    results.append(("QR 탭 내부 모드", 'data-tmode="qr"' in html, ""))
    results.append(("이전 인쇄 목록", 'id="history-list"' in html, ""))
    results.append(("manifest 설명 유지", "C15" in manifest, ""))


def main(ctx=None):
    if ctx is None:
        ctx = quickjs.Context()
    for name in ("qr.js", "scan.js", "gemini.js", "history.js"):
        ctx.eval((ROOT / name).read_text(encoding="utf-8"))
    ctx.eval(JS_BOOT)
    raw = ctx.eval(JS_TESTS)
    drain(ctx)
    results = [(r["name"], r["ok"], r["detail"]) for r in json.loads(raw)]
    # 비동기 테스트 결과(전역 __out 은 계속 쌓인다)
    raw2 = ctx.eval("JSON.stringify(__out)")
    results = [(r["name"], r["ok"], r["detail"]) for r in json.loads(raw2)]
    async_ok = ctx.eval("__asyncDone")
    async_err = ctx.eval("__asyncErr")
    results.append(("비동기 Gemini 테스트 완료", bool(async_ok) and not async_err, async_err or "ok"))

    qr_reference_checks(ctx, results)
    qr_opencv_checks(ctx, results)
    file_checks(results)

    fails = [r for r in results if not r[1]]
    for name, ok, detail in results:
        print(("PASS " if ok else "FAIL ") + name + (("  ← " + str(detail)) if detail else ""))
    print(f"\n{len(results) - len(fails)}/{len(results)} 통과")
    return 1 if fails else 0


if __name__ == "__main__":
    import quickjs  # noqa: E402  (없으면 아래 안내)
    sys.exit(main())
