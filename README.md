# C15 라벨 프린터

Mertouch **C15** 블루투스 열전사 프린터(58mm / 384도트)로 문제·힌트 라벨과 QR 라벨을 바로 뽑는 웹앱입니다.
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
> ① `index.html` 의 `APP_VERSION`(footer 기본 텍스트 `#app-version`도 같이) — 예: `"1.1.1"` → 화면 `v1.1.1`
> ② `sw.js` 의 `CACHE`(`c15-printer-vN`)와 `CODE_VERSION`(그리고 `index.html` 의
> `<script src="./protocol.js?v=...">` — 캐시 무효화용)
> ③ `protocol.js` 를 고쳤다면 `PROTO_VERSION`(앱 하단 `엔진 v…` 에 표시됨)
>
> 버전은 `주.부.수정` 세 자리(`1.1.1`)로 쓰고, 엔진은 `1.0.2` 처럼 별도로 센다.

## 기능

- **외부 링크 텍스트 프리필(v1.2.1)**: 다른 사이트의 버튼이 `?title=…&body=…`(또는 `?text=…`)로 이 앱을 열면
  `직접 쓰기` 탭의 제목·내용 칸에 그 글자가 채워지고 384px 흑백 미리보기가 바로 뜬다(선택: `&fsize=18`, `&rounds=1`, `&cutline=1`).
  문항 해설은 분리된 페이지 <https://junhojay0102.github.io/answer-plz/?q=LT-21> 에서 보고, 그 화면의
  **🖨️ C15 라벨로 바로 인쇄** 버튼이 이 프리필 주소로 넘어온다. v1.2.3부터는 `?q=G-08`·`?code=LT-15`로 열면
  앱이 `직접 쓰기 > 문제 코드` 모드에서 그 문항을 바로 불러온다.
