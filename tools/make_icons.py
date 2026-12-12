#!/usr/bin/env python3
"""C15 라벨 프린터 PWA 아이콘 생성 (icon-192.png / icon-512.png).

1024px 마스터를 그린 뒤 LANCZOS 로 축소해 작은 크기에서도 선이 살아 있게 만든다.
글리프는 마스커블 안전 영역(중앙 80%) 안에 둔다.
"""
from PIL import Image, ImageDraw, ImageFilter

S = 1024          # 마스터 크기
SS = 4            # 슈퍼샘플 배수
W = S * SS

TOP = (96, 165, 250)      # #60A5FA
BOTTOM = (29, 78, 216)    # #1D4ED8
INK = (30, 64, 175)       # #1E40AF
SOFT = (191, 219, 254)    # #BFDBFE
WHITE = (255, 255, 255)


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def rounded(draw, box, r, fill):
    draw.rounded_rectangle([v * SS for v in box], radius=r * SS, fill=fill)


def main():
    img = Image.new("RGB", (W, W), TOP)
    d = ImageDraw.Draw(img)

    # 대각선 그라디언트 배경 (마스커블: 모서리까지 꽉 채움)
    for i in range(W):
        t = i / (W - 1)
        d.line([(i, 0), (i, W)], fill=lerp(TOP, BOTTOM, t))
    # 좌상단 은은한 하이라이트
    hl = Image.new("L", (W, W), 0)
    hd = ImageDraw.Draw(hl)
    hd.ellipse([-W * 0.25, -W * 0.35, W * 0.75, W * 0.65], fill=70)
    hl = hl.filter(ImageFilter.GaussianBlur(W * 0.12))
    img = Image.composite(Image.new("RGB", (W, W), WHITE), img, hl.point(lambda v: int(v * 0.45)))
    d = ImageDraw.Draw(img)

    # --- 라벨 용지 (프린터 위에서 나오는 종이) ---
    paper_top, paper_bot = 236, 470
    paper_l, paper_r = 352, 672
    rounded(d, [paper_l, paper_top, paper_r, paper_bot], 22, WHITE)
    # 종이의 인쇄된 줄
    for i, (lw) in enumerate((214, 168, 196)):
        y = 296 + i * 46
        rounded(d, [paper_l + 34, y, paper_l + 34 + lw, y + 20], 10, SOFT)
    # 종이 상단 절취 점선
    x = paper_l + 30
    while x < paper_r - 36:
        rounded(d, [x, paper_top + 22, x + 18, paper_top + 30], 4, SOFT)
        x += 30

    # --- 프린터 본체 ---
    body_top, body_bot = 414, 700
    body_l, body_r = 292, 732
    # 그림자
    sh = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle(
        [body_l * SS, (body_top + 26) * SS, body_r * SS, (body_bot + 30) * SS],
        radius=56 * SS, fill=(15, 23, 42, 90))
    sh = sh.filter(ImageFilter.GaussianBlur(18 * SS))
    img = Image.alpha_composite(img.convert("RGBA"), sh).convert("RGB")
    d = ImageDraw.Draw(img)

    rounded(d, [body_l, body_top, body_r, body_bot], 56, WHITE)
    # 급지 슬롯 (종이가 들어가는 입구)
    rounded(d, [body_l + 46, body_top + 44, body_r - 46, body_top + 76], 16, INK)
    # 출력 트레이
    rounded(d, [body_l + 60, body_bot - 128, body_r - 60, body_bot - 48], 24, SOFT)
    # 상태 LED (인쇄 중을 연상시키는 포인트)
    cx, cy, r = body_r - 92, body_top + 138, 20
    d.ellipse([(cx - r) * SS, (cy - r) * SS, (cx + r) * SS, (cy + r) * SS], fill=(74, 222, 128))
    # 본체 버튼 라인
    rounded(d, [body_l + 60, body_top + 128, body_l + 236, body_top + 148], 10, SOFT)

    img = img.resize((S, S), Image.LANCZOS)
    img.save("tools/icon-master-1024.png", optimize=True)
    img.resize((512, 512), Image.LANCZOS).save("icon-512.png", optimize=True)
    img.resize((192, 192), Image.LANCZOS).save("icon-192.png", optimize=True)
    print("wrote icon-512.png (512,512), icon-192.png (192,192), tools/icon-master-1024.png")


if __name__ == "__main__":
    main()
