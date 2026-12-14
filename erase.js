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

  /** 원 하나를 흰색으로. 이미지 경계를 넘는 픽셀은 건드리지 않는다(행 넘김 방지). */
  function stampCircle(img, cx, cy, r) {
    const w = img.width, h = img.height, d = img.data;
    const rad = Math.max(1, r);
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
        d[p] = 255;
        d[p + 1] = 255;
        d[p + 2] = 255;
        d[p + 3] = 255;
      }
    }
  }

  function applyStroke(img, stroke) {
    if (!img || !stroke || !stroke.pts || !stroke.pts.length) return img;
    const r = Math.max(1, stroke.r || 1);
    const pts = stroke.pts;
    if (pts.length === 1) {
      stampCircle(img, pts[0][0], pts[0][1], r);
      return img;
    }
    const step = Math.max(1, r / 2); // 원 사이가 벌어지지 않게 촘촘히
    for (let i = 1; i < pts.length; i++) {
      const ax = pts[i - 1][0], ay = pts[i - 1][1];
      const bx = pts[i][0], by = pts[i][1];
      const dist = Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay));
      const n = Math.max(1, Math.ceil(dist / step));
      for (let k = 0; k <= n; k++) {
        stampCircle(img, ax + (bx - ax) * k / n, ay + (by - ay) * k / n, r);
      }
    }
    return img;
  }

  function applyStrokes(img, strokes) {
    if (!img) return img;
    const list = strokes || [];
    for (let i = 0; i < list.length; i++) applyStroke(img, list[i]);
    return img;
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
    stampCircle, applyStroke, applyStrokes,
    cloneStrokes, transformStrokes, mapPoint, mapRadius,
    undo, reset, countPoints, strokeBounds
  };
})(typeof window !== "undefined" ? window : globalThis);