- **AI로 만들기** (기본 첫 화면): 문제집 사진을 찍어 90° 회전·자르기·스캔 보정한 뒤,
  Gemini Flash(`gemini-3.5-flash-lite` 기본)로 인쇄된 문제 본문만 추리고 20자 이내 한 줄 힌트를 만들어 384px 라벨로 인쇄
  - **유사 변형 출제(v1.2.2)**: 3단계 위의 세그먼트로 **`🔁 유사 변형 출제`(기본)** / **`원본 그대로`** 를 고른다.
    변형 모드에서는 사진 속 문제의 **개념·유형·구조·난이도는 그대로 두고 숫자와 조건만 바꾼 새 문제**를 낸다.
    프롬프트가 **정답을 깔끔한 값(정수·기약분수·간단한 근호)으로 먼저 정하고 조건 숫자를 역산**하게 하며,
    출력 전 **자체 검산**(도형: 삼각부등식·내각 합 180°·피타고라스·닮음, 방정식: 판별식 D ≥ 0·분모 ≠ 0·정수해 개수,
    함수: 교점·최대최소 존재, 확률: 0~1, 원·입체: 반지름 > 0)을 요구하고, 원본과 같은 숫자는 쓰지 않게 한다.
    그래프·도형 JSON도 **바꾼 숫자로 다시 그린다**(그림 속 숫자 = 새 문제 본문 숫자, 정답은 그림에 넣지 않음).
    **정답**은 화면의 `정답` 칸과 `검산:` 줄에서 바로 확인하고(기본은 라벨에 안 찍힘),
    `정답을 라벨 맨 아래 작게 인쇄(스포일러)` 를 켜면 힌트 아래 점선 밑에 작게 붙는다.
    사진이 흐려 유형을 확신할 수 없으면 억지로 만들지 않고 `answer: "확인 필요"` 로 돌려준다.
    고른 출제 모드는 기기에 기억되고(`c15_ai_outmode`), 세그먼트는 `문제 재조판` 모드에서만 보인다.
  - **갤러리식 사진 자르기(v1.1.10, `crop.js`)**: 위·아래·좌·우 % 슬라이더 대신 **사진 위에서 직접 자른다**.
    사진 위에 어두운 마스크 + 밝은 자르기 상자 + 모서리/변 8개 핸들이 뜨고, 상자 안을 끌면 통째로 옮겨지고
    바깥을 끌면 새 영역이 그려진다. 핸들 집기 판정 26px·최소 크기 32px로 손가락 조작에 맞췄고
    `touch-action: none` + `setPointerCapture` 로 드래그 중 페이지가 같이 스크롤되지 않는다.
    `↺/↻ 90°` 로 돌리면 자르기 상자도 사진과 같은 방향으로 같이 돌아가고(지우개 획과 같은 변환),
    `전체 선택` 버튼으로 처음 상태로 돌린다. 상자 아래에 `자르기 930×1240px · 78%` 처럼 잘린 픽셀 크기가 나온다.
    PC에서는 상자를 클릭해 포커스를 준 뒤 **방향키로 1%(Shift+방향키는 크기 조절, Ctrl/⌘는 5%)** 미세조정할 수 있다.
  - 보정 프리셋: 문서 스캔(그림자 제거) / 원본·부드러운 디더링 / 필기 약하게 지우기(강한 대비)
  - **이진화 임계값 슬라이더(60~220)**: 드래그하면 384px 미리보기가 바로 흑백으로 쨍하게 바뀐다.
    조명 얼룩은 국소 평균으로 먼저 걷어 내고, 진한 잉크는 슬라이더와 상관없이 검정으로 남긴다.
    `자동` 버튼을 누르면 선택한 보정 프리셋으로 돌아간다(설정은 기기에 저장).
  - **회독 체크박스**: `□ 1차 □ 2차 □ 3차`를 라벨 우상단에 작게 넣는 토글
  - **✂ 절취선**: 라벨 하단에 가위로 자르기 편한 흑백 절취선을 넣는 토글
  - **흰색 지우개(무료)**: 보정 영역 사진 위를 손가락·마우스로 문질러 낙서·필기를 흰색으로 덮어 지운다.
    굵기 얇게/보통/굵게, 되돌리기(Undo), 초기화. 획은 사진(회전 좌표)에 붙어 있어 회전·자르기·프리셋을 바꿔도 위치가 맞는다.
    문지르는 동안 **원본(지우개 화면)과 흑백(라벨) 미리보기가 같은 자리를 동시에 흰색으로** 바뀌고(좌표·굵기 변환),
    손을 떼면 사진에서 다시 계산해 두 화면이 같은 결과로 맞춰진다.
  - **지운 자리에 검은 테두리가 생기지 않는다(v1.2.5)**: 흰색을 칠한 사진을 그대로 이진화하면 흰 영역이 국소 평균을
    밝혀 주변 종이가 굵은 검은 테두리로 번졌다(문서 스캔·디더링에서 심함). 이제 이진화·대비·디더링은 **지우기 전** 자른 사진으로
    하고, 모든 필터가 끝난 마지막에 지운 자리만 순백으로 덮는다(`erase.js` `maskWhite`·`scanMasked`). 라벨 384px로 줄이면서
    경계가 다시 번지므로 라벨 크기에서 한 번 더 덮는다 — 지운 경계에 검은 픽셀이 1px도 남지 않는다(회귀 테스트로 고정).
  - **AI 그래프·도형 자동 그리기(`graph.js`)**: 문제에 그래프·도형이 있으면 Gemini가 SVG 픽셀이 아니라
    **수학 설계도 JSON**(`type`·`xRange`·`yRange`·`functions`·`asymptotes`·`points`·`segments`·`circles`·`polygons`·`labels`·`sourceBox`)을
    돌려주고, 앱이 384px 흑백 감열지용으로 직접 계산해 그린다(축 2px · 곡선 2.5px · 보조선 1.5px · 라벨 13px 굵게).
    수식은 `eval` 없이 안전한 파서(숫자·x·+ - * / ^·괄호·sin/cos/tan/sqrt/abs/ln/log)로만 계산한다.
    라벨 순서는 **문제 텍스트 → 그래프/도형 → 힌트/절취선**이고, 미리보기 아래
    **'원본 사진 그림으로 바꾸기'**(AI 도형 ↔ 사진의 그림 부분, `sourceBox` 크롭) 버튼으로 한 번에 되돌린다.
    **정답 스포일러 방지**: AI는 원본 사진 그림을 사실상 그대로 베껴 오는 수준으로만 옮기고(문제를 풀어 계산한 값·좌표를 라벨에 넣지 않음),
    축 눈금 숫자는 `showTicks`(별칭 `showTickLabels`)가 **켜져 있을 때만** 찍는다. 기본값은 `false`라 원본에 눈금이 없는 문제에서는
    `showAxes: true`여도 축 화살표·원점 `O`·`x`·`y`만 나오고 `-2`, `2` 같은 절편 숫자는 나오지 않는다(모눈도 `showGrid: false`면 안 그린다).
  - Gemini API 키는 앱 안 접이식 설정에서 입력하고 **브라우저 localStorage 에만** 저장(파일·저장소에 없음)  - **키 설정창은 키가 있으면 숨김(v1.1.6)**: 이 기기에 Gemini·WaveSpeedAI 키가 저장되어 있으면
    해당 `Gemini API 키 설정`·`WaveSpeedAI API 키 설정` 접이식이 화면에서 사라져 한 단계 줄어든다(키가 비어 있을 때만 보인다).
    저장·삭제·백업 불러오기 직후 바로 반영되고, 유료 복원의 **사용량·잔액 한 줄과 실행 버튼은 설정창 바깥**에 남아 그대로 쓴다.
    키를 고치거나 지우거나 다른 기기 백업을 불러올 때는 주소 뒤에 **`?keys=1`** 을 붙여 열면
    이번 로드에서만(1회성) 키가 있어도 두 설정창을 펴서 보여 준다 → <https://junhojay0102.github.io/c15-printer/?keys=1>.
    설정창 안의 장문 안내는 걷어내고 **키 입력·저장/삭제, 암호화 백업 불러오기/만들기, 발급 링크 한 줄**만 남겼다.
  - **키 암호화 백업창도 키가 있으면 숨김(v1.1.10)**: 이 기기에 키가 하나라도 저장되어 있으면
    `🔐 키 암호화 백업·불러오기` 접이식이 평소 화면에서 사라진다. 백업하거나 다른 기기 키를 불러올 때만
    주소 뒤에 **`?backup=1`**(또는 `#backup`) 일회성 링크를 붙여 열면 그 창만 펴서 내려 준다
    → <https://junhojay0102.github.io/c15-printer/?backup=1>. 키가 하나도 없는 새 기기에서는 그대로 보인다(백업 불러오기용).
  - **모델 자동 폴백**: 404(모델 없음)·429(한도)·400/403 의 `no longer available`·`deprecated`·`permission` 등이면
    `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → `gemini-3.6-flash` → `gemini-flash-latest` 순서로 자동 재시도.
    3.x 에서 deprecated 인 `temperature`·`topP`·`topK`·`thinkingConfig`(thinking_budget)는 보내지 않는다.
  - **🔐 키 백업·불러오기(`keys.enc.json`)**: 저장된 Gemini·WaveSpeedAI 키를
    비밀번호(10자 이상)로 암호화해 한 파일로 내려받거나 클립보드로 복사한다.
    암호는 **PBKDF2-HMAC-SHA256 600,000회 + salt 16B → AES-256-GCM + iv 12B** (순수 Web Crypto, 외부 라이브러리 없음).
    파일 형식은 `{"v":1,"alg":"PBKDF2-SHA256-600000/AES-256-GCM","salt":"…","iv":"…","ct":"…"}` 한 줄 JSON.
    만든 파일을 저장소 루트에 올려 두면 앱이 `./keys.enc.json` 을 조용히 확인(404는 정상)하고,
    **키가 하나도 없는 새 기기로 처음 열면 이 파일을 자동으로 찾아 암호화 백업 불러오기 칸(비밀번호 입력)을 바로 펴 준다.**
    불러와서 키를 저장하면 그때부터 키 설정창은 숨겨진다. 붙여넣기 칸으로도 복호화할 수 있다.
    서비스 워커는 `keys.enc.json` 을 프리캐시·캐시하지 않고 항상 네트워크에서 읽는다(파일이 바뀔 수 있으므로).
  - **비학습 질문 차단(v1.2.4)**: Gemini로 가는 모든 프롬프트(문제 재조판·유사 변형·힌트) **맨 앞**에 학습 전용 가드레일이 붙는다.
    학습과 무관한 사진·질문(일상 대화·잡담·게임·연예·코딩·장난 등)이면 문제를 만들지 않고 거절 JSON만 돌려준다
    (`{"problem": "학습과 관련된 문제만 도울 수 있어요.", ...}`, 힌트만 모드는 `{"hint": …}`).
    앱은 그 답을 라벨에 넣지 않고 상태줄에 안내만 띄운다(`C15Gemini.isRefusal`). 문제집·학습지 사진은 학습이므로,
    영어·과학·국어 지문이 섞여 있어도 거절하지 않게 프롬프트에 명시해 오탐을 막았다.
  - 출력 전에 추출된 문제·힌트를 직접 고칠 수 있고, `문제 재조판` / `사진 + 힌트` / `AI 이미지 복원` 세 모드
    (v1.2.3에서 `영단어장` 모드는 걷어냈다 — 단어·뜻 추출 프롬프트와 `words.js`·`직접 쓰기 > 영단어` 모두 제거).
  - **AI로는 흑백 라벨이 아니라 컬러 원본을 보낸다(v1.2.5)**: 예전에는 이진화한 384px 흑백 라벨을 Gemini에 넘겨
    수학 지수·밑·작은 기호가 뭉개졌다. 이제 `AI로 만들기`(Gemini)와 `AI 이미지 복원`(WaveSpeedAI) 모두
    **자르기·회전·지우개만 반영된 원본색 사진**(긴 변 1600px·1536px JPEG)을 보낸다(`ed.colorPayload`).
- **AI 이미지 복원 (도형·복잡한 수식용 · 유료 선택)**: 세 번째 모드에서만 유료 모델을 쓴다.
  현재 회전·자르기된 사진을 보내 손글씨·보조선·채점 표시만 지우고 인쇄된 문제·수식·도형은 그대로 흰 배경에 복원한 뒤
  384px 흑백 라벨로 바꾼다. 원하면 무료 Gemini 힌트를 아래에 덧붙일 수 있다.
  무료 Gemini 섹션과 같은 양식으로 **`WaveSpeedAI API 키 설정 (가입 시 $1 무료 · GPT Image 2.5 · 약 57원/장)` 접이식 + 실행 버튼 + 사용량 한 줄**만 두고,
  모델 드롭다운과 장단점 카드는 없앴다(모델은 `ws25m` 고정).

  | 모델 | 제공자·결제 | 1장당 예상 | 장점 | 단점 |
  | --- | --- | --- | --- | --- |
  | GPT Image 2.5 Medium (`openai/gpt-image-2.5-flare/edit`) | WaveSpeedAI · 가입 $1 무료 · 만료 없음 | 57원 | 복잡한 필기 제거 지시·한글 보존 좋음 | 무료 $1(약 25장)을 쓰면 충전 필요 |

  - **v1.2.4: 복원 프롬프트도 학습 자료 전용** — 고정 프롬프트 맨 앞에
    "이 작업은 오직 학습지·시험지·교과서·노트의 수학/교과 문제에서 손글씨·낙서를 제거해 깨끗한 문제 원본을 복원하기 위한 것이다.
    학습 자료가 아닌 사진은 불필요한 변형 없이 그대로 유지하라." 를 넣어, 학습 자료가 아닌 사진은 손대지 않게 했다.
  - **v1.1.5부터 유료 복원은 fal.ai 대신 WaveSpeedAI 로 보낸다.** (v1.1.4에서 DeepInfra·Qwen·FLUX.2 Pro 모델과
    DeepInfra 키 입력칸을 이미 걷어냈다) 심한 낙서·보조선이 있는 문제 한두 장에 쓰는 용도다.
  - 1장당 예상은 WaveSpeedAI 공식 단가(모델 페이지 확인 · medium · 1k · 참조 1장 `$0.039`)에
    **환율 1,325원/$ · 부가세 10%**를 더한 추정치다(약 57원).
  - 키가 없으면 실행 대신 **"유료 API 키 설정 필요"** 안내만 띄우고 호출하지 않는다. 실행 전 금액 확인창이 뜬다.
  - 키는 WaveSpeedAI(`c15_wavespeed_key`) 하나만 **localStorage 에만** 저장
  - WaveSpeedAI 는 **비동기 작업**이다:
    1. `POST https://api.wavespeed.ai/api/v3/media/upload/binary` (multipart `file`, `Authorization: Bearer …`)
       → `data.download_url` — GPT Image 의 `images` 는 **이미지 URL 만** 받아서 사진을 먼저 올린다(올린 파일은 7일 뒤 삭제).
    2. `POST https://api.wavespeed.ai/api/v3/openai/gpt-image-2.5-flare/edit`
       (JSON: `prompt` · `images:[download_url]` · `quality:medium` · `resolution:1k` · `output_format:png` · `enable_base64_output:true`)
       → `data.id`
    3. `GET https://api.wavespeed.ai/api/v3/predictions/{id}/result` 를 **2초 간격**(최대 3분)으로 폴링. `data.status` 가
       `completed` 면 `data.outputs[0]` 이 base64(또는 URL)이고, `failed`/`cancelled`/`timeout`/`deleted` 는 실패다.
       429·5xx·끊김은 폴링을 이어 가고, 제출 요청은 **자동 재시도하지 않는다**(작업이 이미 만들어졌을 수 있어 두 번 청구될 수 있음).
  - **WaveSpeedAI 잔액·사용량 연동**: 공식 `GET https://api.wavespeed.ai/api/v3/balance` → `data.balance`(USD)를 읽어
    키를 저장할 때와 복원이 끝난 직후 자동으로 조회하고(잔액 확인 버튼도 있음), 남은 금액과 약 몇 장인지 보여 준다.
    복원 패널 아래 한 줄은 **`이 기기 유료 복원 N회 · 누적 약 N원 · WaveSpeedAI 잔액 $X.XX`** 로 함께 갱신된다.
  - **1회 비용 기록**: 공식 문서의 prediction result 응답에는 비용 필드가 없다(문서 필드는 id·model·outputs·urls·status·
    created_at·error·timings). 그래서 응답에 `cost`/`cost_usd`/`billing.cost` 같은 값이 실려 오면 그 값을 쓰고,
    없으면 모델 단가(`$0.039`)를 환율 1,325원/$ · 부가세 10%로 환산해 기록한다. 정확한 실제 청구 내역은
    `POST /api/v3/user/usage_stats`(날짜별·모델별 `total_cost`, 성공분만)나 청구 API(`/billings`)로 볼 수 있지만
    집계가 늦게 갱신되고 팀에서는 역할 제한이 있어 실시간 표시에는 쓰지 않는다.
  - 잔액 조회가 키 오류·네트워크로 실패하면 **지어내지 않고** `wavespeed.ai/top-up` 링크와 이 기기 사용 횟수·누적 금액만 남긴다.
    (공식 잔액 API가 있고 브라우저 CORS도 열려 있어 수동 잔액 입력은 두지 않았다.)
  - 키 발급 `https://wavespeed.ai/accesskey` · 충전 `https://wavespeed.ai/top-up` · 이력 `https://wavespeed.ai/history`
  - 브라우저 직접 호출: 두 주소 모두 `access-control-allow-origin: *` (확인함). 커스텀 헤더는
    `Authorization: Bearer …` 와 `Content-Type: application/json` 만 쓴다(사진 업로드는 FormData 가 boundary 를 정하게 둔다).
