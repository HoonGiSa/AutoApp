#!/bin/sh
# 크로미움을 언제나 사설망 차단 규칙(block-private.pac)과 함께 띄움. 오픈클로의 시작 프로그램이 'chromium'을 부르면 이 파일이 먼저 잡힘(/usr/local/bin).
PAC="data:application/x-ns-proxy-autoconfig;base64,$(base64 -w0 /usr/local/share/haru/block-private.pac)"
# --kiosk: 주소창·탭 없이 페이지만 보임 — 사용자가 하루 앱에서 적은 글(비밀번호일 수 있음)이 주소창으로 들어가 검색어로 나가는 일이 없게(2026-12-14 시험에서 발견).
#   지금 사이트 주소는 하루 앱의 시트 제목에 보여 줌.
# 창을 화면(1280x800)에 꽉 채우고, 사이트가 한국어로 나오게 하고, 지난번에 꺼졌다는 복구 말풍선은 안 띄움 (사용자가 이 화면을 보고 직접 로그인함)
exec /usr/bin/chromium --proxy-pac-url="$PAC" --window-position=0,0 --window-size=1280,800 --accept-lang=ko-KR,ko,en --hide-crash-restore-bubble --kiosk "$@"
