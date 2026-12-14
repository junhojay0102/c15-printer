#!/usr/bin/env python3
"""MXW01 래스터 순서(바이트·비트 LSB-first) 단위 테스트

protocol.js 의 mxw01Raster()/buildMxw01Job() 가 만든 래스터가
- 48바이트 한 줄을 왼쪽(byte 0) → 오른쪽(byte 47) 순서로,
- 바이트 안에서도 bit0 = 왼쪽 픽셀(LSB-first) 로
원본 행(line[i])을 **그대로**(순서·비트 반전 없음) 담는지 검증한다.
QuickJS 로 protocol.js 를 그대로 불러 돌린다.

    python3 tools/test_mxw01_raster.py

asset PNG 가 있으면 실제 라벨(labels.json 의 자산) 한 장도 통째로 검증한다.
"""

import json
import pathlib
import sys

import quickjs

ROOT = pathlib.Path(__file__).resolve().parent.parent
BYTES_PER_ROW = 48
JS_BOOT = r"""
var __out = [];
globalThis.check = function (name, cond, detail) { __out.push({ name: name, ok: !!cond, detail: detail == null ? "" : String(detail) }); };
var check = globalThis.check;

// index.html buildRows() 와 동일한 규칙: byte index bx, bit b -> x = bx*8+b, bit b = 1<<b
var rowsFromPixels = function (rowsPx) {
  return rowsPx.map((px) => {
    const row = new Uint8Array(48);
    for (const x of px) row[Math.floor(x / 8)] |= (1 << (x % 8));
    return row;
  });
};

// MXW01 하드웨어 실제 규칙: byte i = x=8i..8i+7, bit b(LSB-first) = 왼쪽부터.
var pixelsFromRaster = function (rasterRow) {
  const out = [];
  for (let i = 0; i < 48; i++) {
    for (let b = 0; b < 8; b++) if (rasterRow[i] & (1 << b)) out.push(i * 8 + b);
  }
  return out.sort((a, b) => a - b);
};

"""


def load_proto(ctx):
    src = (ROOT / "protocol.js").read_text(encoding="utf-8")
    ctx.eval(src)
    # 프로토콜 코어가 전역에 붙었는지
    assert "object" in ctx.eval("typeof globalThis.C15Proto"), "C15Proto 미노출"


