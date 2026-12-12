#!/usr/bin/env python3
"""
C15 오답 라벨 생성기 — 384px 네이티브 · 1-bit · 안티앨리어싱 없음.

기존 라벨은 576px 기준(좌우 여백 68px)으로 만든 이미지를 384px로 줄여 쓴 것이라
본문 폭이 좁고 글자가 작아 203 DPI 열전사 헤드에서 획이 뭉개졌습니다.
이 스크립트는 384px 폭에 좌우 여백 12px(본문 폭 360px)로 처음부터 다시 그립니다.

문법
  ^{...}  위첨자        x^{2}, i^{102}
  _{...}  아래첨자      a_{1}
  **...** 굵게          **12 + 6i**   (가로 2회 겹쳐 그려 굵게 — 카운터가 메워지지 않음)
  \\n      강제 줄바꿈   (자동 줄바꿈은 공백 기준)

실행:  python3 tools/make_labels.py           (assets/label_*.png 덮어쓰기)
       python3 tools/make_labels.py --check   (파일 저장 없이 폭 초과만 보고)
"""
import os
import sys

from PIL import Image, ImageDraw, ImageFont

FONT_PATH = "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.ttf"
FALLBACK_FONTS = [
    "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.ttf",
    "/usr/share/fonts/truetype/noto/NotoSansCJKkr-Regular.otf",
]

W = 384
PAD = 12                 # 좌우 여백
CONTENT_W = W - PAD * 2  # 360

# ---- typography (203 DPI 열전사 기준) ----
TITLE_PT = 23
SUBTITLE_PT = 13
HEAD_PT = 18             # 문항 번호 + [태그]
BODY_PT = 19
BODY_LH = 30             # 본문 줄 간격 (획 사이 여백 확보)
ANSWER_PT = 18
ANSWER_LH = 28
SECTION_PT = 19
SUP_SCALE = 0.66

TOP_PAD = 8
BOTTOM_PAD = 12


def load_font(size):
    path = next((p for p in FALLBACK_FONTS if os.path.exists(p)), None)
    if not path:
        raise SystemExit("한글 폰트를 찾지 못했습니다.")
    return ImageFont.truetype(path, size)


FONTS = {}


def font(size):
    if size not in FONTS:
        FONTS[size] = load_font(size)
    return FONTS[size]


# ---------------------------------------------------------------- rich text
def parse(text):
    """문자열 → [(kind, text)] 런 목록. kind: n | b | sup | sub"""
    runs, buf, bold, i = [], "", False, 0
    while i < len(text):
        if text.startswith("**", i):
            if buf:
                runs.append(("b" if bold else "n", buf))
                buf = ""
            bold = not bold
            i += 2
            continue
        if text.startswith("^{", i) or text.startswith("_{", i):
            if buf:
                runs.append(("b" if bold else "n", buf))
                buf = ""
            kind = "sup" if text[i] == "^" else "sub"
            end = text.find("}", i + 2)
            if end == -1:
                buf += text[i]
                i += 1
                continue
            runs.append((kind, text[i + 2:end]))
            i = end + 1
            continue
        buf += text[i]
        i += 1
    if buf:
        runs.append(("b" if bold else "n", buf))
    return runs


def run_font(kind, size):
    return font(max(9, int(round(size * SUP_SCALE)))) if kind in ("sup", "sub") else font(size)


def run_weight(kind, weight):
    # 위첨자·아래첨자는 작은 글자라 겹쳐 그리면 뭉개지므로 굵게 하지 않는다
    if kind in ("sup", "sub"):
        return 0
    if kind == "b":
        return max(weight, 1)
    return weight


def run_width(draw, run, size, weight):
    kind, txt = run
    if not txt:
        return 0.0
    f = run_font(kind, size)
    return draw.textlength(txt, font=f) + run_weight(kind, weight)


def line_width(draw, text, size, weight=0):
    return sum(run_width(draw, r, size, weight) for r in parse(text))


def split_tokens(text):
    out = []
    for ch in text:
        if ch == "\n":
            out.append(("br", ""))
        elif ch == " ":
            out.append(("space", " "))
        elif out and out[-1][0] == "word":
            out[-1] = ("word", out[-1][1] + ch)
        else:
            out.append(("word", ch))
    return out


