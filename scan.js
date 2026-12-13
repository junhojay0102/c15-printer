/*! C15 라벨 프린터 · 사진 스캔 보정 (회전 · 자르기 · 이진화)
 *  DOM 없이 { width, height, data } (RGBA) 만 다루는 순수 함수.
 *  브라우저에서는 ImageData 를 그대로 넘길 수 있다.
 *
 *  C15Scan.rotate90(img, dir)      dir 1=시계, -1=반시계
 *  C15Scan.cropPercent(img, pct)   { top, bottom, left, right } 0~80 (%)
 *  C15Scan.processScan(img, opts)  opts { mode: "dither"|"document"|"pencil", strength: 0~100 }
 *  C15Scan.resize(img, w, h)       면적 평균(축소) · 쌍선형(확대)
 *  C15Scan.toWidth(img, 384)       384px 폭으로 줄이고 128 기준 이진화
 */
(function (root) {
  "use strict";

  function makeImage(w, h) {
    const width = Math.max(1, Math.round(w));
    const height = Math.max(1, Math.round(h));
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  }

  function cloneImage(img) {
    return { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
  }

  function grayOf(img) {
    const d = img.data, n = img.width * img.height;
    const g = new Uint8Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      g[i] = (0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2] + 0.5) | 0;
    }
    return g;
  }

  function toRGBA(gray, w, h) {
    const img = makeImage(w, h);
    const d = img.data;
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      const v = gray[i];
      d[p] = d[p + 1] = d[p + 2] = v;
      d[p + 3] = 255;
    }
    return img;
  }

  /* ---------- 회전 ---------- */
  function rotate90(img, dir) {
    const cw = dir !== -1;
    const w = img.width, h = img.height;
    const out = makeImage(h, w);
    const src = img.data, dst = out.data;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const sp = (y * w + x) * 4;
        const nx = cw ? (h - 1 - y) : y;
        const ny = cw ? x : (w - 1 - x);
        const dp = (ny * out.width + nx) * 4;
        dst[dp] = src[sp];
        dst[dp + 1] = src[sp + 1];
        dst[dp + 2] = src[sp + 2];
        dst[dp + 3] = src[sp + 3];
      }
    }
    return out;
  }

  /* ---------- 자르기 ---------- */
  function cropRect(img, rect) {
    const x = Math.max(0, Math.min(img.width - 1, Math.round(rect.x || 0)));
    const y = Math.max(0, Math.min(img.height - 1, Math.round(rect.y || 0)));
    const w = Math.max(1, Math.min(img.width - x, Math.round(rect.w || img.width)));
    const h = Math.max(1, Math.min(img.height - y, Math.round(rect.h || img.height)));
    const out = makeImage(w, h);
    for (let row = 0; row < h; row++) {
      const srcStart = ((y + row) * img.width + x) * 4;
      const dstStart = row * w * 4;
      out.data.set(img.data.subarray(srcStart, srcStart + w * 4), dstStart);
    }
    return out;
  }

  function pctNum(v) {
    const n = Number(v);
    return isFinite(n) ? Math.max(0, Math.min(80, n)) : 0;
  }

  /** 상하좌우 % → 잘라 낼 사각형 { x, y, w, h } (지우개 좌표 변환에도 쓴다) */
  function cropBox(img, pct) {
    const p = pct || {};
    let top = pctNum(p.top), bottom = pctNum(p.bottom), left = pctNum(p.left), right = pctNum(p.right);
    if (top + bottom > 160) { const k = 160 / (top + bottom); top *= k; bottom *= k; }
    if (left + right > 160) { const k = 160 / (left + right); left *= k; right *= k; }
    return {
      x: Math.round(img.width * left / 100),
      y: Math.round(img.height * top / 100),
      w: Math.max(1, Math.floor(img.width * (100 - left - right) / 100)),
      h: Math.max(1, Math.floor(img.height * (100 - top - bottom) / 100))
    };
  }

  /** 상하좌우 % 로 잘라 낸다. 위+아래가 160% 를 넘으면 비율을 줄여 최소 1px 은 남긴다. */
  function cropPercent(img, pct) {
    return cropRect(img, cropBox(img, pct));
  }

  /* ---------- 크기 조절 ---------- */
  function resize(img, tw, th) {
    const w = Math.max(1, Math.round(tw));
    const h = Math.max(1, Math.round(th));
    const out = makeImage(w, h);
    const sw = img.width, sh = img.height, src = img.data, dst = out.data;

    if (w <= sw && h <= sh) {
      // 축소: 면적 평균 (가는 글씨가 사라지지 않게)
      const xw = new Float64Array(w + 1);
      for (let x = 0; x <= w; x++) xw[x] = x * sw / w;
      const yw = new Float64Array(h + 1);
      for (let y = 0; y <= h; y++) yw[y] = y * sh / h;
      for (let y = 0; y < h; y++) {
        const y0 = yw[y], y1 = yw[y + 1];
        for (let x = 0; x < w; x++) {
          const x0 = xw[x], x1 = xw[x + 1];
          let r = 0, g = 0, b = 0, a = 0, wsum = 0;
          for (let sy = Math.floor(y0); sy < Math.ceil(y1) && sy < sh; sy++) {
            const wy = Math.min(y1, sy + 1) - Math.max(y0, sy);
            if (wy <= 0) continue;
            for (let sx = Math.floor(x0); sx < Math.ceil(x1) && sx < sw; sx++) {
              const wx = Math.min(x1, sx + 1) - Math.max(x0, sx);
              if (wx <= 0) continue;
              const wt = wx * wy;
              const sp = (sy * sw + sx) * 4;
              r += src[sp] * wt; g += src[sp + 1] * wt; b += src[sp + 2] * wt; a += src[sp + 3] * wt;
              wsum += wt;
            }
          }
          const dp = (y * w + x) * 4;
          if (wsum > 0) {
            dst[dp] = r / wsum; dst[dp + 1] = g / wsum; dst[dp + 2] = b / wsum; dst[dp + 3] = a / wsum;
          } else {
            dst[dp] = dst[dp + 1] = dst[dp + 2] = 255; dst[dp + 3] = 255;
          }
        }
      }
      return out;
    }

    // 확대: 쌍선형
    for (let y = 0; y < h; y++) {
      const sy = (y + 0.5) * sh / h - 0.5;
      const y0 = Math.max(0, Math.min(sh - 1, Math.floor(sy)));
      const y1 = Math.min(sh - 1, y0 + 1);
      const fy = Math.max(0, Math.min(1, sy - y0));
      for (let x = 0; x < w; x++) {
        const sx = (x + 0.5) * sw / w - 0.5;
        const x0 = Math.max(0, Math.min(sw - 1, Math.floor(sx)));
        const x1 = Math.min(sw - 1, x0 + 1);
        const fx = Math.max(0, Math.min(1, sx - x0));
        const dp = (y * w + x) * 4;
        for (let c = 0; c < 4; c++) {
          const a = src[(y0 * sw + x0) * 4 + c], b = src[(y0 * sw + x1) * 4 + c];
          const cc = src[(y1 * sw + x0) * 4 + c], d = src[(y1 * sw + x1) * 4 + c];
          dst[dp + c] = (a * (1 - fx) + b * fx) * (1 - fy) + (cc * (1 - fx) + d * fx) * fy;
        }
      }
    }
    return out;
  }

  /* ---------- 회색조 보정 ---------- */
  /** 선형 대비 확장: 하위 low% 를 0, 상위 high% 를 255 로 */
  function contrastStretch(gray, lowPct, highPct) {
    const hist = new Uint32Array(256);
    for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
    const total = gray.length;
    const lowCount = total * Math.max(0, Math.min(40, lowPct == null ? 2 : lowPct)) / 100;
    const highCount = total * Math.max(0, Math.min(40, highPct == null ? 2 : highPct)) / 100;
    let lo = 0, hi = 255, acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= lowCount) { lo = v; break; } }
    acc = 0;
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= highCount) { hi = v; break; } }
    if (hi - lo < 8) { lo = 0; hi = 255; }
    const out = new Uint8Array(gray.length);
    for (let i = 0; i < gray.length; i++) {
      out[i] = Math.max(0, Math.min(255, Math.round((gray[i] - lo) * 255 / (hi - lo))));
    }
    return out;
  }

  function otsu(gray) {
    const hist = new Uint32Array(256);
    for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
    const total = gray.length;
    let sum = 0;
    for (let v = 0; v < 256; v++) sum += v * hist[v];
    let sumB = 0, wB = 0, best = 0, bestVar = -1;
    for (let v = 0; v < 256; v++) {
      wB += hist[v];
      if (!wB) continue;
      const wF = total - wB;
      if (!wF) break;
      sumB += v * hist[v];
      const mB = sumB / wB, mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > bestVar) { bestVar = between; best = v; }
    }
    return best;
  }

  /** 국소 평균(적분 이미지) 기반 적응형 이진화 — 그림자·조명 얼룩을 지운다
   *  floor: 아주 어두운 픽셀(진한 잉크·채운 도형)은 국소 평균과 상관없이 검정으로 남긴다.
   *  (국소 평균만 쓰면 큰 검은 면의 안쪽이 배경으로 오인돼 뚫린다)
   */
  function adaptiveBinary(gray, w, h, blockSize, offset, floor) {
    const block = Math.max(3, Math.min(101, Math.round(blockSize) | 1));
    const r = Math.floor(block / 2);
    const iw = w + 1;
    const integral = new Float64Array(iw * (h + 1));
    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      for (let x = 0; x < w; x++) {
        rowSum += gray[y * w + x];
        integral[(y + 1) * iw + (x + 1)] = integral[y * iw + (x + 1)] + rowSum;
      }
    }
    const out = new Uint8Array(w * h);
    const c = offset == null ? 10 : offset;
    const darkFloor = floor == null ? 0 : floor;
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(h - 1, y + r);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r);
        const area = (y1 - y0 + 1) * (x1 - x0 + 1);
        const sum = integral[(y1 + 1) * iw + (x1 + 1)] - integral[y0 * iw + (x1 + 1)] -
          integral[(y1 + 1) * iw + x0] + integral[y0 * iw + x0];
        const mean = sum / area;
        const v = gray[y * w + x];
        out[y * w + x] = (v < mean - c || (darkFloor && v < darkFloor)) ? 0 : 255;
      }
    }
    return out;
  }

  function globalBinary(gray, thresh) {
    const t = Math.max(0, Math.min(255, thresh));
    const out = new Uint8Array(gray.length);
    for (let i = 0; i < gray.length; i++) out[i] = gray[i] < t ? 0 : 255;
    return out;
  }

  /**
   * 이진화 임계값 보정 — 조명 얼룩을 먼저 걷어 내고(국소 평균 차감) 임계값으로 쨍하게 흑백.
   * 슬라이더(60~220)를 올리면 더 많이 검게(굵게), 내리면 진한 잉크만 남는다.
   *  opts { gain: 1.2, block: 자동(짧은 변/6), floor: 45, despeckle: true }
   */
  function binarizeThreshold(img, threshold, opts) {
    const o = opts || {};
    const w = img.width, h = img.height;
    const gray = grayOf(img);
    const t = Math.max(0, Math.min(255, threshold == null ? 150 : Number(threshold)));
    const block = Math.max(9, Math.min(101, Math.round(o.block || Math.min(w, h) / 6) | 1));
    const r = Math.floor(block / 2);
    const iw = w + 1;
    const integral = new Float64Array(iw * (h + 1));
    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      for (let x = 0; x < w; x++) {
        rowSum += gray[y * w + x];
        integral[(y + 1) * iw + (x + 1)] = integral[y * iw + (x + 1)] + rowSum;
      }
    }
    const gain = o.gain == null ? 1.2 : Number(o.gain);
    const floor = o.floor == null ? 45 : Number(o.floor);
    const lifted = new Uint8Array(gray.length);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(h - 1, y + r);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r);
        const area = (y1 - y0 + 1) * (x1 - x0 + 1);
        const sum = integral[(y1 + 1) * iw + (x1 + 1)] - integral[y0 * iw + (x1 + 1)] -
          integral[(y1 + 1) * iw + x0] + integral[y0 * iw + x0];
        const mean = sum / area;
        const v = gray[y * w + x];
        // 진짜 검은 면(채운 도형·굵은 글씨)은 국소 평균과 상관없이 검정으로 남긴다
        lifted[y * w + x] = v <= floor ? 0 : Math.max(0, Math.min(255, Math.round((v - mean) * gain + 255)));
      }
    }
    let bin = globalBinary(lifted, t);
    if (o.despeckle !== false) bin = despeckle(bin, w, h, 1);
    return toRGBA(bin, w, h);
  }

  function floydSteinberg(gray, w, h) {
    const buf = new Float32Array(gray.length);
    for (let i = 0; i < gray.length; i++) buf[i] = gray[i];
    const out = new Uint8Array(gray.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const oldP = buf[i];
        const newP = oldP < 128 ? 0 : 255;
        out[i] = newP;
        const err = oldP - newP;
        if (x + 1 < w) buf[i + 1] += err * 7 / 16;
        if (y + 1 < h) {
          if (x > 0) buf[i + w - 1] += err * 3 / 16;
          buf[i + w] += err * 5 / 16;
          if (x + 1 < w) buf[i + w + 1] += err * 1 / 16;
        }
      }
    }
    return out;
  }

  /** 이진 이미지의 티끌(고립 픽셀) 제거 — 종이 결·먼지가 검게 찍히는 것을 줄인다 */
  function despeckle(bin, w, h, minNeighbors) {
    const need = minNeighbors == null ? 2 : minNeighbors;
    const out = new Uint8Array(bin);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (bin[i] !== 0) continue;
        let n = 0;
        if (bin[i - 1] === 0) n++;
        if (bin[i + 1] === 0) n++;
        if (bin[i - w] === 0) n++;
        if (bin[i + w] === 0) n++;
        if (bin[i - w - 1] === 0) n++;
        if (bin[i - w + 1] === 0) n++;
        if (bin[i + w - 1] === 0) n++;
        if (bin[i + w + 1] === 0) n++;
        if (n < need) out[i] = 255;
      }
    }
    return out;
  }

  const MODES = ["dither", "document", "pencil"];

  /**
   * 사진 → 인쇄용 흑백.
   *  dither   : 원본 느낌의 부드러운 디더링 (사진·그림)
   *  document : 적응형 이진화로 종이 그림자·얼룩 제거 (문서 스캔)
   *  pencil   : 강한 대비 + 낮은 기준으로 연한 샤프·형광펜을 날림 (필기 지우기)
   */
  function processScan(img, opts) {
    const o = opts || {};
    const mode = MODES.indexOf(o.mode) >= 0 ? o.mode : "document";
    const strength = Math.max(0, Math.min(100, Number(o.strength == null ? 60 : o.strength)));
    const w = img.width, h = img.height;
    let gray = grayOf(img);
    let bin;

    if (mode === "dither") {
      const k = 1 + strength / 100 * 0.8;
      if (k > 1.001) {
        const mid = 128;
        for (let i = 0; i < gray.length; i++) gray[i] = Math.max(0, Math.min(255, (gray[i] - mid) * k + mid));
      }
      bin = floydSteinberg(gray, w, h);
    } else if (mode === "pencil") {
      // 강한 대비로 연한 샤프·형광펜을 날린다. 전역 대비 확장은 그림자까지 검게 만드므로 쓰지 않고,
      // 전역 기준 + 국소 평균보다 확실히 어두운 픽셀 조건을 함께 건다.
      const thresh = 205 - strength * 0.95; // 강도 100 → 110, 0 → 205
      const global = globalBinary(gray, thresh);
      const block = Math.max(9, (Math.round(Math.min(w, h) / 12) | 1));
      const local = adaptiveBinary(gray, w, h, block, 8, 35);
      bin = new Uint8Array(gray.length);
      for (let i = 0; i < bin.length; i++) {
        bin[i] = (global[i] === 0 && (local[i] === 0 || gray[i] < 35)) ? 0 : 255;
      }
      bin = despeckle(bin, w, h, 2);
    } else {
      // 문서 스캔: 전역 대비 확장은 그림자를 통째로 검게 만들 수 있어 쓰지 않는다.
      // 국소 평균으로 조명을 따라가며 이진화하고, 진짜 검은 잉크(아주 어두운 값)만 따로 살린다.
      const block = Math.max(9, (Math.round(Math.min(w, h) / 12) | 1));
      const offset = 5 + strength * 0.1;    // 강도 100 → 15
      const floor = 40;
      bin = adaptiveBinary(gray, w, h, block, offset, floor);
      bin = despeckle(bin, w, h, 1);
    }

    const out = makeImage(w, h);
    const d = out.data;
    for (let i = 0, p = 0; i < bin.length; i++, p += 4) {
      const v = bin[i];
      d[p] = d[p + 1] = d[p + 2] = v;
      d[p + 3] = 255;
    }
    return out;
  }

  /** 라벨 폭(기본 384px)으로 줄이고 128 기준으로 다시 이진화 */
  function toWidth(img, width) {
    const targetW = Math.max(1, Math.round(width || 384));
    const targetH = Math.max(1, Math.round(img.height * targetW / img.width));
    const small = resize(img, targetW, targetH);
    const gray = grayOf(small);
    const bin = globalBinary(gray, 128);
    return toRGBA(bin, targetW, targetH);
  }

  /** 흰 여백만 남았는지 (인쇄할 내용이 있는지 확인용) */
  function inkRatio(img) {
    const gray = grayOf(img);
    let dark = 0;
    for (let i = 0; i < gray.length; i++) if (gray[i] < 128) dark++;
    return dark / Math.max(1, gray.length);
  }

  root.C15Scan = {
    makeImage, cloneImage, grayOf, toRGBA,
    rotate90, cropRect, cropBox, cropPercent, resize,
    contrastStretch, otsu, adaptiveBinary, globalBinary, binarizeThreshold,
    floydSteinberg, despeckle, processScan, toWidth, inkRatio,
    MODES
  };
})(typeof window !== "undefined" ? window : globalThis);