- **이미지**: 사진·캡처를 회전·자르기·보정(문서/디더링/필기 지우기)하고 같은 지우개로 지워 384px 흑백으로 인쇄.
  보정 영역의 **이진화 임계값 슬라이더(60~220)** 로 흑백을 실시간으로 조절할 수 있다.
- **직접 쓰기**: 제목·본문을 384px 폭에 자동 줄바꿈 + 이진화, 같은 탭 안에서 **텍스트**·**QR 라벨**·**문제 코드(QR 스캔)** 세 모드
  - **문제 코드(QR 스캔) (v1.2.3)**: 문제집에 붙은 문제 QR(`https://junhojay0102.github.io/answer-plz/?q=G-08`)을
    **후면 카메라로 찍거나**(`getUserMedia` + `BarcodeDetector('qr_code')`, 미지원 브라우저는 vendored **jsQR** 폴백)
    **찍어 둔 사진에서 읽거나**, 코드(`G-08` · `LT-15`)를 직접 적으면
    <https://junhojay0102.github.io/answer-plz/> 의 공개 데이터(`wb1_solutions.json` · `solutions.json`)에서
    그 문항의 **제목·해설(`labelBody`)·문제 원문·정답·도형 그림**을 불러와 바로 라벨로 만든다.
    `해설 라벨` / `문제 본문` 전환, 글자 크기(15~30px), ✂ 절취선, 도형 그림 포함 토글. 코드 규칙·데이터 경로는 `qscan.js` 하나에 모여 있다.
  - 라벨에 `□ 1차 □ 2차 □ 3차` 회독 체크와 하단 ✂ 절취선을 넣는 토글
  - **수식(위첨자·아래첨자·세로 분수)**: AI가 뽑은 문제든 직접 쓴 글이든 `x^2` · `2^10` · `x^{-1}` · `a_1` · `(x+1)/(x-1)` ·
    `\frac{a}{b}` · `1/2` 을 실제 위첨자·아래첨자·가로선 분수로 그린다(지수 12px 이상, 분수 13px 이상, 분수선 2px).
    날짜 `2026/12/13` · URL · `1/2/3` · `남/여` · `A/B` 처럼 수식이 아닌 슬래시는 건드리지 않는다.
    분수·지수가 들어간 줄은 줄 높이를 그만큼 늘려 위아래가 겹치지 않고, 384px 폭에서 수식 단위로 줄바꿈한다.
