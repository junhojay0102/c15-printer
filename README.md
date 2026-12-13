# C15 라벨 프린터

Mertouch **C15** 블루투스 열전사 프린터(58mm / 384도트)로 오답 라벨을 바로 뽑는 웹앱입니다.
GitHub Pages에서 standalone PWA로 설치해 쓸 수 있습니다.

- 앱: <https://junhojay0102.github.io/c15-printer/>
- 설치: 안드로이드 크롬에서 위 주소를 연 뒤 메뉴 → **앱 설치**(또는 홈 화면에 추가)

> **배포는 `gh-pages` 브랜치가 소스입니다.** GitHub 저장소 설정상 Pages 가 `gh-pages` 루트를
> 배포하므로, `main` 에 커밋한 뒤 아래 한 줄로 배포합니다(둘 다 같은 내용이 됩니다).
>
> ```bash
> git push origin main && git push origin main:gh-pages
> ```

> **버전 올리기**: 세 곳을 함께 올린다.
> ① `index.html` 의 `APP_VERSION`(footer 기본 텍스트 `#app-version`도 같이)
> ② `sw.js` 의 `CACHE`(`c15-printer-vN`)와 `CODE_VERSION`(그리고 `index.html` 의
> `<script src="./protocol.js?v=...">` — 캐시 무효화용)
> ③ `protocol.js` 를 고쳤다면 `PROTO_VERSION`(앱 하단 `엔진 …` 에 표시됨)

## 기능

- **오답 라벨**: `labels.json`에 정의된 프리셋 라벨을 골라 미리보기 후 인쇄
- **전체 이어 뽑기**: 모든 라벨을 점선 구분선과 함께 한 번에 출력
- **직접 쓰기**: 제목·본문을 입력하면 384px 폭에 맞춰 자동 줄바꿈 + 이진화
- **이미지**: 사진·캡처를 384px 흑백으로 변환(문서용 이진화 / 사진용 디더링)
- **384px 저장**: PNG로 내려받아 Fun Print 같은 앱에서 출력
- **Web Bluetooth**: `0x51 0x78`(Cat/FunPrint, C15=MX08) · `0x22 0x21`(MXW01) · `FF00`(LuckPrinter) 중에서
  자동 감지해 전송 (Chrome + HTTPS에서만 동작, iOS 사파리·인앱 웹뷰 미지원)
- **버전 · 진단 코드**: 화면 맨 아래에 `v2026.12.13.2`(+ 엔진 버전)가 보이고, 옆의 **진단 코드 복사**를 누르면
  앱 버전·프로토콜·기기명·GATT 서비스/특성·마지막 인쇄 결과·프린터 응답 hex(최근 5건)·에러가
  `C15D1.<base64url>` 한 줄로 복사됨 (큰 로그창은 없음). 받은 코드는 아래처럼 풀면 된다.

```python
import base64, json, zlib

code = "C15D1...."                       # 채팅에 붙여 넣은 코드
raw = base64.urlsafe_b64decode(code.split(".", 1)[1] + "==")
try:
    data = json.loads(zlib.decompress(raw, -15).decode("utf-8"))   # c: "d"
except zlib.error:
    data = json.loads(raw.decode("utf-8"))                        # c: "n" (무압축 폴백)
print(json.dumps(data, ensure_ascii=False, indent=2))
```

`tools/decode_diag.py` 에 같은 기능을 스크립트로 넣어 두었다 (`python3 tools/decode_diag.py "C15D1...."`).

## MXW01 래스터 방향 (그대로 보낸다 — 순서·비트 모두 유지)

MXW01(`22 21`) 하드웨어는 래스터 한 줄 48바이트를 **왼쪽(`byte 0`) → 오른쪽(`byte 47`) 순서**로 받고,
바이트 안에서도 **bit0 이 왼쪽 픽셀(LSB-first)** 이다. `buildRows()` 가 이미 `row[0]`=왼쪽,
`1 << 0`=`x=0`(왼쪽) 으로 만들므로 `mxw01Raster()` 는 **바이트 순서도 비트도 뒤집지 않고
`line[i]` 를 그대로 복사**한다(`raster[i] = line[i]`).

- `v2026.12.12.3`~`.4`: 바이트 순서만 뒤집어(`raster[47-i] = line[i]`) 글자 모양은 맞았지만 문장이
  오른쪽→왼쪽으로 찍혔다(사진으로 확인). 그 전 `v2026.12.12.2` 는 반대로 비트만 반전해 거울상이 됐다.
- Cat(`0x5178`)·LuckPrinter(`FF00`) 경로는 기존 방식(`lsbLinesToMsbRaster`, 비트 반전) 그대로다.

```bash
python3 tools/test_mxw01_raster.py   # 래스터 방향·패딩·Cat/Luck 무변경 검증 (quickjs, Pillow 필요)
```

## MXW01 전송 속도 (긴 용지 버퍼 넘침)

`384×2764px` 전체 연속용지처럼 긴 라벨은 데이터가 `136KB` 남짓이다. 예전엔 `240B` 씩 `15ms` 간격
(약 16KB/s)으로 밀어 넣어서 프린터 버퍼가 넘쳤고, `0xAE` 흐름제어가 쏟아지다 `569묶음` 중 `461`에서
조기 `0xAA` 가 오며 뒷부분이 잘렸다.

