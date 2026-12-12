#!/usr/bin/env python3
"""C15 라벨 프린터 앱의 진단 코드(C15D1.…)를 JSON으로 푼다.

앱 화면 맨 아래 '진단 코드 복사'로 받은 한 줄을 그대로 넣으면 된다.

    python3 tools/decode_diag.py "C15D1.eJx..."
    pbpaste | python3 tools/decode_diag.py        # macOS
    xclip -o | python3 tools/decode_diag.py       # Linux

형식: "C15D1." + base64url( deflate-raw(JSON) )   ※ 압축 불가 브라우저는 무압축(JSON) 폴백
"""
import base64
import json
import sys
import zlib

PREFIX = "C15D1."


def decode(code: str) -> dict:
    code = code.strip()
    if code.startswith(PREFIX):
        body = code[len(PREFIX):]
    else:  # 접두사 없이 붙여 넣은 경우도 받아 준다
        body = code.split(".", 1)[1] if code.startswith("C15D") and "." in code else code
    body = "".join(body.split())  # 줄바꿈·공백 제거
    body += "=" * (-len(body) % 4)
    raw = base64.urlsafe_b64decode(body)
    try:
        text = zlib.decompress(raw, -15).decode("utf-8")  # c: "d"
    except zlib.error:
        text = raw.decode("utf-8")                        # c: "n"
    return json.loads(text)


def main() -> int:
    if len(sys.argv) > 1:
        code = " ".join(sys.argv[1:])
    else:
        code = sys.stdin.read()
    if not code.strip():
        print(__doc__, file=sys.stderr)
        return 2
    data = decode(code)
    print(json.dumps(data, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
