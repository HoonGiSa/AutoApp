# 하루 일꾼의 격리된 방(오픈클로 격리 실행, 도커)에 넣어 두는 프로그램들.
# 방 안은 인터넷이 막혀 있어(network none) 필요한 것은 여기에 미리 넣습니다.
# 만들기(미니서버):  docker build -t haru-worker-sandbox:3 scripts/worker-sandbox
#   먼저 오픈클로 기본 이미지가 있어야 함: <오픈클로 설치 폴더>/scripts/sandbox-image-build.sh 와 같은 내용으로 openclaw-sandbox:trixie-slim
# 바꾸면 꼬리표 숫자를 올리고 scripts/hunbis-sync.mjs 의 WORKER_SANDBOX.docker.image 도 같이 고칩니다.
FROM openclaw-sandbox:trixie-slim

USER root
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    python3-pandas python3-numpy python3-openpyxl python3-xlsxwriter python3-matplotlib python3-pil \
    python3-docx python3-reportlab python3-bs4 python3-lxml python3-pip \
    ffmpeg imagemagick poppler-utils catdoc zip unzip file \
    fonts-noto-cjk fonts-nanum \
  && pip3 install --no-cache-dir --break-system-packages python-pptx pyhwp six \
  && rm -rf /var/lib/apt/lists/*

# 그래프의 한글이 네모로 깨지지 않게 (matplotlib은 묶음 글꼴 파일(.ttc)의 Noto CJK KR을 못 찾아서 나눔고딕으로)
RUN printf 'font.family: NanumGothic\naxes.unicode_minus: False\n' > /etc/matplotlibrc

# 시스템 영역은 읽기 전용이라 프로그램이 쓰는 임시 파일은 /tmp 로
ENV MPLBACKEND=Agg MPLCONFIGDIR=/tmp/matplotlib XDG_CACHE_HOME=/tmp/.cache PYTHONDONTWRITEBYTECODE=1 LANG=C.UTF-8

USER sandbox
WORKDIR /home/sandbox
CMD ["sleep", "infinity"]
