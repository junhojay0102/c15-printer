/*! C15 프린터 프로토콜 코어
 *  - Cat / FunPrint / GB·GT·MX08(= C15) : GATT AE30, 명령 0xAE01, 프레임 `51 78`
 *  - MXW01                              : GATT AE30, 제어 0xAE01 · 데이터 0xAE03, 프레임 `22 21`
 *  - LuckPrinter / Fichero / AiYin      : GATT FF00, 쓰기 0xFF02, ESC/POS `GS v 0`
 *
 * 참고 구현: bossly/catprint (web/src/protocol/*, service/catPrinterService.ts),
 *            NaitLee/Cat-Printer (printer_lib/commander.py, printer.py — MX08/C15 포함)
 * DOM 을 쓰지 않는 순수 함수만 담는다. (index.html 과 검증 스크립트가 같이 쓴다)
 */
(function (root) {
  "use strict";

  const PROTO_VERSION = "1.0.2";

  /* ---------- CRC-8 (poly 0x07, init 0x00) — 두 계열 공통 ---------- */
  const CRC8_TABLE = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let crc = i;
    for (let j = 0; j < 8; j++) crc = (crc & 0x80) ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
    CRC8_TABLE[i] = crc;
  }
  function crc8(bytes) {
    let c = 0;
    for (let i = 0; i < bytes.length; i++) c = CRC8_TABLE[(c ^ bytes[i]) & 0xff];
    return c & 0xff;
  }

  /* ---------- 비트 반전 테이블 (LSB-first <-> MSB-first) ---------- */
  const BIT_REVERSE = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    let b = v;
    b = ((b & 0xf0) >> 4) | ((b & 0x0f) << 4);
    b = ((b & 0xcc) >> 2) | ((b & 0x33) << 2);
    b = ((b & 0xaa) >> 1) | ((b & 0x55) << 1);
    BIT_REVERSE[v] = b & 0xff;
  }
  function reverseByte(v) { return BIT_REVERSE[v & 0xff]; }

  function u16le(value) {
    const c = Math.max(0, Math.min(0xffff, Math.round(Number(value) || 0)));
    return new Uint8Array([c & 0xff, (c >> 8) & 0xff]);
  }

  function chunkify(data, size) {
    const s = Math.max(1, Math.floor(size) || 1);
    const out = [];
    for (let i = 0; i < data.length; i += s) out.push(data.slice(i, Math.min(i + s, data.length)));
    return out;
  }

  function hex(bytes, max) {
    const n = Math.min(bytes.length, max == null ? bytes.length : max);
    const parts = [];
    for (let i = 0; i < n; i++) parts.push(bytes[i].toString(16).padStart(2, "0").toUpperCase());
    return parts.join(" ") + (n < bytes.length ? ` …(${bytes.length}B)` : "");
  }

  /* ---------- 공통 프레임 (51 78 / 22 21) ----------
     [0]=H0 [1]=H1 [2]=cmd [3]=dir(0x00 요청) [4..5]=len(LE) [6..]=payload [crc8] [FF] */
  function buildFrame(h0, h1, cmd, payload) {
    const p = payload instanceof Uint8Array ? payload : new Uint8Array(payload || []);
    const n = p.length;
    const out = new Uint8Array(8 + n);
    out[0] = h0; out[1] = h1; out[2] = cmd & 0xff; out[3] = 0x00;
    out[4] = n & 0xff; out[5] = (n >> 8) & 0xff;
    out.set(p, 6);
    out[6 + n] = crc8(p);
    out[7 + n] = 0xff;
    return out;
  }
  const catFrame = (cmd, payload) => buildFrame(0x51, 0x78, cmd, payload);
  const mxFrame = (cmd, payload) => buildFrame(0x22, 0x21, cmd, payload);

  /* ---------- Cat / FunPrint (0x5178) ---------- */
  const CAT_CMD = {
    RETRACT: 0xa0, FEED: 0xa1, LINE: 0xa2, STATE: 0xa3, QUALITY: 0xa4,
    LATTICE: 0xa6, INFO: 0xa8, UPDATE: 0xa9, ENERGY: 0xaf, SPEED: 0xbd, DRAWING: 0xbe
  };
  const ROW_BYTES = 48; // 384 dots
  const LATTICE_START = new Uint8Array([0xaa, 0x55, 0x17, 0x38, 0x44, 0x5f, 0x5f, 0x5f, 0x44, 0x38, 0x2c]);
  const LATTICE_END = new Uint8Array([0xaa, 0x55, 0x17, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x17]);

  const Cat = {
    state: () => catFrame(CAT_CMD.STATE, [0x00]),
    info: () => catFrame(CAT_CMD.INFO, [0x00]),
    quality: (dpi) => catFrame(CAT_CMD.QUALITY, [((dpi == null ? 0x32 : dpi) & 0xff)]),
    energy: (v) => catFrame(CAT_CMD.ENERGY, u16le(v)),
    drawing: (mode) => catFrame(CAT_CMD.DRAWING, [((mode == null ? 0x01 : mode) & 0xff)]),
    update: () => catFrame(CAT_CMD.UPDATE, [0x00]),
    speed: (s) => catFrame(CAT_CMD.SPEED, [((s == null ? 32 : s) & 0xff)]),
    latticeStart: () => catFrame(CAT_CMD.LATTICE, LATTICE_START),
    latticeEnd: () => catFrame(CAT_CMD.LATTICE, LATTICE_END),
    line: (row) => {
      if (row.length !== ROW_BYTES) throw new Error(`A2 행은 ${ROW_BYTES}바이트여야 해 (지금 ${row.length})`);
      return catFrame(CAT_CMD.LINE, row);
    },
    blankLine: () => catFrame(CAT_CMD.LINE, new Uint8Array(ROW_BYTES)),
    feed: (dots) => catFrame(CAT_CMD.FEED, u16le(dots == null ? 0x30 : dots)),
    retract: (dots) => catFrame(CAT_CMD.RETRACT, u16le(dots == null ? 0x30 : dots))
  };

  /**
   * Cat 계열 한 장 인쇄 순서.
   *  A3 상태 → A4 품질 → BD 속도 → AF 에너지 → BE 적용 → A9 갱신 → A6 시작
   *  → A2 행(1줄 = 1패킷) → (BD 급지속도 + A2 빈 줄 ×N | A1 급지) → A6 끝 → A3 상태
   * NaitLee 의 MX08(=C15) 처리(problem_feeding → 빈 줄 128개, speed 8)를 반영했다.
   */
  function buildCatJob(opts) {
    const o = opts || {};
    const lines = o.lines || [];
    const energy = o.energy == null ? 14000 : o.energy;
    const speed = o.speed == null ? 32 : o.speed;
    const quality = o.quality == null ? 0x32 : o.quality;
    const feedMode = o.feedMode === "cmd" ? "cmd" : "blank";
    const blankRows = Math.max(0, Math.round(o.blankRows == null ? 128 : o.blankRows));
    const rowDelay = o.rowDelayMs == null ? 15 : o.rowDelayMs;

    const steps = [];
    const push = (name, bytes, delayMs) => steps.push({ name, bytes, delayMs: delayMs == null ? 20 : delayMs, kind: "cmd" });

    push("0xA3 상태 조회", Cat.state(), 150);
    push("0xA4 품질 200dpi", Cat.quality(quality), 20);
    push(`0xBD 속도 ${speed}`, Cat.speed(speed), 20);
    push(`0xAF 에너지 ${energy}`, Cat.energy(energy), 20);
    push("0xBE 드로잉 모드 0x01", Cat.drawing(0x01), 20);
    push("0xA9 장치 갱신", Cat.update(), 20);
    push("0xA6 인쇄 시작(격자)", Cat.latticeStart(), 30);

    for (let i = 0; i < lines.length; i++) {
      steps.push({ name: `0xA2 행 ${i + 1}`, bytes: Cat.line(lines[i]), delayMs: rowDelay, kind: "row" });
    }

    if (feedMode === "blank") {
      push("0xBD 급지 속도 8", Cat.speed(8), 20);
      const blank = Cat.blankLine();
      for (let i = 0; i < blankRows; i++) {
        steps.push({ name: "0xA2 빈 줄", bytes: blank, delayMs: rowDelay, kind: "feed" });
      }
    } else {
      push("0xA1 급지 0x30", Cat.feed(0x30), 220);
    }

    push("0xA6 인쇄 끝", Cat.latticeEnd(), 80);
    push("0xA3 상태 조회", Cat.state(), 150);

    return { steps, rows: lines.length, blankRows: feedMode === "blank" ? blankRows : 0, feedMode, energy, speed };
  }

  /* ---------- MXW01 (0x2221 + AE03) ---------- */
  const MX_CMD = { STATUS: 0xa1, INTENSITY: 0xa2, PRINT: 0xa9, COMPLETE: 0xaa, FLUSH: 0xad };

  const Mx = {
    status: () => mxFrame(MX_CMD.STATUS, [0x00]),
    intensity: (v) => mxFrame(MX_CMD.INTENSITY, [Math.max(0, Math.min(255, Math.round(v == null ? 0x5d : v)))]),
    printRequest: (rows, mode) => {
      const r = Math.max(0, Math.min(0xffff, Math.round(rows)));
      return mxFrame(MX_CMD.PRINT, [r & 0xff, (r >> 8) & 0xff, (mode == null ? 0x30 : mode) & 0xff, 0x00]);
    },
    flush: () => mxFrame(MX_CMD.FLUSH, [0x00])
  };

  function lsbLinesToMsbRaster(lines, bytesPerLine) {
    const bpl = bytesPerLine || ROW_BYTES;
    const raster = new Uint8Array(lines.length * bpl);
    for (let row = 0; row < lines.length; row++) {
      const line = lines[row];
      if (line.length !== bpl) throw new Error(`행은 ${bpl}바이트여야 해 (지금 ${line.length})`);
      const off = row * bpl;
      for (let i = 0; i < bpl; i++) raster[off + i] = BIT_REVERSE[line[i] & 0xff];
    }
    return raster;
  }

  /**
   * MXW01 전용 래스터 변환.
   *  하드웨어는 48바이트 한 줄을 왼쪽(byte 0) → 오른쪽(byte 47) 순서로 받고,
   *  바이트 안에서도 bit0 = 왼쪽 픽셀(LSB-first) 이다.
   *  (jeremy46231/MXW01-catprinter, MATTAM540/mxw01-esp32c3, opentlp/catprinter-v5x,
   *   brucespang/pawprint 공개 구현과 같은 규칙)
   *  buildRows() 가 이미 row[0]=왼쪽, 1<<0=x=0(왼쪽) 으로 만들므로
   *  **바이트 순서도 비트도 뒤집지 않고 line[i] 를 그대로 복사**한다.
   *  line[i] 의 bit0 = x=i*8+0(왼쪽) → raster[i] 의 bit0
   *  line[47] 의 bit7 = x=383(오른쪽) → raster[47] 의 bit7
   */
  function mxw01Raster(lines, bytesPerLine) {
    const bpl = bytesPerLine || ROW_BYTES;
    const raster = new Uint8Array(lines.length * bpl);
    for (let row = 0; row < lines.length; row++) {
      const line = lines[row];
      if (line.length !== bpl) throw new Error(`행은 ${bpl}바이트여야 해 (지금 ${line.length})`);
      const off = row * bpl;
      for (let i = 0; i < bpl; i++) raster[off + i] = line[i] & 0xff;
    }
    return raster;
  }

  function buildMxw01Job(opts) {
    const o = opts || {};
    const lines = (o.lines || []).slice();
    const intensity = o.intensity == null ? 0x5d : o.intensity;
    const feedRows = Math.max(0, Math.round(o.feedRows == null ? 80 : o.feedRows));
    const minRows = Math.max(0, Math.round(o.minRows == null ? 90 : o.minRows));
    // 긴 용지(2764px = 569묶음)에서 240B/15ms(16KB/s)로 밀면 프린터 버퍼가 넘쳐
    // 0xAE 를 40번 넘게 보내고 일찍 0xAA 를 반환하며 뒷부분이 유실된다(2026-12-13 진단).
    // 공개 MXW01 구현 실측(JoshBothell/MXW01-ThermalPrinterDriver "15ms breaks, 20ms works,
    // 25ms safe", meowprint chunk_size=120·pacing=25ms)에 맞춰 120B(=48B × 2.5줄) 로 낮춘다.
    const chunkSize = o.chunkSize == null ? 120 : o.chunkSize;
    const blank = new Uint8Array(ROW_BYTES);

    for (let i = 0; i < feedRows; i++) lines.push(blank);
    while (lines.length < minRows) lines.push(blank);

    const raster = mxw01Raster(lines, ROW_BYTES);
    return {
      init: [
        { name: "0xA1 상태", bytes: Mx.status() },
        { name: "0xA2 농도 " + intensity, bytes: Mx.intensity(intensity) }
      ],
      printRequest: { name: `0xA9 인쇄 요청 ${lines.length}행`, bytes: Mx.printRequest(lines.length) },
      rasterChunks: chunkify(raster, chunkSize),
      flush: { name: "0xAD 마무리", bytes: Mx.flush() },
      totalRows: lines.length,
      intensity
    };
  }

  /* ---------- LuckPrinter / Fichero / AiYin (FF00 · GS v 0) ---------- */
  const Luck = {
    wakeUp: () => new Uint8Array(12),
    density: (d) => new Uint8Array([0x10, 0xff, 0x10, 0x00, (d == null ? 1 : d) & 0x03]),
    paperType: (t) => new Uint8Array([0x10, 0xff, 0x84, (t == null ? 2 : t) & 0x03]),
    status: () => new Uint8Array([0x10, 0xff, 0x40]),
    enable: (variant) => (variant === "aiyin"
      ? new Uint8Array([0x10, 0xff, 0xfe, 0x01])
      : new Uint8Array([0x10, 0xff, 0xf1, 0x03])),
    stop: (variant) => (variant === "aiyin"
      ? new Uint8Array([0x10, 0xff, 0xfe, 0x45])
      : new Uint8Array([0x10, 0xff, 0xf1, 0x45])),
    rasterHeader: (bytesPerLine, rows) => new Uint8Array([
      0x1d, 0x76, 0x30, 0x00,
      bytesPerLine & 0xff, (bytesPerLine >> 8) & 0xff,
      rows & 0xff, (rows >> 8) & 0xff
    ]),
    feedDots: (dots) => {
      const out = [];
      let rest = Math.max(0, Math.round(dots));
      while (rest > 0) {
        const step = Math.min(255, rest);
        out.push(new Uint8Array([0x1b, 0x4a, step]));
        rest -= step;
      }
      return out;
    },
    formFeed: () => new Uint8Array([0x1d, 0x0c])
  };

  function buildLuckJob(opts) {
    const o = opts || {};
    const lines = o.lines || [];
    const variant = o.variant === "aiyin" ? "aiyin" : "lujiang";
    const density = o.density == null ? 1 : o.density;
    const feedDots = o.feedDots == null ? 80 : o.feedDots;
    const chunkSize = o.chunkSize == null ? 100 : o.chunkSize;

    const init = [
      { name: "웨이크업 12×00", bytes: Luck.wakeUp() },
      { name: `농도 ${density}`, bytes: Luck.density(density) },
      { name: "용지 종류 연속", bytes: Luck.paperType(2) },
      { name: "세션 시작 " + (variant === "aiyin" ? "FE01" : "F103"), bytes: Luck.enable(variant) }
    ];

    let rasterChunks = [];
    if (lines.length > 0) {
      const header = Luck.rasterHeader(ROW_BYTES, lines.length);
      const raster = lsbLinesToMsbRaster(lines, ROW_BYTES);
      const combined = new Uint8Array(header.length + raster.length);
      combined.set(header, 0);
      combined.set(raster, header.length);
      rasterChunks = chunkify(combined, chunkSize);
    }

    const finish = Luck.feedDots(feedDots).map((b, i) => ({ name: `ESC J 급지 ${i + 1}`, bytes: b }));
    finish.push({ name: "세션 종료 " + (variant === "aiyin" ? "FE45" : "F145"), bytes: Luck.stop(variant) });

    return { init, rasterChunks, finish, variant, density, totalRows: lines.length };
  }

  /* ---------- 기기 이름 (MXW01 자동 연결) ---------- */
  /** 이름이 MXW01 계열인지. 'MXW01', 'MXW01-1234', 'mxw 01' 모두 같은 기기로 본다. */
  function isMxw01Name(name) {
    return /mxw0?1/.test(String(name == null ? "" : name).toLowerCase().replace(/[\s_\-.]/g, ""));
  }

  /**
   * 허용·페어링된 기기 목록에서 MXW01 이 딱 1대면 그 기기를 돌려준다.
   * 0대(고를 게 없음)나 2대 이상(어느 것인지 알 수 없음)이면 null → 시스템 선택 창으로.
   */
  function pickSingleMxw01(devices) {
    const list = Array.isArray(devices) ? devices : [];
    const hits = [];
    for (const d of list) {
      if (!d) continue;
      if (isMxw01Name(d.name)) hits.push(d);
    }
    return hits.length === 1 ? hits[0] : null;
  }

  /* ---------- 프린터 → 호스트 알림 파싱 ---------- */
  /**
   * 쌓인 바이트에서 완전한 프레임만 뽑아낸다.
   * 남은 조각(rest)은 다음 알림과 이어 붙여 다시 파싱한다.
   * 프레임 경계는 BLE write 경계와 무관하므로 이렇게 모아서 처리해야 한다.
   *
   * MXW01(AE02) 응답은 끝바이트가 0xFF 가 아니라 0x00 으로 끝나는 경우가 있다.
   *   실측(2026-12-13 진단): `22 21 AA 00 03 00 FC F5 7C 00`, `22 21 AD 00 01 00 00 00`
   *   → 0xFF 가 없으면 끝바이트를 뺀 7+len 길이로 한 번 더 시도한다.
   *     이때 CRC 자리가 0x00 이거나 CRC 가 실제로 맞으면 받아들인다(둘 다 확인된 형태).
   *     Cat(0x5178) 응답은 지금까지 항상 0xFF 로 끝나므로 이 완화는 MXW01 에만 적용한다.
   */
  function parseFrames(buffer) {
    const frames = [];
    let i = 0;
    while (i + 1 < buffer.length) {
      const isCat = buffer[i] === 0x51 && buffer[i + 1] === 0x78;
      const isMx = buffer[i] === 0x22 && buffer[i + 1] === 0x21;
      if (!isCat && !isMx) { i++; continue; }
      if (i + 6 > buffer.length) break;
      const len = buffer[i + 4] | (buffer[i + 5] << 8);
      const crcAt = i + 6 + len;              // payload 뒤 CRC 자리
      if (crcAt >= buffer.length) break;       // payload·CRC 가 아직 다 안 왔다
      const hasNext = crcAt + 1 < buffer.length;
      let total = 0;
      if (hasNext && buffer[crcAt + 1] === 0xff) {
        total = 8 + len;                      // 표준: payload + CRC + FF
      } else if (isMx && (buffer[crcAt] === 0x00 || buffer[crcAt] === crc8(buffer.slice(i + 6, crcAt)))) {
        total = 7 + len;                      // MXW01: 끝 FF 없이 CRC(0x00)로 끝남
      } else if (!hasNext) {
        break;                                // 다음 바이트(끝 FF)를 기다린다
      }
      if (!total) { i++; continue; }           // 깨진 프레임 → 다음 헤더부터
      frames.push({
        family: isCat ? "cat" : "mxw01",
        cmd: buffer[i + 2],
        dir: buffer[i + 3],
        payload: buffer.slice(i + 6, crcAt),
        raw: buffer.slice(i, i + total)
      });
      i += total;
    }
    return { frames, rest: buffer.slice(i) };
  }

  function describeCatStatus(byte) {
    const bits = [];
    if (byte & 0x01) bits.push("용지 없음");
    if (byte & 0x02) bits.push("뚜껑 열림");
    if (byte & 0x04) bits.push("과열");
    if (byte & 0x08) bits.push("배터리 부족");
    if (byte & 0x10) bits.push("버퍼 가득(일시정지)");
    if (byte & 0x80) bits.push("동작 중");
    if (!bits.length) bits.push(byte === 0 ? "정상 0x00" : `0x${byte.toString(16).padStart(2, "0").toUpperCase()} (미확인 값)`);
    return bits.join(" · ");
  }

  /** 알림 프레임 한 줄 설명 (진단 로그용) */
  function describeFrame(f) {
    const head = hex(f.raw, 12);
    if (f.family === "cat") {
      if (f.cmd === 0xae) {
        const flag = f.payload.length ? f.payload[0] : 0;
        const flow = flag & 0x10 ? "일시정지(버퍼 가득)" : (flag === 0x00 ? "재개(보낼 수 있음)" : "상태");
        return `${head} → 0xAE 흐름제어 ${flow} · ${describeCatStatus(flag)}`;
      }
      if (f.cmd === 0xa3) {
        const flag = f.payload.length ? f.payload[0] : 0;
        return `${head} → 0xA3 상태 ${describeCatStatus(flag)}`;
      }
      if (f.cmd === 0xa8) return `${head} → 0xA8 기기 정보`;
      if (f.cmd === 0xa9) return `${head} → 0xA9 갱신 응답`;
      return `${head} → 0x${f.cmd.toString(16).padStart(2, "0").toUpperCase()} 응답`;
    }
    if (f.cmd === 0xaa) return `${head} → 0xAA 인쇄 완료 보고`;
    if (f.cmd === 0xa1) return `${head} → 0xA1 상태 보고`;
    if (f.cmd === 0xa9) return `${head} → 0xA9 인쇄 요청 접수`;
    return `${head} → 0x${f.cmd.toString(16).padStart(2, "0").toUpperCase()} 응답`;
  }

  root.C15Proto = {
    PROTO_VERSION,
    crc8, buildFrame, catFrame, mxFrame,
    Cat, Mx, Luck,
    CAT_CMD, MX_CMD,
    ROW_BYTES,
    buildCatJob, buildMxw01Job, buildLuckJob,
    isMxw01Name, pickSingleMxw01,
    lsbLinesToMsbRaster, mxw01Raster, reverseByte, chunkify,
    parseFrames, describeCatStatus, describeFrame, hex
  };
})(typeof window !== "undefined" ? window : globalThis);
