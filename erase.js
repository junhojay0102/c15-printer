/*! C15 라벨 프린터 · 흰색 지우개 브러시 (순수 함수)
 *  DOM 없이 { width, height, data } (RGBA) 만 다룬다. index.html 과 테스트가 같이 쓴다.
 *
 *  C15Erase.SIZES                      [{ id, label, frac }]  얇게 / 보통 / 굵게
 *  C15Erase.radiusFor(id, w, h)        사진 크기에 맞춘 브러시 반지름(px)
 *  C15Erase.newStroke(radius)          { id, r, pts: [] }
 *  C15Erase.addPoint(stroke, x, y)     점 추가(같은 점은 버림)
 *  C15Erase.applyStroke(img, stroke)   획을 흰색으로 칠한다(이미지 자체를 바꿈)
 *  C15Erase.applyStrokes(img, strokes) 여러 획
 *  C15Erase.transformStrokes(strokes, deg, w, h)  회전(시계방향 90° 단위) 시 좌표 변환
 *  C15Erase.mapPoint(x, y, rect, to)   회전본 좌표 → 라벨 미리보기 좌표(지우개 실시간 동기용)
 *  C15Erase.offsetStrokes(strokes, dx, dy)  획 좌표 옮기기(회전본 → 자른 사진)
 *  C15Erase.scaleStrokes(strokes, sx, sy)   획 좌표·반지름 줄이기(자른 사진 → 라벨)
 *  C15Erase.maskWhite(img, strokes, opts)   지운 자리만 순백으로 덮기(마지막 단계)
 *  C15Erase.scanMasked(clean, strokes, opts) 지우기 전 사진으로 이진화 + 마지막 마스킹
 *  C15Erase.undo(strokes) / reset()    마지막 획 빼기 / 전체 비우기
 */