def wrap(draw, text, size, max_w=CONTENT_W, weight=0):
    """공백 기준 자동 줄바꿈. 명시 줄바꿈은 강제."""
    lines, cur, cur_w = [], [], 0.0
    for kind, tok in split_tokens(text):
        if kind == "br":
            lines.append("".join(t for _, t in cur).rstrip())
            cur, cur_w = [], 0.0
            continue
        w = line_width(draw, tok, size, weight)
        if kind == "space":
            if not cur:
                continue
            cur.append((kind, tok))
            cur_w += w
            continue
        if cur and cur_w + w > max_w:
            while cur and cur[-1][0] == "space":
                cur.pop()
            lines.append("".join(t for _, t in cur))
            cur, cur_w = [], 0.0
        if not cur and w > max_w:
            part = ""
            for ch in tok:
                if line_width(draw, part + ch, size, weight) > max_w and part:
                    lines.append(part)
                    part = ch
                else:
                    part += ch
            cur = [("word", part)]
            cur_w = line_width(draw, part, size, weight)
            continue
        cur.append((kind, tok))
        cur_w += w
    while cur and cur[-1][0] == "space":
        cur.pop()
    tail = "".join(t for _, t in cur)
    if tail or not lines:
        lines.append(tail)
    return lines


def draw_rich(draw, x, baseline, text, size, weight=0):
    """baseline 기준으로 런을 이어 그린다. weight 만큼 가로로 겹쳐 굵게."""
    cx = x
    for kind, txt in parse(text):
        if not txt:
            continue
        f = run_font(kind, size)
        wt = run_weight(kind, weight)
        by = baseline
        if kind == "sup":
            by -= int(round(size * 0.40))
        elif kind == "sub":
            by += int(round(size * 0.12))
        for k in range(wt + 1):
            draw.text((cx + k, by), txt, font=f, fill=0, anchor="ls")
        cx += draw.textlength(txt, font=f) + wt
    return cx


# ---------------------------------------------------------------- sheet
class Sheet:
    def __init__(self, height=4000):
        self.img = Image.new("1", (W, height), 1)   # 흰색
        self.draw = ImageDraw.Draw(self.img)
        self.y = TOP_PAD

    def hrule(self, thickness=3, dash=False):
        x0, x1 = PAD, W - PAD
        y = self.y
        if dash:
            x = x0
            while x < x1:
                self.draw.rectangle([x, y, min(x + 6, x1), y + 1], fill=0)
                x += 12
            self.y = y + 2
        else:
            self.draw.rectangle([x0, y, x1, y + thickness - 1], fill=0)
            self.y = y + thickness

    @staticmethod
    def baseline_in(y, size, lh):
        asc, desc = font(size).getmetrics()
        return y + int(round((lh + asc - desc) / 2.0))

    def line(self, s, size, weight=0, lh=None, x=None):
        lh = lh or int(round(size * 1.6))
        x0 = PAD if x is None else x
        for ln in wrap(self.draw, s, size, CONTENT_W - (x0 - PAD), weight):
            draw_rich(self.draw, x0, self.baseline_in(self.y, size, lh), ln, size, weight)
            self.y += lh

    def badge(self, label, y_off=0, h=22):
        """굵은 테두리 박스 + 검은 글자 (예: 킬). 열전사에서 흰 글자는 번져 뭉개져서
        반전(검은 바탕) 대신 테두리 박스를 쓴다."""
        f = font(16)
        tw = int(round(self.draw.textlength(label, font=f)))
        w = tw + 14
        y0 = self.y + y_off
        self.draw.rectangle([PAD, y0, PAD + w, y0 + h - 1], outline=0, width=2)
        x0 = PAD + (w - tw) // 2
        by = y0 + h - 6
        self.draw.text((x0, by), label, font=f, fill=0, anchor="ls")
        self.draw.text((x0 + 1, by), label, font=f, fill=0, anchor="ls")
        return PAD + w + 7

    def finish(self):
        self.hrule(3)
        self.y += BOTTOM_PAD
        return self.img.crop((0, 0, W, self.y)).convert("1")


