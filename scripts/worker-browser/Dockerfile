# 일꾼의 격리 브라우저 (하루 동기화가 일꾼마다 컨테이너 하나씩 쓰게 함 — scripts/hunbis-sync.mjs BROWSER_IMAGE)
# 오픈클로의 브라우저 이미지에 세 가지를 더함(③은 아래 RUN 줄).
# ① 시작할 때 프로필 폴더의 크로미움 잠금 파일을 지움.
#   로그인을 남기려고 프로필 폴더를 일꾼 작업 폴더에 연결해 두는데, 컨테이너가 꺼질 때 잠금 파일(Singleton*)이 남으면 다음 컨테이너의 브라우저가 못 뜸(2026-12-14 시험).
# ② 브라우저가 미니서버(오픈클로 게이트웨이 등)·집 안 망·테일스케일 주소에 닿지 못하게 함: 크로미움을 사설망 차단 규칙(block-private.pac)과 함께 띄우는
#   chromium-shim.sh를 /usr/local/bin/chromium 에 둠. 주소 이동은 오픈클로가 원래 막지만(browser.ssrfPolicy 기본값) 페이지 안 스크립트의 요청은 이것으로 막음.
# 만들기(미니서버, 도커 데스크톱이 켜진 상태): 먼저 오픈클로 브라우저 이미지 openclaw-sandbox-browser:trixie-slim 이 있어야 함
#   (오픈클로 소스의 scripts/docker/sandbox/Dockerfile.browser 로 만듦 — 설치한 버전과 같은 꼬리표의 소스)
#   docker build -t haru-worker-browser:5 scripts/worker-browser
# 바꾸면 꼬리표 숫자와 hunbis-sync.mjs의 BROWSER_IMAGE를 같이 올림.
FROM openclaw-sandbox-browser:trixie-slim
USER root
# ③ xdotool: 사용자가 하루 앱의 입력칸에 적은 글을 브라우저에 대신 쳐 넣음(폰에서는 화면 창 안에서 자판이 안 올라옴 — core/hunbis/browser-view.mjs typeText)
RUN apt-get update && apt-get install -y --no-install-recommends xdotool && rm -rf /var/lib/apt/lists/*
COPY block-private.pac /usr/local/share/haru/block-private.pac
COPY chromium-shim.sh /usr/local/bin/chromium
RUN mv /usr/local/bin/openclaw-sandbox-browser /usr/local/bin/openclaw-sandbox-browser-real \
 && printf '#!/bin/sh\nrm -f /tmp/openclaw-home/.chrome/Singleton* 2>/dev/null\nexec /usr/local/bin/openclaw-sandbox-browser-real "$@"\n' > /usr/local/bin/openclaw-sandbox-browser \
 && sed -i 's/\r$//' /usr/local/bin/chromium /usr/local/share/haru/block-private.pac \
 && chmod 755 /usr/local/bin/openclaw-sandbox-browser /usr/local/bin/chromium && chmod 644 /usr/local/share/haru/block-private.pac
USER sandbox