def run_cases(ctx, lines_px, label):
    """lines_px: [[x,...], ...] (행별 검은 픽셀 x 좌표)"""
    ctx.set("__lines", json.dumps(lines_px))
    js = JS_BOOT + r"""
(function () {
  const P = globalThis.C15Proto;
  __out.length = 0;

  // 0) 버전
  check("PROTO_VERSION = 1.0.2", P.PROTO_VERSION === "1.0.2", P.PROTO_VERSION);

  // 1) 왼쪽 끝 한 픽셀 x=0 → raster[0] = 0x01 (byte 0, bit0)
  const left = new Uint8Array(48); left[0] = 0x01;
  let r = P.mxw01Raster([left], 48);
  check("x=0 한 점 → raster[0]=0x01", r[0] === 0x01 && r.reduce((a, b) => a + b, 0) === 1, P.hex(r));

  // 2) 오른쪽 끝 한 픽셀 x=383 → raster[47] = 0x80 (byte 47, bit7)
  const right = new Uint8Array(48); right[47] = 0x80;
  r = P.mxw01Raster([right], 48);
  check("x=383 한 점 → raster[47]=0x80", r[47] === 0x80 && r.reduce((a, b) => a + b, 0) === 0x80, P.hex(r));

  // 3) 가운데 바이트 그룹: line[1]=0x02 (x=9) → raster[1]=0x02 (자리 그대로)
  const mid = new Uint8Array(48); mid[1] = 0x02;
  r = P.mxw01Raster([mid], 48);
  check("x=9 → raster[1]=0x02", r[1] === 0x02, P.hex(r));

  // 4) byte index 와 bit 값이 그대로 (순서 반전·비트 반전 모두 없음)
  const pat = new Uint8Array(48); pat[0] = 0xa5; pat[47] = 0x5a;
  r = P.mxw01Raster([pat], 48);
  check("바이트 값·자리 보존(raster[0]=0xA5, raster[47]=0x5A)",
    r[0] === 0xa5 && r[47] === 0x5a, P.hex(r));

  // 5) 헬퍼 출력 == 입력 행 그대로 (byte-for-byte identity)
  const rowsPx0 = JSON.parse(__lines);
  const rows0 = rowsFromPixels(rowsPx0);
  const flat0 = P.mxw01Raster(rows0, 48);
  let identical = flat0.length === rows0.length * 48;
  for (let i = 0; identical && i < flat0.length; i++) {
    if (flat0[i] !== rows0[Math.floor(i / 48)][i % 48]) identical = false;
  }
  check("래스터 = 입력 행 바이트 그대로 (무변환)", identical, flat0.length + "B");

  // 6) buildMxw01Job 전체 경로 + 여러 행: 하드웨어 규칙으로 되읽으면 원본 픽셀
  const job = P.buildMxw01Job({ lines: rows0, feedRows: 0, minRows: 0 });
  const flat = [];
  for (const c of job.rasterChunks) for (let i = 0; i < c.length; i++) flat.push(c[i]);
  check("래스터 길이 = 행수×48", flat.length === rows0.length * 48 && job.totalRows === rows0.length,
    flat.length + "B / " + job.totalRows + "행");

  let exact = 0, oldGroupFlip = 0, oldBitMirror = 0;
  for (let row = 0; row < rows0.length; row++) {
    const rr = flat.slice(row * 48, row * 48 + 48);
    const got = pixelsFromRaster(rr);
    const want = rowsPx0[row].slice().sort((a, b) => a - b);
    if (JSON.stringify(got) === JSON.stringify(want)) exact++;

    // 참고 1) v2026.12.12.3~.4 방식(바이트 순서만 반전) = 8px 그룹 순서 반전
    //        → 글자 모양은 그대로, 문장만 오른쪽→왼쪽 (사진에서 확인된 증상)
    const rev = new Uint8Array(48);
    for (let i = 0; i < 48; i++) rev[47 - i] = rows0[row][i];
    const revPx = pixelsFromRaster(rev);
    const groupFlip = want.map((x) => (47 - Math.floor(x / 8)) * 8 + (x % 8)).sort((a, b) => a - b);
    if (JSON.stringify(revPx) === JSON.stringify(groupFlip)) oldGroupFlip++;

    // 참고 2) v2026.12.12.2 방식(비트만 반전) = 바이트 안에서만 좌우 반전
    const bitPx = pixelsFromRaster(P.lsbLinesToMsbRaster([rows0[row]], 48));
    const byteMirror = want.map((x) => (Math.floor(x / 8) * 8) + (7 - (x % 8))).sort((a, b) => a - b);
    if (JSON.stringify(bitPx) === JSON.stringify(byteMirror)) oldBitMirror++;
  }
  check("모든 행이 원본 픽셀과 일치", exact === rows0.length, exact + "/" + rows0.length + "행");
  check("참고: 예전(.3/.4) 방식은 8px 그룹 순서만 반전", oldGroupFlip === rows0.length,
    oldGroupFlip + "/" + rows0.length + "행");
  check("참고: 그 전(.2) 방식은 바이트 안에서만 반전", oldBitMirror === rows0.length,
    oldBitMirror + "/" + rows0.length + "행");

  // 7) 문장 순서: 왼쪽에 그린 글자 뭉치가 오른쪽으로 밀리지 않았는지
  const blk = (x0, x1) => { const row = new Uint8Array(48); for (let x = x0; x <= x1; x++) row[Math.floor(x / 8)] |= (1 << (x % 8)); return row; };
  const ab = P.mxw01Raster([blk(0, 31), blk(64, 95)], 48);
  const firstPx = pixelsFromRaster(ab.slice(0, 48));
  const secondPx = pixelsFromRaster(ab.slice(48, 96));
  check("왼쪽 뭉치(x0~31)가 왼쪽에 남음", firstPx[0] === 0 && firstPx[firstPx.length - 1] === 31,
    firstPx[0] + ".." + firstPx[firstPx.length - 1]);
  check("오른쪽 뭉치(x64~95)가 오른쪽에 남음", secondPx[0] === 64 && secondPx[secondPx.length - 1] === 95,
    secondPx[0] + ".." + secondPx[secondPx.length - 1]);

  // 8) 행 개수 부족분 패딩(minRows)·급지(feedRows)는 빈 행이어야 한다
  const job2 = P.buildMxw01Job({ lines: [left], feedRows: 3, minRows: 10 });
  check("패딩 포함 행 수 10", job2.totalRows === 10, job2.totalRows);
  const flat2 = [];
  for (const c of job2.rasterChunks) for (let i = 0; i < c.length; i++) flat2.push(c[i]);
  let blankOk = true;
  for (let i = 48; i < job2.totalRows * 48; i++) if (flat2[i] !== 0) blankOk = false;
  check("빈 패딩 행은 전부 0", blankOk);

  // 8-1) 기본 전송 묶음은 120B (긴 용지에서 프린터 버퍼가 넘치지 않게) — 569행 = 27312B
  const many = [];
  for (let i = 0; i < 569; i++) many.push(new Uint8Array(48));
  const job3 = P.buildMxw01Job({ lines: many, feedRows: 0, minRows: 0 });
  const sizes = job3.rasterChunks.map((c) => c.length);
  const maxChunk = Math.max.apply(null, sizes);
  const sumChunk = sizes.reduce((a, b) => a + b, 0);
  check("기본 묶음 = 120B", maxChunk === 120, sizes.length + "묶음 · 최대 " + maxChunk + "B");
  check("569행(27312B) → 228묶음, 합 = 27312B", job3.rasterChunks.length === 228 && sumChunk === 27312,
    job3.rasterChunks.length + "묶음 · 합 " + sumChunk + "B · 마지막 " + sizes[sizes.length - 1] + "B");

  // 8-2) 프린터 응답 파싱 — MXW01 은 끝바이트가 0x00 (실측 로그 그대로)
  const fA = new Uint8Array([0x22, 0x21, 0xaa, 0x00, 0x03, 0x00, 0xfc, 0xf5, 0x7c, 0x00]);
  const pA = P.parseFrames(fA);
  check("0xAA 응답(끝 0x00) 프레임 인식", pA.frames.length === 1 && pA.frames[0].family === "mxw01" &&
    pA.frames[0].cmd === 0xaa && pA.frames[0].payload.length === 3 && pA.rest.length === 0,
    pA.frames.length + "프레임 · rest " + pA.rest.length + "B");
  const fB = new Uint8Array([0x22, 0x21, 0xad, 0x00, 0x01, 0x00, 0x00, 0x00]);
  const pB = P.parseFrames(fB);
  check("0xAD 응답(끝 0x00) 프레임 인식", pB.frames.length === 1 && pB.frames[0].cmd === 0xad && pB.rest.length === 0,
    pB.frames.length + "프레임 · rest " + pB.rest.length + "B");
  const both = new Uint8Array(fA.length + fB.length);
  both.set(fA, 0); both.set(fB, fA.length);
  const pBoth = P.parseFrames(both);
  check("끝 0x00 프레임 두 개 연속 인식", pBoth.frames.length === 2 && pBoth.rest.length === 0,
    pBoth.frames.length + "프레임 · rest " + pBoth.rest.length + "B");

  // 8-3) Cat 표준 프레임(끝 0xFF)은 그대로, 잘려 온 프레임은 다음 알림을 기다린다
  const catState = P.Cat.state();
  const pCat = P.parseFrames(catState);
  check("Cat 응답(끝 0xFF) 그대로 인식", pCat.frames.length === 1 && pCat.frames[0].family === "cat" && pCat.frames[0].cmd === 0xa3,
    pCat.frames.length + "프레임");
  const cut = catState.slice(0, catState.length - 1); // 끝 FF 만 빠진 상태
  const pCut = P.parseFrames(cut);
  check("잘린 Cat 프레임은 버리지 않고 보류", pCut.frames.length === 0 && pCut.rest.length === cut.length,
    pCut.frames.length + "프레임 · 보류 " + pCut.rest.length + "B");

  // 9) Cat 쪽은 그대로(행 바이트 무변환) — 건드리지 않았는지 확인
  const catJob = P.buildCatJob({ lines: [left], feedMode: "cmd" });
  const rowStep = catJob.steps.find((s) => /0xA2 행 1/.test(s.name));
  let catSame = !!rowStep;
  if (rowStep) for (let i = 0; i < 48; i++) if (rowStep.bytes[6 + i] !== left[i]) catSame = false;
  check("Cat A2 행은 예전 그대로(행 바이트 무변환)", catSame, rowStep && P.hex(rowStep.bytes.slice(6, 10)));

  const luckJob = P.buildLuckJob({ lines: [left], feedDots: 0 });
  const luckFirst = luckJob.rasterChunks[0];
  const luckRaster = P.lsbLinesToMsbRaster([left], 48);
  let luckSame = luckFirst.length === 8 + 48;
  if (luckSame) for (let i = 0; i < 48; i++) if (luckFirst[8 + i] !== luckRaster[i]) luckSame = false;
  check("Luck 래스터도 예전 그대로(비트 반전 유지)", luckSame, P.hex(luckFirst.slice(8, 12)));

  return JSON.stringify(__out);
})()
"""
    return json.loads(ctx.eval(js))


