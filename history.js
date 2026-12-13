/*! C15 라벨 프린터 · 이전 인쇄 기록
 *  localStorage 에 최근 20건만 순환 저장한다. (미리보기 PNG · 제목 · 시각)
 *  저장소는 주입해서 쓴다(window.localStorage 또는 테스트용 가짜 객체).
 */
(function (root) {
  "use strict";

  const KEY = "c15_history_v1";
  const MAX = 20;

  function safeParse(raw) {
    if (!raw) return [];
    try {
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr.filter((x) => x && typeof x.png === "string" && x.png.slice(0, 10) === "data:image");
    } catch { return []; }
  }

  function list(storage) {
    if (!storage) return [];
    try { return safeParse(storage.getItem(KEY)); } catch { return []; }
  }

  function save(storage, arr) {
    storage.setItem(KEY, JSON.stringify(arr));
  }

  function normalize(item) {
    return {
      id: String(item.id || Date.now() + "-" + Math.random().toString(36).slice(2, 8)),
      title: String(item.title || "라벨").slice(0, 60),
      ts: Number(item.ts) || Date.now(),
      png: String(item.png || ""),
      w: Number(item.w) || 384,
      h: Number(item.h) || 0,
      tab: String(item.tab || "")
    };
  }

  /**
   * 새 기록을 맨 앞에 넣는다. 용량 초과면 가장 오래된 것부터 버리고 다시 시도한다.
   * @returns {{ list: Array, dropped: number, entry: object }}
   */
  function add(storage, item) {
    if (!storage) throw new Error("저장소를 쓸 수 없어");
    const entry = normalize(item);
    if (!entry.png) throw new Error("미리보기 이미지가 없어 저장할 수 없어");
    let arr = [entry].concat(list(storage)).slice(0, MAX);
    let dropped = 0;
    for (;;) {
      try {
        save(storage, arr);
        return { list: arr, dropped, entry };
      } catch (e) {
        if (arr.length <= 1) {
          try { storage.removeItem(KEY); } catch { /* 무시 */ }
          throw new Error("브라우저 저장 공간이 부족해 이전 인쇄를 저장하지 못했어.");
        }
        arr = arr.slice(0, arr.length - 1);
        dropped++;
      }
    }
  }

  function remove(storage, id) {
    const arr = list(storage).filter((x) => x.id !== id);
    try { save(storage, arr); } catch { /* 무시 */ }
    return arr;
  }

  function clear(storage) {
    try { storage.removeItem(KEY); } catch { /* 무시 */ }
  }

  /** 제목 자동 만들기: 입력한 제목 → 본문 첫 줄 → 기본값 */
  function titleFrom(texts, fallback) {
    const list_ = Array.isArray(texts) ? texts : [texts];
    for (const t of list_) {
      const s = String(t == null ? "" : t).replace(/\s+/g, " ").trim();
      if (s) return s.slice(0, 30);
    }
    return String(fallback || "라벨").slice(0, 30);
  }

  root.C15History = { KEY, MAX, list, add, remove, clear, titleFrom };
})(typeof window !== "undefined" ? window : globalThis);
