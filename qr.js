/*! C15 라벨 프린터 · QR 코드 생성기 (바이트 모드, 버전 1~40, ECC L/M/Q/H)
 *  외부 라이브러리·네트워크 없이 도는 순수 JS. DOM 을 쓰지 않는다.
 *  (index.html 과 tools/test_features.py 가 같이 쓴다)
 *
 *  encode(text, { ecc, version, mask }) → { size, version, ecc, mask, modules }
 *    modules: size×size Uint8Array (1 = 검정 모듈), 행 우선(y*size+x)
 *  capacityBytes(version, ecc) → 그 버전·오류정정 수준에서 담을 수 있는 바이트 수
 */
(function (root) {
  "use strict";

  const ECC_LEVELS = ["L", "M", "Q", "H"];
  // 포맷 정보에 들어가는 2비트 값 (L=1, M=0, Q=3, H=2 — 표준)
  const ECC_FORMAT_BITS = { L: 1, M: 0, Q: 3, H: 2 };

  /* ---------- 버전별 오류정정 블록 표 (표준 ISO/IEC 18004) ---------- */
  const ECC_CODEWORDS_PER_BLOCK = {
    L: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    M: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    Q: [13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    H: [17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
  };
  const NUM_ECC_BLOCKS = {
    L: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    M: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    Q: [1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    H: [1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]
  };

  function clampVersion(v) {
    const n = Math.round(Number(v) || 0);
    return n >= 1 && n <= 40 ? n : 0;
  }

  /** 데이터 영역(함수 패턴 제외)의 비트 수 — 표준 산식 */
  function numRawDataModules(ver) {
    let result = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      const numAlign = Math.floor(ver / 7) + 2;
      result -= (25 * numAlign - 10) * numAlign - 55;
      if (ver >= 7) result -= 36;
    }
    return result;
  }

  function numDataCodewords(ver, ecc) {
    const raw = Math.floor(numRawDataModules(ver) / 8);
    return raw - ECC_CODEWORDS_PER_BLOCK[ecc][ver - 1] * NUM_ECC_BLOCKS[ecc][ver - 1];
  }

  /** 바이트 모드로 담을 수 있는 최대 바이트 수 */
  function capacityBytes(ver, ecc) {
    const v = clampVersion(ver);
    const e = String(ecc || "M").toUpperCase();
    if (!v || !ECC_FORMAT_BITS.hasOwnProperty(e)) return 0;
    const bits = numDataCodewords(v, e) * 8 - (v < 10 ? 12 : 20); // 모드 4bit + 글자수 8/16bit
    return Math.max(0, Math.floor(bits / 8));
  }

  /* ---------- UTF-8 (TextEncoder 없이) ---------- */
  function utf8Bytes(str) {
    const s = String(str == null ? "" : str);
    const out = [];
    for (let i = 0; i < s.length; i++) {
      let cp = s.charCodeAt(i);
      if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < s.length) {
        const lo = s.charCodeAt(i + 1);
        if (lo >= 0xdc00 && lo <= 0xdfff) { cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00); i++; }
      }
      if (cp < 0x80) out.push(cp);
      else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
      else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    }
    return out;
  }

  /* ---------- 비트 버퍼 ---------- */
  function BitBuffer() { this.bits = []; }
  BitBuffer.prototype.appendBits = function (val, len) {
    for (let i = len - 1; i >= 0; i--) this.bits.push((val >>> i) & 1);
  };
  Object.defineProperty(BitBuffer.prototype, "length", { get: function () { return this.bits.length; } });
  BitBuffer.prototype.toBytes = function () {
    const out = new Uint8Array(Math.ceil(this.bits.length / 8));
    for (let i = 0; i < this.bits.length; i++) if (this.bits[i]) out[i >>> 3] |= 0x80 >>> (i & 7);
    return out;
  };

  /* ---------- GF(256) 리드-솔로몬 ---------- */
  function rsMultiply(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z & 0xff;
  }
  function rsComputeDivisor(degree) {
    const result = new Uint8Array(degree);
    result[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < result.length; j++) {
        result[j] = rsMultiply(result[j], root);
        if (j + 1 < result.length) result[j] ^= result[j + 1];
      }
      root = rsMultiply(root, 0x02);
    }
    return result;
  }
  function rsRemainder(data, divisor) {
    const result = new Uint8Array(divisor.length);
    for (let k = 0; k < data.length; k++) {
      const factor = data[k] ^ result[0];
      result.copyWithin(0, 1);
      result[result.length - 1] = 0;
      for (let i = 0; i < result.length; i++) result[i] ^= rsMultiply(divisor[i], factor);
    }
    return result;
  }

  /** 데이터 코드워드에 ECC 를 붙이고 블록 인터리브 */
  function addEccAndInterleave(data, ver, ecc) {
    const numBlocks = NUM_ECC_BLOCKS[ecc][ver - 1];
    const blockEccLen = ECC_CODEWORDS_PER_BLOCK[ecc][ver - 1];
    const rawCodewords = Math.floor(numRawDataModules(ver) / 8);
    const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
    const shortBlockLen = Math.floor(rawCodewords / numBlocks);

    const blocks = [];
    const rsDiv = rsComputeDivisor(blockEccLen);
    for (let i = 0, k = 0; i < numBlocks; i++) {
      const dat = data.slice(k, k + shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1));
      k += dat.length;
      const eccBytes = rsRemainder(dat, rsDiv);
      if (i < numShortBlocks) {
        const withPad = new Uint8Array(dat.length + 1);
        withPad.set(dat, 0);
        blocks.push({ data: withPad, ecc: eccBytes });
      } else {
        blocks.push({ data: dat, ecc: eccBytes });
      }
    }

    const out = [];
    const blockLen = shortBlockLen + 1;
    for (let i = 0; i < blockLen; i++) {
      for (let j = 0; j < blocks.length; j++) {
        const b = blocks[j];
        // 짧은 블록의 마지막 자리(패딩)는 건너뛴다
        if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks) {
          if (i < b.data.length) out.push(b.data[i]);
        }
      }
    }
    for (let i = 0; i < blockEccLen; i++) {
      for (let j = 0; j < blocks.length; j++) out.push(blocks[j].ecc[i]);
    }
    return new Uint8Array(out);
  }

  /* ---------- 행렬 ---------- */
  function QrMatrix(ver, ecc, mask) {
    this.version = ver;
    this.ecc = ecc;
    this.size = ver * 4 + 17;
    this.modules = new Uint8Array(this.size * this.size);
    this.isFunction = new Uint8Array(this.size * this.size);
  }
  QrMatrix.prototype.clone = function () {
    const q = new QrMatrix(this.version, this.ecc, 0);
    q.modules = this.modules.slice();
    q.isFunction = this.isFunction.slice();
    return q;
  };
  QrMatrix.prototype.setFn = function (x, y, dark) {
    const i = y * this.size + x;
    this.modules[i] = dark ? 1 : 0;
    this.isFunction[i] = 1;
  };
  QrMatrix.prototype.dark = function (x, y) { return this.modules[y * this.size + x] !== 0; };

  QrMatrix.prototype.drawFinder = function (x, y) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && xx < this.size && yy >= 0 && yy < this.size) {
          this.setFn(xx, yy, dist !== 2 && dist !== 4);
        }
      }
    }
  };
  QrMatrix.prototype.alignmentPositions = function () {
    const ver = this.version;
    if (ver === 1) return [];
    const numAlign = Math.floor(ver / 7) + 2;
    const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (numAlign * 2 - 2)) * 2;
    const result = [6];
    for (let pos = ver * 4 + 10; result.length < numAlign; pos -= step) result.splice(1, 0, pos);
    return result;
  };
  QrMatrix.prototype.drawFunctionPatterns = function () {
    const size = this.size;
    for (let i = 0; i < size; i++) {
      this.setFn(6, i, i % 2 === 0);
      this.setFn(i, 6, i % 2 === 0);
    }
    this.drawFinder(3, 3);
    this.drawFinder(size - 4, 3);
    this.drawFinder(3, size - 4);

    const pos = this.alignmentPositions();
    const n = pos.length;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const dist = Math.max(Math.abs(dx), Math.abs(dy));
            this.setFn(pos[i] + dx, pos[j] + dy, dist !== 1);
          }
        }
      }
    }
    this.drawFormatBits(0);
    this.drawVersion();
  };
  QrMatrix.prototype.drawFormatBits = function (mask) {
    const data = (ECC_FORMAT_BITS[this.ecc] << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    const bit = (i) => ((bits >>> i) & 1) !== 0;
    const size = this.size;
    for (let i = 0; i <= 5; i++) this.setFn(8, i, bit(i));
    this.setFn(8, 7, bit(6));
    this.setFn(8, 8, bit(7));
    this.setFn(7, 8, bit(8));
    for (let i = 9; i < 15; i++) this.setFn(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) this.setFn(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) this.setFn(8, size - 15 + i, bit(i));
    this.setFn(8, size - 8, true); // 항상 검정
  };
  QrMatrix.prototype.drawVersion = function () {
    if (this.version < 7) return;
    let rem = this.version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (this.version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((bits >>> i) & 1) !== 0;
      const a = this.size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      this.setFn(a, b, bit);
      this.setFn(b, a, bit);
    }
  };
  QrMatrix.prototype.drawCodewords = function (data) {
    const size = this.size;
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          const idx = y * size + x;
          if (!this.isFunction[idx] && i < data.length * 8) {
            this.modules[idx] = ((data[i >>> 3] >>> (7 - (i & 7))) & 1) ? 1 : 0;
            i++;
          }
        }
      }
    }
  };
  function maskBit(mask, x, y) {
    switch (mask) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
      case 5: return (x * y) % 2 + (x * y) % 3 === 0;
      case 6: return ((x * y) % 2 + (x * y) % 3) % 2 === 0;
      case 7: return ((x + y) % 2 + (x * y) % 3) % 2 === 0;
      default: throw new Error("mask 는 0~7");
    }
  }
  QrMatrix.prototype.applyMask = function (mask) {
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        const idx = y * this.size + x;
        if (!this.isFunction[idx] && maskBit(mask, x, y)) this.modules[idx] ^= 1;
      }
    }
  };
  QrMatrix.prototype.penalty = function () {
    const size = this.size;
    let result = 0;
    const darkAt = (x, y) => this.modules[y * size + x] !== 0;

    // 규칙 1: 같은 색 5개 이상 연속 (가로·세로)
    for (let y = 0; y < size; y++) {
      let run = 1;
      for (let x = 1; x < size; x++) {
        if (darkAt(x, y) === darkAt(x - 1, y)) { run++; }
        else { if (run >= 5) result += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) result += 3 + (run - 5);
    }
    for (let x = 0; x < size; x++) {
      let run = 1;
      for (let y = 1; y < size; y++) {
        if (darkAt(x, y) === darkAt(x, y - 1)) { run++; }
        else { if (run >= 5) result += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) result += 3 + (run - 5);
    }
    // 규칙 2: 2×2 같은 색
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const c = darkAt(x, y);
        if (c === darkAt(x + 1, y) && c === darkAt(x, y + 1) && c === darkAt(x + 1, y + 1)) result += 3;
      }
    }
    // 규칙 3: 파인더 패턴 모양 (1011101 + 흰 여백 4칸)
    const pat = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const patRev = pat.slice().reverse();
    for (let y = 0; y < size; y++) {
      for (let x = 0; x <= size - 11; x++) {
        let a = true, b = true;
        for (let k = 0; k < 11; k++) {
          const d = darkAt(x + k, y) ? 1 : 0;
          if (d !== pat[k]) a = false;
          if (d !== patRev[k]) b = false;
        }
        if (a) result += 40;
        if (b) result += 40;
      }
    }
    for (let x = 0; x < size; x++) {
      for (let y = 0; y <= size - 11; y++) {
        let a = true, b = true;
        for (let k = 0; k < 11; k++) {
          const d = darkAt(x, y + k) ? 1 : 0;
          if (d !== pat[k]) a = false;
          if (d !== patRev[k]) b = false;
        }
        if (a) result += 40;
        if (b) result += 40;
      }
    }
    // 규칙 4: 검정 비율 편차
    let dark = 0;
    for (let i = 0; i < this.modules.length; i++) if (this.modules[i]) dark++;
    const total = size * size;
    const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    result += Math.max(0, k) * 10;
    return result;
  };

  /* ---------- 메인 ---------- */
  function encode(text, opts) {
    const o = opts || {};
    const ecc = String(o.ecc || "M").toUpperCase();
    if (!ECC_FORMAT_BITS.hasOwnProperty(ecc)) throw new Error("오류정정 수준은 L/M/Q/H 중 하나여야 해");

    const bytes = utf8Bytes(text);
    let version = clampVersion(o.version);
    if (!version) {
      for (let v = 1; v <= 40; v++) {
        if (bytes.length <= capacityBytes(v, ecc)) { version = v; break; }
      }
    }
    if (!version) {
      throw new Error(`QR 내용이 너무 길어 (${bytes.length}바이트 · 최대 ${capacityBytes(40, "L")}바이트)`);
    }
    const cap = capacityBytes(version, ecc);
    if (bytes.length > cap) {
      throw new Error(`버전 ${version}(${ecc})에는 ${cap}바이트까지만 들어가 (지금 ${bytes.length}바이트)`);
    }

    const dataBits = numDataCodewords(version, ecc) * 8;
    const bb = new BitBuffer();
    bb.appendBits(0x4, 4); // 바이트 모드
    bb.appendBits(bytes.length, version < 10 ? 8 : 16);
    for (let i = 0; i < bytes.length; i++) bb.appendBits(bytes[i], 8);
    bb.appendBits(0, Math.min(4, dataBits - bb.length));
    bb.appendBits(0, (8 - (bb.length % 8)) % 8);
    for (let pad = 0xec; bb.length < dataBits; pad ^= 0xec ^ 0x11) bb.appendBits(pad, 8);
    const data = bb.toBytes();
    const allCodewords = addEccAndInterleave(data, version, ecc);

    let mask = o.mask == null ? null : Math.round(Number(o.mask));
    if (mask != null && (mask < 0 || mask > 7)) throw new Error("mask 는 0~7");

    const base = new QrMatrix(version, ecc, mask);
    base.drawFunctionPatterns();
    base.drawCodewords(allCodewords);

    if (mask == null) {
      let best = null, bestScore = Infinity;
      for (let m = 0; m < 8; m++) {
        const q = base.clone();
        q.applyMask(m);
        q.drawFormatBits(m);
        const score = q.penalty();
        if (score < bestScore) { bestScore = score; best = q; mask = m; }
      }
      return { size: best.size, version, ecc, mask, modules: best.modules };
    }

    base.applyMask(mask);
    base.drawFormatBits(mask);
    return { size: base.size, version, ecc, mask, modules: base.modules };
  }

  root.C15QR = {
    encode,
    capacityBytes,
    ECC_LEVELS,
    _internal: { numRawDataModules, numDataCodewords, utf8Bytes, addEccAndInterleave, maskBit }
  };
})(typeof window !== "undefined" ? window : globalThis);