def load_keys(ctx):
    """keys.js 는 DOM 없이 순수 함수만 있어 여기서도 그대로 검사할 수 있다."""
    ctx.eval((ROOT / "keys.js").read_text(encoding="utf-8"))
    assert "object" in ctx.eval("typeof globalThis.C15Keys"), "C15Keys 미노출"


def key_panel_cases(ctx):
    """v1.1.6: 키가 저장되어 있으면 설정창 숨김 · ?keys=1 이면 1회성 표시."""
    js = JS_BOOT + r"""
(function () {
  const K = globalThis.C15Keys;
  __out.length = 0;
  const vis = (g, w, q) => K.panelVisibility({ gemini: g, wavespeed: w, query: q });

  check("키 없음 + 쿼리 없음 → 두 설정창 표시",
    (() => { const v = vis("", "", ""); return v.gemini.hidden === false && v.wavespeed.hidden === false &&
      v.gemini.open === false && v.wavespeed.open === false; })());

  const both = vis("AIza-x", "ws-y", "");
  check("키 저장됨 + 쿼리 없음 → 두 설정창 숨김", both.gemini.hidden === true && both.wavespeed.hidden === true &&
    both.gemini.open === false && both.wavespeed.open === false, JSON.stringify(both));

  const forced = vis("AIza-x", "ws-y", "?keys=1");
  check("?keys=1 → 키가 있어도 표시하고 펄침", forced.forced === true && forced.gemini.hidden === false &&
    forced.wavespeed.hidden === false && forced.gemini.open === true && forced.wavespeed.open === true,
    JSON.stringify(forced));

  const amp = vis("AIza-x", "", "?tab=ai&keys=1");
  check("&keys=1 도 1회성 표시", amp.forced === true && amp.gemini.hidden === false && amp.gemini.open === true,
    JSON.stringify(amp));

  const off = vis("AIza-x", "ws-y", "?keys=0");
  check("?keys=0 → 숨김 그대로", off.forced === false && off.gemini.hidden === true && off.wavespeed.hidden === true,
    JSON.stringify(off));

  const gem = vis("AIza-x", "", "");
  check("Gemini 키만 있으면 Gemini 창만 숨김", gem.gemini.hidden === true && gem.wavespeed.hidden === false,
    JSON.stringify(gem));

  return JSON.stringify(__out);
})()
"""
    return json.loads(ctx.eval(js))