# ---------------------------------------------------------------- label data
LABELS = [
    dict(
        n=1,
        title="공수1 오답 유사유형 ① 복소수",
        sub="58mm 연속용지 · 여백 보정 (1/4)",
        blocks=[
            ("q", "01.", None, "[261124-02 유사 · 사칙연산/실수화]", [
                "(3 - 2i)(2 + 3i) - (1 - √3i)/(√3 + i) 을",
                "a + bi (a, b는 실수) 꼴로 나타내시오.",
            ]),
            ("q", "02.", None, "[261124-07 유사 · z^{2}이 실수 조건]", [
                "복소수 z = (a^{2} - 4) + (a - 3)i 에 대하여",
                "z^{2}이 실수가 되도록 하는 모든 실수 a의",
                "값의 합을 구하시오.",
            ]),
            ("q", "03.", None, "[261126-04 유사 · i의 거듭제곱]", [
                "((1 + i)/(1 - i))^{102} + ((1 - i)/(1 + i))^{102}",
                "의 값을 구하시오.",
            ]),
        ],
    ),
    dict(
        n=2,
        title="공수1 오답 유사유형 ② 이차방정식",
        sub="58mm 연속용지 · 여백 보정 (2/4)",
        blocks=[
            ("q", "04.", None, "[261201-01 유사 · 절댓값 ①]", [
                "방정식 x^{2} - |x - 3| - 9 = 0 의",
                "모든 실근의 합을 구하시오.",
            ]),
            ("q", "05.", None, "[261201-11 유사 · 절댓값 ③]", [
                "방정식 x^{2} + |3x - 9| = 9 의",
                "모든 실근의 합을 구하시오.",
            ]),
            ("q", "06.", None, "[이차방정식 전개 · 인수분해]", [
                "이차방정식 (3x - 1)(2x + 3) = x(x + 6) + 1",
                "의 두 근을 구하시오.",
            ]),
        ],
    ),
    dict(
        n=3,
        title="공수1 오답 유사유형 ③ 근과 계수",
        sub="58mm 연속용지 · 여백 보정 (3/4)",
        blocks=[
            ("q", "07.", None, "[261208-01 유사 · 두 근으로 식 세우기]", [
                "3x^{2} - 5x - 6 = 0 의 두 근 α, β 에 대하여",
                "α - 1, β - 1 을 두 근으로 하고 x^{2}의",
                "계수가 3 인 이차방정식을 구하시오.",
            ]),
            ("q", "08.", None, "[치환방정식 f(ax+b)=0]", [
                "이차방정식 f(x) = 0 의 두 근의 합이 6,",
                "곱이 11 일 때, 이차방정식 f(3x - 1) = 0 의",
                "두 근의 곱을 구하시오.",
            ]),
            ("q", "09.", None, "[261208-04 유사 · 켤레근]", [
                "x^{2} - abx + a + b = 0 의 한 근이 2 - √2i 일 때,",
                "실수 a, b 에 대하여 a^{2} + b^{2} 의 값을",
                "구하시오.",
            ]),
        ],
    ),
    dict(
        n=4,
        title="공수1 오답 유사유형 ④ 접선 · 킬러",
        sub="58mm 연속용지 · 여백 보정 (4/4)",
        blocks=[
            ("q", "10.", None, "[261208-10 유사 · 곡선 밖 접선]", [
                "점 (-2, 5) 를 지나고 이차함수",
                "y = x^{2} - 3x + 1 의 그래프에 접하는",
                "두 직선의 기울기의 곱을 구하시오.",
            ]),
            ("q", "11.", "킬", "[261203-01 변형 · 음의 정수근]", [
                "x 에 대한 이차방정식",
                "x^{2} + (m - 3)x + 3m + 2 = 0 의 두 근이",
                "모두 음의 정수가 되도록 하는",
                "모든 정수 m 의 값의 합을 구하시오.",
            ]),
            ("q", "12.", "킬", "[정사각형 내 정삼각형 심화]", [
                "한 변의 길이가 4 인 정사각형 ABCD 에서",
                "변 AD, CD 위에 각각 점 P, Q 를 잡아",
                "정삼각형 PBQ 를 만들 때,",
                "정삼각형 PBQ 의 넓이를 구하시오.",
            ]),
        ],
    ),
    dict(
        n=5,
        title="공수1 오답 유사유형 · 정답/핵심",
        sub="58mm 연속용지 · 채점용",
        blocks=[
            ("sec", None, "01~06", "[복소수 · 이차방정식]"),
            ("a", "01. **12 + 6i**  ((1-√3i)/(√3+i) = -i)"),
            ("a", "02. **3**  (a=3 또는 a=±2)"),
            ("a", "03. **-2**  (i^{102} + (-i)^{102} = -1 + (-1))"),
            ("a", "04. **-1**  (x≥3 → 3, x<3 → -4)"),
            ("a", "05. **3**  (x≥3 → 3, x<3 → 0)"),
            ("a", "06. **x = -1** 또는 **x = 4/5**"),
            ("sep",),
            ("sec", None, "07~10", "[근과 계수 · 접선]"),
            ("a", "07. **3x^{2} + x - 8 = 0**"),
            ("a", "08. **2**  ((α+1)(β+1)/9 = (11+6+1)/9)"),
            ("a", "09. **28**  (ab=4, a+b=6 → 36-8)"),
            ("a", "10. **25**  (m^{2} + 14m + 25 = 0)"),
            ("sep",),
            ("sec", "킬", "11~12", "[킬러 핵심 풀이]"),
            ("a", "11. **69**"),
            ("a", "(α+3)(β+3)=20, α,β≤-1 → α+3,β+3≤2"),
            ("a", "(-20,-1),(-10,-2),(-5,-4) → m=30,21,18"),
            ("a", "12. **32√3 - 48**"),
            ("a", "AP=CQ=x → 16+x^{2}=2(4-x)^{2} → x=8-4√3"),
            ("a", "s^{2}=128-64√3 → 넓이 (√3/4)s^{2}"),
        ],
    ),
]


