#!/usr/bin/env python3
"""MXW01 래스터 방향(좌우 반전) 단위 테스트

protocol.js 의 buildMxw01Job()/mxw01Raster() 가 만든 래스터를 실제 MXW01
하드웨어 스캔 방향(x=383 → x=0)으로 되짚어 픽셀을 복원하고, 원본 행과
같은지 비교한다. QuickJS 로 protocol.js 를 그대로 불러 돌린다.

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

// MXW01 하드웨어: 래스터 48바이트를 x=383 에서 x=0 방향으로 스캔한다고 가정하고
// (raster[i] 가 47-i 번째 바이트 그룹, 비트는 LSB=왼쪽) 픽셀 집합을 복원한다.
var pixelsFromRaster = function (rasterRow) {
  const out = [];
  for (let i = 0; i < 48; i++) {
    const base = (47 - i) * 8;
    for (let b = 0; b < 8; b++) if (rasterRow[i] & (1 << b)) out.push(base + b);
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
  check("PROTO_VERSION = 2026-12-12.2", P.PROTO_VERSION === "2026-12-12.2", P.PROTO_VERSION);

  // 1) 헬퍼 직접 검증: 왼쪽 끝 한 픽셀 x=0 -> raster[47] = 0x01
  const left = new Uint8Array(48); left[0] = 0x01;
  let r = P.mxw01Raster([left], 48);
  check("x=0 한 점 → raster[47]=0x01", r[47] === 0x01 && r.reduce((a, b) => a + b, 0) === 1, P.hex(r));

  // 2) 오른쪽 끝 한 픽셀 x=383 -> raster[0] = 0x80
  const right = new Uint8Array(48); right[47] = 0x80;
  r = P.mxw01Raster([right], 48);
  check("x=383 한 점 → raster[0]=0x80", r[0] === 0x80 && r.reduce((a, b) => a + b, 0) === 0x80, P.hex(r));

  // 3) 가운데 바이트 그룹: line[1]=0x02 (x=9) -> raster[46]=0x02
  const mid = new Uint8Array(48); mid[1] = 0x02;
  r = P.mxw01Raster([mid], 48);
  check("x=9 → raster[46]=0x02", r[46] === 0x02, P.hex(r));

  // 4) 비트 반전을 하지 않아야 한다(바이트 값을 그대로 옮김)
  const pat = new Uint8Array(48); pat[0] = 0xa5; pat[47] = 0x5a;
  r = P.mxw01Raster([pat], 48);
  check("바이트 값 보존(raster[47]=0xA5, raster[0]=0x5A)", r[47] === 0xa5 && r[0] === 0x5a, P.hex(r));

  // 5) buildMxw01Job 전체 경로 + 여러 행
  const rowsPx = JSON.parse(__lines);
  const rows = rowsFromPixels(rowsPx);
  const job = P.buildMxw01Job({ lines: rows, feedRows: 0, minRows: 0 });
  const flat = [];
  for (const c of job.rasterChunks) for (let i = 0; i < c.length; i++) flat.push(c[i]);
  check("래스터 길이 = 행수×48", flat.length === rows.length * 48 && job.totalRows === rows.length, flat.length + "B / " + job.totalRows + "행");
  let mirrored = 0, exact = 0;
  for (let row = 0; row < rows.length; row++) {
    const rr = flat.slice(row * 48, row * 48 + 48);
    const got = pixelsFromRaster(rr);
    const want = rowsPx[row].slice().sort((a, b) => a - b);
    if (JSON.stringify(got) === JSON.stringify(want)) exact++;
    // 예전 방식(비트 반전, 바이트 순서 유지)이라면 어떻게 보이는지 = 거울상
    const old = P.lsbLinesToMsbRaster([rows[row]], 48);
    const oldPx = pixelsFromRaster(old);
    const mirror = want.map((x) => 383 - x).sort((a, b) => a - b);
    if (JSON.stringify(oldPx) === JSON.stringify(mirror)) mirrored++;
  }
  check("모든 행이 원본 픽셀과 일치", exact === rows.length, exact + "/" + rows.length + "행");
  check("참고: 예전 방식은 정확히 좌우 거울상", mirrored === rows.length, mirrored + "/" + rows.length + "행");

  // 6) 행 개수 부족분 패딩(minRows)·급지(feedRows)는 빈 행이어야 한다
  const job2 = P.buildMxw01Job({ lines: [left], feedRows: 3, minRows: 10 });
  check("패딩 포함 행 수 10", job2.totalRows === 10, job2.totalRows);
  const flat2 = [];
  for (const c of job2.rasterChunks) for (let i = 0; i < c.length; i++) flat2.push(c[i]);
  let blankOk = true;
  for (let i = 48; i < job2.totalRows * 48; i++) if (flat2[i] !== 0) blankOk = false;
  check("빈 패딩 행은 전부 0", blankOk);

  // 7) Cat 쪽은 그대로(비트 반전 유지) — 건드리지 않았는지 확인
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


def main():
    ctx = quickjs.Context()
    load_proto(ctx)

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