def key_visibility_file_checks():
    """index.html 이 위 두 판단을 실제로 쓰고 있는지(설정창 숨김·1회성 URL)."""
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    keys_js = (ROOT / "keys.js").read_text(encoding="utf-8")
    paid = html.split('<details id="ai-paid-keys"', 1)[1].split("</details>", 1)[0]
    return [
        ("keys.js 에 keysParamOn·panelVisibility", "function keysParamOn(" in keys_js and
         "function panelVisibility(" in keys_js and "keysParamOn: keysParamOn" in keys_js),
        ("index.html 이 panelVisibility 로 숨김", "KEYS.panelVisibility({" in html and
         "function applyKeyPanelVisibility(" in html and "gp.hidden = v.gemini.hidden" in html and
         "wp.hidden = v.wavespeed.hidden" in html),
        ("주소 ?keys=1 1회성 열기", "location.search" in html and 'if (v.forced && aiMode !== "restore")' in html),
        ("사용량·잔액·실행 바튼은 설정창 바깥", 'id="ai-restore-usage"' in html and 'id="ai-restore-run"' in html and
         "ai-restore-usage" not in paid and "ai-restore-run" not in paid and "ai-ws-balance-block" not in paid),
        ("빈 기기에서 keys.enc.json 확인", "offerRepoBackupOnEmptyDevice" in html and
         'fetch("./keys.enc.json"' in html),
    ]


