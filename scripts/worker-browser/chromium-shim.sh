#!/bin/sh
# 크로미움을 언제나 사설망 차단 규칙(block-private.pac)과 함께 띄움. 오픈클로의 시작 프로그램이 'chromium'을 부르면 이 파일이 먼저 잡힘(/usr/local/bin).
PAC="data:application/x-ns-proxy-autoconfig;base64,$(base64 -w0 /usr/local/share/haru/block-private.pac)"
# 창을 화면(1280x800)에 꽉 채우고, 사이트가 한국어로 나오게 하고, 지난번에 꺼졌다는 복구 말풍선은 안 띄움 (사용자가 이 화면을 보고 직접 로그인함)
exec /usr/bin/chromium --proxy-pac-url="$PAC" --window-position=0,0 --window-size=1280,800 --accept-lang=ko-KR,ko,en --hide-crash-restore-bubble "$@"
