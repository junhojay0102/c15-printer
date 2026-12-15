/*! C15 라벨 프린터 · 갤러리식 사진 자르기(crop) UI
 *  사진 위에 어두운 마스크 + 밝은 자르기 상자 + 모서리·변 핸들을 그리고,
 *  손가락·마우스로 직접 끌어 자른다. 좌표는 모두 사진 기준 0~1 비율이다.
 *  (예전 위/아래/좌/우 % 슬라이더를 대신한다)
 *
 *  const ui = C15Crop.create(host, { onInput, onCommit });
 *  ui.setPhoto({ width, height, data })   회전본 사진을 그린다(지운 데는 흰색)
 *  ui.setRect({ x, y, w, h })             0~1 비율로 상자 위치·크기
 *  ui.getRect() / ui.reset() / ui.show() / ui.hide() / ui.clear()
 *
 *  계산만 따로 검사할 수 있게 DOM 없는 순수 함수를 C15Crop.geometry 에 둔다.
 *   - hitTest(rect, px, py, tolX, tolY)      'nw'|'n'|'ne'|'e'|'se'|'s'|'sw'|'w'|'move'|'outside'
 *   - resizeRect(rect, handle, px, py, mw, mh)
 *   - moveRect(rect, dx, dy)
 *   - rectFromPoints(ax, ay, bx, by, mw, mh) 새로 그리는 상자
 *   - rotateRect(rect, deg)                  90° 단위 회전(시계방향 +)에 맞춘 상자
 *   - boxPx(rect, w, h)                      0~1 비율 → 사진 픽셀 사각형
 *   - sizeText(rect, w, h)                   "자르기 930×1240px · 78%"
 */