def main():
    ctx = quickjs.Context()
    load_proto(ctx)
    load_keys(ctx)

    # 합성 패턴: 왼쪽 치우친 ㄱ자 + 대각선 (좌우 비대칭)
    synth = []
    for y in range(12):
        px = []
        for x in range(0, 384):
            if (y == 0 and x < 120) or (x == 0 and y < 12) or (x == y * 20 + 5):
                px.append(x)
        synth.append(px)

    results = []
    results += [(f"[합성] {r['name']}", r["ok"], r["detail"]) for r in run_cases(ctx, synth, "synth")]
    results += [(f"[키 설정창] {r['name']}", r["ok"], r["detail"]) for r in key_panel_cases(ctx)]
    results += [(f"[키 설정창] {name}", ok, "") for name, ok in key_visibility_file_checks()]

    # 실제 라벨 자산 (있으면)
    asset_dir = ROOT / "assets"
    imgs = sorted(asset_dir.glob("*.png")) if asset_dir.is_dir() else []
    if imgs:
        try:
            from PIL import Image
        except ImportError:
            Image = None
        if Image is not None:
            warnings = []
            for p in imgs[:2]:
                im = Image.open(p).convert("L")
                w, h = im.size
                if w != 384:
                    warnings.append(f"{p.name}: 폭 {w}px → 384 로 잘라서 검사")
                w = min(w, 384)
                im = im.crop((0, 0, w, h))
                data = list(im.tobytes())
                rowsPx = []
                for y in range(h):
                    base = y * w
                    rowsPx.append([x for x in range(w) if data[base + x] < 128])
                rs = run_cases(ctx, rowsPx, p.name)
                results += [(f"[{p.name}] {r['name']}", r["ok"], r["detail"]) for r in rs]
            for wmsg in warnings:
                print("  ! " + wmsg)

    fails = [r for r in results if not r[1]]
    for name, ok, detail in results:
        print(("PASS " if ok else "FAIL ") + name + (("  ← " + detail) if (detail and not ok) else ""))
    print(f"\n{len(results) - len(fails)}/{len(results)} 통과")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