def render(spec):
    sh = Sheet()
    # ----- header
    sh.y = TOP_PAD + 2
    sh.hrule(3)
    sh.y += 9
    sh.line(spec["title"], TITLE_PT, weight=2, lh=31)
    sh.line(spec["sub"], SUBTITLE_PT, lh=18)
    sh.y += 3
    sh.hrule(3)
    sh.y += 13

    first = True
    for blk in spec["blocks"]:
        kind = blk[0]
        if kind == "q":
            _, num, badge, tag, lines = blk
            if not first:
                sh.y += 9
                sh.hrule(dash=True)
                sh.y += 11
            first = False
            head_lh = 25
            x = PAD
            if badge:
                x = sh.badge(badge, y_off=1, h=22)
            draw_rich(sh.draw, x, sh.baseline_in(sh.y, HEAD_PT, head_lh),
                      num + " " + tag, HEAD_PT, weight=1)
            sh.y += head_lh + 8
            for ln in lines:
                sh.line(ln, BODY_PT, lh=BODY_LH)
            sh.y += 2
        elif kind == "sec":
            _, badge, num, tag = blk
            first = False
            sec_lh = 27
            x = PAD
            if badge:
                x = sh.badge(badge, y_off=0, h=22)
            draw_rich(sh.draw, x, sh.baseline_in(sh.y, SECTION_PT, sec_lh),
                      num + " " + tag, SECTION_PT, weight=1)
            sh.y += sec_lh + 6
        elif kind == "a":
            sh.line(blk[1], ANSWER_PT, lh=ANSWER_LH)
        elif kind == "sep":
            sh.y += 8
            sh.hrule(dash=True)
            sh.y += 11
        elif kind == "gap":
            sh.y += blk[1]
    return sh.finish()


def check_widths(spec):
    tmp = ImageDraw.Draw(Image.new("1", (10, 10), 1))
    issues = []
    for blk in spec["blocks"]:
        texts = []
        if blk[0] == "q":
            x_off = 41 if blk[2] else 0
            texts = [(blk[1] + " " + blk[3], HEAD_PT, CONTENT_W - x_off, 1)]
            texts += [(ln, BODY_PT, CONTENT_W, 0) for ln in blk[4]]
        elif blk[0] == "a":
            texts = [(blk[1], ANSWER_PT, CONTENT_W, 0)]
        elif blk[0] == "sec":
            x_off = 41 if blk[1] else 0
            texts = [(blk[2] + " " + blk[3], SECTION_PT, CONTENT_W - x_off, 1)]
        for s, size, maxw, wt in texts:
            w = line_width(tmp, s, size, wt)
            if w > maxw:
                issues.append((spec["n"], round(w, 1), maxw, s))
    return issues


def main():
    out_dir = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets"))
    issues, sizes = [], {}
    for spec in LABELS:
        img = render(spec)
        sizes[spec["n"]] = img.size
        issues += check_widths(spec)
        if "--check" not in sys.argv:
            img.save(os.path.join(out_dir, "label_%d.png" % spec["n"]), optimize=True)
        print("label_%d: %dx%d" % (spec["n"], img.size[0], img.size[1]))
    if issues:
        print("\n[폭 초과 → 자동 줄바꿈 발생]")
        for n, w, mx, s in issues:
            print("  label_%d  %.1f > %d  %s" % (n, w, mx, s))
    else:
        print("\n폭 초과 없음 (모든 줄이 본문 폭 안에 들어감)")
    print("\nlabels.json height 값:")
    for n, (w, h) in sizes.items():
        print("  label_%d: width %d, height %d" % (n, w, h))


if __name__ == "__main__":
    main()