- **이전 인쇄**: 인쇄할 때마다 미리보기·제목·시각을 `localStorage`에 최근 20건 순환 저장,
  카드를 눌러 미리보기 / **다시 인쇄** / **PNG 저장** / 삭제
- **384px 저장**: PNG로 내려받아 Fun Print 같은 앱에서 출력
- **Web Bluetooth**: `0x51 0x78`(Cat/FunPrint, C15=MX08) · `0x22 0x21`(MXW01) · `FF00`(LuckPrinter) 중에서
  자동 감지해 전송 (Chrome + HTTPS에서만 동작, iOS 사파리·인앱 웹뷰 미지원)
- **MXW01 자동 연결**: `navigator.bluetooth.getDevices()` 로 이미 허용·페어링된 기기를 먼저 보고
  이름이 `MXW01` 인 기기가 **딱 1대**면 시스템 선택 팝업 없이 바로 `gatt.connect()` 를 시도한다.
  0대·2대 이상이거나 연결에 실패하면 기존 선택 팝업으로 자연스럽게 넘어간다(`기기 선택` 버튼으로 직접 고를 수도 있다).
  안드로이드 앱(`c15-printer-android`)은 네이티브 스캔 결과에 MXW01 이 1대면 같은 방식으로 선택 다이얼로그를 건너뛴다.
