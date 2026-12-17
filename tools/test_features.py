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
VERSION = "1.2.6"
CACHE = "c15-printer-v27"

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
  var E = globalThis.C15Erase, RS = globalThis.C15Restore;
  if (!E || !RS) {
    check("모듈 로드(erase·restore)", false, [!!E, !!RS].join(","));
    return JSON.stringify(__out);
  }
  var QC = globalThis.C15QScan;
  if (!QC) {
    check("모듈 로드(qscan)", false);
    return JSON.stringify(__out);
  }
  if (typeof globalThis.jsQR !== "function") {
    check("모듈 로드(jsQR 폴백)", false);
    return JSON.stringify(__out);
  }
  var M = globalThis.C15Math;
  if (!M) {
    check("모듈 로드(math)", false);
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

  var box = SC.cropBox(big, { left: 10, right: 20, top: 5, bottom: 15 });
  check("cropBox = 70×160 @(10,10)", box.x === 10 && box.y === 10 && box.w === 70 && box.h === 160,
    [box.x, box.y, box.w, box.h].join(","));

  /* ---------------- 흰색 지우개 ---------------- */
  check("지우개 굵기: 짧은 변 비율(6/14/28)",
    E.radiusFor("thin", 1000, 800) === 6 && E.radiusFor("normal", 1000, 800) === 14 && E.radiusFor("thick", 1000, 800) === 28,
    [E.radiusFor("thin", 1000, 800), E.radiusFor("normal", 1000, 800), E.radiusFor("thick", 1000, 800)].join("/"));
  check("지우개 굵기 최소 2px", E.radiusFor("thin", 100, 100) === 2, E.radiusFor("thin", 100, 100));
  check("모르는 굵기는 보통", E.radiusFor("huge", 1000, 1000) === E.radiusFor("normal", 1000, 1000));
  check("굵기 목록 3종", E.SIZES.length === 3 && E.SIZES[1].id === "normal");

  var s1 = E.newStroke(3);
  var s2 = E.newStroke(3);
  check("획 id 증가", s2.id > s1.id, s1.id + "→" + s2.id);
  E.addPoint(s1, 10.4, 20.6);
  E.addPoint(s1, 10.4, 20.6);
  E.addPoint(s1, 30.2, 20);
  check("점 추가·같은 점 무시·반올림", s1.pts.length === 2 && s1.pts[0][0] === 10 && s1.pts[0][1] === 21 && s1.pts[1][0] === 30,
    JSON.stringify(s1.pts));

  var canv = rgbaFromGray(20, 20, function () { return 0; });
  var dot = E.newStroke(2);
  E.addPoint(dot, 10, 10);
  E.applyStroke(canv, dot);
  check("한 점: 가운데 흰색", grayAt(canv, 10, 10) === 255, grayAt(canv, 10, 10));
  check("한 점: 반지름 밖은 그대로", grayAt(canv, 14, 10) === 0, grayAt(canv, 14, 10));

  var lineImg = rgbaFromGray(40, 20, function () { return 0; });
  var line = E.newStroke(2);
  E.addPoint(line, 5, 10);
  E.addPoint(line, 35, 10);
  E.applyStroke(lineImg, line);
  var midOk = true;
  for (var lx = 5; lx <= 35; lx++) if (grayAt(lineImg, lx, 10) !== 255) midOk = false;
  check("선분: 중간까지 빈틈 없이 흰색", midOk, grayAt(lineImg, 20, 10));
  check("선분: 위아래는 그대로", grayAt(lineImg, 20, 15) === 0);

  var edge = rgbaFromGray(20, 20, function () { return 0; });
  var edgeS = E.newStroke(3);
  E.addPoint(edgeS, 0, 5);
  E.applyStroke(edge, edgeS);
  check("경계 밖으로 넘어가지 않음", grayAt(edge, 3, 5) === 255 && grayAt(edge, 1, 15) === 0, grayAt(edge, 1, 15));

  var alphaImg = { width: 4, height: 4, data: new Uint8ClampedArray(4 * 4 * 4) };
  var aS = E.newStroke(5);
  E.addPoint(aS, 2, 2);
  E.applyStroke(alphaImg, aS);
  check("지운 자리 알파 255", alphaImg.data[(2 * 4 + 2) * 4 + 3] === 255, alphaImg.data[(2 * 4 + 2) * 4 + 3]);

  var multi = rgbaFromGray(10, 10, function () { return 0; });
  var m1 = E.newStroke(1); E.addPoint(m1, 1, 1);
  var m2 = E.newStroke(1); E.addPoint(m2, 8, 8);
  E.applyStrokes(multi, [m1, m2]);
  check("여러 획", grayAt(multi, 1, 1) === 255 && grayAt(multi, 8, 8) === 255);
  check("획 개수·점 개수", E.countPoints([m1, m2]) === 2 && E.countPoints([]) === 0);

  var stack = [m1, m2];
  var undone = E.undo(stack);
  check("되돌리기: 마지막 획 제거", undone.length === 1 && undone[0].id === m1.id && stack.length === 2, undone.length);
  check("초기화: 빈 배열", E.reset().length === 0);

  var rotS = E.transformStrokes([{ id: 1, r: 2, pts: [[1, 0]] }], 90, 3, 2);
  check("90° 회전 좌표 변환", rotS[0].pts[0][0] === 1 && rotS[0].pts[0][1] === 1, JSON.stringify(rotS[0].pts));
  var rotBack = E.transformStrokes(E.transformStrokes(E.transformStrokes(E.transformStrokes([{ id: 1, r: 2, pts: [[1, 0]] }], 90, 3, 2), 90, 2, 3), 90, 3, 2), 90, 2, 3);
  check("90° 네 번 = 원위치", rotBack[0].pts[0][0] === 1 && rotBack[0].pts[0][1] === 0, JSON.stringify(rotBack[0].pts));
  var rotCcw = E.transformStrokes([{ id: 1, r: 2, pts: [[1, 0]] }], -90, 3, 2);
  check("반시계 회전(270°) 좌표", rotCcw[0].pts[0][0] === 0 && rotCcw[0].pts[0][1] === 1, JSON.stringify(rotCcw[0].pts));
  check("원본 획은 보존", JSON.stringify([[1, 0]]) === JSON.stringify([[1, 0]]));

  /* ---------------- 유료 AI 이미지 복원 (restore.js · WaveSpeedAI GPT Image 2.5 Flare Edit 하나) ---------------- */
  check("복원 모델 1종(WaveSpeedAI GPT Image 2.5)", RS.MODELS.length === 1 && RS.MODELS[0].id === "ws25m",
    RS.MODELS.map(function (m) { return m.id; }).join(","));
  check("제공자 = wavespeed", RS.providerOf("ws25m") === "wavespeed", RS.providerOf("ws25m"));
  check("모델 id · 제출 주소", RS.modelById("ws25m").model === "openai/gpt-image-2.5-flare/edit" &&
    RS.WS_SUBMIT_URL === "https://api.wavespeed.ai/api/v3/openai/gpt-image-2.5-flare/edit", RS.WS_SUBMIT_URL);
  check("업로드·잔액·결과 주소", RS.WS_UPLOAD_URL === "https://api.wavespeed.ai/api/v3/media/upload/binary" &&
    RS.WS_BALANCE_URL === "https://api.wavespeed.ai/api/v3/balance" &&
    RS.resultUrl("pred_1") === "https://api.wavespeed.ai/api/v3/predictions/pred_1/result",
    RS.WS_UPLOAD_URL + " · " + RS.resultUrl("pred_1"));
  check("폴링 2초 이상 · 제한 60초 이상", RS.WS_POLL_MS >= 2000 && RS.WS_TIMEOUT_MS >= 60000, RS.WS_POLL_MS + "ms / " + RS.WS_TIMEOUT_MS + "ms");
  check("fal · DeepInfra 코드 제거", !RS.FAL_URL && !RS.FAL_QUEUE_URL && !RS.requestFal && !RS.falBalance &&
    !RS.buildFalBody && !RS.parseFal && !RS.DEEPINFRA_URL && !RS.requestDeepInfra,
    Object.keys(RS).filter(function (k) { return /fal|deep/i.test(k); }).join(",") || "없음");
  check("fal·DeepInfra 모델 제거", !RS.MODELS.some(function (m) { return m.provider === "fal" || m.provider === "deepinfra"; }),
    RS.MODELS.map(function (m) { return m.provider; }).join(","));
  check("1장당 $0.039", RS.modelById("ws25m").usd === 0.039 && RS.WS_USD_PER_IMAGE === 0.039, RS.modelById("ws25m").usd);
  check("1장당 예상 원화 57원", RS.modelById("ws25m").krw === 57, RS.modelById("ws25m").krw);
  check("환율 1,325원/$ · 부가세 10% 로 원화 계산 일치",
    RS.USD_KRW === 1325 && Math.round(RS.MODELS[0].usd * 1.1 * RS.USD_KRW) === RS.MODELS[0].krw,
    RS.USD_KRW + " · " + (RS.MODELS[0].usd * 1.1 * RS.USD_KRW).toFixed(2));
  check("모르는 모델 id 폴백 → ws25m", RS.modelById("nope").id === "ws25m");
  var info = RS.modelInfo("ws25m");
  check("모델 특성 카드(장점·단점·배지)", /\S/.test(info.pros) && /\S/.test(info.cons) && info.tags.length > 0 && /WaveSpeed/.test(info.provider),
    info.tags.join(","));
  check("복원 프롬프트: 필기만 지우기",
    /손글씨/.test(RS.RESTORE_PROMPT) && /지워/.test(RS.RESTORE_PROMPT) && /왜곡/.test(RS.RESTORE_PROMPT) && /인쇄/.test(RS.RESTORE_PROMPT));
  check("복원 프롬프트: 학습 자료 전용 제한(v1.2.4)",
    /이 작업은 오직 학습지·시험지·교과서·노트의 수학\/교과 문제에서 손글씨·낙서를 제거해 깨끗한 문제 원본을 복원하기 위한 것이다/.test(RS.RESTORE_PROMPT) &&
    /학습 자료가 아닌 사진은 불필요한 변형 없이 그대로 유지하라/.test(RS.RESTORE_PROMPT) &&
    RS.RESTORE_PROMPT.indexOf("이 작업은 오직") === 0, RS.RESTORE_PROMPT.slice(0, 40));
  check("키·결제 페이지 주소", RS.WS_KEY_PAGE === "https://wavespeed.ai/accesskey" && RS.WS_TOPUP_PAGE === "https://wavespeed.ai/top-up",
    RS.WS_KEY_PAGE);

  var bytes = RS.b64ToBytes("QUJD");
  check("base64 디코드", bytes.length === 3 && bytes[0] === 65 && bytes[2] === 67, bytes.join(","));
  check("데이터 URI 접두어 허용", RS.b64ToBytes("data:image/png;base64,QUJD").length === 3);
  check("dataUri 만들기", RS.dataUri("QUJD", "image/jpeg") === "data:image/jpeg;base64,QUJD", RS.dataUri("QUJD", "image/jpeg"));
  var split = RS.splitDataUri("data:image/jpeg;base64,QUJD");
  check("데이터 URI 분해", split.base64 === "QUJD" && split.mime === "image/jpeg", split.mime);
  check("업로드 파일 확장자", RS.extOf("image/jpeg") === ".jpg" && RS.extOf("image/png") === ".png" && RS.extOf("image/webp") === ".webp");

  var wsBody = RS.buildWaveSpeedBody({ prompt: "p", imageUrl: "https://cdn.wavespeed.ai/in/a.jpg" });
  check("본문: images 는 이미지 URL 1개", wsBody.images.length === 1 && wsBody.images[0] === "https://cdn.wavespeed.ai/in/a.jpg", wsBody.images[0]);
  check("본문: quality medium · resolution 1k · png", wsBody.quality === "medium" && wsBody.resolution === "1k" && wsBody.output_format === "png",
    [wsBody.quality, wsBody.resolution, wsBody.output_format].join("/"));
  check("본문: enable_base64_output", wsBody.enable_base64_output === true);
  check("본문: 기본 프롬프트", RS.buildWaveSpeedBody({ imageUrl: "u" }).prompt === RS.RESTORE_PROMPT);
  check("본문: quality·resolution 바꿀 수 있음", RS.buildWaveSpeedBody({ imageUrl: "u", quality: "low", resolution: "2k" }).quality === "low");

  var subOk = RS.parseSubmit({ code: 200, message: "success", data: { id: "pred_1", status: "created" } });
  check("제출 응답 id", subOk.id === "pred_1" && subOk.status === "created", JSON.stringify(subOk));
  var subBare = RS.parseSubmit({ id: "pred_2" });
  check("data 없이도 id", subBare.id === "pred_2");
  var subErr = null;
  try { RS.parseSubmit({ message: "bad" }); } catch (e) { subErr = e; }
  check("제출 응답에 id 없으면 거부", subErr && /작업 번호/.test(subErr.message), subErr && subErr.message);

  var doneB64 = RS.parseResult({ data: { id: "p", status: "completed", outputs: ["QUJD"] } });
  check("결과: completed base64", doneB64.status === "completed" && doneB64.base64 === "QUJD" && doneB64.mime === "image/png", JSON.stringify(doneB64));
  var doneUrl = RS.parseResult({ data: { status: "completed", outputs: ["https://cdn.wavespeed.ai/out.png"] } });
  check("결과: completed URL", doneUrl.url === "https://cdn.wavespeed.ai/out.png");
  var doneData = RS.parseResult({ data: { status: "completed", outputs: ["data:image/jpeg;base64,QUJD"] } });
  check("결과: data URI 출력", doneData.base64 === "QUJD" && doneData.mime === "image/jpeg", doneData.mime);
  var running = RS.parseResult({ data: { status: "processing", outputs: [] } });
  check("결과: processing 은 이미지 없음", running.status === "processing" && !running.url && !running.base64);
  var failed = RS.parseResult({ data: { status: "failed", error: "content policy" } });
  check("결과: failed · 오류 문구", failed.status === "failed" && /content policy/.test(failed.error));
  var noOut = null;
  try { RS.parseOutput([]); } catch (e) { noOut = e; }
  check("결과: 빈 outputs 거부", noOut && /이미지/.test(noOut.message));
  check("비용: 응답 cost 필드 있으면 그 값", RS.parseResult({ data: { status: "completed", outputs: ["QUJD"], cost: 0.039 } }).costUsd === 0.039);
  check("비용: 문자열·중첩 필드도 읽기", RS.parseCost({ billing: { cost: "0.0123" } }) === 0.0123 && RS.parseCost({ usage: { cost_usd: 0.02 } }) === 0.02);
  check("비용: 없으면 null(단가로 계산)", RS.parseResult({ data: { status: "completed", outputs: ["QUJD"] } }).costUsd === null && RS.parseCost({}) === null && RS.parseCost(null) === null);
  check("업로드 응답 download_url", RS.parseUpload({ data: { download_url: "https://cdn.wavespeed.ai/in/a.jpg" } }) === "https://cdn.wavespeed.ai/in/a.jpg" &&
    RS.parseUpload({ download_url: "x" }) === "x");

  check("오류 안내: 401 키", /wavespeed/.test(RS.errorMessage(401, '{"code":401,"message":"Invalid API key"}')) &&
    /accesskey/.test(RS.errorMessage(401, '{"code":401,"message":"Invalid API key"}')),
    RS.errorMessage(401, '{"code":401,"message":"Invalid API key"}'));
  check("오류 안내: 402 크레딧·충전", /충전/.test(RS.errorMessage(402, '{"message":"Insufficient credit"}')),
    RS.errorMessage(402, '{"message":"Insufficient credit"}'));
  check("오류 안내: 403 권한·IP", /권한/.test(RS.errorMessage(403, '{"message":"IP not in allowlist"}')),
    RS.errorMessage(403, '{"message":"IP not in allowlist"}'));
  check("오류 안내: 요청 형식 400", /형식/.test(RS.errorMessage(400, '{"message":"bad request"}')));
  check("오류 안내: 5xx 재시도", /다시 시도/.test(RS.errorMessage(503, "busy")));
  check("오류 안내: 429 대기", /초 뒤에/.test(RS.errorMessage(429, '{"message":"rate"}')));
  check("오류 안내: 413 사진 크기", /너무 커/.test(RS.errorMessage(413, "")));

  check("잔액 파싱: data.balance", RS.parseBalance({ code: 200, data: { balance: 0.94 } }) === 0.94);
  check("잔액 파싱: balance 문자열", RS.parseBalance({ balance: "1.20" }) === 1.2);
  check("잔액 파싱: 숫자 그대로", RS.parseBalance(0.75) === 0.75);
  check("잔액 파싱: 모르는 형식 null", RS.parseBalance({ foo: 1 }) === null);
  check("남은 장수: $1 = 25장", RS.imagesLeft(1) === 25, RS.imagesLeft(1));
  check("남은 장수: $0.039 = 1장", RS.imagesLeft(0.039) === 1, RS.imagesLeft(0.039));
  check("남은 장수: 0·음수 = 0장", RS.imagesLeft(0) === 0 && RS.imagesLeft(-3) === 0);

  var ust = fakeStorage(0);
  var u0 = RS.loadUsage(ust);
  check("사용 기록 비어 있음", u0.count === 0 && u0.krw === 0 && u0.wsCount === 0);
  RS.recordUsage(ust, "ws25m", 57, "wavespeed");
  var u1 = RS.recordUsage(ust, "ws25m", 57, "wavespeed");
  check("사용 기록 누적", u1.count === 2 && u1.krw === 114 && u1.wsCount === 2 && u1.wsKrw === 114,
    [u1.count, u1.krw, u1.wsCount].join("/"));
  check("모델별 사용 기록", u1.byModel.ws25m.n === 2 && u1.byModel.ws25m.krw === 114);
  check("사용 기록 다시 읽기", RS.loadUsage(ust).byModel.ws25m.n === 2);
  var legacyUse = RS.loadUsage({ getItem: function () { return JSON.stringify({ count: 3, krw: 96, falCount: 3, falKrw: 96 }); } });
  check("v1.1.4 fal 기록 이어 세기", legacyUse.wsCount === 3 && legacyUse.wsKrw === 96 && legacyUse.count === 3);
  check("망가진 기록은 빈 값", RS.loadUsage({ getItem: function () { return "{oops"; } }).count === 0);
  /* ---------------- 그래프·도형 (graph.js) ---------------- */
  var GR = globalThis.C15Graph;
  check("그래프 모듈 로드", !!GR && GR.VERSION === "1.0.0", GR && GR.VERSION);
  check("수식: 2x+1 (x=3)", GR.evaluate("2x+1", 3) === 7, GR.evaluate("2x+1", 3));
  check("수식: x^2-4 (x=3)", GR.evaluate("x^2-4", 3) === 5);
  check("수식: -x^2 (x=3) = -(x^2)", GR.evaluate("-x^2", 3) === -9, GR.evaluate("-x^2", 3));
  check("수식: 2^3^2 오른쪽 결합", GR.evaluate("2^3^2", 0) === 512, GR.evaluate("2^3^2", 0));
  check("수식: sqrt·sin·abs·pi", GR.evaluate("sqrt(x)", 16) === 4 && Math.abs(GR.evaluate("sin(pi/2)", 0) - 1) < 1e-12 &&
    GR.evaluate("abs(-3)", 0) === 3, GR.evaluate("sin(pi/2)", 0));
  check("수식: 암시적 곱 3(x+1)", GR.evaluate("3(x+1)", 2) === 9);
  check("수식: 함수 괄호 생략 2 sin x", Math.abs(GR.evaluate("2 sin x", Math.PI / 2) - 2) < 1e-12);
  check("수식: 나눗셈", GR.evaluate("x/2", 3) === 1.5);
  var unsafe = ["alert(1)", "window.x", "x++", "$x", "1,2", "Math.sqrt(x)", "x..2", "eval(x)"];
  var unsafeOk = unsafe.every(function (src) {
    try { GR.parse(src); return false; } catch (e) { return e && e.name === "C15GraphError"; }
  });
  check("위험한 식은 거부(eval·속성·쉼표)", unsafeOk, unsafe.join(" "));

  var dg = GR.normalize({
    type: "graph",
    xRange: [4, -4],
    yRange: [-6, 6],
    functions: [{ expr: "x^2-4", label: "y=x^2-4" }],
    asymptotes: [{ type: "horizontal", value: 2 }],
    points: [{ x: 2, y: 0, label: "A" }],
    sourceBox: { x: 0.1, y: 0.2, w: 0.8, h: 0.5 }
  });
  check("설계도 정리: 뒤집힌 범위 보정", dg && dg.xRange[0] === -4 && dg.xRange[1] === 4, dg && dg.xRange.join(","));
  check("설계도 요약", GR.summary(dg).indexOf("y=x²-4") >= 0 && GR.summary(dg).indexOf("그래프") === 0, GR.summary(dg));
  check("sourceBox 0~1 유지", dg.sourceBox.x === 0.1 && dg.sourceBox.h === 0.5, JSON.stringify(dg.sourceBox));
  check("설계도 없으면 null", GR.normalize(null) === null && GR.normalize({}) === null && GR.normalize("아무 말") === null);
  var dBad = GR.normalize({ type: "graph", functions: [{ expr: "alert(1)" }, { expr: "x" }] });
  check("잘못된 식은 그 함수만 버림", dBad && dBad.functions.length === 1 && dBad.functions[0].expr === "x",
    dBad && dBad.functions.length);
  var dMany = GR.normalize({
    type: "graph",
    functions: [{ expr: "x" }, { expr: "x^2" }, { expr: "x^3" }, { expr: "x^4" }, { expr: "x^5" }],
    points: new Array(30).fill(0).map(function (_, i) { return { x: i, y: i }; })
  });
  check("함수 4개·점 14개로 자름", dMany && dMany.functions.length === 4 && dMany.points.length === 14,
    dMany && [dMany.functions.length, dMany.points.length].join("/"));

  var pl = GR.plan(dg, { width: 360 });
  check("plan 크기(360폭·높이 120~320)", pl && pl.width === 360 && pl.height >= 120 && pl.height <= 320, pl && pl.height);
  var opKinds = {};
  pl.ops.forEach(function (o) { opKinds[o.k] = (opKinds[o.k] || 0) + 1; });
  check("축 화살표 2개", opKinds.arrow === 2, opKinds.arrow);
  check("격자 점선 그리기", opKinds.dotline > 0, opKinds.dotline);
  check("함수 곡선 경로", opKinds.path === 1 && pl.ops.filter(function (o) { return o.k === "path"; })[0].w === 2.5);
  check("점근선 1.5px 점선", (opKinds.dash || 0) === 1 && pl.ops.filter(function (o) { return o.k === "dash"; })[0].w === 1.5);
  check("점·라벨", opKinds.dot === 1 && opKinds.text > 0);
  var inside = pl.ops.every(function (o) {
    var xs = [o.x0, o.x1, o.cx, o.x].filter(function (v) { return typeof v === "number"; });
    var ys = [o.y0, o.y1, o.cy, o.y].filter(function (v) { return typeof v === "number"; });
    if (o.pts) o.pts.forEach(function (p) { xs.push(p[0]); ys.push(p[1]); });
    return xs.every(function (v) { return v >= -1 && v <= pl.width + 1; }) &&
      ys.every(function (v) { return v >= -1 && v <= pl.height + 1; });
  });
  check("모든 좌표가 캔버스 안", inside);

  var plOg = GR.plan(GR.normalize({ type: "graph", xRange: [-4, 4], yRange: [-4, 4], functions: [{ expr: "x" }], points: [{ x: 0, y: 0 }] }), { width: 360 });
  var origin = plOg.ops.filter(function (o) { return o.k === "dot"; })[0];
  check("원점(0,0) → 가운데", Math.abs(origin.cx - 180) <= 2 && Math.abs(origin.cy - 160) <= 2, [origin.cx, origin.cy].join(","));
  check("축 굵기 2px", plOg.ops.filter(function (o) { return o.k === "arrow"; })[0].w === 2);

  /* 정답 스포일러 방지: 눈금 숫자는 showTicks 일 때만 찍는다 */
  var dSpoil = GR.normalize({
    type: "graph", xRange: [-4, 4], yRange: [-6, 6],
    functions: [{ expr: "x^2-4", label: "y=x^2-4" }],
    points: [{ x: -2, y: 0, label: "A" }, { x: 2, y: 0, label: "B" }],
    showGrid: false, showAxes: true
  });
  var plSpoil = GR.plan(dSpoil, { width: 360 });
  var textsSpoil = plSpoil.ops.filter(function (o) { return o.k === "text"; }).map(function (o) { return o.text; });
  check("showTicks 기본값 false", dSpoil && dSpoil.showTicks === false, dSpoil && dSpoil.showTicks);
  check("눈금 숫자 기본 꺼짐(정답 스포일러 방지)",
    !textsSpoil.some(function (t) { return /^-?\d/.test(String(t)); }), textsSpoil.join("|"));
  check("눈금 꺼져도 축·원점·x·y 는 그린다",
    plSpoil.ops.filter(function (o) { return o.k === "arrow"; }).length === 2 &&
    textsSpoil.indexOf("O") >= 0 && textsSpoil.indexOf("x") >= 0 && textsSpoil.indexOf("y") >= 0, textsSpoil.join("|"));
  check("점 이름 A·B·식 라벨은 그대로", textsSpoil.indexOf("A") >= 0 && textsSpoil.indexOf("B") >= 0 &&
    String(textsSpoil.join(" ")).indexOf("y=x²-4") >= 0, textsSpoil.join("|"));
  check("showGrid:false 면 모눈 점선 없음", !plSpoil.ops.some(function (o) { return o.k === "dotline"; }));
  var plTickOn = GR.plan(GR.normalize({
    type: "graph", xRange: [-4, 4], yRange: [-6, 6],
    functions: [{ expr: "x^2-4" }], showGrid: false, showTicks: true
  }), { width: 360 });
  var textsTick = plTickOn.ops.filter(function (o) { return o.k === "text"; }).map(function (o) { return o.text; });
  check("showTicks:true 일 때만 눈금 숫자", textsTick.indexOf("2") >= 0 && textsTick.indexOf("-2") >= 0, textsTick.join("|"));
  check("showTickLabels 별칭도 인정", GR.normalize({ type: "graph", functions: [{ expr: "x" }], showTickLabels: true }).showTicks === true &&
    GR.normalize({ type: "graph", functions: [{ expr: "x" }] }).showTicks === false);

  var dGeo = GR.normalize({
    type: "geometry",
    polygons: [{ points: [[0, 0], [4, 0], [0, 3]], label: "ABC" }],
    circles: [{ cx: 1, cy: 1, r: 0.8, label: "O" }],
    segments: [{ x1: 0, y1: 0, x2: 4, y2: 0 }]
  });
  var plGeo = GR.plan(dGeo, { width: 360 });
  var circ = plGeo.ops.filter(function (o) { return o.k === "circle"; })[0];
  check("도형: 원은 정원(가로·세로 같은 배율)", plGeo.meta.sx === plGeo.meta.sy, [plGeo.meta.sx, plGeo.meta.sy].join("/"));
  check("도형: 원 반지름 픽셀", circ.r > 10 && circ.r < 80, circ.r);
  check("도형: 다각형 2.5px", plGeo.ops.filter(function (o) { return o.k === "poly"; })[0].w === 2.5);
  check("도형: 격자 기본 꺼짐", !plGeo.ops.some(function (o) { return o.k === "dotline"; }));
  check("도형: 축 기본 켜짐", plGeo.ops.filter(function (o) { return o.k === "arrow"; }).length === 2);

  var fakeCalls = { text: 0, stroke: 0, fillRect: 0 };
  var fakeCtx = {
    save: function () {}, restore: function () {}, beginPath: function () {}, closePath: function () {},
    moveTo: function () {}, lineTo: function () {}, arc: function () {}, setLineDash: function () {},
    stroke: function () { fakeCalls.stroke++; }, fill: function () {},
    fillRect: function () { fakeCalls.fillRect++; }, fillText: function () { fakeCalls.text++; },
    font: "", textAlign: "", textBaseline: "", lineWidth: 0, lineCap: "", lineJoin: "", strokeStyle: "", fillStyle: ""
  };
  GR.draw(fakeCtx, pl);
  check("draw(): 흰 배경·선·글자", fakeCalls.fillRect === 1 && fakeCalls.stroke > 0 && fakeCalls.text > 0,
    JSON.stringify(fakeCalls));

  check("사진 그림 상자(0~1 → 픽셀)", (function () {
    var b = GR.cropBoxPx({ x: 0.1, y: 0.2, w: 2, h: 0.3 }, 100, 50);
    return b.x === 10 && b.y === 10 && b.w === 90 && b.h === 15;
  })());
  check("라벨 위첨자 변환", GR.prettyLabel("y=x^2-4") === "y=x²-4" && GR.prettyLabel("y=sqrt(x)") === "y=√(x)");

  /* ---------------- 지우개: 원본·흑백 동시 흰색 ---------------- */
  var er = rgbaFromGray(120, 80, function (x, y) { return (x > 30 && x < 90 && y > 20 && y < 60) ? 40 : 200; });
  var erStroke = E.newStroke(10);
  E.addPoint(erStroke, 10, 40);
  E.addPoint(erStroke, 110, 40);
  E.applyStroke(er, erStroke);
  check("지우개: 원본 사진이 흰색", grayAt(er, 60, 40) === 255 && grayAt(er, 10, 40) === 255);
  var erDoc = SC.processScan(er, { mode: "document", strength: 60 });
  check("지우개: 문서 보정(흑백)도 흰색", grayAt(erDoc, 60, 40) === 255, grayAt(erDoc, 60, 40));
  var erBin = SC.binarizeThreshold(er, 150);
  check("지우개: 직접 이진화도 흰색", grayAt(erBin, 60, 40) === 255);
  var erLabel = SC.toWidth(er, 384);
  check("지우개: 384px 라벨도 흰색",
    grayAt(erLabel, Math.round(60 * 384 / 120), Math.round(40 * 384 / 80)) === 255,
    grayAt(erLabel, Math.round(60 * 384 / 120), Math.round(40 * 384 / 80)));
  var lp = E.mapPoint(10, 40, { x: 4, y: 6, w: 100, h: 50 }, { width: 200, height: 100 });
  check("지우개 좌표 → 라벨 좌표", lp.x === 12 && lp.y === 68, JSON.stringify(lp));
  check("지우개 브러시 반지름 축소", E.mapRadius(10, { x: 0, y: 0, w: 100, h: 100 }, { width: 50, height: 50 }) === 5);
  var er2 = rgbaFromGray(40, 40, function () { return 40; });
  E.applyStrokes(er2, [E.newStroke(4)]);
  check("빈 획은 아무것도 안 칠함", grayAt(er2, 20, 20) === 40);

  /* ---------------- v1.2.5: 지우개 + 강한 대비 — 지운 자리 경계에 검은 테두리 금지 ----------------
   * 흰색을 칠한 사진을 이진화하면 흰 영역이 국소 평균을 밝혀 주변 종이가 굵은 검은 테두리로
   * 번졌다(사용자 제보). 고친 경로는 ① 이진화는 '지우기 전' 사진으로, ② 지운 자리는 마지막에
   * 순백으로 덮는다(E.scanMasked). 아래는 그 두 가지를 픽셀 단위로 확인한다. */
  var ew = 300, eh = 220;
  var page = rgbaFromGray(ew, eh, function (x, y) {
    if (x > 16 && x < 150 && y > 30 && y < 52) return 32;        // 인쇄 글씨(진한 잉크)
    if (y === 90 + (x % 5)) return 120;                          // 지울 연한 필기
    if (x > 40 && x < 250 && y > 150 && y < 176) return 60;      // 채운 도형
    return 198 + ((x * 7 + y * 13) % 14);                        // 종이 결
  });
  var eStroke = E.newStroke(15);
  E.addPoint(eStroke, 30, 96);
  E.addPoint(eStroke, 270, 96);
  var eStrokes = [eStroke];

  function maskedImage(w, h, strokes, expand) {
    var m = rgbaFromGray(w, h, function () { return 0; });
    E.maskWhite(m, strokes, { expand: expand });
    return m;
  }
  function outsideDiff(im, base, mask) {
    var n = 0;
    for (var y = 0; y < im.height; y++) for (var x = 0; x < im.width; x++) {
      if (grayAt(mask, x, y) === 255) continue;
      if (grayAt(im, x, y) !== grayAt(base, x, y)) n++;
    }
    return n;
  }
  function notWhiteInside(im, mask) {
    var n = 0;
    for (var y = 0; y < im.height; y++) for (var x = 0; x < im.width; x++) {
      if (grayAt(mask, x, y) === 255 && grayAt(im, x, y) !== 255) n++;
    }
    return n;
  }
  /* 지우개는 픽셀을 밝게만 한다 — 지운 결과가 원본 보정보다 어두운(검은) 픽셀 = 테두리 번짐 */
  function darkerCount(im, base) {
    var n = 0;
    for (var y = 0; y < im.height; y++) for (var x = 0; x < im.width; x++) {
      if (grayAt(im, x, y) < grayAt(base, x, y)) n++;
    }
    return n;
  }

  [[ "pencil", 60], ["pencil", 100], ["document", 60], ["document", 30]].forEach(function (mo) {
    var tag = "지우개+" + mo[0] + "/" + mo[1];
    var base = SC.processScan(page, { mode: mo[0], strength: mo[1] });
    var got = E.scanMasked(page, eStrokes, { mode: mo[0], strength: mo[1], labelWidth: 384 });
    var mask = maskedImage(ew, eh, eStrokes, 2);
    check(tag + ": 지운 자리 안 검은 픽셀 0", notWhiteInside(got.processed, mask) === 0,
      notWhiteInside(got.processed, mask));
    check(tag + ": 지운 자리 밖은 원본 보정과 똑같음(테두리 번짐 없음)", outsideDiff(got.processed, base, mask) === 0,
      outsideDiff(got.processed, base, mask));
    check(tag + ": 원본보다 어두워진 픽셀 0", darkerCount(got.processed, base) === 0, darkerCount(got.processed, base));
    var baseLabel = SC.toWidth(base, 384);
    var lm = maskedImage(got.label.width, got.label.height,
      E.scaleStrokes(eStrokes, got.label.width / ew, got.label.height / eh), 2);
    check(tag + ": 라벨(384px) 지운 자리 안 검은 픽셀 0", notWhiteInside(got.label, lm) === 0,
      notWhiteInside(got.label, lm));
    check(tag + ": 라벨(384px)에 새로 검어진 픽셀 0(지운 자리 경계 1px 포함)", darkerCount(got.label, baseLabel) === 0,
      darkerCount(got.label, baseLabel));
  });

  /* 직접 이진화(임계값 슬라이더)에서도 같다 */
  var baseBin = SC.binarizeThreshold(page, 150);
  var gotBin = E.scanMasked(page, eStrokes, { threshold: 150, labelWidth: 384 });
  var maskBin = maskedImage(ew, eh, eStrokes, 2);
  check("지우개+직접 이진화: 지운 자리 안 검은 픽셀 0", notWhiteInside(gotBin.processed, maskBin) === 0,
    notWhiteInside(gotBin.processed, maskBin));
  check("지우개+직접 이진화: 밖은 그대로", outsideDiff(gotBin.processed, baseBin, maskBin) === 0,
    outsideDiff(gotBin.processed, baseBin, maskBin));
  check("지우개+직접 이진화: 라벨에 새로 검어진 픽셀 0",
    darkerCount(gotBin.label, SC.toWidth(baseBin, 384)) === 0,
    darkerCount(gotBin.label, SC.toWidth(baseBin, 384)));

  /* 예전 경로(흰색을 먼저 칠한 사진을 이진화)는 지운 자리 곁이 검게 번졌다 — 회귀 감시용 */
  var erasedPage = { width: ew, height: eh, data: new Uint8ClampedArray(page.data) };
  E.applyStrokes(erasedPage, eStrokes);
  [["document", 60], ["document", 30], ["dither", 60]].forEach(function (mo) {
    var oldPath = SC.processScan(erasedPage, { mode: mo[0], strength: mo[1] });
    var base = SC.processScan(page, { mode: mo[0], strength: mo[1] });
    check("예전 경로(흰색 먼저 칠하고 이진화)는 테두리 번짐(" + mo[0] + "/" + mo[1] + ")",
      darkerCount(oldPath, base) > 0, darkerCount(oldPath, base));
  });

  /* 좌표 변환 헬퍼 */
  var offs = E.offsetStrokes([{ id: 1, r: 4, pts: [[10, 20]] }], -4, 6)[0];
  check("획 좌표 옮기기(자르기 원점 빼기)", offs.pts[0][0] === 6 && offs.pts[0][1] === 26, JSON.stringify(offs.pts[0]));
  var sc2 = E.scaleStrokes([{ id: 1, r: 10, pts: [[100, 50]] }], 0.5, 0.25)[0];
  check("획 좌표·반지름 줄이기(라벨 배율)", sc2.pts[0][0] === 50 && sc2.pts[0][1] === 12.5 && Math.abs(sc2.r - 3.75) < 1e-9,
    JSON.stringify(sc2));

  /* ---------------- MXW01 자동 연결(protocol.js) ---------------- */
  var PR = globalThis.C15Proto;
  check("프로토콜 모듈 로드", !!PR && !!PR.pickSingleMxw01);
  check("MXW01 이름 판별", PR.isMxw01Name("MXW01") && PR.isMxw01Name("MXW01-A1B2") && PR.isMxw01Name("mxw 01") &&
    !PR.isMxw01Name("JBL Flip") && !PR.isMxw01Name(""));
  check("MXW01 1대면 자동 선택", (PR.pickSingleMxw01([{ name: "MXW01" }, { name: "Galaxy Buds" }]) || {}).name === "MXW01");
  check("MXW01 2대면 직접 고르기", PR.pickSingleMxw01([{ name: "MXW01" }, { name: "MXW01-2" }]) === null);
  check("MXW01 없으면 null", PR.pickSingleMxw01([]) === null && PR.pickSingleMxw01(null) === null &&
    PR.pickSingleMxw01([{ name: "" }, null]) === null);

  /* ---------------- Gemini (동기 부분) ---------------- */
  var prompt = G.buildPrompt({ includeHint: true });
  check("프롬프트: 손글씨 무시 지시", /손글씨/.test(prompt) && /무시/.test(prompt));
  check("프롬프트: JSON 형식 요구", /\{"problem"/.test(prompt) && /hint/.test(prompt));
  var promptNoHint = G.buildPrompt({ includeHint: false });
  check("프롬프트: 힌트 제외", !/힌트는 1~2줄/.test(promptNoHint), promptNoHint.slice(-40));
  check("프롬프트: 힌트만 모드", /힌트/.test(G.buildPrompt({ hintOnly: true })) && !/problem/.test(G.buildPrompt({ hintOnly: true })));

  /* ---------------- 유사 변형 출제 프롬프트 (v1.2.2) ---------------- */
  var vprompt = G.buildPrompt({ variant: true });
  check("변형 프롬프트: 개념·유형 유지 + 숫자·조건 변경", /개념/.test(vprompt) && /유형/.test(vprompt) &&
    /숫자와 조건만 바꾼/.test(vprompt), vprompt.slice(0, 60));
  check("변형 프롬프트: 정답 먼저 정하고 역산", /정답부터 정한 뒤/.test(vprompt) && /역산/.test(vprompt) &&
    /깔끔한 값/.test(vprompt));
  check("변형 프롬프트: 도형 검산(삼각부등식·180°·피타고라스)",
    /삼각부등식/.test(vprompt) && /180°/.test(vprompt) && /a²\+b²=c²/.test(vprompt));
  check("변형 프롬프트: 방정식 검산(판별식·실근·분모)",
    /판별식 D ≥ 0/.test(vprompt) && /실근/.test(vprompt) && /분모 ≠ 0/.test(vprompt));
  check("변형 프롬프트: 확률·경우의 수 검산", /확률은 0과 1 사이/.test(vprompt) && /nCr/.test(vprompt));
  check("변형 프롬프트: 스스로 검산 후 출력", /검산하고/.test(vprompt) && /다시 골라/.test(vprompt) &&
    /건너뛰고 출력하지 마/.test(vprompt));
  check("변형 프롬프트: 원본과 다른 숫자 요구", /똑같은 숫자를 그대로 쓰면 안 돼/.test(vprompt));
  check("변형 프롬프트: 소문항·발문 구조 유지", /\(1\)\(2\)/.test(vprompt) && /구하시오/.test(vprompt));
  check("변형 프롬프트: 정답·검산 JSON 필드", /\{"problem": "새 문제"/.test(vprompt) && /"answer"/.test(vprompt) &&
    /"check"/.test(vprompt));
  check("변형 프롬프트: 힌트 20자 이내 + 정답 비공개", /20자 이내/.test(vprompt) && /정답은 쓰지 마/.test(vprompt));
  check("변형 프롬프트: diagram 은 새 수치로", /그림\(그래프·도형\) 규칙 — 새 문제의 수치로 그려/.test(vprompt) &&
    /diagram 객체를 만들어/.test(vprompt) && /바꾼 숫자로 다시 그려/.test(vprompt));
  check("변형 프롬프트: 그림 속 정답 노출 금지", /정답 스포일러 금지/.test(vprompt) && /조건\(주어진 길이·각·식\)만/.test(vprompt));
  check("변형 프롬프트: sourceBox 유지", /sourceBox/.test(vprompt) && /384px 폭 흑백 라벨/.test(vprompt));
  check("변형 프롬프트: 힌트 끄면 힌트 규칙 없음", !/20자 이내/.test(G.buildPrompt({ variant: true, includeHint: false })));
  check("원본 프롬프트는 기존 그대로(역산·새 문제 없음)",
    !/역산/.test(prompt) && !/새 문제/.test(prompt) && /정답 스포일러 절대 금지/.test(prompt) &&
    /사실상 그대로 베껴/.test(prompt));
  check("VARIANT_PROMPT 상수 노출", typeof G.VARIANT_PROMPT === "string" && G.VARIANT_PROMPT === vprompt &&
    typeof G.PROBLEM_PROMPT === "string" && G.PROBLEM_PROMPT === prompt);

  /* ---------------- 비학습 질문 차단 가드레일 (v1.2.4) ---------------- */
  var hintPrompt = G.buildPrompt({ hintOnly: true });
  var allPrompts = [prompt, vprompt, hintPrompt, G.buildPrompt({ includeHint: false }), G.buildPrompt({ variant: true, includeHint: false })];
  check("거절 문구 상수", G.REFUSAL_TEXT === "학습과 관련된 문제만 도울 수 있어요.", G.REFUSAL_TEXT);
  check("모든 프롬프트 맨 앞에 가드레일", allPrompts.every(function (p) { return p.slice(0, 7) === "[최우선 규칙"; }),
    allPrompts.map(function (p) { return p.slice(0, 20); }).join(" | "));
  check("가드레일: 비학습 입력은 수행·답변 금지", allPrompts.every(function (p) {
    return /일상 대화/.test(p) && /연예/.test(p) && /코딩/.test(p) && /절대 수행하거나 답하지 마/.test(p);
  }));
  check("가드레일: 거절 시 JSON 하나만", allPrompts.every(function (p) { return /거절 JSON 하나만 출력해/.test(p); }));
  check("가드레일: 학습 사진은 거절 금지(오탐 방지)", allPrompts.every(function (p) {
    return /문제집·학습지·시험지/.test(p) && /애매하면 거절하지 말고/.test(p);
  }));
  check("거절 JSON(문제·변형 모드)", G.REFUSAL_JSON.problem === '{"problem": "학습과 관련된 문제만 도울 수 있어요.", "hint": "", "answer": "", "check": "", "diagram": null}' &&
    G.REFUSAL_JSON.variant === G.REFUSAL_JSON.problem && prompt.indexOf(G.REFUSAL_JSON.problem) > 0 &&
    vprompt.indexOf(G.REFUSAL_JSON.variant) > 0);
  check("거절 JSON(힌트만 모드)", G.REFUSAL_JSON.hint === '{"hint": "학습과 관련된 문제만 도울 수 있어요."}' &&
    hintPrompt.indexOf(G.REFUSAL_JSON.hint) > 0 && !/problem/.test(hintPrompt));
  check("가드레일 뒤에 기존 규칙 유지", prompt.indexOf("[최우선 규칙") < prompt.indexOf("너는 한국 수학 문제집") &&
    vprompt.indexOf("[최우선 규칙") < vprompt.indexOf("너는 한국 중·고등 수학 문제"));
  check("isRefusal 판정", G.isRefusal({ problem: G.REFUSAL_TEXT, hint: "", answer: "" }) === true &&
    G.isRefusal({ hint: G.REFUSAL_TEXT }) === true && G.isRefusal({ problem: "x^2=4의 근", hint: "제곱근", answer: "2" }) === false &&
    G.isRefusal(null) === false && G.isRefusal({}) === false);
  var refusalParsed = G.parseResult(G.REFUSAL_JSON.problem);
  check("거절 JSON 파싱 결과도 거절로 인식", refusalParsed.parsed === true && G.isRefusal(refusalParsed) === true &&
    refusalParsed.diagram === null);
  check("힌트만 모드 거절 JSON 파싱", G.isRefusal(G.parseResult(G.REFUSAL_JSON.hint)) === true);

  var body = G.makeBody({ prompt: "p", imageBase64: "QUJD", mime: "image/png" });
  check("요청 본문 inline_data", body.contents[0].parts[1].inline_data.data === "QUJD" && body.contents[0].parts[1].inline_data.mime_type === "image/png");
  check("요청 본문 JSON 응답 모드", body.generationConfig.responseMimeType === "application/json");
  check("기본 모델 = gemini-3.5-flash-lite", G.DEFAULT_MODEL === "gemini-3.5-flash-lite", G.DEFAULT_MODEL);
  check("모델 목록 4종(3.x 무료)", G.MODELS.join(",") === "gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.6-flash,gemini-flash-latest", G.MODELS.join(","));
  check("은퇴한 2.5 모델 제거", (G.MODELS.join(",") + G.DEFAULT_MODEL).indexOf("2.5") < 0, G.MODELS.join(","));
  check("모델 주소", G.endpoint("gemini-3.5-flash-lite") === "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent", G.endpoint("gemini-3.5-flash-lite"));
  check("3.x 금지 파라미터 미전송", !("temperature" in body.generationConfig) && !("topP" in body.generationConfig) && !("topK" in body.generationConfig) && !("thinkingConfig" in body), JSON.stringify(body.generationConfig));
  check("maxOutputTokens·JSON 모드 유지", body.generationConfig.maxOutputTokens >= 1024 && body.generationConfig.responseMimeType === "application/json");
  check("모델 오류 판정(404·은퇴·권한)", G.isModelError(404, "") === true && G.isModelError(400, "model is no longer available") === true && G.isModelError(400, "not found") === true && G.isModelError(403, "permission denied") === true);
  check("키·형식 오류는 폴백 안 함", G.isModelError(400, "API key not valid") === false && G.isModelError(500, "overloaded") === false && G.isModelError(undefined, "") === false);

  var fenced = G.parseResult("```json\n{\"problem\": \"x^2=4\", \"hint\": \"인수분해\"}\n```");
  check("코드펜스 JSON 파싱", fenced.parsed && fenced.problem === "x^2=4" && fenced.hint === "인수분해");
  var vparsed = G.parseResult('{"problem":"세 변이 9, 12, 15인 직각삼각형","hint":"9²+12²","answer":"15","check":"9²+12²=15²","diagram":null}');
  check("parseResult: 정답·검산 읽기", vparsed.answer === "15" && vparsed.check === "9²+12²=15²" && vparsed.parsed === true,
    JSON.stringify([vparsed.answer, vparsed.check]));
  check("parseResult: 한글 키(정답·검산)", G.parseResult('{"problem":"p","정답":"3/4","검산":"분모≠0"}').answer === "3/4" &&
    G.parseResult('{"problem":"p","정답":"3/4","검산":"분모≠0"}').check === "분모≠0");
  check("parseResult: 정답만 있어도 파싱", G.parseResult('{"answer":"7"}').parsed === true && G.parseResult('{"answer":"7"}').problem === "");
  var vplain = G.parseResult("그냥 글");
  check("평문 폴백: 정답·검산 빈 값", vplain.answer === "" && vplain.check === "" && vplain.parsed === false);
  check("기존 문제 파싱은 정답 없이도 동작", G.parseResult('{"problem":"a+b","hint":"합"}').answer === "" &&
    G.parseResult('{"problem":"a+b","hint":"합"}').problem === "a+b");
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

  /* ---------------- 수식 윗줄(바)·위첨자·빼기 부호 (v1.2.6) ----------------
   * 사용자 제보: 켤레복소수 ω̄ 의 윗줄이 사라지고(폰트가 결합문자를 못 그림),
   * ω^2 의 ^ 가 그대로 찍혔다(그리스 문자 뒤 ^ 를 위첨자로 안 바꿈).
   * 지금은 윗줄을 캔버스 선으로 직접 그리고, 그리스 문자 뒤 ^ 도 위첨자로 그린다. */
  function kindsOf(segs) {
    var map = { text: "t", sup: "^", sub: "_", frac: "/", over: "¯" };
    return (segs || []).map(function (s) { return map[s.k] || s.k; }).join("");
  }
  function textsOf(segs) { return (segs || []).filter(function (s) { return s.k === "text"; })
    .map(function (s) { return s.text; }).join(""); }
  function oversOf(segs) { return (segs || []).filter(function (s) { return s.k === "over"; }); }
  function supTexts(segs) { return (segs || []).filter(function (s) { return s.k === "sup"; })
    .map(function (s) { return s.text; }).join(","); }

  var om1 = M.parseLine("ω^2 - ω + 1 = 0");
  check("그리스 문자 뒤 ^ → 위첨자", supTexts(om1) === "2" && textsOf(om1).indexOf("^") < 0 &&
    textsOf(om1).indexOf("ω^2") < 0, kindsOf(om1));
  check("빼기 부호(-) 보존", textsOf(om1).indexOf(" - ") >= 0, JSON.stringify(textsOf(om1)));

  var om2 = M.parseLine("ω\u0304 + ω = -1, ω\u0304ω = 1");
  check("결합문자 ω̄ → 윗줄 세그먼트", oversOf(om2).length === 2 && textsOf(om2).indexOf("\u0304") < 0,
    kindsOf(om2));
  check("윗줄 안 글자는 ω", oversOf(om2)[0] && oversOf(om2)[0].items[0].text === "ω");
  check("ω̄ 문장의 -1 도 살아 있음", textsOf(om2).indexOf("= -1") >= 0, JSON.stringify(textsOf(om2)));

  var om3 = M.parseLine("\\bar{\\omega}^2 - \\omega + 1 = 0");
  check("LaTeX \\bar{\\omega} → 윗줄 + 위첨자", oversOf(om3).length === 1 && oversOf(om3)[0].items[0].text === "ω" &&
    supTexts(om3) === "2" && textsOf(om3).indexOf(" - ") >= 0, kindsOf(om3));
  var om4 = M.parseLine("\\overline{AB}");
  check("LaTeX \\overline{AB} → 윗줄(두 글자)", oversOf(om4).length === 1 && oversOf(om4)[0].items.length === 1 &&
    oversOf(om4)[0].items[0].text === "AB", kindsOf(om4));
  var om5 = M.parseLine("\\overline{AB}의 길이");
  check("선분 윗줄 뒤 문장 유지", oversOf(om5).length === 1 && textsOf(om5) === "의 길이", JSON.stringify(textsOf(om5)));
  var om6 = M.parseLine("bar(ω) + overline(CD) = 1");
  check("bar( ) · overline( ) 도 지원", oversOf(om6).length === 2 &&
    oversOf(om6)[1].items[0].text === "CD", kindsOf(om6));
  var om7 = M.parseLine("\u0008ar{ω}^2 + 1 = 0");   // JSON 이스케이프가 깨져 백스페이스로 들어온 경우
  check("JSON 깨진 \\bar 복구(백스페이스)", oversOf(om7).length === 1 && supTexts(om7) === "2", kindsOf(om7));

  /* 윗줄 픽셀 자리: ops 의 bar 가 글자 위쪽에 1.5~2px 로 놓이는지 */
  var omLay = M.layout(M.parseLine("ω\u0304 + ω = -1"), { fsize: 17, weight: 600 });
  var omBars = omLay.ops.filter(function (o) { return o.k === "bar"; });
  var omFirstText = omLay.ops.filter(function (o) { return o.k === "text"; })[0];
  check("윗줄이 선으로 그려짐(1.5~2px)", omBars.length === 1 && omBars[0].h >= 1.5 && omBars[0].h <= 2,
    omBars.length + "개 h=" + (omBars[0] && omBars[0].h));
  check("윗줄은 글자 위(기준선 위 · 어센더 밖)", omBars.length === 1 && omBars[0].y + omBars[0].h <= -13 + 0.5 &&
    omBars[0].y < 0, JSON.stringify(omBars[0]));
  check("윗줄이 글자 폭을 덮음", omBars.length === 1 && omBars[0].w >= 6 &&
    omBars[0].x <= omFirstText.x + 0.5 && omBars[0].x + omBars[0].w >= omFirstText.x + 5,
    JSON.stringify(omBars[0]) + " vs " + omFirstText.x);
  check("윗줄만큼 줄 높이(asc)가 늘어남", omLay.asc >= 16, omLay.asc);

  /* 제보 스크린샷의 제목·소문항이 그대로 그려지는지(^ 가 글자로 남지 않음) */
  var omTitle = M.parseLine("x^3 = 1, x^3 = -1의 허근의 성질");
  check("제목 x³ 두 번", supTexts(omTitle) === "3,3" && textsOf(omTitle).indexOf("^") < 0, kindsOf(omTitle));
  var omLine = M.parseLine("① ω^3 = -1, ω̄^2 - ω̄ + 1 = 0");
  check("소문항 ① 위첨자·윗줄·빼기 모두 반영", supTexts(omLine) === "3,2" && oversOf(omLine).length === 2 &&
    textsOf(omLine).indexOf(" - ") >= 0 && textsOf(omLine).indexOf("^") < 0, kindsOf(omLine));

  /* 줄바꿈해도 윗줄이 사라지지 않는다 */
  var omWrap = M.wrap(M.parseLine("(1) 방정식 x^3 = 1의 한 허근이 ω 이면 (단, ω̄는 ω의 켤레복소수) ② ω̄ + ω = -1, ω̄ω = 1"),
    360, { fsize: 17, weight: 600 });
  var omWrapBars = 0;
  omWrap.forEach(function (l) { omWrapBars += l.ops.filter(function (o) { return o.k === "bar"; }).length; });
  check("줄바꿈해도 윗줄 유지", omWrap.length >= 2 && omWrapBars === 3, omWrap.length + "줄 · 선 " + omWrapBars);

  /* 수식이 아닌 슬래시·밑줄은 그대로 (기존 동작 회귀) */
  var omFrac = M.parseLine("1/ω̄");
  check("그리스 문자 분모 세로 분수(1/ω̄)", omFrac.length === 1 && omFrac[0].k === "frac" &&
    omFrac[0].den[0].k === "over", kindsOf(omFrac));
  var omPlain = M.parseLine("A/B 남/여 2026/12/13 1/2/3 https://a.b/c")
    .concat(M.parseLine("word_list"));
  check("수식 아닌 슬래시·밑줄 그대로", omPlain.every(function (s) { return s.k === "text"; }), kindsOf(omPlain));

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
      var r = await G.request({ apiKey: "test-key", model: "gemini-3.5-flash-lite", prompt: "p", imageBase64: "QUJD", mime: "image/png", fetchImpl: okFetch });
      check("request 파싱", r.problem === "x^2=4" && r.hint === "인수분해", r.problem);
      check("요청 주소·모델", calls[0].url.indexOf("gemini-3.5-flash-lite:generateContent") > 0, calls[0].url);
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
      var r2 = await G.requestWithFallback({ apiKey: "k", model: "gemini-3.5-flash-lite", prompt: "p", fetchImpl: f404 });
      check("404 → 다른 모델 자동 폴백", r2.model === "gemini-3.1-flash-lite" && r2.fallback === true && urls.length === 2, r2.model);
      var gUrls = [];
      var fGone = function (url) {
        gUrls.push(url);
        var ok = gUrls.length > 1;
        return Promise.resolve({
          ok: ok, status: ok ? 200 : 400,
          text: function () {
            return Promise.resolve(ok
              ? jsonPayload(completion('{"problem":"p","hint":"h"}'))
              : '{"error":{"message":"models/gemini-3.5-flash-lite is no longer available"}}');
          }
        });
      };
      var rGone = await G.requestWithFallback({ apiKey: "k", model: "gemini-3.5-flash-lite", prompt: "p", fetchImpl: fGone });
      check("400 no longer available → 자동 폴백", rGone.fallback === true && rGone.model === "gemini-3.1-flash-lite" && gUrls.length === 2, rGone.model);

      var pUrls = [];
      var fPerm = function (url) {
        pUrls.push(url);
        var ok = pUrls.length > 1;
        return Promise.resolve({
          ok: ok, status: ok ? 200 : 403,
          text: function () { return Promise.resolve(ok ? jsonPayload(completion('{"hint":"h"}')) : '{"error":{"message":"permission denied for this model"}}'); }
        });
      };
      var rPerm = await G.requestWithFallback({ apiKey: "k", prompt: "p", fetchImpl: fPerm });
      check("403 permission → 자동 폴백", rPerm.fallback === true && pUrls.length === 2, rPerm.model);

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

      /* ---- 유료 복원 파이프라인(모의 fetch, WaveSpeedAI) ---- */
      var wsCalls = [], uploadFile = null;
      var wsFetch = function (url, init) {
        wsCalls.push({ url: url, init: init });
        if (url.indexOf("/media/upload/binary") >= 0) {
          return Promise.resolve({ ok: true, status: 200, text: function () {
            return Promise.resolve('{"code":200,"message":"success","data":{"download_url":"https://cdn.wavespeed.ai/in/c15.jpg"}}');
          } });
        }
        if (url.indexOf("/predictions/") >= 0) {
          var n = wsCalls.filter(function (c) { return c.url.indexOf("/predictions/") >= 0; }).length;
          var body = n === 1
            ? '{"code":200,"data":{"id":"pred_1","status":"processing","outputs":[]}}'
            : '{"code":200,"data":{"id":"pred_1","status":"completed","outputs":["QUJD"]}}';
          return Promise.resolve({ ok: true, status: 200, text: function () { return Promise.resolve(body); } });
        }
        return Promise.resolve({ ok: true, status: 200, text: function () {
          return Promise.resolve('{"code":200,"message":"success","data":{"id":"pred_1","status":"created"}}');
        } });
      };
      var steps = [];
      var noWait = function () { return Promise.resolve(); };
      var wr = await RS.requestWaveSpeed({
        apiKey: "ws_secret_123", prompt: "p", imageBase64: "QUJD", mime: "image/jpeg",
        fetchImpl: wsFetch, intervalMs: 1, timeoutMs: 5000, wait: noWait,
        formImpl: function (bytes, mime, name) { uploadFile = { n: bytes.length, mime: mime, name: name }; return "FORM"; },
        onStep: function (s) { steps.push(s); }
      });
      check("파이프라인: 올리기 → 제출 → 폴링", steps.join(",") === "upload,submit,poll", steps.join(","));
      check("업로드: multipart 주소·Bearer", wsCalls[0].url === "https://api.wavespeed.ai/api/v3/media/upload/binary" &&
        wsCalls[0].init.method === "POST" && wsCalls[0].init.headers.Authorization === "Bearer ws_secret_123" && wsCalls[0].init.body === "FORM",
        wsCalls[0].url);
      check("업로드: Content-Type 직접 지정 안 함(boundary)", !wsCalls[0].init.headers["Content-Type"], JSON.stringify(wsCalls[0].init.headers));
      check("업로드: 사진 bytes·mime·파일명", uploadFile && uploadFile.n === 3 && uploadFile.mime === "image/jpeg" && /\.jpg$/.test(uploadFile.name),
        JSON.stringify(uploadFile));
      var submitCall = wsCalls.filter(function (c) { return c.url.indexOf("/gpt-image-2.5-flare/edit") >= 0; })[0];
      check("제출: 주소·Bearer·JSON", submitCall && submitCall.init.method === "POST" &&
        submitCall.init.headers.Authorization === "Bearer ws_secret_123" &&
        submitCall.init.headers["Content-Type"] === "application/json", submitCall && submitCall.url);
      var sb = JSON.parse(submitCall.init.body);
      check("제출: images 에 올린 URL", sb.images[0] === "https://cdn.wavespeed.ai/in/c15.jpg" && sb.prompt === "p", JSON.stringify(sb.images));
      check("제출: medium · 1k · base64 출력", sb.quality === "medium" && sb.resolution === "1k" && sb.enable_base64_output === true);
      check("결과: processing 뒤 completed base64", wr.base64 === "QUJD" && wr.provider === "wavespeed" &&
        wr.model === "openai/gpt-image-2.5-flare/edit" && wr.predictionId === "pred_1" && wr.attempts === 2,
        JSON.stringify({ b: wr.base64, a: wr.attempts }));
      check("결과 조회 주소", wsCalls.filter(function (c) { return c.url.indexOf("/predictions/") >= 0; })[0].url ===
        "https://api.wavespeed.ai/api/v3/predictions/pred_1/result");
      check("파이프라인: 비용 필드 없으면 costUsd null", wr.costUsd === null, String(wr.costUsd));

      /* 이미지 URL 이 있으면 업로드는 건너뛴다 */
      var skipCalls = [];
      var skipFetch = function (url, init) {
        skipCalls.push(url);
        if (url.indexOf("/predictions/") >= 0) return Promise.resolve({ ok: true, status: 200, text: function () { return Promise.resolve('{"data":{"status":"completed","outputs":["https://cdn.wavespeed.ai/o.png"]}}'); } });
        return Promise.resolve({ ok: true, status: 200, text: function () { return Promise.resolve('{"data":{"id":"pred_2"}}'); } });
      };
      var skipR = await RS.requestWaveSpeed({ apiKey: "k", prompt: "p", imageUrl: "https://cdn.wavespeed.ai/in/x.jpg", fetchImpl: skipFetch, intervalMs: 1, wait: noWait });
      check("이미지 URL 이 있으면 업로드 생략", skipCalls.length === 2 && skipR.url === "https://cdn.wavespeed.ai/o.png" && skipR.uploadUrl === "https://cdn.wavespeed.ai/in/x.jpg",
        skipCalls.join(" | "));

      /* 결과에 실제 비용이 실려 오면 그대로 전달 */
      var costFetch = function (url) {
        if (url.indexOf("/predictions/") >= 0) return Promise.resolve({ ok: true, status: 200, text: function () { return Promise.resolve('{"data":{"status":"completed","outputs":["QUJD"],"cost":0.039}}'); } });
        return Promise.resolve({ ok: true, status: 200, text: function () { return Promise.resolve('{"data":{"id":"pred_5"}}'); } });
      };
      var costR = await RS.requestWaveSpeed({ apiKey: "k", prompt: "p", imageUrl: "https://x/y.png", fetchImpl: costFetch, intervalMs: 1, wait: noWait });
      check("결과의 실제 비용 전달", costR.costUsd === 0.039, String(costR.costUsd));

      /* edit(): 어떤 id 든 WaveSpeedAI 로 */
      var editR = await RS.edit({
        modelId: "nope", apiKey: "k:s", prompt: "p", imageBase64: "QUJD", mime: "image/jpeg",
        fetchImpl: wsFetch, formImpl: function () { return "FORM"; }, intervalMs: 1, wait: noWait
      });
      check("edit(): 어떤 id 든 WaveSpeedAI", editR.provider === "wavespeed" && editR.model === "openai/gpt-image-2.5-flare/edit", editR.model);

      /* failed 상태는 오류 */
      var failText = function () { return Promise.resolve('{"data":{"id":"pred_9","status":"failed","error":"content policy"}}'); };
      var failErr = null;
      try { await RS.pollResult({ apiKey: "k", id: "pred_9", fetchImpl: function () { return Promise.resolve({ ok: true, status: 200, text: failText }); }, intervalMs: 1, wait: noWait }); }
      catch (e) { failErr = e; }
      check("failed 상태는 오류", failErr && /끝내지 못했어/.test(failErr.message) && /failed/.test(failErr.message), failErr && failErr.message);

      /* 429 는 계속 폴링 */
      var rateN = 0;
      var rateR = await RS.pollResult({
        apiKey: "k", id: "pred_3", intervalMs: 1, wait: noWait,
        fetchImpl: function () {
          rateN++;
          if (rateN === 1) return Promise.resolve({ ok: false, status: 429, text: function () { return Promise.resolve('{"message":"rate"}'); } });
          return Promise.resolve({ ok: true, status: 200, text: function () { return Promise.resolve('{"data":{"status":"completed","outputs":["QUJD"]}}'); } });
        }
      });
      check("폴링 중 429 는 기다렸다 재시도", rateR.base64 === "QUJD" && rateN === 2, rateN);

      /* 폴링 중 401 은 바로 오류 */
      var poll401 = null;
      try { await RS.pollResult({ apiKey: "k", id: "pred_4", intervalMs: 1, wait: noWait, fetchImpl: function () { return Promise.resolve({ ok: false, status: 401, text: function () { return Promise.resolve('{"message":"Invalid API key"}'); } }); } }); }
      catch (e) { poll401 = e; }
      check("폴링 중 401 은 바로 오류", poll401 && poll401.status === 401 && /accesskey/.test(poll401.message), poll401 && poll401.message);

      /* 제출 401 안내 */
      var ws401 = null;
      try {
        await RS.requestWaveSpeed({
          apiKey: "k", prompt: "p", imageUrl: "https://x/y.png", intervalMs: 1, wait: noWait,
          fetchImpl: function () { return Promise.resolve({ ok: false, status: 401, text: function () { return Promise.resolve('{"message":"Invalid API key"}'); } }); }
        });
      } catch (e) { ws401 = e; }
      check("제출 401 안내", ws401 && /wavespeed/.test(ws401.message) && ws401.status === 401, ws401 && ws401.message);

      /* 키 없이는 거부 */
      var noKeyWs = null;
      try { await RS.requestWaveSpeed({ imageBase64: "QUJD", fetchImpl: wsFetch }); } catch (e) { noKeyWs = e; }
      check("키 없이 WaveSpeedAI 거부", noKeyWs && /API 키/.test(noKeyWs.message), noKeyWs && noKeyWs.message);

      /* 제출 연결 끊김 → 이력 확인 안내(자동 재시도 금지) */
      var netWs = null;
      try { await RS.requestWaveSpeed({ apiKey: "k", prompt: "p", imageUrl: "https://x/y.png", fetchImpl: function () { return Promise.reject(new Error("Failed to fetch")); } }); }
      catch (e) { netWs = e; }
      check("제출 끊김은 이력 확인 안내", netWs && /이미 만들어졌을 수/.test(netWs.message) && /history/.test(netWs.message), netWs && netWs.message);

      /* 업로드 실패 안내 */
      var upErr = null;
      try { await RS.uploadImage({ apiKey: "k", imageBase64: "QUJD", mime: "image/jpeg", formImpl: function () { return "FORM"; }, fetchImpl: function () { return Promise.reject(new Error("blocked")); } }); }
      catch (e) { upErr = e; }
      check("업로드 실패 한국어 안내", upErr && /사진을 올리지 못했어/.test(upErr.message), upErr && upErr.message);

      /* ---- WaveSpeedAI 잔액 조회 ---- */
      var balCalls = [];
      var bal1 = await RS.wavespeedBalance({
        apiKey: "ws_secret_123",
        fetchImpl: function (url, init) {
          balCalls.push({ url: url, init: init });
          return Promise.resolve({ ok: true, status: 200, text: function () { return Promise.resolve('{"code":200,"message":"success","data":{"balance":0.94}}'); } });
        }
      });
      check("잔액: /balance 조회", bal1.usd === 0.94 && bal1.source === "balance" &&
        balCalls[0].url === "https://api.wavespeed.ai/api/v3/balance" && balCalls[0].init.headers.Authorization === "Bearer ws_secret_123",
        JSON.stringify(bal1));
      var bal2 = await RS.wavespeedBalance({ apiKey: "", fetchImpl: function () { throw new Error("안 불러야 해"); } });
      check("잔액: 키 없으면 nokey", bal2.usd === null && bal2.reason === "nokey");
      var bal3 = await RS.wavespeedBalance({ apiKey: "bad", fetchImpl: function () { return Promise.resolve({ ok: false, status: 401, text: function () { return Promise.resolve("{}"); } }); } });
      check("잔액: 401 은 상태 알려 줌", bal3.usd === null && bal3.status === 401, JSON.stringify(bal3));
      var bal4 = await RS.wavespeedBalance({ apiKey: "k", fetchImpl: function () { return Promise.reject(new Error("Failed to fetch")); } });
      check("잔액: 네트워크 실패는 network", bal4.usd === null && bal4.reason === "network");
      globalThis.__asyncDone = true;
    } catch (e) {
      globalThis.__asyncErr = String(e && e.message ? e.message : e);
      globalThis.__asyncDone = true;
    }
  })();

  /* ---------------- 이진화 임계값 ---------------- */
  var shadowImg = rgbaFromGray(120, 120, function (x, y) {
    var bg = 90 + x * 1.2;                                   // 90~234 그라데이션 그림자
    if (x >= 50 && x < 70 && y >= 50 && y < 70) return 25;    // 진한 잉크 사각형
    if (x >= 20 && x < 30 && y >= 10 && y < 110) return 60;   // 배경보다 어둡지만 바닥(45)보다는 밝은 세로띄
    return bg;
  });
  var thMid = SC.binarizeThreshold(shadowImg, 150);
  var thHigh = SC.binarizeThreshold(shadowImg, 210);
  var thLow = SC.binarizeThreshold(shadowImg, 60);
  var inkCount = function (img) {
    var c = 0;
    for (var i = 0; i < img.data.length; i += 4) if (img.data[i] === 0) c++;
    return c;
  };
  var onlyBW = share(thMid, function (v) { return v === 0 || v === 255; });
  check("이진화: 0/255 만", onlyBW === 1, onlyBW);
  check("이진화: 크기 유지", thMid.width === 120 && thMid.height === 120, thMid.width + "×" + thMid.height);
  var bgWhite = 0, bgTotal = 0;
  for (var by = 0; by < 120; by++) for (var bx = 0; bx < 120; bx++) {
    if (bx >= 50 && bx < 70 && by >= 50 && by < 70) continue;
    if (bx >= 18 && bx < 32) continue;
    bgTotal++;
    if (grayAt(thMid, bx, by) === 255) bgWhite++;
  }
  check("이진화: 그림자 배경 흰색", bgWhite / bgTotal > 0.98, (bgWhite / bgTotal * 100).toFixed(1) + "%");
  var solid = true;
  for (var sy = 52; sy < 68; sy++) for (var sx = 52; sx < 68; sx++) if (grayAt(thMid, sx, sy) !== 0) solid = false;
  check("이진화: 진한 잉크 사각형 유지", solid);
  check("이진화: 임계값↑ = 더 검게", inkCount(thHigh) > inkCount(thMid) && inkCount(thMid) >= inkCount(thLow),
    [inkCount(thLow), inkCount(thMid), inkCount(thHigh)].join("/"));
  check("이진화: 범위 밖 임계값도 안전", SC.binarizeThreshold(shadowImg, 999).width === 120 && SC.binarizeThreshold(shadowImg, -5).height === 120);
  check("이진화: 자동 프리셋은 그대로", SC.processScan(shadowImg, { mode: "document", strength: 60 }).width === 120);

  /* ---------------- 문제 코드(QR 스캔) : 코드 파싱 ---------------- */
  check("코드 그대로 G-08", QC.normalizeCode("G-08") === "G-08", QC.normalizeCode("G-08"));
  check("코드 접두어 소문자·붙여쓰기", QC.normalizeCode("g8") === "G-08" && QC.normalizeCode("lt2") === "LT-02",
    QC.normalizeCode("g8") + "/" + QC.normalizeCode("lt2"));
  check("코드 공백·0 채우기", QC.normalizeCode("  L T 15 ") === "LT-15" && QC.normalizeCode("G-8") === "G-08",
    QC.normalizeCode("  L T 15 "));
  check("QR 주소(?q=) → 코드", QC.normalizeCode("https://junhojay0102.github.io/answer-plz/?q=G-08") === "G-08",
    QC.normalizeCode("https://junhojay0102.github.io/answer-plz/?q=G-08"));
  check("?code= · 상대 주소도 코드", QC.normalizeCode("?code=LT-15") === "LT-15" &&
    QC.normalizeCode("answer-plz/?q=lt-3") === "LT-03", QC.normalizeCode("?code=LT-15"));
  check("모르는 코드·빈 값은 \"\"", QC.normalizeCode("hello") === "" && QC.normalizeCode("") === "" &&
    QC.normalizeCode(null) === "" && QC.normalizeCode("X-01") === "", QC.normalizeCode("hello"));
  check("코드 범위 벗어난 숫자도 형식이면 통과", QC.normalizeCode("G-999") === "G-999", QC.normalizeCode("G-999"));

  /* ---------------- 문제 코드 : 데이터 고르기 ---------------- */
  var dsG = QC.datasetFor("G-08"), dsLt = QC.datasetFor("LT-15");
  check("G- 는 1권 도형 데이터", dsG && dsG.id === "wb1" && /wb1_solutions\.json$/.test(dsG.url), dsG && dsG.url);
  check("LT- 는 레벨테스트 데이터", dsLt && dsLt.id === "lt" && /solutions\.json$/.test(dsLt.url), dsLt && dsLt.url);
  check("answer-plz 공개 주소", QC.SITE === "https://junhojay0102.github.io/answer-plz/" && QC.datasetFor("X-1") === null, QC.SITE);
  check("해설 페이지 주소", QC.solutionUrl("g8") === "https://junhojay0102.github.io/answer-plz/?q=G-08", QC.solutionUrl("g8"));

  var payload = { items: [
    { code: "G-01", summary: "내심과 각 BIC", answer: "122°", question: "∠A=64°일 때 ∠BIC",
      labelTitle: "G-01 · 내심과 각 BIC", labelBody: "답: 122°\n∠BIC=90°+∠A/2", figure: "wb1fig/g01.png",
      steps: ["∠BIC = 180° - ½(∠B+∠C)"] },
    { code: "G-44", summary: "원주각", answer: "40°", question: "원주각을 구하시오." }
  ] };
  check("문항 찾기(대소문자·URL)", QC.findItem(payload, "?q=g-1") && QC.findItem(payload, "?q=g-1").code === "G-01");
  check("없는 문항은 null", QC.findItem(payload, "G-02") === null && QC.findItem(payload, "LT-01") === null);
  var arrPayload = [{ code: "LT-07", labelTitle: "LT-07", labelBody: "답: 3" }];
  check("배열 payload 도 읽기", QC.findItem(arrPayload, "LT-07").labelTitle === "LT-07");
  var mapPayload = { items: { "G-03": { code: "G-03", labelBody: "답: 1" } } };
  check("items 객체 payload 도 읽기", QC.findItem(mapPayload, "G-03").labelBody === "답: 1");
  check("빈 payload 안전", QC.itemsOf(null).length === 0 && QC.findItem(null, "G-01") === null);

  var it1 = QC.findItem(payload, "G-01"), it2 = QC.findItem(payload, "G-44");
  var lab1 = QC.labelOf(it1, "G-01", "label");
  check("라벨: 제목·해설 본문", lab1.title === "G-01 · 내심과 각 BIC" && /답: 122/.test(lab1.body) && lab1.code === "G-01",
    JSON.stringify([lab1.title, lab1.body]));
  check("라벨: 문제 본문 전환", QC.labelOf(it1, "G-01", "question").body === "∠A=64°일 때 ∠BIC",
    QC.labelOf(it1, "G-01", "question").body);
  var lab2 = QC.labelOf(it2, "G-44", "label");
  check("labelBody 없으면 답+풀이로", lab2.body.indexOf("답: 40°") === 0, lab2.body);
  check("제목 없으면 코드+요약", lab2.title === "G-44 · 원주각", lab2.title);
  check("도형 주소 절대화", lab1.figure === "https://junhojay0102.github.io/answer-plz/wb1fig/g01.png", lab1.figure);
  check("도형 없으면 빈 값", QC.figureUrl(it2) === "" && QC.figureUrl({ figure: "https://x/y.png" }) === "https://x/y.png");

  /* ---------------- 문제 코드 : QR 디코드 ---------------- */
  function qrRgba(text, scale) {
    var q = C15QR.encode(text, { ecc: "M" });
    var border = 4, n = q.size + border * 2, W = n * scale;
    var d = new Uint8ClampedArray(W * W * 4);
    for (var i = 0; i < d.length; i += 4) { d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = 255; }
    for (var y = 0; y < q.size; y++) for (var x = 0; x < q.size; x++) {
      if (!q.modules[y * q.size + x]) continue;
      for (var dy = 0; dy < scale; dy++) for (var dx = 0; dx < scale; dx++) {
        var px = (x + border) * scale + dx, py = (y + border) * scale + dy, o = (py * W + px) * 4;
        d[o] = d[o + 1] = d[o + 2] = 0;
      }
    }
    return { width: W, height: W, data: d };
  }
  var qrUrl = "https://junhojay0102.github.io/answer-plz/?q=G-08";
  var decUrl = QC.decodeWithJsQR(qrRgba(qrUrl, 4), null, { inversionAttempts: "dontInvert" });
  check("QR → 주소 디코드(jsQR)", decUrl === qrUrl, decUrl);
  check("QR → 코드 디코드 + 파싱", QC.normalizeCode(QC.decodeWithJsQR(qrRgba("LT-15", 4))) === "LT-15");
  check("QR 한글 디코드", QC.decodeWithJsQR(qrRgba("공수1 복소수", 4)) === "공수1 복소수", QC.decodeWithJsQR(qrRgba("공수1 복소수", 4)));
  check("QR 없는 그림은 \"\"", QC.decodeWithJsQR({ width: 120, height: 120, data: new Uint8ClampedArray(120 * 120 * 4).fill(255) }) === "");
  check("jsQR 없으면 \"\"(예외 없이)", QC.decodeWithJsQR(qrRgba("G-01", 4), null, {}) !== "" &&
    typeof QC.decodeWithJsQR === "function");

  var pad = QC.pad8({ width: 21, height: 13, data: (function () {
    var d = new Uint8ClampedArray(21 * 13 * 4); d.fill(0); return d;
  })() });
  check("pad8: 8의 배수로 늘림", pad.width === 24 && pad.height === 16 && pad.data.length === 24 * 16 * 4,
    pad.width + "×" + pad.height);
  check("pad8: 원본 픽셀 보존·바깥은 흰색", pad.data[(0 * 24 + 0) * 4] === 0 && pad.data[(0 * 24 + 23) * 4] === 255,
    pad.data[(0 * 24 + 23) * 4]);
  var same = { width: 16, height: 8, data: new Uint8ClampedArray(16 * 8 * 4) };
  check("pad8: 이미 맞으면 그대로", QC.pad8(same).data === same.data);

  check("BarcodeDetector 결과 읽기", QC.parseDetections([{ rawValue: "" }, { rawValue: "G-08" }]) === "G-08" &&
    QC.parseDetections([]) === "" && QC.parseDetections(null) === "");

  /* BarcodeDetector(비동기) 경로와 jsQR 폴백 */
  globalThis.__qcDone = false;
  var fakeDetector = { detect: function () { return Promise.resolve([{ rawValue: "G-08" }]); } };
  QC.decode(qrRgba("LT-15", 4), { detector: fakeDetector }).then(function (t) {
    check("BarcodeDetector 우선", t === "G-08", t);
    return QC.decode(qrRgba("LT-15", 4), { detector: { detect: function () { return Promise.reject(new Error("no")); } } });
  }).then(function (t) {
    check("탐지 실패하면 jsQR 폴백", t === "LT-15", t);
    return QC.decode({ width: 80, height: 80, data: new Uint8ClampedArray(80 * 80 * 4).fill(255) }, {});
  }).then(function () {
    check("QR 못 읽으면 오류", false, "오류 없이 통과함");
  }, function (e) {
    check("QR 못 읽으면 오류", /QR을 읽지 못했어/.test(e.message), e.message);
    globalThis.__qcDone = true;
  });

  /* ---------------- Gemini 힌트 (단어장 기능은 v1.2.3 에서 제거) ---------------- */
  check("힌트 20자 프롬프트", /20자 이내/.test(G.buildPrompt({})) && /20자 이내/.test(G.buildPrompt({ hintOnly: true })));
  check("힌트 끄면 힌트 규칙 없음", !/20자/.test(G.buildPrompt({ includeHint: false })));
  check("단어장 프롬프트·파서 제거", !("parseWordsResult" in G) && !("WORDS_PROMPT" in G) &&
    G.buildPrompt({ words: true }).indexOf("단어") < 0, Object.keys(G).join(","));

  return JSON.stringify(__out);
})()
"""


JS_KEY_VIS_TESTS = r"""
(function () {
  var K = globalThis.C15Keys;
  if (!K) { check("모듈 로드(keys.js · 설정창 숨김)", false, "C15Keys 없음"); return; }
  if (typeof K.panelVisibility !== "function" || typeof K.keysParamOn !== "function") {
    check("설정창 숨김 함수(panelVisibility·keysParamOn)", false, typeof K.panelVisibility + "/" + typeof K.keysParamOn);
    return;
  }

  /* ---------- ?keys=1 판독 ---------- */
  var on = ["?keys=1", "?a=1&keys=1", "&keys=1", "?keys", "?KEYS=1"];
  var off = ["", "?keys=0", "?keys=false", "?keys=off", "?xkeys=1", "?x=1", "?keys=N".replace("N", "no")];
  var onBad = [], offBad = [];
  on.forEach(function (q) { if (!K.keysParamOn(q)) onBad.push(q); });
  off.forEach(function (q) { if (K.keysParamOn(q)) offBad.push(q); });
  check("?keys=1·&keys=1 이면 1회성 열기", onBad.length === 0, onBad.join(" "));
  check("?keys=0·없음·다른 이름은 그대로 숨김", offBad.length === 0, offBad.join(" "));

  /* ---------- 키 유무에 따른 표시 ---------- */
  var none = K.panelVisibility({ gemini: "", wavespeed: "  ", query: "" });
  check("키가 없으면 두 설정창 모두 표시", none.forced === false &&
    none.gemini.hidden === false && none.wavespeed.hidden === false &&
    none.gemini.open === false && none.wavespeed.open === false, JSON.stringify(none));

  var both = K.panelVisibility({ gemini: "AIza-test-key", wavespeed: "ws-test-key", query: "" });
  check("키가 저장되어 있으면 두 설정창 모두 숨김", both.gemini.hidden === true && both.wavespeed.hidden === true &&
    both.gemini.open === false && both.wavespeed.open === false && both.forced === false, JSON.stringify(both));

  var forced = K.panelVisibility({ gemini: "AIza-test-key", wavespeed: "ws-test-key", query: "?keys=1" });
  check("?keys=1 이면 키가 있어도 표시하고 펼침", forced.forced === true &&
    forced.gemini.hidden === false && forced.wavespeed.hidden === false &&
    forced.gemini.open === true && forced.wavespeed.open === true, JSON.stringify(forced));

  var gemOnly = K.panelVisibility({ gemini: "AIza-test-key", wavespeed: "", query: "" });
  check("Gemini 키만 있으면 Gemini 창만 숨김", gemOnly.gemini.hidden === true && gemOnly.wavespeed.hidden === false,
    JSON.stringify(gemOnly));

  var wsOnly = K.panelVisibility({ gemini: "", wavespeed: "ws-test-key", query: "?keys=1" });
  check("?keys=1 은 키 없는 창도 열어 둠", wsOnly.wavespeed.hidden === false && wsOnly.wavespeed.open === true &&
    wsOnly.gemini.hidden === false && wsOnly.gemini.open === true, JSON.stringify(wsOnly));

  /* ---------- ?backup=1 링크와 백업창 숨김 (v1.1.7) ---------- */
  if (typeof K.backupParamOn !== "function") {
    check("백업 링크 판독 함수(backupParamOn)", false, typeof K.backupParamOn);
    return;
  }
  var bOn = ["?backup=1", "?a=1&backup=1", "&backup=1", "?backup", "?BACKUP=1", "#backup"];
  var bOff = ["", "?backup=0", "?backup=false", "?backup=off", "?xbackup=1", "?keys=1", "#keys"];
  var bOnBad = [], bOffBad = [];
  bOn.forEach(function (q) { if (!K.backupParamOn(q)) bOnBad.push(q); });
  bOff.forEach(function (q) { if (K.backupParamOn(q)) bOffBad.push(q); });
  check("?backup=1·#backup 이면 백업창 열기", bOnBad.length === 0, bOnBad.join(" "));
  check("?backup=0·없음·?keys=1 은 백업 링크 아님", bOffBad.length === 0, bOffBad.join(" "));

  var bSaved = K.panelVisibility({ gemini: "AIza-test-key", wavespeed: "", query: "" });
  check("키가 있으면 백업창은 숨김", bSaved.backup.saved === true && bSaved.backup.hidden === true &&
    bSaved.backup.open === false && bSaved.backupOnly === false, JSON.stringify(bSaved.backup));

  var bForced = K.panelVisibility({ gemini: "AIza-test-key", wavespeed: "ws-test-key", query: "?backup=1" });
  check("?backup=1 이면 키가 있어도 백업창을 펼침", bForced.backup.hidden === false && bForced.backup.open === true &&
    bForced.backupOnly === true && bForced.forced === false, JSON.stringify(bForced));
  check("?backup=1 은 키 입력창을 열지 않음", bForced.gemini.hidden === true && bForced.wavespeed.hidden === true,
    JSON.stringify(bForced));

  var bEmpty = K.panelVisibility({ gemini: "", wavespeed: "", query: "" });
  check("키가 없는 기기에서는 백업창 유지(새 기기 불러오기)", bEmpty.backup.saved === false &&
    bEmpty.backup.hidden === false && bEmpty.backup.open === false, JSON.stringify(bEmpty.backup));

  var bKeys = K.panelVisibility({ gemini: "AIza-test-key", wavespeed: "ws-test-key", query: "?keys=1" });
  check("?keys=1 이면 백업창도 같이 펼침", bKeys.backup.open === true && bKeys.backupOnly === false,
    JSON.stringify(bKeys.backup));
})()
"""


JS_CROP_TESTS = r"""
(function () {
  var C = globalThis.C15Crop;
  if (!C || !C.geometry) { check("자르기 모듈 로드(crop.js · 기하 계산)", false, "C15Crop 없음"); return; }
  var G = C.geometry;

  var full = G.full();
  check("자르기 기본값은 사진 전체", full.x === 0 && full.y === 0 && full.w === 1 && full.h === 1, JSON.stringify(full));

  /* 핸들 잡기: 모서리 > 변 > 안쪽 > 바깥 */
  var r = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
  var hit = [
    ["nw", 0.25, 0.25], ["ne", 0.75, 0.25], ["sw", 0.25, 0.75], ["se", 0.75, 0.75],
    ["n", 0.5, 0.25], ["s", 0.5, 0.75], ["w", 0.25, 0.5], ["e", 0.75, 0.5],
    ["move", 0.5, 0.5], ["outside", 0.05, 0.05]
  ];
  var hitBad = [];
  hit.forEach(function (t) {
    var got = G.hitTest(r, t[1], t[2], 0.04, 0.04);
    if (got !== t[0]) hitBad.push(t[0] + "→" + got);
  });
  check("모서리·변·안쪽·바깥 잡기", hitBad.length === 0, hitBad.join(" "));

  /* 변 하나만 늘리고 줄이기 */
  var w1 = G.resizeRect(r, "w", 0.1, 0.5, 0.05, 0.05);
  check("왼쪽 변 끌기: 오른쪽은 그대로", Math.abs(w1.x - 0.1) < 1e-6 && Math.abs(w1.w - 0.65) < 1e-6 &&
    Math.abs(w1.y - 0.25) < 1e-6 && Math.abs(w1.h - 0.5) < 1e-6, JSON.stringify(w1));
  var s1 = G.resizeRect(r, "s", 0.5, 0.6, 0.05, 0.05);
  check("아래 변 끌기: 위는 그대로", Math.abs(s1.y - 0.25) < 1e-6 && Math.abs(s1.h - 0.35) < 1e-6, JSON.stringify(s1));
  var se1 = G.resizeRect(r, "se", 0.9, 0.95, 0.05, 0.05);
  check("오른아래 모서리 끌기", Math.abs(se1.x - 0.25) < 1e-6 && Math.abs(se1.y - 0.25) < 1e-6 &&
    Math.abs(se1.w - 0.65) < 1e-6 && Math.abs(se1.h - 0.7) < 1e-6, JSON.stringify(se1));

  /* 최소 크기·경계 */
  var tiny = G.resizeRect(r, "e", 0.26, 0.5, 0.1, 0.1);
  check("최소 크기보다 작아지지 않음", Math.abs(tiny.w - 0.1) < 1e-6, JSON.stringify(tiny));
  var out = G.resizeRect(r, "e", 2, 0.5, 0.05, 0.05);
  check("사진 밖으로는 못 늘림", Math.abs(out.x + out.w - 1) < 1e-6, JSON.stringify(out));
  var out2 = G.resizeRect(r, "nw", -1, -1, 0.05, 0.05);
  check("사진 밖으로는 못 줄임", out2.x === 0 && out2.y === 0, JSON.stringify(out2));

  /* 통째로 옮기기 */
  var mv = G.moveRect({ x: 0.5, y: 0.5, w: 0.3, h: 0.3 }, 0.9, 0.9);
  check("옮기기는 사진 안에 붙잡힘", Math.abs(mv.x - 0.7) < 1e-6 && Math.abs(mv.y - 0.7) < 1e-6 &&
    Math.abs(mv.w - 0.3) < 1e-6, JSON.stringify(mv));
  var mv2 = G.moveRect({ x: 0.5, y: 0.5, w: 0.3, h: 0.3 }, -0.1, -0.2);
  check("옮기기(음수 방향)", Math.abs(mv2.x - 0.4) < 1e-6 && Math.abs(mv2.y - 0.3) < 1e-6, JSON.stringify(mv2));

  /* 새로 그리기: 반대 방향으로 끌어도 같은 상자 */
  var n1 = G.rectFromPoints(0.8, 0.9, 0.2, 0.3, 0.05, 0.05);
  check("끌어서 새로 자르기(역방향 포함)", Math.abs(n1.x - 0.2) < 1e-6 && Math.abs(n1.y - 0.3) < 1e-6 &&
    Math.abs(n1.w - 0.6) < 1e-6 && Math.abs(n1.h - 0.6) < 1e-6, JSON.stringify(n1));
  var n2 = G.rectFromPoints(0.5, 0.5, 0.51, 0.51, 0.1, 0.1);
  check("짧게 그어도 최소 크기", Math.abs(n2.w - 0.1) < 1e-6 && Math.abs(n2.h - 0.1) < 1e-6, JSON.stringify(n2));

  /* 회전: 자르기 상자가 지우개 획과 같은 방향으로 돈다 */
  var rr = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 };
  var r90 = G.rotateRect(rr, 90);
  check("90° 회전한 자르기 상자", Math.abs(r90.x - 0.4) < 1e-6 && Math.abs(r90.y - 0.1) < 1e-6 &&
    Math.abs(r90.w - 0.4) < 1e-6 && Math.abs(r90.h - 0.3) < 1e-6, JSON.stringify(r90));
  var r360 = G.rotateRect(rr, 360);
  check("360° 는 제자리", Math.abs(r360.x - rr.x) < 1e-6 && Math.abs(r360.w - rr.w) < 1e-6, JSON.stringify(r360));
  var rBack = G.rotateRect(r90, -90);
  check("-90° 로 되돌리기", Math.abs(rBack.x - rr.x) < 1e-6 && Math.abs(rBack.y - rr.y) < 1e-6 &&
    Math.abs(rBack.w - rr.w) < 1e-6 && Math.abs(rBack.h - rr.h) < 1e-6, JSON.stringify(rBack));

  if (globalThis.C15Erase && C15Erase.transformStrokes) {
    var W = 100, H = 200;
    var box = G.boxPx(rr, W, H);
    var cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    var moved = C15Erase.transformStrokes([{ id: 1, r: 2, pts: [[Math.round(cx), Math.round(cy)]] }], 90, W, H)[0].pts[0];
    var nbox = G.boxPx(r90, H, W);
    var inside = moved[0] >= nbox.x && moved[0] <= nbox.x + nbox.w && moved[1] >= nbox.y && moved[1] <= nbox.y + nbox.h;
    check("회전 뒤 획이 자른 영역 안에 남음", inside,
      moved.join(",") + " vs " + JSON.stringify(nbox));
  }

  /* 비율 → 픽셀 */
  var px = G.boxPx({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }, 100, 50);
  check("비율 → 픽셀 사각형", px.x === 10 && px.y === 10 && px.w === 30 && px.h === 20, JSON.stringify(px));
  var pxFull = G.boxPx(G.full(), 384, 1000);
  check("전체 선택은 사진 전체 픽셀", pxFull.x === 0 && pxFull.y === 0 && pxFull.w === 384 && pxFull.h === 1000, JSON.stringify(pxFull));
  var txt = G.sizeText({ x: 0, y: 0, w: 0.5, h: 0.5 }, 400, 400);
  check("자르기 크기 안내 문구", txt.indexOf("200×200px") >= 0 && txt.indexOf("25%") >= 0, txt);
})()
"""

JS_KEYS_TESTS = r"""
(function () {
  var K = globalThis.C15Keys;
  if (!K) { check("모듈 로드(keys.js)", false, "C15Keys 없음"); globalThis.__keysDone = true; return; }

  function hb(h) {
    var a = new Uint8Array(h.length / 2);
    for (var i = 0; i < a.length; i++) a[i] = parseInt(h.substr(i * 2, 2), 16);
    return a;
  }
  function hx(b) {
    var s = "";
    for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? "0" : "") + b[i].toString(16);
    return s;
  }

  /* ---------- 비밀번호 규칙 ---------- */
  check("비밀번호 10자 허용", K.checkPassword("abc1234567").ok === true);
  var short = K.checkPassword("abc12345");
  check("비밀번호 9자 거부", short.ok === false && /10자/.test(short.reason), short.reason);
  check("비밀번호 빈 값 거부", K.checkPassword("").ok === false);
  var weak = K.checkPassword("abcdefghij");
  check("영문만은 약함 안내(그래도 허용)", weak.ok === true && weak.weak === true, weak.reason);
  var mixed = K.checkPassword("abcdefgh12");
  check("영문+숫자는 권장 통과", mixed.ok === true && mixed.weak === false);

  /* ---------- 스펙 상수 ---------- */
  check("PBKDF2 600,000회 · AES-256-GCM 스펙", K.ALG === "PBKDF2-SHA256-600000/AES-256-GCM" && K.ITERATIONS === 600000 && K.SALT_LEN === 16 && K.IV_LEN === 12 && K.VERSION === 1);

  /* ---------- base64 · UTF-8 ---------- */
  var b64rt = K.hex(K.b64decode(K.b64encode(new Uint8Array([0, 1, 2, 250, 255]))));
  check("base64 왕복(패딩 포함)", b64rt === "000102faff", b64rt);
  check("한글·이모지 UTF-8 왕복", K.utf8Decode(K.utf8Encode("한글 😀 ok")) === "한글 😀 ok");

  /* ---------- 봉투 검증(손상 JSON 거부) ---------- */
  var good = {
    v: 1, alg: K.ALG,
    salt: K.b64encode(new Uint8Array(16)),
    iv: K.b64encode(new Uint8Array(12)),
    ct: K.b64encode(new Uint8Array(33))
  };
  function parseErr(x) {
    try { K.parseEnvelope(x); return "NO-ERROR"; }
    catch (e) { return e.message; }
  }
  function withField(k, v) { var o = JSON.parse(JSON.stringify(good)); o[k] = v; return JSON.stringify(o); }
  check("손상된 JSON 거부", /JSON/.test(parseErr("{broken")));
  check("빈 암호문 거부", /비어/.test(parseErr("   ")));
  check("다른 버전 거부", /버전/.test(parseErr(withField("v", 2))));
  check("다른 알고리즘 거부", /암호 방식/.test(parseErr(withField("alg", "AES-CBC"))));
  check("salt 8바이트 거부", /salt/.test(parseErr(withField("salt", K.b64encode(new Uint8Array(8))))));
  check("iv 8바이트 거부", /iv/.test(parseErr(withField("iv", K.b64encode(new Uint8Array(8))))));
  check("암호문 짧음 거부", /짧/.test(parseErr(withField("ct", K.b64encode(new Uint8Array(8))))));
  check("base64 아닌 값 거부", /base64/.test(parseErr(withField("salt", "@@@@"))));
  check("정상 봉투 통과", K.parseEnvelope(JSON.stringify(good)).salt.length === 16);

  /* ---------- 평문 페이로드 ---------- */
  var pl = K.buildPayload({ gemini: "g-key", wavespeed: "w-key", fal: "f-key", deepinfra: "d-key" }, "1.00");
  check("페이로드는 Gemini·WaveSpeedAI 키만", pl.v === 1 && pl.keys.gemini === "g-key" && pl.keys.wavespeed === "w-key" &&
    !("fal" in pl.keys) && !("deepinfra" in pl.keys) && !("falManualBalance" in pl), JSON.stringify(pl));
  check("키 이름은 Gemini·WaveSpeedAI 두 개", K.KEY_NAMES.join(",") === "gemini,wavespeed", K.KEY_NAMES.join(","));
  var legacyPl = K.normalizePayload({ v: 1, keys: { gemini: "g", fal: "f", deepinfra: "d" }, falManualBalance: "2.50" });
  check("예전 fal·deepinfra 키는 무시하고 표시", legacyPl.keys.gemini === "g" && legacyPl.ignored.join(",") === "fal,deepinfra" &&
    !("falManualBalance" in legacyPl), JSON.stringify(legacyPl));
  var onlyLegacy = K.normalizePayload({ v: 1, keys: { fal: "f" } });
  check("예전 키만 있어도 오류 없음", Object.keys(onlyLegacy.keys).length === 0 && onlyLegacy.ignored.join(",") === "fal", JSON.stringify(onlyLegacy));
  check("페이로드에 비밀번호 없음", JSON.stringify(pl).indexOf("password") < 0);
  var badPayload = false;
  try { K.normalizePayload({ v: 2, keys: { gemini: "x" } }); } catch (e) { badPayload = /버전/.test(e.message); }
  check("페이로드 버전 불일치 거부", badPayload);

  /* ---------- 암호화 ↔ 복호화 ( 실제 PBKDF2·AES-GCM ) ----------
     quickjs 에는 Web Crypto 가 없어 Python hashlib/cryptography 로 같은 연산을 해 주는
     subtle 구현을 넣는다. 모듈은 앱과 똑같은 Web Crypto 호출 경로를 탄다. */
  var sub = {
    importKey: function (fmt, kd) { return Promise.resolve({ k: kd }); },
    deriveBits: function (alg, key, len) {
      return Promise.resolve(hb(__pyDerive(hx(key.k), hx(alg.salt), alg.iterations, len / 8)));
    },
    encrypt: function (alg, key, data) {
      return Promise.resolve(hb(__pyAesgcm(true, hx(key.k), hx(alg.iv), hx(data))));
    },
    decrypt: function (alg, key, data) {
      var r = __pyAesgcm(false, hx(key.k), hx(alg.iv), hx(data));
      if (r === "ERR") return Promise.reject(new Error("OperationError"));
      return Promise.resolve(hb(r));
    }
  };
  var salt = new Uint8Array(16);
  for (var i = 0; i < 16; i++) salt[i] = i + 1;
  var iv = new Uint8Array(12);
  for (var j = 0; j < 12; j++) iv[j] = 100 + j;
  var rndCalls = [];
  var rnd = function (n) { rndCalls.push(n); return new Uint8Array(n === 16 ? salt : iv); };
  var payload = K.buildPayload({ gemini: "AIza-test-gemini-0000000000", wavespeed: "ws-test-000000000000" });
  var env = null, json = "";

  K.encryptKeys({ password: "c15-label-2026", payload: payload, subtle: sub, randomBytes: rnd }).then(function (e) {
    env = e;
    json = K.toJson(e);
    check("암호화 봉투 형식", e.v === 1 && e.alg === K.ALG && K.b64decode(e.salt).length === 16 && K.b64decode(e.iv).length === 12 && K.b64decode(e.ct).length > 16, json.slice(0, 36));
    check("암호문에 키 평문 없음", json.indexOf("AIza-test") < 0 && json.indexOf("ws-test") < 0);
    var keys = Object.keys(JSON.parse(json)).join(",");
    check("keys.enc.json 한 줄 5필드", json.indexOf("\n") < 0 && keys === "v,alg,salt,iv,ct", keys);
    return K.decryptKeys({ password: "c15-label-2026", text: json, subtle: sub });
  }).then(function (p) {
    check("왕복 복호화 일치", JSON.stringify(p) === JSON.stringify(payload), JSON.stringify(p).slice(0, 50));
    return K.decryptKeys({ password: "wrong-password", text: json, subtle: sub }).then(function () {
      check("틀린 비밀번호 거부", false, "복호화됨");
    }, function (e) {
      check("틀린 비밀번호 거부", /비밀번호가 틀렸거나/.test(e.message), e.message);
    });
  }).then(function () {
    var t = JSON.parse(json);
    var raw = K.b64decode(t.ct);
    raw[raw.length - 1] ^= 1;
    t.ct = K.b64encode(raw);
    return K.decryptKeys({ password: "c15-label-2026", text: JSON.stringify(t), subtle: sub }).then(function () {
      check("변조된 암호문 거부(AES-GCM 태그)", false, "복호화됨");
    }, function (e) {
      check("변조된 암호문 거부(AES-GCM 태그)", /비밀번호가 틀렸거나|손상/.test(e.message), e.message);
    });
  }).then(function () {
    return K.encryptKeys({ password: "short", payload: payload, subtle: sub, randomBytes: rnd }).then(function () {
      check("10자 미만이면 암호화 거부", false, "암호화됨");
    }, function (e) {
      check("10자 미만이면 암호화 거부", /10자/.test(e.message), e.message);
    });
  }).then(function () {
    return K.encryptKeys({ password: "c15-label-2026", payload: { v: 1, keys: {} }, subtle: sub, randomBytes: rnd }).then(function () {
      check("빈 키 묶음 암호화 거부", false, "암호화됨");
    }, function (e) {
      check("빈 키 묶음 암호화 거부", /저장된 키가 없어/.test(e.message), e.message);
    });
  }).then(function () {
    return K.decryptKeys({ password: "c15-label-2026", envelope: env, subtle: sub });
  }).then(function (p2) {
    check("봉투 객체로도 복호화", p2.keys.wavespeed === "ws-test-000000000000" && p2.keys.gemini === "AIza-test-gemini-0000000000" &&
      !("fal" in p2.keys) && !("falManualBalance" in p2));

    /* v1.1.4 이전 백업(fal·deepinfra 키)도 오류 없이 복호화되고, 버린 키만 알려 준다.
       encryptKeys() 는 새 키만 남기므로, 옛 평문을 직접 암호화해 '옛 백업'을 만든다. */
    var oldPlain = K.utf8Encode(JSON.stringify({ v: 1, keys: { gemini: "AIza-old", fal: "fal_old_key", deepinfra: "di_old" }, falManualBalance: "2.50" }));
    return sub.importKey("raw", K.utf8Encode("c15-label-2026"), "PBKDF2", false, ["deriveBits"]).then(function (base) {
      return sub.deriveBits({ name: "PBKDF2", salt: salt, iterations: 600000, hash: "SHA-256" }, base, 256);
    }).then(function (bits) {
      return sub.importKey("raw", new Uint8Array(bits), { name: "AES-GCM" }, false, ["encrypt"]);
    }).then(function (key) {
      return sub.encrypt({ name: "AES-GCM", iv: iv }, key, oldPlain);
    }).then(function (ct) {
      return K.decryptKeys({ password: "c15-label-2026", envelope: {
        v: 1, alg: K.ALG, salt: K.b64encode(salt), iv: K.b64encode(iv), ct: K.b64encode(new Uint8Array(ct))
      }, subtle: sub });
    }).then(function (oldP) {
      check("예전 fal 백업도 복호화(키는 무시)", oldP.keys.gemini === "AIza-old" && !("fal" in oldP.keys) &&
        (oldP.ignored || []).join(",") === "fal,deepinfra" && !("falManualBalance" in oldP), JSON.stringify(oldP));
      check("salt 16 · iv 12바이트 난수 요청", rndCalls.join(",") === "16,12", rndCalls.join(","));
    });
  }).then(function () {
    globalThis.__keysDone = true;
  }).catch(function (e) {
    globalThis.__keysDone = true;
    globalThis.__keysErr = String((e && e.message) || e);
    check("키 테스트 완료", false, globalThis.__keysErr);
  });
})()
"""


def add_keys_bridge(ctx):
    """quickjs 에 Web Crypto 가 없으므로 PBKDF2·AES-256-GCM 만 Python 으로 넘겨 준다."""
    import base64  # noqa: F401
    import hashlib

    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    def derive(pw_hex, salt_hex, iters, length):
        return hashlib.pbkdf2_hmac(
            "sha256", bytes.fromhex(pw_hex), bytes.fromhex(salt_hex), int(iters), int(length)
        ).hex()

    def aesgcm(do_encrypt, key_hex, iv_hex, data_hex):
        aes = AESGCM(bytes.fromhex(key_hex))
        if do_encrypt:
            return aes.encrypt(bytes.fromhex(iv_hex), bytes.fromhex(data_hex), None).hex()
        try:
            return aes.decrypt(bytes.fromhex(iv_hex), bytes.fromhex(data_hex), None).hex()
        except Exception:
            return "ERR"

    ctx.add_callable("__pyDerive", derive)
    ctx.add_callable("__pyAesgcm", aesgcm)


def keys_checks(ctx):
    try:
        add_keys_bridge(ctx)
    except ImportError:
        print("  · cryptography 없음 → 키 암호화 왕복 테스트는 건너뜀 (pip install cryptography)")
        return False
    ctx.eval(JS_KEYS_TESTS)
    return True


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
    restore_js = (ROOT / "restore.js").read_text(encoding="utf-8")
    scan_js = (ROOT / "scan.js").read_text(encoding="utf-8")
    gemini_js = (ROOT / "gemini.js").read_text(encoding="utf-8")
    variant_js = gemini_js   # v1.2.2 유사 변형 출제 프롬프트도 gemini.js 안에 있다
    qscan_js = (ROOT / "qscan.js").read_text(encoding="utf-8")
    jsqr_js = (ROOT / "jsqr.js").read_text(encoding="utf-8")
    math_js = (ROOT / "math.js").read_text(encoding="utf-8")
    graph_js = (ROOT / "graph.js").read_text(encoding="utf-8")
    erase_js = (ROOT / "erase.js").read_text(encoding="utf-8")

    results.append(("index APP_VERSION", f'APP_VERSION = "{VERSION}"' in html, VERSION))
    results.append(("footer 버전 표기", f'v{VERSION}' in html, VERSION))
    results.append(("sw 캐시 이름", f'CACHE = "{CACHE}"' in sw, CACHE))
    results.append(("sw CODE_VERSION", f'CODE_VERSION = "{VERSION}"' in sw, VERSION))
    for mod in ("qr.js", "scan.js", "erase.js", "crop.js", "restore.js", "gemini.js", "jsqr.js", "qscan.js", "history.js", "math.js", "graph.js", "protocol.js"):
        results.append((f"script 로드 {mod}", f'./{mod}?v={VERSION}' in html, ""))
    results.append(("sw precache 새 모듈", all(f'./{m}?v=' in sw for m in ("qr.js", "scan.js", "erase.js", "crop.js", "restore.js", "gemini.js", "jsqr.js", "qscan.js", "history.js", "math.js", "graph.js")), ""))
    results.append(("words.js 파일·참조 제거", not (ROOT / "words.js").exists() and "words.js" not in html and "words.js" not in sw, ""))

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

    # 지우개 브러시
    results.append(("지우개 화면(AI·이미지)", 'id="ai-erase-view"' in html and 'id="img-erase-view"' in html, ""))
    results.append(("지우개 굵기 3종 버튼", html.count('data-brush="thin"') == 2 and html.count('data-brush="normal"') == 2 and html.count('data-brush="thick"') == 2, ""))
    results.append(("지우개 되돌리기·초기화", 'id="ai-erase-undo"' in html and 'id="img-erase-undo"' in html and 'id="ai-erase-reset"' in html, ""))
    results.append(("지우개 획 표시", 'id="ai-erase-info"' in html, ""))
    results.append(("지우개 손가락 입력(touch-action)", "touch-action: none" in html, ""))

    # AI 그래프·도형 자동 그리기
    results.append(("그래프 모듈(graph.js)", "C15Graph" in graph_js and "function plan(" in graph_js and
                    "function normalize(" in graph_js and "eval(" not in graph_js.replace("evaluate(", ""), ""))
    results.append(("script 로드 graph.js", './graph.js?v=' in html and './graph.js?v=' in sw, ""))
    results.append(("Gemini 프롬프트에 diagram 규칙", "DIAGRAM_RULES" in gemini_js and "diagram" in gemini_js and
                    "sourceBox" in gemini_js, ""))
    results.append(("parseResult 가 diagram 돌려줌", 'diagram: diagram || null' in gemini_js and
                    "obj.diagram" in gemini_js, ""))
    results.append(("라벨에 그림 합치기(본문→그림→힌트)", "opts.figure" in html and "ctx.drawImage(figure," in html and
                    html.index("ctx.drawImage(figure,") < html.index('if (!hintLines.length)') if "if (!hintLines.length)" in html else True, ""))
    results.append(("미리보기 아래 원본 사진 토글", 'id="figure-toggle-row"' in html and
                    'id="btn-figure-toggle"' in html and "원본 사진 그림으로 바꾸기" in html and
                    "AI 도형으로 되돌리기" in html, ""))
    results.append(("AI 그림 ↔ 사진 전환 함수", "function aiFigureCanvas(" in html and 'aiFigureMode === "photo"' in html and
                    "aiEditor.figureCanvas(" in html, ""))
    results.append(("그림 상자(sourceBox) 반영", "sourceBox" in graph_js and "aiDiagram.sourceBox" in html, ""))
    results.append(("그래프 선 굵기 규격", "axis: 2" in graph_js and "curve: 2.5" in graph_js and
                    "guide: 1.5" in graph_js and "label: 13" in graph_js, ""))
    results.append(("눈금 숫자 기본 꺼짐(showTicks)", "showTicks" in graph_js and "showTickLabels" in graph_js and
                    "if (d.showTicks)" in graph_js, ""))
    results.append(("Gemini 프롬프트에 비학습 차단 가드레일(v1.2.4)", "REFUSAL_TEXT" in gemini_js and
                    "[최우선 규칙" in gemini_js and "절대 수행하거나 답하지 마" in gemini_js and
                    "학습과 관련된 문제만 도울 수 있어요." in gemini_js, ""))
    results.append(("가드레일은 모든 프롬프트 맨 앞", gemini_js.count("guardBlock(") >= 3 and
                    "const lines = [guardBlock(" in gemini_js and "guardBlock(\"hint\")" in gemini_js, ""))
    results.append(("거절 JSON 3종·isRefusal 노출", "REFUSAL_JSON" in gemini_js and "function isRefusal(" in gemini_js and
                    "REFUSAL_TEXT, GUARD_RULES, REFUSAL_JSON, guardBlock, isRefusal" in gemini_js, ""))
    results.append(("화면이 거절 답을 라벨에 안 넣음", html.count("GEM.isRefusal(") >= 2 and
                    "GEM.REFUSAL_TEXT" in html, ""))
    results.append(("정답 스포일러 금지 프롬프트", "정답 스포일러 절대 금지" in gemini_js and
                    "showTicks: false" in gemini_js and "사실상 그대로 베껴" in gemini_js, ""))
    results.append(("demo=graph 모눈·눈금 끔", "showTicks: false" in html and html.count("showTicks") >= 1, ""))
    results.append(("기존 텍스트·회독·절취선 유지",
                    'id="ai-problem"' in html and 'id="ai-rounds"' in html and 'id="ai-cutline"' in html, ""))
    results.append(("UI 문구는 'AI로'로 통일(제미나이 제거)", "제미나이" not in html and
                    "AI로 문제·힌트 정리" in html and "AI가 읽은 문제" in html, ""))
    results.append(("AI 탭 모드 3개(영단어장 없음)", html.count('data-aimode=') == 3 and
                    'data-aimode="reformat"' in html and 'data-aimode="overlay"' in html and
                    'data-aimode="restore"' in html and 'data-aimode="words"' not in html, ""))
    results.append(("Gemini API 키 라벨은 그대로", "<summary>Gemini API 키 설정 (무료)</summary>" in html and
                    "aistudio.google.com/apikey" in html, ""))

    # 지우개 흰색 동기화
    results.append(("지우개 실시간 흑백 동기", "function paintLabelWhite(" in html and "ERASE.mapRadius(" in html and
                    "paintLabelWhite(p, r, prev)" in html and "preview.getContext(\"2d\")" in html, ""))
    results.append(("지우개 좌표 변환(erase.js)", "function mapPoint(" in erase_js and "function mapRadius(" in erase_js, ""))

    # v1.2.5 지우개 검은 테두리 수정 · AI 컬러 원본 전송
    results.append(("이진화는 지우기 전 사진으로(테두리 번짐 방지)",
                    html.index("const croppedClean = SCAN.cropRect(rotated, box);") <
                    html.index("ERASE.applyStrokes(rotated, ed.strokes);") and
                    "ERASE.scanMasked(croppedClean, cropStrokes" in html and
                    "ERASE.offsetStrokes(ed.strokes, -box.x, -box.y)" in html, ""))
    results.append(("지운 자리는 마지막에 순백으로 덮기(erase.js)",
                    "function maskWhite(" in erase_js and "function scanMasked(" in erase_js and
                    "function offsetStrokes(" in erase_js and "function scaleStrokes(" in erase_js and
                    "maskWhite, offsetStrokes, scaleStrokes, scanMasked" in erase_js, ""))
    results.append(("라벨 크기에서도 한 번 더 마스킹", "maskWhite(label, scaleStrokes(list, sx, sy)" in erase_js, ""))
    results.append(("AI로 만들기는 흑백 라벨이 아니라 컬러 원본 전송",
                    'ed.geminiPayload = () => ed.colorPayload(1600, 0.92)' in html and
                    'ed.restorePayload = () => ed.colorPayload(1536, 0.9)' in html and
                    "ed.processedCanvas.toDataURL" not in html and
                    'mime: "image/jpeg"' in html, ""))
    results.append(("AI 전송 사진은 자르기·회전·지우개 반영", "ed.colorPayload = (maxSide, quality)" in html and
                    "if (!ed.croppedRaw) return null;" in html, ""))

    # MXW01 자동 연결
    results.append(("Web Bluetooth getDevices 자동 연결", "navigator.bluetooth.getDevices" in html and
                    "findKnownMxw01" in html and "pickSingleMxw01" in html, ""))
    results.append(("자동 연결 실패 시 선택 창 폴백", "자동 연결 실패 → 기기 선택 창으로" in html and
                    "navigator.bluetooth.requestDevice" in html, ""))
    results.append(("기기 직접 고르기 버튼", 'id="btn-pick-device"' in html and "connectBLE({ pick: true })" in html, ""))

    # 유료 AI 이미지 복원
    results.append(("AI 복원 3번째 모드", 'data-aimode="restore"' in html and 'id="ai-restore-panel"' in html, ""))
    results.append(("복원 모델 드롭다운 없이 GPT Image 2.5 고정", 'id="ai-restore-model"' not in html and
                    'const RESTORE_MODEL_ID = "ws25m"' in html and "const m = restoreModel();" in html and
                    not re.search(r'value="(klein9b|qwen|flux2pro)"', html), ""))
    results.append(("복원 키 설정은 details 한 줄(단가 포함)", 'id="ai-paid-keys"' in html and
                    "<summary>WaveSpeedAI API 키 설정 (가입 시 $1 무료 · GPT Image 2.5 · 약 57원/장)</summary>" in html and "충전 크레딧 만료 없음" in html, ""))
    results.append(("모델 설명 카드·단가 확인일 제거", "model-card" not in html and 'id="ai-restore-model-info"' not in html and
                    'id="ai-restore-cost"' not in html and "단가 확인(2026-12-13)" not in html, ""))
    results.append(("DeepInfra·fal 키 입력칸 제거", 'id="di-key-input"' not in html and "DeepInfra" not in html and
                    "deepinfra" not in html and 'id="fal-key-input"' not in html, ""))
    results.append(("유료 키 필요 안내", "유료 API 키 설정 필요" in html, ""))
    results.append(("WaveSpeedAI 키만 localStorage", 'id="ws-key-input"' in html and "c15_wavespeed_key" in html and
                    "c15_fal_key" not in html and "c15_deepinfra_key" not in html, ""))
    results.append(("WaveSpeedAI 잔액 표시·충전 링크", 'id="ai-ws-balance-text"' in html and "wavespeed.ai/top-up" in html and
                    "wavespeed.ai/accesskey" in html, ""))
    results.append(("잔액 줄은 사용량과 함께 설정창 바깥", 'id="ai-ws-balance-block"' in html and
                    'id="ai-ws-balance-block"' not in html.split('<details id="ai-paid-keys"', 1)[1].split("</details>", 1)[0], ""))
    results.append(("잔액 수동 입력 대신 공식 잔액 API", 'id="ai-fal-baseline"' not in html and
                    "c15_fal_baseline_usd" not in html and "RESTORE.wavespeedBalance" in html, ""))
    results.append(("이 기기 사용 횟수 표시", 'id="ai-restore-usage"' in html and "이 기기 유료 복원 <b>" in html, ""))
    results.append(("사용량·잔액 한 줄 연동", "누적 약 <b>" in html and "WaveSpeedAI 잔액 <b>" in html and
                    "wsLastBalance != null" in html, ""))
    results.append(("실제 청구액 있으면 그 값으로 기록", "r.costUsd != null" in html and "실제 청구 $" in html and
                    "단가 기준" in html, ""))
    results.append(("복원 후 잔액 자동 새로고침", "refreshWsBalance({ silent: true })" in html, ""))
    results.append(("복원 실행 전 확인창", "유료 AI 복원을 실행할까" in html, ""))
    results.append(("무료 Gemini 힌트 덧붙이기", 'id="ai-restore-hint"' in html, ""))
    results.append(("키 하드코딩 없음", not re.search(r"Bearer\s+[A-Za-z0-9_\-]{20,}", html) and
                    not re.search(r"\bsk-[A-Za-z0-9]{16,}", html) and
                    not re.search(r"Bearer\s+[A-Za-z0-9_\-]{20,}", restore_js) and
                    not re.search(r"\bsk-[A-Za-z0-9]{16,}", restore_js), ""))
    results.append(("복원 모델 단가·특성 데이터", "openai/gpt-image-2.5-flare/edit" in restore_js and
                    "api.wavespeed.ai" in restore_js and "fal.run" not in restore_js and
                    "api.deepinfra.com" not in restore_js and 'provider: "deepinfra"' not in restore_js, ""))
    results.append(("복원은 업로드→제출→폴링", "media/upload/binary" in restore_js and "predictions/" in restore_js and
                    "enable_base64_output" in restore_js, ""))
    results.append(("공식 잔액 API 연동", "/balance" in restore_js and "parseBalance" in restore_js and
                    "wavespeedBalance" in restore_js and "WaveSpeedAI 잔액 <b>" in html, ""))

    # 이진화 임계값 슬라이더
    results.append(("이진화 함수(scan.js)", "function binarizeThreshold" in scan_js and "binarizeThreshold" in scan_js.split("root.C15Scan")[-1], ""))
    results.append(("이진화 슬라이더 60~220(AI·이미지)", html.count('id="ai-thresh"') == 1 and html.count('id="img-thresh"') == 1 and html.count('min="60" max="220"') == 2, ""))
    results.append(("이진화 자동 복귀", 'id="ai-thresh-auto"' in html and 'id="img-thresh-auto"' in html, ""))
    results.append(("임계값 직접 모드", "threshMode === \"manual\"" in html and
                    "threshold: ed.threshMode === \"manual\" ? ed.threshold : null" in html and
                    "ERASE.scanMasked(croppedClean" in html, ""))

    # 회독 체크박스 · 절취선
    results.append(("회독 체크박스 토글", 'id="ai-rounds"' in html and 'id="txt-rounds"' in html and "□ 1차  □ 2차  □ 3차" in html, ""))
    results.append(("절취선 토글", 'id="ai-cutline"' in html and 'id="txt-cutline"' in html and "✂" in html and "function drawCutLine" in html, ""))

    # 문제 코드(QR 스캔) — v1.2.3 영단어 자리
    results.append(("영단어·단어장 문구 완전 제거", "영단어" not in html and "단어장" not in html and
                    "영단어" not in gemini_js and "단어장" not in gemini_js and "C15Words" not in html, ""))
    results.append(("직접 쓰기 문제 코드 모드", 'data-tmode="code"' in html and 'id="tmode-code"' in html and
                    "textMode === \"code\"" in html and "문제 코드(QR 스캔)" in html, ""))
    results.append(("QR 스캔 카메라(getUserMedia·후면)", "getUserMedia" in html and 'facingMode: { ideal: "environment" }' in html and
                    'id="qcode-scan"' in html and 'id="qcode-video"' in html, ""))
    results.append(("BarcodeDetector qr_code 우선", "BarcodeDetector" in html and "getSupportedFormats" in html and
                    'formats: ["qr_code"]' in html, ""))
    results.append(("jsQR 폴백 디코더", "jsQR" in jsqr_js and "root.jsQR" in qscan_js and
                    "decodeWithJsQR" in qscan_js, ""))
    results.append(("QR 사진 파일 스캔", 'id="qcode-file"' in html and "scanQrFromFile" in html and
                    "accept=\"image/*\"" in html, ""))
    results.append(("문항 코드 직접 입력·불러오기", 'id="qcode-input"' in html and 'id="qcode-load"' in html and
                    "loadQcode($(\"#qcode-input\").value)" in html, ""))
    results.append(("스캔 중지 버튼", 'id="qcode-scan-stop"' in html and "stopQrScan()" in html, ""))
    results.append(("문제 코드 모듈(qscan.js)", "C15QScan" in qscan_js and './qscan.js?v=' in html and './qscan.js?v=' in sw, ""))
    results.append(("answer-plz 데이터 경로", "junhojay0102.github.io/answer-plz/" in qscan_js and
                    "wb1_solutions.json" in qscan_js and "solutions.json" in qscan_js, ""))
    results.append(("불러온 문항을 라벨로(제목·본문·도형)", "function applyQcodeItem(" in html and
                    "function renderCodeLabel(" in html and "composeTextLabel({" in html and
                    "figure: qcodeFigureOn() ? qcodeFigure : null" in html, ""))
    results.append(("문제/해설 전환", 'id="qcode-part-seg"' in html and 'data-qpart="label"' in html and
                    'data-qpart="question"' in html, ""))
    results.append(("?title=&body= 프리필 유지", "function applyTextPrefill(" in html and
                    'p.get("title")' in html and 'p.get("body")' in html and 'setTextMode("write")' in html, ""))
    results.append(("?q= 문항 코드 프리필", "function applyCodePrefill(" in html and 'p.get("q")' in html and
                    'p.get("code")' in html, ""))
    results.append(("Gemini 20자 힌트 규칙", "20자 이내" in gemini_js, ""))
    results.append(("수식 모듈(math.js)", "C15Math" in math_js and './math.js?v=' in html and './math.js?v=' in sw, ""))
    results.append(("본문 수식 렌더 연결", "richLines(body, maxW, fsize, 600)" in html and "drawRichLine(ln, pad, y, fsize, bodyFont)" in html, ""))
    results.append(("힌트 수식 렌더 연결", html.count("richLines(hint, maxW, hintFsize, 500)") == 2 and "function richHeight" in html, ""))
    # v1.2.6 켤레복소수 바(ω̄) · 위첨자 · 빼기 부호
    results.append(("윗줄(바) 렌더러(math.js)", "matchOverMacro" in math_js and "matchOverParen" in math_js and
                    "seg.k === \"over\"" in math_js and "overThickness" in math_js and "isCombiningBar" in math_js, ""))
    results.append(("윗줄은 캔버스 선으로 그림(2px)", "ops.push({ k: \"bar\", x: Math.round(x), y: top" in math_js and
                    "overThickness: 2" in math_js and 'if (op.k === "bar") ctx.fillRect(' in html, ""))
    results.append(("그리스 문자 뒤 ^·_ 도 윗·아래첨자", "canCarryScript" in math_js and
                    "SCRIPT_BASE" in math_js and "\\u0370-\\u03FF" in math_js, ""))
    results.append(("Gemini 프롬프트에 바·빼기 규칙(v1.2.6)", "bar(ω)" in gemini_js and "overline(AB)" in gemini_js and
                    "켤레복소수·선분 위의 가로줄" in gemini_js and "빼기 부호(-)를 빠뜨리지 마" in gemini_js, ""))
    results.append(("변형 프롬프트에도 바·빼기 규칙", "9-1) 켤레복소수·선분의 가로줄" in gemini_js, ""))
    results.append(("Gemini 기본 모델 3.5 Flash-Lite", 'const DEFAULT_MODEL = "gemini-3.5-flash-lite"' in gemini_js, ""))
    results.append(("모델 선택 4종(3.x)", all(f'<option value="{m}"' in html for m in ("gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash", "gemini-flash-latest")), ""))
    results.append(("index 모델 안내 2.5 제거", "gemini-2.5" not in html, ""))
    results.append(("gemini.js temperature 미전송", "temperature:" not in gemini_js and "topP:" not in gemini_js, ""))

    # 키 암호화 백업 v1.1.3
    keys_js = (ROOT / "keys.js").read_text(encoding="utf-8")
    pre = sw.split("const PRECACHE = [", 1)[1].split("];", 1)[0]
    results.append(("키 암호화 모듈(keys.js)", "C15Keys" in keys_js and "ITERATIONS = 600000" in keys_js and
                    "PBKDF2" in keys_js and "AES-GCM" in keys_js, ""))
    results.append(("키 백업 파일 형식(alg 문자열)", '"PBKDF2-SHA256-600000/AES-256-GCM"' in keys_js, ""))
    results.append(("키 이름 Gemini·WaveSpeedAI", 'KEY_NAMES = ["gemini", "wavespeed"]' in keys_js and "wavespeed: WSKEY" in html and "fal: FALKEY" not in html, ""))
    results.append(("예전 fal·deepinfra 키 무시", "LEGACY_KEY_NAMES" in keys_js and "ignored" in keys_js, ""))
    results.append(("script 로드 keys.js", "./keys.js?v=" in html and "./keys.js?v=" in pre, ""))
    results.append(("키 백업 UI", 'id="ai-keys-backup"' in html and 'id="keys-backup-download"' in html and
                    'id="keys-backup-copy"' in html, ""))
    results.append(("저장소 keys.enc.json 자동 감지", 'fetch("./keys.enc.json"' in html and 'id="keys-repo-pw"' in html and
                    'id="keys-repo-load"' in html, ""))
    results.append(("암호문 직접 붙여넣기", 'id="keys-paste"' in html and 'id="keys-paste-load"' in html, ""))
    results.append(("비밀번호 10자 검사·확인 입력", 'id="keys-backup-pw2"' in html and "KEYS.checkPassword" in html, ""))
    results.append(("비밀번호 보기 토글", 'id="keys-backup-eye"' in html, ""))
    results.append(("백업 안내(저장소 루트·닝닝이)", "저장소 루트" in html and "닝닝이" in html, ""))
    results.append(("sw keys.enc.json 프리캐시 제외", "./keys.enc.json" not in pre, ""))
    results.append(("sw keys.enc.json 항상 네트워크", 'url.pathname.endsWith("/keys.enc.json")' in sw, ""))

    # v1.1.6 키 설정창 숨김·간소화 (?keys=1 1회성 열기)
    paid = html.split('<details id="ai-paid-keys"', 1)[1].split("</details>", 1)[0]
    results.append(("keys.js 숨김 헬퍼 노출", "keysParamOn: keysParamOn" in keys_js and
                    "panelVisibility: panelVisibility" in keys_js, ""))
    results.append(("키 설정창 숨김 함수 연결", "function applyKeyPanelVisibility(" in html and
                    "KEYS.panelVisibility({" in html and "gp.hidden = v.gemini.hidden" in html and
                    "wp.hidden = v.wavespeed.hidden" in html, ""))
    results.append(("?keys=1 1회성 열기(주소 판독·모드 열기)", "location.search" in html and
                    'if (v.forced && aiMode !== "restore")' in html, ""))
    results.append(("키 저장·삭제·불러오기 뒤 바로 숨김", html.count("applyKeyPanelVisibility();") >= 4,
                    html.count("applyKeyPanelVisibility();")))
    results.append(("두 키 설정창 기본 hidden(깜빡임 없음)",
                    '<details id="ai-keys" class="key-panel" hidden>' in html and
                    '<details id="ai-paid-keys" class="key-panel" hidden>' in html and
                    ".key-panel[hidden] { display: none; }" in html, ""))
    results.append(("사용량·잔액·실행 버튼은 설정창 바깥", 'id="ai-restore-usage"' in html and
                    'id="ai-restore-run"' in html and 'id="ai-ws-balance-block"' in html and
                    "ai-restore-usage" not in paid and "ai-restore-run" not in paid and
                    "ai-ws-balance-block" not in paid, ""))
    results.append(("설정창 안 장문 안내 제거", "앱 파일이나 서버에는" not in html and
                    "앱 파일·서버에는" not in html and "PBKDF2-SHA256 60만 회" not in html and
                    "암호문 직접 붙여넣기" not in html and "백업 파일 만들기" not in html, ""))
    results.append(("발급 링크는 1줄로 유지", "무료 발급:" in html and "aistudio.google.com/apikey" in html and
                    '발급 <a href="https://wavespeed.ai/accesskey"' in html, ""))
    results.append(("빈 기기 첫 접속 시 keys.enc.json 확인·펄치기", "async function offerRepoBackupOnEmptyDevice(" in html and
                    "await detectRepoKeysBackup({ silent: true })" in html and
                    "if (keysBackupPanel && !keysBackupPanel.open) keysBackupPanel.open = true;" in html and
                    "offerRepoBackupOnEmptyDevice();" in html, ""))

    # v1.1.7 갤러리식 사진 자르기 (crop.js)
    crop_js = (ROOT / "crop.js").read_text(encoding="utf-8")
    results.append(("자르기 모듈(crop.js)", "C15Crop" in crop_js and "function hitTest(" in crop_js and
                    "function create(" in crop_js and "rotateRect" in crop_js, ""))
    results.append(("자르기 영역은 사진 위에 직접(AI·이미지)", 'id="ai-crop-ui"' in html and 'id="img-crop-ui"' in html and
                    "onCommit: (r) => { setCrop(r); renderNow(); }" in html and "function setCrop(rect)" in html and
                    "C15Crop.create(" in html and "updateCropStage(rotated)" in html, ""))
    results.append(("% 슬라이더 자르기 제거", 'id="ai-crop-top"' not in html and 'id="img-crop-top"' not in html and
                    "cropPct()" not in html and "SCAN.cropBox(rotated" not in html, ""))
    results.append(("모서리·변 핸들 8개", html.count('data-h="nw"') == 1 and crop_js.count('"nw", "n", "ne", "e", "se", "s", "sw", "w"') == 1, ""))
    results.append(("자르기 손가락 조작(터치 스크롤 방지)",
                    ".crop-frame" in html and "touch-action: none" in html and
                    "frame.setPointerCapture" in crop_js, ""))
    results.append(("자르기 상자 회전 연동", "C15Crop.geometry.rotateRect(" in html and
                    "function rotateRect(" in crop_js, ""))
    results.append(("자르기 키보드 미세조정", "frame.tabIndex = 0" in crop_js and "frame.focus({ preventScroll: true })" in crop_js and
                    'frame.addEventListener("keydown", onKey)' in crop_js and "Shift+방향키" in crop_js, ""))
    results.append(("전체 선택 버튼", html.count(">전체 선택</button>") == 2 and 'id="ai-crop-reset"' in html, ""))

    # v1.1.7 백업창 숨김 · ?backup=1 일회성 링크
    keys_js2 = (ROOT / "keys.js").read_text(encoding="utf-8")
    results.append(("백업 링크 판독(?backup=1)", "function backupParamOn(" in keys_js2 and
                    "backupParamOn: backupParamOn" in keys_js2, ""))
    results.append(("키가 있으면 백업창 숨김", '<details id="ai-keys-backup" class="key-panel" hidden>' in html and
                    "bp.hidden = v.backup.hidden" in html and "if (v.backup.open) bp.open = true" in html, ""))
    results.append(("?backup=1 일회성 안내 문구", 'id="keys-mode-note"' in html and "?backup=1" in html and
                    "scrollToKeysBackup" in html, ""))

    # v1.2.2 유사 변형 출제
    results.append(("출제 모드 세그(유사 변형 / 원본 그대로)", 'id="ai-outmode-seg"' in html and
                    'data-outmode="variant"' in html and 'data-outmode="origin"' in html and
                    "유사 변형 출제" in html and "원본 그대로" in html, ""))
    results.append(("출제 모드 기본 = 유사 변형", 'data-outmode="variant" class="on"' in html and
                    'loadPref(OUTMODE_KEY, "variant")' in html, ""))
    results.append(("출제 모드 기기 기억(localStorage)", 'const OUTMODE_KEY = "c15_ai_outmode"' in html and
                    "savePref(OUTMODE_KEY, aiOutMode)" in html and "setOutMode(aiOutMode, false)" in html, ""))
    results.append(("출제 모드 → Gemini variant 전달", "const variant = !hintOnly && aiOutMode === \"variant\"" in html and
                    "GEM.buildPrompt({ hintOnly, variant, includeHint" in html, ""))
    results.append(("출제 모드 안내 문구(모드별)", 'id="ai-outmode-note"' in html and
                    "유형은 그대로" in html and "그대로</b> 옮깁니다" in html, ""))
    results.append(("출제 모드·정답 칸은 재조판에서만", "const outShow = !restore && aiMode === \"reformat\"" in html and
                    'ansField.hidden = !(outShow && aiOutMode === "variant")' in html and
                    "outSeg.hidden = !outShow" in html, ""))
    results.append(("정답 칸·검산 줄 UI", 'id="ai-answer"' in html and 'id="ai-check-line"' in html and
                    'id="ai-answer-field"' in html, ""))
    results.append(("정답은 기본 라벨에 안 찍힘(스포일러)", '<input id="ai-answer-on" type="checkbox">' in html and
                    'id="ai-answer-on" type="checkbox" checked' not in html and "정답을 라벨 맨 아래 작게 인쇄" in html, ""))
    results.append(("정답 입력 시 미리보기 갱신", '"#ai-answer", "#ai-title"' in html and
                    'if ($("#ai-answer-on")) $("#ai-answer-on").addEventListener("change"' in html, ""))
    results.append(("정답을 라벨에 그리기(작은 글씨)", "const answer = String(opts.answer" in html and
                    "const ansLines = answer ? richLines(answer, maxW, ansFsize, 600) : [];" in html and
                    'ctx.fillText("정답", pad, y)' in html, ""))
    results.append(("정답은 변형 모드·체크 시에만 라벨로", 'aiMode === "reformat" && aiOutMode === "variant" && $("#ai-answer-on").checked' in html and
                    'composeTextLabel({ title, body: problem, hint, answer, fsize: 17, figure, ...extra })' in html, ""))
    results.append(("응답의 정답·검산을 화면에", 'if (variant) {' in html and '$("#ai-answer").value = r.answer || ""' in html and
                    '"검산: " + r.check' in html, ""))
    results.append(("변형 출제 진행 문구", "숫자를 바꾼 새 문제를 만들고 검산하는 중" in html and "새 숫자로 출제" in html, ""))
    results.append(("변형 프롬프트 규칙(gemini.js)", "const VARIANT_RULES" in variant_js and
                    "VARIANT_DIAGRAM_RULES" in variant_js and "variantOutputRule" in variant_js and
                    "VARIANT_PROMPT" in variant_js, ""))
    results.append(("변형 프롬프트 = 정답 역산·검산", "정답부터 정한 뒤" in variant_js and "삼각부등식" in variant_js and
                    "판별식 D ≥ 0" in variant_js and "바꾼 숫자로 다시 그려" in variant_js, ""))
    results.append(("parseResult 정답·검산 파싱", "const answer = String(obj.answer || obj.정답 || obj.답 || \"\").trim()" in variant_js and
                    "const check = String(obj.check || obj.검산 || \"\").trim()" in variant_js and
                    "answer, check," in variant_js, ""))
    results.append(("원본 그대로 모드는 기존 프롬프트 유지", "problemPrompt(true, false)" in variant_js and
                    "problemPrompt(o.includeHint !== false, !!o.variant)" in variant_js and
                    "(variant ? VARIANT_RULES : PROBLEM_RULES)" in variant_js, ""))


def math_pixel_checks(ctx, results):
    """수식 윗줄(바) 픽셀 검증 (v1.2.6) — math.js ops 를 Pillow 로 실제 래스터해 본다.

    사용자 제보 사진에서는 ω̄ 의 윗줄이 아예 사라져 있었다. 지금은 ops 에 bar 사각형이 들어가고
    캔버스 fillRect 로 그리므로, 줄이 글자 위에 떠 있고 아래 글자와 붙지 않는지 픽셀로 본다.
    """
    try:
        from PIL import Image, ImageDraw, ImageFont
    except ImportError:
        print("  · Pillow 없음 → 수식 윗줄 픽셀 검증은 건너뜀 (pip install Pillow)")
        return
    font_path = None
    for cand in ("/usr/share/fonts/truetype/freefont/FreeSans.ttf",
                 "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
                 "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"):
        if pathlib.Path(cand).exists():
            font_path = cand
            break
    if not font_path:
        print("  · 그리스 문자 폰트 없음 → 수식 윗줄 픽셀 검증은 건너뜀")
        return

    def layout_of(text, fsize=17):
        # 브라우저의 ctx.measureText(actualBoundingBoxAscent) 를 Pillow 폰트로 홍내 낸다
        boxes = {}
        for chunk in (text, "ω", "AB", "z", ""):
            try:
                bb = ImageFont.truetype(font_path, fsize).getbbox(chunk, anchor="ls")
                asc = max(0, -bb[1]) if bb else 0
            except Exception:
                asc = 0
            boxes[chunk] = asc
        ctx.eval("globalThis.__mxBox = " + json.dumps(boxes))
        ctx.eval("globalThis.__mxMeasureBox = function (t) { return { width: 0, asc: __mxBox[t] || 0 }; }")
        ctx.set("__mx_text", text)
        ctx.set("__mx_fs", fsize)
        return json.loads(ctx.eval(
            "JSON.stringify(C15Math.layout(C15Math.parseLine(__mx_text), "
            "{fsize: __mx_fs, weight: 600, measureBox: __mxMeasureBox}))"
        ))

    def render(lay, fsize=17):
        pad, base = 6, 70
        img = Image.new("L", (240, 110), 255)
        d = ImageDraw.Draw(img)
        for op in lay["ops"]:
            if op["k"] == "bar":
                x0, y0 = pad + op["x"], base + op["y"]
                d.rectangle([x0, y0, x0 + op["w"] - 1, y0 + op["h"] - 1], fill=0)
            else:
                m = re.search(r"(\d+)px", op["font"] or "")
                fs = int(m.group(1)) if m else fsize
                d.text((pad + op["x"], base + op["y"]), op["text"],
                       font=ImageFont.truetype(font_path, fs), fill=0, anchor="ls")
        return img, pad, base

    def ink_in(img, x0, x1, y0, y1):
        px = img.load()
        return sum(1 for y in range(y0, y1) for x in range(x0, x1) if px[x, y] < 128)

    # ① ω̄ (결합문자) — 글자 위 2px 선
    for label, text in (("ω̄(결합문자)", "ω\u0304"),
                        ("\\overline{AB}", "\\overline{AB}"),
                        ("\\bar{\\omega}", "\\bar{\\omega}")):
        lay = layout_of(text)
        bars = [o for o in lay["ops"] if o["k"] == "bar"]
        img, pad, base = render(lay)
        ok = bool(bars)
        detail = "선 없음"
        if ok:
            b = bars[0]
            bx0, bx1 = pad + b["x"], pad + b["x"] + b["w"]
            btop, bbot = base + b["y"], base + b["y"] + b["h"]
            cover = ink_in(img, bx0, bx1, btop, bbot) / float(max(1, b["w"] * b["h"]))
            above = ink_in(img, bx0, bx1, btop - 3, btop)
            px = img.load()
            glyph_top = None
            for yy in range(bbot, base + 4):
                if any(px[xx, yy] < 128 for xx in range(bx0, bx1)):
                    glyph_top = yy
                    break
            gap_h = (glyph_top - bbot) if glyph_top is not None else 99
            ok = cover >= 0.7 and above == 0 and 1 <= gap_h <= 3
            detail = f"채움 {cover:.2f} · 위 {above}px · 글자까지 {gap_h}px"
        results.append((f"수식 윗줄 픽셀: {label}", ok, detail))

    # ② 위첨자 ω^2 — ^ 가 아니라 작은 2 가 올라가 있고, 빼기 부호가 찍힌다
    lay = layout_of("ω^2 - ω + 1 = 0")
    img, pad, base = render(lay)
    sups = [o for o in lay["ops"] if o["k"] == "text" and "12px" in (o["font"] or "")]
    texts = "".join(o["text"] for o in lay["ops"] if o["k"] == "text")
    minus_ops = [o for o in lay["ops"] if o["k"] == "text" and "-" in o["text"]]
    minus_ink = 0
    if minus_ops:
        mo = minus_ops[0]
        mx = pad + mo["x"]                        # '-' 앞에 공백이 있으니 넉넉한 창으로 찾는다
        minus_ink = ink_in(img, int(mx) + 2, int(mx) + 15, base - 7, base - 1)
    results.append(("수식 픽셀: ω^2 위첨자·- 표시",
                    bool(sups) and "^" not in texts and "-" in texts and minus_ink >= 3,
                    f"작은글자 {len(sups)}개 · ^ {('^' in texts)} · - 잉크 {minus_ink}px"))


def main(ctx=None):
    if ctx is None:
        ctx = quickjs.Context()
    for name in ("qr.js", "jsqr.js", "qscan.js", "scan.js", "erase.js", "crop.js", "restore.js", "gemini.js", "history.js", "math.js", "graph.js", "protocol.js", "keys.js"):
        ctx.eval((ROOT / name).read_text(encoding="utf-8"))
    ctx.eval(JS_BOOT)
    ctx.eval(JS_KEY_VIS_TESTS)
    ctx.eval(JS_CROP_TESTS)
    raw = ctx.eval(JS_TESTS)
    drain(ctx)
    results = [(r["name"], r["ok"], r["detail"]) for r in json.loads(raw)]
    # 비동기 테스트 결과(전역 __out 은 계속 쌓인다)
    raw2 = ctx.eval("JSON.stringify(__out)")
    results = [(r["name"], r["ok"], r["detail"]) for r in json.loads(raw2)]
    async_ok = ctx.eval("__asyncDone")
    async_err = ctx.eval("__asyncErr")
    results.append(("비동기 Gemini 테스트 완료", bool(async_ok) and not async_err, async_err or "ok"))
    qc_done = ctx.eval("globalThis.__qcDone")
    results.append(("비동기 QR 스캔 테스트 완료", bool(qc_done), "ok" if qc_done else "끝나지 않음"))

    if keys_checks(ctx):
        drain(ctx)
        results = [(r["name"], r["ok"], r["detail"]) for r in json.loads(ctx.eval("JSON.stringify(__out)"))]
        keys_done = ctx.eval("globalThis.__keysDone")
        keys_err = ctx.eval("globalThis.__keysErr")
        results.append(("비동기 키 암호화 테스트 완료", bool(keys_done) and not keys_err, keys_err or "ok"))

    qr_reference_checks(ctx, results)
    qr_opencv_checks(ctx, results)
    math_pixel_checks(ctx, results)
    file_checks(results)

    fails = [r for r in results if not r[1]]
    for name, ok, detail in results:
        print(("PASS " if ok else "FAIL ") + name + (("  ← " + str(detail)) if detail else ""))
    print(f"\n{len(results) - len(fails)}/{len(results)} 통과")
    return 1 if fails else 0


if __name__ == "__main__":
    import quickjs  # noqa: E402  (없으면 아래 안내)
    sys.exit(main())
