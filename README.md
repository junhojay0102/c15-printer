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

## 기능

- **오답 라벨**: `labels.json`에 정의된 프리셋 라벨을 골라 미리보기 후 인쇄
- **전체 이어 뽑기**: 모든 라벨을 점선 구분선과 함께 한 번에 출력
- **직접 쓰기**: 제목·본문을 입력하면 384px 폭에 맞춰 자동 줄바꿈 + 이진화
- **이미지**: 사진·캡처를 384px 흑백으로 변환(문서용 이진화 / 사진용 디더링)
- **384px 저장**: PNG로 내려받아 Fun Print 같은 앱에서 출력
- **Web Bluetooth**: `0x51 0x78`(Cat/FunPrint, C15=MX08) · `0x22 0x21`(MXW01) · `FF00`(LuckPrinter) 중에서
  자동 감지해 전송 (Chrome + HTTPS에서만 동작, iOS 사파리·인앱 웹뷰 미지원)
- **BLE 진단**: 연결하면 서비스·특성 UUID/속성과 프린터 응답(hex)을 로그에 찍고, 바로 위 영역에서
  프로토콜을 수동 선택하거나 **로그 복사**로 통째로 보낼 수 있음

## 새 라벨 추가하기

1. 폭 **384px**, 1-bit(흑백) PNG를 `assets/`에 추가합니다.
2. `labels.json`의 `labels` 배열에 항목을 넣습니다.

```json
{ "id": "label_6", "title": "6. 새 라벨 제목", "file": "assets/label_6.png",
  "width": 384, "height": 457, "description": "384×457px · 1-bit 고대비" }
```

3. `main` 에 커밋하고 `git push origin main && git push origin main:gh-pages` 로 배포합니다.
   서비스 워커가 네트워크 우선이라 캐시를 지울 필요 없이 다음에 앱을 열 때 바로 반영됩니다.

배열 순서가 화면 표시 순서이자 "전체 이어 뽑기" 순서입니다.

## 파일 구성

| 파일 | 역할 |
| --- | --- |
| `index.html` | 앱 화면 + 연결·전송·진단 로그 (모든 경로 상대경로) |
| `protocol.js` | 프린터 패킷 생성·파싱 (Cat 0x5178 / MXW01 0x2221 / LuckPrinter FF00) |
| `labels.json` | 프리셋 라벨 목록 (앱이 fetch, 실패 시 내장 목록 사용) |
| `manifest.json` | PWA 매니페스트 (standalone, 192/512 아이콘) |
| `sw.js` | 서비스 워커 (네트워크 우선 + 캐시 폴백) |
| `assets/label_*.png` | 라벨 이미지 |
| `icon-192.png`, `icon-512.png` | 앱 아이콘 |
| `tools/make_icons.py` | 아이콘 재생성 스크립트 (Pillow) |

## 아이콘 다시 만들기

```bash
python3 tools/make_icons.py   # icon-192.png, icon-512.png 재생성
```