(function (root) {
  "use strict";

  /* 브러시 굵기는 사진 짧은 변 대비 비율로 정한다(사진이 커도 화면에서 같은 느낌) */
  const SIZES = [
    { id: "thin", label: "얇게", frac: 0.008 },
    { id: "normal", label: "보통", frac: 0.018 },
    { id: "thick", label: "굵게", frac: 0.035 }
  ];

  let seq = 0;

  function sizeInfo(id) {
    for (let i = 0; i < SIZES.length; i++) if (SIZES[i].id === id) return SIZES[i];
    return SIZES[1];
  }

  /** 짧은 변 기준 반지름(px). 너무 얇거나 두껍지 않게 2~140px 로 자른다. */
  function radiusFor(id, width, height) {
    const f = sizeInfo(id).frac;
    const side = Math.min(Number(width) || 0, Number(height) || 0);
    if (!side) return 2;
    return Math.max(2, Math.min(140, Math.round(side * f)));
  }

  function newStroke(radius) {
    seq += 1;
    return { id: seq, r: Math.max(1, Math.round(Number(radius) || 1)), pts: [] };
  }

  function addPoint(stroke, x, y) {
    if (!stroke) return stroke;
    const px = Math.round(Number(x) || 0);
    const py = Math.round(Number(y) || 0);
    const pts = stroke.pts;
    const last = pts[pts.length - 1];
    if (last && last[0] === px && last[1] === py) return stroke;
    pts.push([px, py]);
    return stroke;
  }

  /** 원 하나를 value(기본 255)로. 이미지 경계를 넘는 픽셀은 건드리지 않는다(행 넘김 방지). */
  function paintDisk(w, h, d, cx, cy, r, value) {
    const rad = Math.max(1, r);
    const v = value == null ? 255 : value;
    const x0 = Math.max(0, Math.floor(cx - rad));
    const x1 = Math.min(w - 1, Math.ceil(cx + rad));
    const y0 = Math.max(0, Math.floor(cy - rad));
    const y1 = Math.min(h - 1, Math.ceil(cy + rad));
    const r2 = rad * rad;
    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy > r2) continue;
        const p = (y * w + x) * 4;
        d[p] = v;
        d[p + 1] = v;
        d[p + 2] = v;
        d[p + 3] = 255;
      }
    }
  }

  function stampCircle(img, cx, cy, r) {
    paintDisk(img.width, img.height, img.data, cx, cy, r, 255);
  }

  /** 획 경로를 따라 반지름 r 인 원을 촘촘히 찍는다(원 사이가 벌어지지 않게). */
  function walkStroke(stroke, r, stamp) {
    const pts = (stroke && stroke.pts) || [];
    if (!pts.length) return;
    const rad = Math.max(1, r || 1);
    if (pts.length === 1) {
      stamp(pts[0][0], pts[0][1], rad);
      return;
    }
    const step = Math.max(1, rad / 2);
    for (let i = 1; i < pts.length; i++) {
      const ax = pts[i - 1][0], ay = pts[i - 1][1];
      const bx = pts[i][0], by = pts[i][1];
      const dx = bx - ax, dy = by - ay;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const n = Math.max(1, Math.ceil(dist / step));
      for (let k = 0; k <= n; k++) {
        stamp(ax + dx * k / n, ay + dy * k / n, rad);
      }
    }
  }

  function applyStroke(img, stroke) {
    if (!img || !stroke || !stroke.pts || !stroke.pts.length) return img;
    const w = img.width, h = img.height, d = img.data;
    walkStroke(stroke, stroke.r || 1, (x, y, r) => paintDisk(w, h, d, x, y, r, 255));
    return img;
  }

  function applyStrokes(img, strokes) {
    if (!img) return img;
    const list = strokes || [];
    for (let i = 0; i < list.length; i++) applyStroke(img, list[i]);
    return img;
  }

  /**
   * 지운 자리만 순백으로 덮는다 — 이진화·대비·디더링이 모두 끝난 '마지막'에 부른다(v1.2.5).
   *  흰색을 먼저 칠한 뒤 이진화하면 흰 영역이 국소 평균을 밝혀 주변 종이가 검은 테두리로
   *  번지므로, 이진화는 지우기 전 사진으로 하고 지운 자리는 여기서 다시 한 번 지운다.
   *  expand: 덮는 반지름에 더할 여유(px). 경계에 회색·검은 픽셀이 1px도 남지 않게.
   */
  function maskWhite(img, strokes, opts) {
    if (!img || !img.data) return img;
    const o = opts || {};
    const expand = Math.max(0, Number(o.expand) || 0);
    const value = o.value == null ? 255 : Math.max(0, Math.min(255, Math.round(Number(o.value))));
    const w = img.width, h = img.height, d = img.data;
    const list = strokes || [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s || !s.pts || !s.pts.length) continue;
      walkStroke(s, (s.r || 1) + expand, (x, y, r) => paintDisk(w, h, d, x, y, r, value));
    }
    return img;
  }

  /** 획을 (dx, dy) 만큼 옮긴 사본 (회전본 좌표 → 자른 사진 좌표) */
  function offsetStrokes(strokes, dx, dy) {
    const ox = Number(dx) || 0, oy = Number(dy) || 0;
    return (strokes || []).map((s) => ({
      id: s.id,
      r: s.r,
      pts: s.pts.map((p) => [p[0] + ox, p[1] + oy])
    }));
  }

  /** 획 좌표·반지름을 배율만큼 줄인 사본 (자른 사진 좌표 → 라벨 좌표). 반지름은 두 배율 평균. */
  function scaleStrokes(strokes, sx, sy) {
    const kx = Number(sx) > 0 ? Number(sx) : 1;
    const ky = Number(sy) > 0 ? Number(sy) : 1;
    const kr = (kx + ky) / 2;
    return (strokes || []).map((s) => ({
      id: s.id,
      r: Math.max(0.5, (s.r || 0) * kr),
      pts: s.pts.map((p) => [p[0] * kx, p[1] * ky])
    }));
  }

  /**
   * 지우개를 반영한 스캔 한 번(v1.2.5).
   *   clean : 자르기만 한(지우개를 칠하기 전) 사진
   *   strokes: 그 사진 좌표계의 획
   *   opts  : { mode, strength, threshold, labelWidth, expand, labelExpand }
   *            threshold 가 있으면 '직접 이진화', 없으면 보정 프리셋(mode·strength)
   *   → { processed, label }  (label 은 labelWidth 폭으로 줄인 라벨용 흑백)
   */
  function scanMasked(clean, strokes, opts) {
    const SC = root.C15Scan;
    if (!SC || !clean) return { processed: null, label: null };
    const o = opts || {};
    const list = strokes || [];
    const processed = o.threshold != null
      ? SC.binarizeThreshold(clean, o.threshold)
      : SC.processScan(clean, { mode: o.mode, strength: o.strength });
    maskWhite(processed, list, { expand: o.expand == null ? 2 : o.expand });
    let label = null;
    if (o.labelWidth) {
      label = SC.toWidth(processed, o.labelWidth);
      const sx = label.width / Math.max(1, clean.width);
      const sy = label.height / Math.max(1, clean.height);
      // 줄이면서 경계가 다시 회색으로 번지므로 라벨 크기에서 한 번 더 덮는다
      maskWhite(label, scaleStrokes(list, sx, sy), { expand: o.labelExpand == null ? 2 : o.labelExpand });
    }
    return { processed, label };
  }

  function cloneStrokes(strokes) {
    return (strokes || []).map((s) => ({
      id: s.id,
      r: s.r,
      pts: s.pts.map((p) => [p[0], p[1]])
    }));
  }

  /** 시계방향 90° 회전: W×H 의 (x,y) → H×W 의 (H-1-y, x) */
  function rotateOnce(strokes, w, h) {
    return strokes.map((s) => ({
      id: s.id,
      r: s.r,
      pts: s.pts.map((p) => [h - 1 - p[1], p[0]])
    }));
  }

  /** deg(시계방향, 90의 배수) 만큼 획 좌표를 돌린다. w,h 는 돌리기 전 사진 크기. */
  function transformStrokes(strokes, deg, w, h) {
    let list = cloneStrokes(strokes);
    let cw = Number(w) || 0, ch = Number(h) || 0;
    const times = ((Math.round((Number(deg) || 0) / 90) % 4) + 4) % 4;
    for (let i = 0; i < times; i++) {
      list = rotateOnce(list, cw, ch);
      const t = cw;
      cw = ch;
      ch = t;
    }
    return list;
  }

  /**
   * 회전본 좌표 (x, y) → 라벨 미리보기 좌표.
   *   rect: 회전본에서 잘라 낸 사각형 { x, y, w, h }
   *   to:   라벨 캔버스 크기 { width, height }
   * 지우개는 회전본에 흰색을 칠하고, 라벨은 그 사진을 384px 로 줄인 것이라
   * 같은 자리를 칠하려면 자르기·축소 배율만큼 옮겨야 한다.
   */
  function mapPoint(x, y, rect, to) {
    const r = rect || {};
    const dst = to || {};
    const bw = Math.max(1, Number(r.w) || 1);
    const bh = Math.max(1, Number(r.h) || 1);
    const sw = Math.max(1, Number(dst.width) || 1);
    const sh = Math.max(1, Number(dst.height) || 1);
    return {
      x: (Number(x) - (Number(r.x) || 0)) * (sw / bw),
      y: (Number(y) - (Number(r.y) || 0)) * (sh / bh)
    };
  }

  /** 브러시 반지름을 같은 방식으로 줄인다(가로·세로 배율 평균). */
  function mapRadius(r, rect, to) {
    const rr = rect || {};
    const dst = to || {};
    const bw = Math.max(1, Number(rr.w) || 1);
    const bh = Math.max(1, Number(rr.h) || 1);
    const sw = Math.max(1, Number(dst.width) || 1);
    const sh = Math.max(1, Number(dst.height) || 1);
    return Math.max(1, Number(r) * ((sw / bw) + (sh / bh)) / 2);
  }

  function undo(strokes) {
    const list = (strokes || []).slice();
    list.pop();
    return list;
  }

  function reset() {
    return [];
  }

  function countPoints(strokes) {
    let n = 0;
    const list = strokes || [];
    for (let i = 0; i < list.length; i++) n += list[i].pts.length;
    return n;
  }

  function strokeBounds(stroke) {
    const pts = (stroke && stroke.pts) || [];
    if (!pts.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      if (pts[i][0] < x0) x0 = pts[i][0];
      if (pts[i][0] > x1) x1 = pts[i][0];
      if (pts[i][1] < y0) y0 = pts[i][1];
      if (pts[i][1] > y1) y1 = pts[i][1];
    }
    const r = stroke.r || 0;
    return { x0: x0 - r, y0: y0 - r, x1: x1 + r, y1: y1 + r };
  }

  root.C15Erase = {
    SIZES, sizeInfo, radiusFor,
    newStroke, addPoint,
    stampCircle, walkStroke, applyStroke, applyStrokes,
    maskWhite, offsetStrokes, scaleStrokes, scanMasked,
    cloneStrokes, transformStrokes, mapPoint, mapRadius,
    undo, reset, countPoints, strokeBounds
  };
})(typeof window !== "undefined" ? window : globalThis);