- **버전 · 진단 코드**: 화면 맨 아래에 `v1.1.10` 과 `엔진 v1.0.2` 가 보이고, 옆의 **진단 코드 복사**를 누르면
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
python3 tools/test_mxw01_raster.py   # 래스터 방향·패딩·Cat/Luck 무변경 + 키 설정창 숨김 판단 검증 (quickjs, Pillow 필요)
python3 tools/test_features.py       # QR·스캔 보정·이진화·문제 코드 파싱·QR 디코드(jsQR)·수식·그래프·지우개·Gemini·AI 복원·이전 인쇄·키 설정창·버전/탭 구성 (quickjs)
```

`test_features.py` 는 `qrcode` 가 있으면 QR 행렬을 표준 구현과 통째로 대조하고(버전 1~40 · ECC 4종 · 마스크 8종),
`opencv-python-headless` 가 있으면 만든 QR을 실제로 스캔해 글자가 돌아오는지까지 확인한다(없으면 건너뜀).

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

## 저장된 오답 라벨 프리셋 (은퇴)

`v2026.12.13.3` 부터 앱은 **AI로 만들기 · 이미지 · 직접 쓰기 · 이전 인쇄** 4개 흐름만 씁니다.
예전 `공수1 오답` 프리셋(`labels.json` · `assets/label_1~5.png`)은 저장소에는 남아 있지만
앱 화면에는 나오지 않고 fetch 하지도 않습니다(서비스 워커 프리캐시에서도 제외).
같은 용도는 **이전 인쇄** 탭(최근 20건)이 대신합니다.

## 파일 구성

| 파일 | 역할 |
| --- | --- |
| `index.html` | 앱 화면 + 연결·전송 + 진단 코드 생성 (모든 경로 상대경로, 버전은 `APP_VERSION`) |
| `qr.js` | QR 코드 생성기 (바이트 모드 · 버전 1~40 · ECC L/M/Q/H · DOM 없음) |
| `scan.js` | 사진 스캔 보정 (90° 회전 · % 자르기 · 적응형 이진화/디더링 · 임계값 이진화 · 384px 변환) |
| `qscan.js` | 문제 코드(QR 스캔) — 코드·QR 주소 파싱 · answer-plz 데이터 선택/문항 찾기 · 라벨 제목·본문 · jsQR 폴백 · DOM 없음 |
| `jsqr.js` | QR 디코더 폴백 (jsQR 1.4.0 vendored · Apache-2.0 · BarcodeDetector 없는 브라우저용) |
| `math.js` | 수식 렌더러 (위첨자·아래첨자·가로선 분수 파싱 · 레이아웃 · 줄바꿈 · DOM 없음) |
| `gemini.js` | Gemini Flash REST 호출 (프롬프트 · 유사 변형 출제 프롬프트 · JSON 파싱 · 한국어 오류 · 모델 폴백) |
| `erase.js` | 흰색 지우개 브러시 (획 좌표 · 흰색 칠하기 · Undo · 회전·라벨 좌표 변환 · 마지막 순백 마스킹(`maskWhite`·`scanMasked`) · DOM 없음) |
| `restore.js` | 유료 AI 복원 (WaveSpeedAI GPT Image 2.5 Flare Edit 업로드·제출·폴링 · 오류 안내 · 잔액 조회 · 기기 사용량) |
| `graph.js` | AI 그래프·도형 설계도 → 384px 그리기 (안전한 수식 파서 · normalize · plan · Canvas draw · 사진 크롭 상자) |
| `history.js` | 이전 인쇄 기록 (localStorage 최근 20건 · 용량 초과 시 오래된 것부터 폐기) |
| `tools/decode_diag.py` | 앱에서 복사한 `C15D1.` 진단 코드를 JSON으로 푸는 스크립트 |
| `tools/test_mxw01_raster.py` | MXW01 래스터 방향(좌우 반전)·키 설정창 숨김 판단 단위 테스트 — QuickJS로 `protocol.js`·`keys.js`를 그대로 불러 검증 |
| `tools/test_features.py` | QR·스캔 보정·이진화 임계값·문제 코드 파싱/QR 디코드·Gemini 파싱·이전 인쇄·키 설정창 숨김·버전/탭 구성 테스트 (qrcode/OpenCV 있으면 대조·실스캔까지) |
| `protocol.js` | 프린터 패킷 생성·파싱 (Cat 0x5178 / MXW01 0x2221 / LuckPrinter FF00) |
| `labels.json` · `assets/label_*.png` | 예전 오답 프리셋 (앱에서는 이제 쓰지 않음, 기록용으로만 남김) |
| `manifest.json` | PWA 매니페스트 (standalone, 192/512 아이콘) |
| `sw.js` | 서비스 워커 (HTML/JS/JSON 은 `no-store` 네트워크 우선 + 캐시 폴백) |
| `icon-192.png`, `icon-512.png` | 앱 아이콘 |
| `tools/make_icons.py` | 아이콘 재생성 스크립트 (Pillow) |
| `tools/make_labels.py` | 라벨 5장 생성기 (384px 네이티브 · 1-bit · 문항 텍스트 포함) |

## 아이콘 다시 만들기

```bash
python3 tools/make_icons.py   # icon-192.png, icon-512.png 재생성
```