`v2026.12.13.2` 부터는 `120B` 씩 `25ms` 간격(약 4.8KB/s)으로 보낸다. 공개 MXW01 구현 실측
(JoshBothell/MXW01-ThermalPrinterDriver — "15ms breaks, 20ms works, 25ms safe",
meowprint — `chunk_size=120`·`pacing=25ms`)과 맞춘 값이다. 2764px 한 장이면 약 30초 걸린다.

- `index.html` `MXW01_CHUNK_DELAY_MS = 25`, `protocol.js` `buildMxw01Job` 기본 `chunkSize = 120`
- 완료 보고(`0xAA`) 대기 타임아웃 `1500ms → 8000ms` (긴 용지는 전송 자체가 길어서)

MXW01(`AE02`) 응답은 끝바이트가 `0xFF` 가 아니라 `0x00` 인 경우가 있어(실측
`22 21 AA 00 03 00 FC F5 7C 00`) `parseFrames()` 가 `7+len`(끝바이트 생략) 로도 한 번 더 읽고,
`index.html` 은 raw 바이트에서 `22 21 AA` 를 직접 찾아 완료로 인정한다.

```bash
python3 tools/test_mxw01_raster.py   # 래스터 방향·묶음 크기·응답 파싱·Cat/Luck 무변경 검증
```

## 인쇄 농도 (열전사 번짐)

`인쇄 농도` 셀렉트는 프로토콜별로 이렇게 매핑된다.

| UI | MXW01 가열 농도(`0xA2`) | Cat 에너지(`0xAF`) | Luck 밀도 |
| --- | --- | --- | --- |
| 연하게 (선명) | 52 | 9000 | 0 |
| 보통 (기본) | 68 | 14000 | 1 |
| 진하게 | 88 | 19000 | 2 |

MXW01 문서 기본값은 `0x5D`(93)이지만 1-bit 글씨가 열전사지에서 번져 인접 획과 겹쳐 보여
52/68/88 로 낮췄다. 흐리면 **진하게**로 한 단계 올리면 된다.

## 새 라벨 추가하기

1. 폭 **384px**, 1-bit(흑백) PNG를 `assets/`에 추가합니다.
2. `labels.json`의 `labels` 배열에 항목을 넣고, **파일 맨 위 `version` 값을 하나 올립니다**
   (이미지 주소에 `?v=<version>` 이 붙어 브라우저·서비스 워커 캐시를 건너뜁니다).

```json
{ "id": "label_6", "title": "6. 새 라벨 제목", "file": "assets/label_6.png",
  "width": 384, "height": 464, "description": "384×464px · 1-bit 고선명" }
```

3. `main` 에 커밋하고 `git push origin main && git push origin main:gh-pages` 로 배포합니다.
   서비스 워커가 `index.html`·`protocol.js`·`labels.json` 을 `no-store` 로 받고, 새 워커가
   활성화되면(`controllerchange`) 앱이 스스로 한 번 새로고침하므로 캐시를 지울 필요가 없습니다.

> **라벨 이미지는 손으로 그리지 않고 `tools/make_labels.py` 로 만든다.** 384px 네이티브,
> 좌우 여백 12px(본문 폭 360px), 1-bit(안티앨리어싱 없음), 제목 23px·본문 19px.
> 문항 텍스트는 이 스크립트의 `LABELS` 데이터에 있으니 문구를 고칠 때는 여기를 고치고 다시 돌린다.
>
> ```bash
> python3 tools/make_labels.py          # assets/label_1~5.png 재생성 + 높이 출력
> python3 tools/make_labels.py --check  # 저장 없이 폭 초과만 확인
> ```
>
> 높이가 바뀌면 `labels.json` 의 `height` 값도 같이 맞춘다.

배열 순서가 화면 표시 순서이자 "전체 이어 뽑기" 순서입니다.

## 파일 구성

| 파일 | 역할 |
| --- | --- |
| `index.html` | 앱 화면 + 연결·전송 + 진단 코드 생성 (모든 경로 상대경로, 버전은 `APP_VERSION`) |
| `tools/decode_diag.py` | 앱에서 복사한 `C15D1.` 진단 코드를 JSON으로 푸는 스크립트 |
| `tools/test_mxw01_raster.py` | MXW01 래스터 방향(좌우 반전) 단위 테스트 — QuickJS로 `protocol.js`를 그대로 불러 검증 |
| `protocol.js` | 프린터 패킷 생성·파싱 (Cat 0x5178 / MXW01 0x2221 / LuckPrinter FF00) |
| `labels.json` | 프리셋 라벨 목록 (앱이 fetch, 실패 시 내장 목록 사용) |
| `manifest.json` | PWA 매니페스트 (standalone, 192/512 아이콘) |
| `sw.js` | 서비스 워커 (HTML/JS/JSON 은 `no-store` 네트워크 우선 + 캐시 폴백) |
| `assets/label_*.png` | 라벨 이미지 |
| `icon-192.png`, `icon-512.png` | 앱 아이콘 |
| `tools/make_icons.py` | 아이콘 재생성 스크립트 (Pillow) |
| `tools/make_labels.py` | 라벨 5장 생성기 (384px 네이티브 · 1-bit · 문항 텍스트 포함) |

## 아이콘 다시 만들기

```bash
python3 tools/make_icons.py   # icon-192.png, icon-512.png 재생성
```
