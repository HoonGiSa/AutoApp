#!/bin/sh
# 크로미움을 언제나 사설망 차단 규칙(block-private.pac)과 함께 띄움. 오픈클로의 시작 프로그램이 'chromium'을 부르면 이 파일이 먼저 잡힘(/usr/local/bin).
PAC="data:application/x-ns-proxy-autoconfig;base64,$(base64 -w0 /usr/local/share/haru/block-private.pac)"
exec /usr/bin/chromium --proxy-pac-url="$PAC" "$@"