(function (root) {
  "use strict";

  const FULL = { x: 0, y: 0, w: 1, h: 1 };
  const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
  const MIN_EDGE_PX = 32;   // 화면에서 남겨야 하는 최소 자르기 크기(px)
  const HIT_PX = 26;        // 이 거리 안이면 핸들을 잡은 것으로 본다(px)
  const DRAG_PX = 6;        // 이만큼 끌어야 '새로 자르기'가 시작된다(px)

  function num(v, def) {
    const n = Number(v);
    return isFinite(n) ? n : def;
  }
  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }
  function pctS(v) {
    return (Math.round(v * 100000) / 1000) + "%";
  }
  function clamp01Rect(rect) {
    const r = rect || {};
    const x = clamp(num(r.x, 0), 0, 1);
    const y = clamp(num(r.y, 0), 0, 1);
    const w = clamp(num(r.w, 1), 0.0001, 1 - x);
    const h = clamp(num(r.h, 1), 0.0001, 1 - y);
    return { x: x, y: y, w: w, h: h };
  }

  /* ---------- 순수 계산 ---------- */
  function hitTest(rect, px, py, tolX, tolY) {
    const r = clamp01Rect(rect);
    const tx = Math.max(0, num(tolX, 0));
    const ty = Math.max(0, num(tolY, 0));
    const x0 = r.x, x1 = r.x + r.w, y0 = r.y, y1 = r.y + r.h;
    const x = num(px, -1), y = num(py, -1);
    if (x < x0 - tx || x > x1 + tx || y < y0 - ty || y > y1 + ty) return "outside";
    const nearL = Math.abs(x - x0) <= tx;
    const nearR = Math.abs(x - x1) <= tx;
    const nearT = Math.abs(y - y0) <= ty;
    const nearB = Math.abs(y - y1) <= ty;
    const hx = nearL ? "w" : (nearR ? "e" : "");
    const hy = nearT ? "n" : (nearB ? "s" : "");
    if (hx && hy) return hy + hx;
    if (hx) return hx;
    if (hy) return hy;
    return "move";
  }

  function resizeRect(rect, handle, px, py, minW, minH) {
    const r = clamp01Rect(rect);
    const mw = Math.max(0.0001, num(minW, 0.0001));
    const mh = Math.max(0.0001, num(minH, 0.0001));
    const h = String(handle == null ? "" : handle);
    let x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
    const cx = clamp(num(px, 0), 0, 1);
    const cy = clamp(num(py, 0), 0, 1);
    if (h.indexOf("w") >= 0) x0 = clamp(Math.min(cx, x1 - mw), 0, 1);
    if (h.indexOf("e") >= 0) x1 = clamp(Math.max(cx, x0 + mw), 0, 1);
    if (h.indexOf("n") >= 0) y0 = clamp(Math.min(cy, y1 - mh), 0, 1);
    if (h.indexOf("s") >= 0) y1 = clamp(Math.max(cy, y0 + mh), 0, 1);
    return { x: x0, y: y0, w: Math.max(0.0001, x1 - x0), h: Math.max(0.0001, y1 - y0) };
  }

  function moveRect(rect, dx, dy) {
    const r = clamp01Rect(rect);
    return {
      x: clamp(r.x + num(dx, 0), 0, 1 - r.w),
      y: clamp(r.y + num(dy, 0), 0, 1 - r.h),
      w: r.w,
      h: r.h
    };
  }

  function rectFromPoints(ax, ay, bx, by, minW, minH) {
    const mw = Math.max(0.0001, num(minW, 0.0001));
    const mh = Math.max(0.0001, num(minH, 0.0001));
    const a = clamp(num(ax, 0), 0, 1), b = clamp(num(bx, 0), 0, 1);
    const c = clamp(num(ay, 0), 0, 1), d = clamp(num(by, 0), 0, 1);
    let x0 = Math.min(a, b), x1 = Math.max(a, b);
    let y0 = Math.min(c, d), y1 = Math.max(c, d);
    if (x1 - x0 < mw) {
      if (a <= b) x1 = x0 + mw; else x0 = x1 - mw;
      if (x0 < 0) { x0 = 0; x1 = mw; }
      if (x1 > 1) { x1 = 1; x0 = 1 - mw; }
    }
    if (y1 - y0 < mh) {
      if (c <= d) y1 = y0 + mh; else y0 = y1 - mh;
      if (y0 < 0) { y0 = 0; y1 = mh; }
      if (y1 > 1) { y1 = 1; y0 = 1 - mh; }
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  /** 사진을 시계방향 deg(90의 배수) 만큼 돌렸을 때 자르기 상자도 같이 돌린다.
   *  erase.js 의 transformStrokes 와 같은 방향: (x, y) → (1 - y, x) */
  function rotateRect(rect, deg) {
    const r = clamp01Rect(rect);
    const steps = ((Math.round((num(deg, 0)) / 90) % 4) + 4) % 4;
    let out = { x: r.x, y: r.y, w: r.w, h: r.h };
    for (let i = 0; i < steps; i++) {
      out = { x: 1 - (out.y + out.h), y: out.x, w: out.h, h: out.w };
    }
    return clamp01Rect(out);
  }

  function boxPx(rect, w, h) {
    const width = Math.max(1, Math.round(num(w, 1)));
    const height = Math.max(1, Math.round(num(h, 1)));
    const r = clamp01Rect(rect);
    const px = Math.round(r.x * width);
    const py = Math.round(r.y * height);
    return {
      x: Math.min(width - 1, Math.max(0, px)),
      y: Math.min(height - 1, Math.max(0, py)),
      w: Math.max(1, Math.min(width - px, Math.round(r.w * width))),
      h: Math.max(1, Math.min(height - py, Math.round(r.h * height)))
    };
  }

  function sizeText(rect, w, h) {
    const b = boxPx(rect, w, h);
    const share = Math.round(clamp01Rect(rect).w * clamp01Rect(rect).h * 100);
    return "자르기 " + b.w + "×" + b.h + "px · " + share + "%";
  }

  function toImageData(src, w, h) {
    const data = src && src.data;
    if (!data) return null;
    const need = w * h * 4;
    const arr = (typeof Uint8ClampedArray !== "undefined" && data instanceof Uint8ClampedArray)
      ? data
      : new Uint8ClampedArray(data);
    if (arr.length < need) return null;
    try {
      return new ImageData(arr.length === need ? arr : arr.subarray(0, need), w, h);
    } catch (e) {
      return null;
    }
  }

  /* ---------- 화면 ---------- */
  function create(host, opts) {
    if (!host || typeof host.appendChild !== "function" || typeof document === "undefined") return null;
    const o = opts || {};

    host.classList.add("crop-ui");
    while (host.firstChild) host.removeChild(host.firstChild);

    const wrap = document.createElement("div");
    wrap.className = "crop-wrap";

    const frame = document.createElement("div");
    frame.className = "crop-frame";
    frame.tabIndex = 0;
    frame.setAttribute("role", "application");
    frame.setAttribute("aria-label", "사진 자르기 · 사진을 끌어 새로 자르거나 모서리·변을 잡아 조절(PC에서는 방향키로 미세조정)");

    const photoCanvas = document.createElement("canvas");
    photoCanvas.className = "crop-photo";
    photoCanvas.hidden = true;
    frame.appendChild(photoCanvas);

    const shade = {};
    ["t", "b", "l", "r"].forEach((k) => {
      const d = document.createElement("div");
      d.className = "crop-shade";
      d.setAttribute("data-s", k);
      frame.appendChild(d);
      shade[k] = d;
    });

    const box = document.createElement("div");
    box.className = "crop-box";
    const grid = document.createElement("div");
    grid.className = "crop-grid";
    for (let i = 0; i < 4; i++) grid.appendChild(document.createElement("i"));
    box.appendChild(grid);
    HANDLES.forEach((h) => {
      const s = document.createElement("i");
      s.className = "crop-handle";
      s.setAttribute("data-h", h);
      box.appendChild(s);
    });
    frame.appendChild(box);
    wrap.appendChild(frame);

    const cap = document.createElement("div");
    cap.className = "crop-cap";
    const capSize = document.createElement("span");
    capSize.className = "crop-size";
    const capTip = document.createElement("span");
    capTip.className = "crop-tip";
    capTip.textContent = "사진을 끌어 새로 자르기 · 모서리·변을 잡아 조절";
    cap.appendChild(capSize);
    cap.appendChild(capTip);

    host.appendChild(wrap);
    host.appendChild(cap);

    let rect = { x: 0, y: 0, w: 1, h: 1 };
    let photo = null;
    let gesture = null;

    function metrics() {
      const b = frame.getBoundingClientRect();
      if (!b || b.width < 8 || b.height < 8) return null;
      return b;
    }
    function pointOf(ev, m) {
      return {
        x: clamp((ev.clientX - m.left) / m.width, 0, 1),
        y: clamp((ev.clientY - m.top) / m.height, 0, 1)
      };
    }
    function minSize(m) {
      return {
        w: clamp(MIN_EDGE_PX / m.width, 0.03, 0.6),
        h: clamp(MIN_EDGE_PX / m.height, 0.03, 0.6)
      };
    }

    /** 사진 비율을 지키면서 카드 폭·화면 높이에 맞게 자르기 틀 크기를 잡는다.
     *  (핸들·마스크가 사진과 정확히 겹치게 하려고 틀 크기를 px로 직접 정한다) */
    function fit() {
      if (!photo) return;
      const viewH = (typeof window !== "undefined" && window.innerHeight) ? window.innerHeight : 720;
      const maxH = Math.max(200, Math.round(viewH * 0.48));
      const avail = wrap.clientWidth || host.clientWidth || 320;
      let w = Math.max(120, avail);
      let h = w * photo.height / photo.width;
      if (h > maxH) {
        h = maxH;
        w = Math.round(h * photo.width / photo.height);
      }
      frame.style.width = Math.round(w) + "px";
      frame.style.height = Math.round(h) + "px";
    }

    function layout() {
      rect = clamp01Rect(rect);
      box.style.left = pctS(rect.x);
      box.style.top = pctS(rect.y);
      box.style.width = pctS(rect.w);
      box.style.height = pctS(rect.h);

      const right = rect.x + rect.w;
      const bottom = rect.y + rect.h;
      shade.t.style.left = "0";
      shade.t.style.top = "0";
      shade.t.style.width = "100%";
      shade.t.style.height = pctS(rect.y);
      shade.b.style.left = "0";
      shade.b.style.top = pctS(bottom);
      shade.b.style.width = "100%";
      shade.b.style.height = pctS(1 - bottom);
      shade.l.style.left = "0";
      shade.l.style.top = pctS(rect.y);
      shade.l.style.width = pctS(rect.x);
      shade.l.style.height = pctS(rect.h);
      shade.r.style.left = pctS(right);
      shade.r.style.top = pctS(rect.y);
      shade.r.style.width = pctS(1 - right);
      shade.r.style.height = pctS(rect.h);

      if (photo) {
        const full = rect.x <= 0.0005 && rect.y <= 0.0005 && rect.w >= 0.999 && rect.h >= 0.999;
        capSize.textContent = sizeText(rect, photo.width, photo.height) + (full ? " · 전체" : "");
      } else {
        capSize.textContent = "사진 없음";
      }
    }

    const CURSORS = {
      nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize",
      n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize",
      move: "move", outside: "crosshair"
    };

    function onDown(ev) {
      if (!photo || gesture) return;
      if (ev.pointerType === "mouse" && ev.button !== 0) return;
      const m = metrics();
      if (!m) return;
      const p = pointOf(ev, m);
      const min = minSize(m);
      const target = hitTest(rect, p.x, p.y, HIT_PX / m.width, HIT_PX / m.height);
      gesture = {
        id: ev.pointerId,
        mode: target === "move" ? "move" : (target === "outside" ? "new" : "resize"),
        handle: target,
        start: p,
        anchor: p,
        base: { x: rect.x, y: rect.y, w: rect.w, h: rect.h },
        min: min,
        moved: false
      };
      frame.style.cursor = CURSORS[target] || "crosshair";
      host.classList.add("cropping");
      try { frame.focus({ preventScroll: true }); } catch (e) { try { frame.focus(); } catch (e2) { /* 무시 */ } }
      try { frame.setPointerCapture(ev.pointerId); } catch (e) { /* 미지원 브라우저 */ }
      if (ev.cancelable) ev.preventDefault();
    }

    function onMove(ev) {
      if (!gesture || ev.pointerId !== gesture.id) {
        const m = metrics();
        if (m && photo) {
          const p = pointOf(ev, m);
          frame.style.cursor = CURSORS[hitTest(rect, p.x, p.y, HIT_PX / m.width, HIT_PX / m.height)] || "crosshair";
        }
        return;
      }
      const m = metrics();
      if (!m) return;
      const p = pointOf(ev, m);
      const g = gesture;
      const dx = p.x - g.start.x;
      const dy = p.y - g.start.y;
      if (!g.moved && Math.abs(dx) * m.width + Math.abs(dy) * m.height < DRAG_PX) return;
      g.moved = true;
      if (g.mode === "move") rect = moveRect(g.base, dx, dy);
      else if (g.mode === "resize") rect = resizeRect(g.base, g.handle, p.x, p.y, g.min.w, g.min.h);
      else rect = rectFromPoints(g.anchor.x, g.anchor.y, p.x, p.y, g.min.w, g.min.h);
      layout();
      if (o.onInput) o.onInput({ x: rect.x, y: rect.y, w: rect.w, h: rect.h });
      if (ev.cancelable) ev.preventDefault();
    }

    function onUp(ev) {
      if (!gesture || ev.pointerId !== gesture.id) return;
      const g = gesture;
      gesture = null;
      host.classList.remove("cropping");
      try { frame.releasePointerCapture(ev.pointerId); } catch (e) { /* 미지원 */ }
      if (g.mode === "new" && !g.moved) rect = g.base;   // 그냥 톡 누른 건 무시
      layout();
      if (o.onCommit) o.onCommit({ x: rect.x, y: rect.y, w: rect.w, h: rect.h });
    }

    frame.addEventListener("pointerdown", onDown);
    frame.addEventListener("pointermove", onMove);
    frame.addEventListener("pointerup", onUp);
    frame.addEventListener("pointercancel", onUp);
    frame.addEventListener("dragstart", (ev) => ev.preventDefault());

    /* PC 보조: 방향키 = 상자 옮기기, Shift+방향키 = 크기 조절 (1%, Ctrl/⌘ 면 5%) */
    let commitTimer = null;
    function scheduleCommit() {
      if (commitTimer) clearTimeout(commitTimer);
      commitTimer = setTimeout(() => {
        commitTimer = null;
        if (o.onCommit) o.onCommit({ x: rect.x, y: rect.y, w: rect.w, h: rect.h });
      }, 140);
    }
    function onKey(ev) {
      if (!photo) return;
      const k = ev.key;
      const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const dir = arrows[k];
      if (!dir) return;
      const step = (ev.ctrlKey || ev.metaKey ? 5 : 1) / 100;
      const m = metrics();
      if (!m) return;
      let next = null;
      if (ev.shiftKey) {
        const min = minSize(m);
        const x1 = rect.x + rect.w, y1 = rect.y + rect.h;
        if (k === "ArrowLeft") next = resizeRect(rect, "w", rect.x + step, rect.y, min.w, min.h);
        else if (k === "ArrowRight") next = resizeRect(rect, "e", x1 + step, rect.y, min.w, min.h);
        else if (k === "ArrowUp") next = resizeRect(rect, "n", rect.x, rect.y + step, min.w, min.h);
        else next = resizeRect(rect, "s", rect.x, y1 + step, min.w, min.h);
      } else {
        next = moveRect(rect, dir[0] * step, dir[1] * step);
      }
      if (!next) return;
      if (ev.cancelable) ev.preventDefault();
      rect = next;
      layout();
      if (o.onInput) o.onInput({ x: rect.x, y: rect.y, w: rect.w, h: rect.h });
      scheduleCommit();
    }
    frame.addEventListener("keydown", onKey);

    const api = {
      setPhoto(img) {
        if (!img || !img.width || !img.height) { api.clear(); return; }
        const w = Math.max(1, Math.round(img.width));
        const h = Math.max(1, Math.round(img.height));
        const data = toImageData(img, w, h);
        if (!data) { api.clear(); return; }
        photo = { width: w, height: h };
        photoCanvas.width = w;
        photoCanvas.height = h;
        try {
          photoCanvas.getContext("2d").putImageData(data, 0, 0);
        } catch (e) {
          api.clear();
          return;
        }
        photoCanvas.hidden = false;
        host.hidden = false;
        fit();
        layout();
      },
      setRect(r) {
        rect = clamp01Rect(r);
        layout();
      },
      getRect() {
        return { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
      },
      reset() {
        rect = { x: 0, y: 0, w: 1, h: 1 };
        layout();
      },
      show() {
        host.hidden = false;
        if (photo) fit();
        layout();
      },
      hide() { host.hidden = true; },
      clear() {
        photo = null;
        gesture = null;
        photoCanvas.hidden = true;
        capSize.textContent = "사진 없음";
        host.hidden = true;
      },
      layout: layout,
      fit: fit
    };
    if (typeof window !== "undefined" && window.addEventListener) {
      let refitTimer = null;
      const refit = () => {
        if (refitTimer) clearTimeout(refitTimer);
        refitTimer = setTimeout(() => { refitTimer = null; fit(); layout(); }, 120);
      };
      window.addEventListener("resize", refit);
      window.addEventListener("orientationchange", refit);
    }
    layout();
    return api;
  }

  root.C15Crop = {
    VERSION: "1.0.0",
    FULL: FULL,
    MIN_EDGE_PX: MIN_EDGE_PX,
    HIT_PX: HIT_PX,
    create: create,
    geometry: {
      full: function () { return { x: 0, y: 0, w: 1, h: 1 }; },
      clamp01Rect: clamp01Rect,
      hitTest: hitTest,
      resizeRect: resizeRect,
      moveRect: moveRect,
      rectFromPoints: rectFromPoints,
      rotateRect: rotateRect,
      boxPx: boxPx,
      sizeText: sizeText
    }
  };
})(typeof window !== "undefined" ? window : globalThis);
