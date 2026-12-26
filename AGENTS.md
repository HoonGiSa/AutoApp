# 하루(AutoApp) 작업 지침

AI 코딩 도구(Codex, Claude Code 등)가 이 저장소에서 작업할 때 먼저 읽는 문서입니다.
`CLAUDE.md`는 이 파일을 그대로 불러옵니다. 지침은 이 파일 하나만 고칩니다.

## 프로젝트 한 줄 요약
**하루**는 일상 기능을 모은 개인 생활 자동화 서비스입니다 (저장소·배포 이름은 아직 AutoApp). 사용자는 웹 화면(아이폰)으로 쓰고,
AI 비서 "하루"(오픈클로 + GPT, 미니서버에서 실행)는 하루의 MCP 서버(`/api/mcp`)로 하루 기능을 도구로 씁니다.
사용자는 하단 '하루' 탭(하루 메신저, 하루 권한 계정만)에서 글이나 음성 대화로, 아이폰은 시리 단축어로도 대화합니다.

## 설계 원칙
- **기능은 모듈 단위**: `modules/<id>/index.mjs`가 API를 정의하고, `public/<id>/`가 화면입니다.
  `modules/index.mjs` 목록에 한 줄을 추가하거나 빼서 기능을 켜고 끕니다. 메인 화면은 `/api/modules`로 목록을 자동으로 받습니다.
- **정확한 계산은 코드가, 대화는 AI가**: 경로 정렬·합계·파일 생성 같은 일은 AutoApp 코드가 맡습니다.
- **하루가 판단해서 움직임**(사용자 결정 2026-12-14): 하루는 규칙 목록대로 도는 프로그램이 아니라 오픈클로가 GPT를 쓰는 비서입니다. 하루·일꾼에게 주는 안내 글(도구 설명·힌트)에는 **꼭 필요한 제한만**(돈이 나가거나 되돌리기 번거로운 일의 확인, 비밀번호, 차단 우회 금지, 개인 내용, 계정 분리) 적고,
  어디서 어떻게 찾고 어떤 순서로 할지는 적지 않습니다. 알려 줄 것이 있으면 '이렇게 하라'가 아니라 사실(무엇이 가능한지)로 적습니다. 지금까지 만든 것과 앞으로 만들 것 모두 같습니다.
- **권한은 AutoApp이 검사**: 하루가 속더라도 AutoApp이 허락하지 않은 일은 못 하게 합니다.
  구글 로그인 + 가입 허용 목록(초대) + 역할(admin·member) + 기능별 권한(모듈 id, 'hunbis')을 서버가 요청마다 검사합니다 (`core/auth/access.mjs`).
- **비밀값 보호**: API 키는 미니서버의 `.env`에만 둡니다. 오류 메시지·로그·토큰에 키나 키가 든 URL을 담지 않습니다.
- **외부 패키지 없음**: Node.js 24 내장 기능만 씁니다. 추가가 꼭 필요하면 사용자와 먼저 상의합니다.

## 구조
```
server.mjs              진입점 (npm start, 운영은 미니서버)
core/                   공통 기반: 라우팅·정적 파일·본문 검사·권한 검사 연결(app), 환경변수(env), 외부 호출(upstream), 오류(errors), 카카오 장소 검색(places),
                        쿠키·주소 이동 응답(reply)
  auth/                 로그인: google.mjs(구글과 주고받기, PKCE) · session.mjs(쿠키) · access.mjs(권한 규칙) · routes.mjs(로그인·내 계정·관리자 API, 화면 검사)
  account-store.mjs     계정·로그인 방법·초대·세션·기능 권한·사용 기록 SQL (이 표들의 SQL은 여기만)
  hunbis/mcp.mjs        하루(오픈클로)용 MCP 서버: 기기 토큰 인증, 모듈 도구 모으기, 권한 검사
  hunbis/messenger.mjs  하루 메신저 API(/api/hunbis/...): 하루 비서 대화, 대화 기록, 첨부 올리기·보기(data/uploads/), 보내기·답 흘려보내기·저장
  hunbis/work.mjs       하루의 뒤 작업: 하루 도구 hunbis_work_start·hunbis_work_list, 일꾼 비서에게 시키고 끝나면 그 대화에 하루 글로 결과 올리기 (아래 '하루(AI 비서) 규칙'의 뒤 작업)
  hunbis/talk.mjs       하루 도구 호출이 어느 대화의 어떤 차례에서 왔는지(사용자와의 대화 / 뒤 실행) — MCP가 도구에 talk으로 넘김
  hunbis/usage.mjs      나의 하루: 연결된 AI의 사용량 한도(/api/hunbis/usage) — GPT는 게이트웨이 usage.status, 클로드는 Claude Code의 /usage 명령
  hunbis/recall.mjs     지난 대화 찾아보기: 하루 도구 hunbis_talk_search·hunbis_talk_read (하루 DB의 그 계정 대화 전체, 보기만)
  hunbis/mini.mjs       미니앱: 하루에게 말로 만드는 작은 앱(/api/mini/..., 하루 도구 hunbis_app_*). 아래 '미니앱 규칙'. 만들기 mini-build.mjs(만드는 비서에게 줄 글·코드 검사)·mini-try.mjs(엣지로 열어 눌러 봄),
                        돌리기 mini-frame.mjs(가둔 틀의 정책·기본 모양·창구 window.haru), 내용 합치기·일부 고치기·합계 mini-data.mjs, 같이 쓰기 mini-share.mjs, 알림 mini-notify.mjs, 하루 자료 보기 mini-sources.mjs, 앱 안의 AI mini-ai.mjs, 지도·장소 찾기 mini-map.mjs, 그래프 부품 mini-chart.mjs, SQL은 mini-store.mjs. 화면 public/hunbis/mini/(seen.js 어디까지 봤는지 · order.js 왼쪽 패널의 순서: 만든 차례로 고정, '순서 바꾸기'로 옮긴 것은 계정에 저장(haru-mini-order-v1) · host.js 틀과 창구 · sync.js 저장 맞추기). 점검용 앱 tests/mini-check.html
  hunbis/progress.mjs   뒤 작업의 진행 단계: 게이트웨이 WebSocket(읽기 권한만)에서 일꾼이 쓰는 도구 이름을 받아 작업 카드의 말로('브라우저로 보는 중')
  office.mjs            워드(.docx)·엑셀(.xlsx)·파워포인트(.pptx) 파일 만들기와 PDF용 HTML (마크다운·표 → 파일, ZIP 묶기 직접 구현) · pdf.mjs  PDF 만들기(엣지 'PDF로 인쇄'). 뒤 작업의 결과 파일에 씀
  hunbis/browser-view.mjs  설정 › 사이트 로그인: 그 계정 일꾼의 격리 브라우저 화면을 중계(/api/browser/sites·open, /browser-view/ 파일·웹소켓 — core/app.mjs의 passthrough·upgrade). 아래 '로그인해서 대신 하기'
  hunbis/forget-session.mjs  하루에서 지운 대화의 오픈클로 세션 지우기 (openclaw sessions delete, 미니서버에서만). wipe-traces.mjs 코덱스·클로드 쪽에 남는 기록까지
  hunbis/siri.mjs       시리 단축어로 묻기(/api/hunbis/ask, 시리 전용 토큰)와 시리 토큰 만들기·끊기
  hunbis/speech.mjs     하루 목소리(/api/hunbis/speech): 음성 대화 답을 소리 파일로. **계정마다 고른 목소리**(인준·선희·현수, 마이크로소프트 한국어 음성, MP3):
                        오픈클로에 든 node-edge-tts를 오픈클로 설치 폴더에서 불러 직접 읽음(요청마다 목소리 지정, 0.6초쯤, 거절(429)이면 한 번 다시, HARU_EDGE_VOICE=0이면 안 씀).
                        고른 목소리는 계정에 저장(user_settings 'haru-speech-voice-v1', /api/hunbis/speech/voices·voice·sample(들어 보기, 서버가 기억)) → 그 계정의 모든 기기에 적용.
                        게이트웨이 tts.speak·tts.convert는 목소리·비서를 지정할 수 없어서(2026-12-09 확인) 직접 부르는 것. 안 되면 오픈클로 읽어 주기(게이트웨이 tts.speak, 마이크로소프트 한국어 음성 '인준', MP3,
                        읽을 글이 마이크로소프트 서버로 감, 명령은 셸 없이 node로 실행, HARU_OPENCLAW_VOICE=0이면 안 씀),
                        안 되면 미니서버 윈도우 음성(Heami, System.Speech, PowerShell에 글은 표준 입력으로, WAV). 둘 다 안 되면 503
  mail/                 메일(지메일·네이버 메일, IMAP): imap.mjs(접속·찾기·가져오기·휴지통으로) · mime.mjs(제목·본문 풀기, 보낼 메일 만들기) · smtp.mjs(보내기) ·
                        secret.mjs(앱 비밀번호 암호화, 열쇠 data/mail-key.json) · service.mjs(규칙·하루 도구 hunbis_mail_*·/api/mail/...) + mail-store.mjs(mail_accounts SQL). 아래 '메일 규칙'
  push.mjs              백그라운드 알림(웹 푸시): 암호화 RFC 8291·VAPID, 구독 API(/api/push/...), notifyUser + push-store.mjs(push_subscriptions SQL)
  hunbis/auto-sync.mjs  관리자가 권한을 바꾸면 hunbis-sync 자동 실행 (모아서 한 번)
  hunbis/gateway.mjs    오픈클로 게이트웨이(/v1/responses, SSE)에 묻기  · hunbis/names.mjs  계정 ↔ 오픈클로 비서 이름(hunbis-<표시>)
  widget.mjs            휴대폰 홈 화면 위젯용 읽기 주소(/api/widget/calendar: 그리기 좋게 계산한 월 달력·다가오는 일정, 위젯 전용 토큰 scopes `widget`,
                        시리·MCP 토큰과 서로 못 씀, 쿠키 로그인 안 받음, 숨긴 캘린더·메모·장소는 안 보냄)와 토큰 만들기·끊기. 웹앱은 폰 위젯을 못 내서
                        아이폰 Scriptable 앱이 이 주소를 읽어 그림. 색은 WIDGET_COLORS(style.css --cal-<색>과 같게, 테스트가 검사).
                        달력 칸의 일정은 주마다 줄 배치(bars: weekLanes — 여러 날 일정은 한 줄로 이어짐, 캘린더 화면과 같은 방식)를 서버가 계산해 주고,
                        아이폰 그리기 코드·안드로이드 위젯 화면이 칸 높이에 맞는 줄만 골라 그림(weekRows, 두 파일에 같은 내용)
  location.mjs          위치 사건 받기(/api/location/...): 폰의 위치 앱 OwnTracks(아이폰·안드로이드 같음, '큰 이동만' 방식 + 집·회사 구역)가 구역을 드나들 때
                        스스로 POST /api/location/owntracks 로 알림(HTTP Basic 비밀번호 칸에 위치 전용 토큰, scopes `location`, 시리·위젯·MCP 토큰과 서로 못 씀,
                        대중교통 권한 계정만, 응답은 앱이 기대하는 `[]`). **좌표는 읽지 않고 버림** — location_events(location-store.mjs)에 사건 종류(enter·leave·move·ping…)·
                        구역 이름·폰 시각·받은 시각·정확도만 30일. 서버가 폰에 묻는 방식(오픈클로 앱 location.get)은 아이폰이 앱을 재워 못 받아서 이 방식으로 바꿈(2026-12-10).
                        구역 알림(시험용, 환승 구역은 뺌)·길 안내는 계정별 저장 'haru-location-v1' {notify, guide, sent}. 넣어 둔 구역의 enter·leave는 createLocationRoutes의 onEvent로 넘김
                        (폰 응답은 안 기다림) → server.mjs가 대중교통 모듈의 길 안내 알림(modules/transit/commute.mjs)을 만들어 보냄
  messenger-store.mjs   대화 목록·글·첨부 정보 SQL (chat_conversations·chat_messages·chat_files)
  user-data.mjs         계정별 저장 API (/api/account/data, 저장할 수 있는 이름 목록 USER_DATA_KEYS) + settings-store.mjs(user_settings SQL)
  db.mjs                DB(node:sqlite) 열기·변경 파일 적용·하루 한 번 백업·무작위 ID(newId)
  migrations/           표 구조 변경 파일 NNN-이름.sql (번호 순서대로 한 번씩 적용)
data/                   (git 제외) 미니서버의 DB 파일 haru.db, backups/ (14일치), uploads/ (메신저 첨부, 계정별 폴더), push-keys.json (알림 서버 키, 처음 쓸 때 생성),
                        calendar-holidays.json (공휴일 캐시), route-cache.json (ODsay 경로 12시간 저장)
modules/index.mjs       기능 모듈 목록
modules/transit/        대중교통 모듈 (서버 로직, 테스트, tools/ 실서비스 진단 도구). 경유지는 via.mjs: 두 구간을 따로 검색해 이어 붙임
                        (ODsay는 경로를 20개 남짓만 줘서 환승 많은 길이 빠지기 때문, 700m 안이면 도보로 대신).
                        ODsay 서버 키는 하루 30회(0시 초기화, 넘으면 429) → 같은 구간 경로는 12시간 저장(path-cache.mjs, data/route-cache.json에도 둬
                        서버를 다시 켜도 유지), 대중교통 화면의 경로 ↻(fresh=1)만 새로 받음. 위젯·자동 갱신·시험에서 ODsay 호출을 늘리지 말 것
                        (실시간 도착정보는 다른 API라 상관없음).
                        도착 정보 보정(arrivals.mjs, 2026-12-11 25분 측정 — 예측과 실제 비교는 원본을 30초마다 받아 차량별로 맞춰 봄): 지하철은 가까운 열차 순으로 다시 줄 세우고(ordkey),
                        5분 넘게 지난 기록은 뺌, 남은 시간은 자료 나이(40초~1분)만큼 줄여 문구를 다시 씀(안 줄이면 열차가 표시보다 1분 반 일찍 옴),
                        시간 없이 '[N]번째 전역'만 주는 코레일 구간(1호선 등)은 정거장 수로 어림(일반 2.5분·급행 2분쯤/정거장). 서울 버스는 기관 문구 대신 남은 초(traTime)로 씀('곧 도착'이 3분 남아도 나옴).
                        지하철은 떠난 열차(arvlCd 2)를 빼고 두 대가 안 되면 열차 위치 API로 뒤에 오는 열차를 채움(train-positions.mjs, 같은 키, 호선마다 30초 저장) — 기관은 방향마다 두 대만 주고 떠난 열차가 자리를 차지함. 급행·성수에서 끝날 수 있는 열차처럼 확실하지 않으면 안 채움. 알림에는 두 대만(사용자 결정 2026-12-23).
                        버스 예측 자체가 ±1~2분(멀수록 더) 흔들리는 것은 기관 한계.
                        길 안내 알림(commute.mjs, AI 안 거침): 출발지 구역 leave → '첫 승차 지점 도착 정보 + 경로 요약', 환승하려고 내리는 정류장·역 구역 enter(도착, 사용자 결정 2026-12-11 — 처음엔 한두 정거장 전이었음) → 다음에 탈 것 도착 정보.
                        경로는 즐겨찾기 먼저·없으면 가장 좋은 것(화면 맨 위와 같음), 상태 없이 최근 위치 사건만 봄(같은 곳 30분 안 한 번, 환승은 출발 3시간 안, 늦게 온 사건은 버림).
                        알림 받을 때: 길마다 시간대 guideTimes[길 id] {from, to}(없으면 언제나)·평일만 guideWeekdays — 출발한 시각(KST)으로 봄(점심에 나설 때는 안 울림).
                        빠른 환승(fast-transfer.mjs, 2026-12-14): 지하철끼리 갈아탈 때 내릴 칸-문('4-3')을 경로의 내리는 구간에 붙임(segment.quick) → 경로 상세(승차 구간 아래 알약)·하루 도구 답·길 안내 알림(출발 알림과 환승 알림에 '빠른 환승 7호선 4-3').
                        자료는 서울교통공사 환승정보 표를 파일로 넣어 둠(fast-transfer-data.mjs, 109개 역·1,024줄, 외부 호출 없음. 새 자료가 나오면 CSV를 받아 scripts/transit-fast-transfer-data.mjs로 다시 만듦).
                        표의 방면 = 그 열차가 가는 쪽 다음 역 → 경로의 '내리기 바로 앞 역'(반대쪽)과 '갈아탄 뒤 다음 역'·갈아탈 호선으로 맞춤. 하나로 안 정해지면(표에 없는 역·노선, 줄마다 칸이 다름, 어느 칸이든 같음) 표기 안 함 — 틀린 칸을 알려 주지 않기.
                        환승 구역은 설정 › 위치 화면이 만들어 폰에 넣음(config.js transferPlaces, 250m, sent의 transfer {trip, ride, at}). 카카오 대중교통 경로(일 1,000건)는 정류장·노선 ID가 없어 실시간 조회가 안 됨(2026-12-08 조사)
modules/calendar/       캘린더 모듈: store(SQL)·service(권한·공유·일정 저장)·recur(반복·KST 날짜)·lunar(음력, lunar-data.mjs 1990~2050 표)·
                        holidays(천문연 공휴일)·reminders(일정 알림, 1분마다)·tools(하루 도구, 날짜 말 알아듣기)
public/                 화면 (모든 화면이 같이 쓰는 파일만 이 위치에 둡니다)
  style.css             공통 스타일: ① 디자인 값(색·그림자) ② 공통 부품(카드·버튼·탭·시트·목록 행·스위치)
  shell.js              앱 틀: 하단 탭(홈·기능·하루·설정·관리자 — 하루는 하루 권한 계정, 관리자는 관리자만), 로고, 공통 아이콘, 기능 색(hueFor), 토스트, loadStyle,
                        기능 화면(기능 탭 안쪽, 하단 탭 있는 화면)에 '‹ 기능' 뒤로 링크 자동으로 붙이기(HTML에 안 적음, 오른쪽 밀기도 뒤로),
                        시트 끌어내려 닫기, 좌우로 밀어 탭 넘기기(.swipe-own 안에서는 안 넘김 — 그 화면이 밀기를 직접 씀),
                        옆 패널 sidePanel(dialog) (왼쪽에서 밀려 나옴, 바깥·Esc·왼쪽 밀기로 닫힘),
                        넓은 화면(700px 이상, 컴퓨터)에서는 style.css가 앱 화면(body)을 가운데 640px 기둥으로 두고 바깥을 `--outside`로 칠함(화면에 고정되는 요소를 새로 만들면 기둥 폭에 맞출 것),
                        맨 위 바탕색 고정 띠(.top-edge — 없으면 아이폰 홈 화면 앱에서 상태 표시줄 경계가 뿌옇게 번짐, 지우지 말 것)
  theme.js              테마·분위기·효과 표시 (모든 화면 <head>에서 일반 스크립트로 불러옴)
  effects.js            날씨·계절 효과 층 (비·눈·햇살·바람·벚꽃·단풍), shell.js가 불러옴
  settings.js           설정 저장 (테마·분위기·고정 톤·효과·계절 기간·알림)
  push.js               이 기기 백그라운드 알림 켜기·끄기·시험, 화면 열 때 서비스 워커 등록·구독 다시 알리기(shell.js가 부름)
  sw.js                 서비스 워커: 푸시 받으면 알림 띄우기, 알림 누르면 그 주소 열기 (fetch 처리 없음 = 오프라인 저장 안 함)
  sync.js               계정별 서버 저장: syncedStorage(기기에 쓰고 서버로 보냄), 화면 열 때 서버 값 받기, 로그아웃 때 기기 값 지우기
  index.html            홈 화면 HTML (주소 / 라서 여기 있음)
  manifest.webmanifest  PWA 앱 정보 (홈 화면에 추가 → 전체 화면 앱처럼 열림)
  icons/                앱 아이콘 PNG (apple-touch-icon 1024 — 아이폰이 줄여 씀, 180일 때 애플워치 알림에서 뭉개져 보여 키움 2026-12-11. 192, 512, maskable 512) + 원본 그림 haru-icon.svg(이 그림을 브라우저로 그려 PNG를 만듦).
                        하루 음성 앱은 마이크 배지를 넣은 voice-*.png(원본 haru-voice-icon.svg)
  fonts/                예전 붓글씨 로고 글꼴 (지금은 안 씀, OFL 라이선스 파일 포함)
public/home/            홈: home.js(위젯 그리기·편집·추가), layout.js(위젯 배치 저장), push-nudge.js(이 기기 알림 켜기 띠), home.css
public/apps/            기능 선택 화면 + apps.css, 순서는 사람마다(order.js, 길게 누르기·편집 → 다른 카드 위로 끌면 둘이 자리 바꿈, 계정별 저장)
public/settings/        설정 첫 화면(항목 이름 + 지금 값 목록, summary.js) + settings.css
  account/ display/ notifications/ voice/ mail/ sites/ widget/ location/ about/   항목별 하위 화면 (사이트 로그인(sites): 하루 권한 계정만, 네이버 등 자기 일꾼 브라우저에 직접 로그인하는 화면을 엶 / 메일: 하루 권한 계정만, 지메일·네이버 메일을 앱 비밀번호로 연결·확인·끊기 / 계정 정보: 이름·로그인 방법·로그인된 기기·로그아웃 /
                        화면: 테마·분위기·효과·계절 기간 / 알림(이 기기 백그라운드 알림) / 음성 대화(하루 권한 계정만, 말로 하루 부르기를 폰 종류별로 한 화면에: 아이폰 = 시리 단축어 토큰·만드는 법, 안드로이드 = '하루 음성' 앱 설치 안내(/voice/ 주소 복사 → 크롬에서 앱 설치 → 빅스비로 열기). 지금 폰에 맞는 쪽을 먼저 보여 줌) / 홈 화면 위젯(캘린더 권한 계정만, 위젯 토큰 + Scriptable 스크립트 haru-calendar.js를 주소·토큰 채워 복사. 그 스크립트는 그리는 코드 haru-calendar-draw.js를 하루에서 받아 실행 — 위젯 모양은 이 파일만 고치면 폰에 다시 붙여 넣지 않아도 바뀜) / 위치(대중교통 권한 계정만, 위치 토큰 + OwnTracks 설정 링크 owntracks:///config?inline=<base64>: 받는 주소·토큰·'큰 이동만'·저장한 길의 장소를 구역(150m)으로, 계산은 location/config.js, 받은 사건 목록. 아이폰 앱은 Remote Control › Allow external configuration을 켜야 링크를 받고, 구역을 rid로만 알아봐서 장소마다 고정 rid를 붙임. 토큰 없이 구역만 다시 넣기, 넣은 구역을 계정에 기억해 빠진 구역은 잘못된 좌표로 보내 지움(아이폰만)) / 하루 정보). 새 설정 항목도 하위 화면으로 추가하고,
                        제목 위에 <a class="back-link" href="/settings/">설정</a>을 둡니다 (‹ 화살표는 CSS가 그림, 뒤로·오른쪽 밀기는 shell.js가 처리)
public/widget/calendar/ 안드로이드 홈 화면 위젯용 캘린더 화면(웹 페이지 위젯 앱이 띄움): 로그인 없이 열리고(TOKEN_PAGES) 주소의 #t=<위젯 토큰>으로
                        /api/widget/calendar 를 읽어 그림, 하단 탭·shell.js 없음, 누르면 /calendar/ (안드로이드는 설치한 앱이 엶)
public/admin/           관리자 화면 + admin.css (계정 목록·검색·역할(관리자는 강조색·굵게)·사용·이용 기능·하루·로그인 방법 끊기, 정지한 계정 삭제, 가입 허용 목록).
                        accounts.js가 /api/admin/... 호출. 관리자 계정에게만 탭 표시 (로그인이 꺼져 있으면 로컬에서만)
public/login/           로그인 화면 (하단 탭 없음, 구글 버튼, 실패 이유) + login.css (환영 화면도 사용)
public/welcome/         처음 로그인 후 한 번: 하루에서 쓸 이름 + 저장하는 정보 안내
public/api.js           화면 공통 API 호출 (getJson·postJson, 401이면 로그인 화면으로)
public/hunbis/          하루 탭(하루 메신저): 카카오톡식 말풍선 + 대화는 '하루 비서' 하나, 사진·파일 첨부(큰 사진은 줄여서 올림), markdown.js(답 글 꾸미기, HTML 막음).
                        왼쪽 위: 패널(왼쪽에서 밀려 나옴): 하루 비서 · 둘러보기(explore.js) · 나의 하루(usage.js, 연결된 AI의 사용량 한도) — 뒤의 둘은 대화 자리에 대신 뜸(hunbis.js BOARDS에 한 줄 더하면 새 화면). 아래 대화방 설정(글자 크기·음성 대화 답 소리 크기는 계정에 저장(prefs.js), 답 알림은 이 기기에만).
                        화면이 보이는지 서버에 알림(presence, sendBeacon). /hunbis/?c=<대화> 로 열면 그 대화(알림을 눌렀을 때).
                        오른쪽 위: 돋보기(이 대화 검색, 이전 글까지 불러와 칠해 보여줌), 서랍(이 대화의 사진·파일·링크).
                        탭을 열면 언제나 하루 비서 대화(알림의 ?c=도 같음). 가만히 열어 둔 화면도 20초마다 새 글을 받아 브리핑·모니터링 글이 저절로 뜸.
                        말풍선 길게 누르기(컴퓨터는 오른쪽 클릭) → 복사 시트(전체 복사, 시트 안 글은 골라서 복사). 손가락 화면에선 말풍선 기본 선택을 끔
                        첨부 파일 열기(open-file.js): **파일 주소로 이동하지 않음** — 아이폰 홈 화면 앱은 파일 주소로 가면 미리보기로 바뀌어 대화로 돌아올 길이 없음(2026-12-11).
                        받아서(fetch) 아이폰은 공유 창(navigator.share, 미리보기·파일에 저장·다른 앱으로 열기), 그 밖은 내려받기. 공유 창이 막히면 #file-sheet의 '열기·저장'을 한 번 더 누름. 사진도 아이폰은 같은 방식(그 밖의 기기는 새 창)
                        음성 대화(voice.js): 입력칸이 비면 보내기 대신 마이크 → 시트에서 듣기(브라우저 SpeechRecognition) → 보내기(voice: true) → 답 읽기 반복.
                        읽기는 하루 목소리(/api/hunbis/speech 소리 파일을 audio로, 아이폰은 받아쓰기 뒤 speechSynthesis가 소리를 못 냄), 못 쓰면 speechSynthesis.
                        답 소리 크기(voice-volume.js): 하루 목소리 WAV를 틀기 전에 키움(tanh로 작은 소리를 끌어올림, 아이폰은 audio.volume을 못 바꿈).
                        MP3로 온 소리(인준)는 먼저 브라우저로 풀어 WAV로 바꾸고 앞뒤 무음을 자름(OfflineAudioContext → trimSilence → pcmToWav).
                        안드로이드도 하루 목소리가 먼저(2026-12-09 통일 — 서버 목소리가 빨라짐), 못 받으면 폰 목소리(speechSynthesis). 빅스비 목소리는 앱에 공개 안 됨.
                        대화방 설정 '하루 목소리': 인준·선희·현수 고르기·들어 보기(계정에 저장, 모든 기기 같음).
                        페이지 보안 정책에 media-src blob: (받은 소리 파일 재생).
                        끝내는 말·음성 안내(VOICE_HINT)·읽기용 글(plainText)은 voice-rules.js(시리 단축어 서버와 같이 씀). 조용하면 멈추고 동그라미를 누르면 다시 들음.
                        앱 바로가기 '음성 대화'(manifest shortcuts, /hunbis/?voice)는 시트만 엶(마이크는 사용자가 눌러야 켜짐)
                        **대화방 설정은 계정을 따라감**(사용자 결정 2026-12-10): 글자 크기·답 소리 크기를 값 하나
                        (`haru-hunbis-prefs-v1`, prefs.js)로 묶어 계정별 저장에 태움 → 모든 기기와 '하루 음성' 앱이 같은 값. 새 설정도 기기가 아니라 계정에 저장할 것
                        (기기에만 두는 것은 캐시·마지막으로 본 화면·알림 구독처럼 설정이 아닌 것뿐).
public/voice/           '하루 음성': 따로 홈 화면에 설치하는 음성 전용 앱(자기 manifest: id·scope·start_url 모두 /voice/, 하단 탭 없음, shell.js는 토스트만 씀).
                        열면(켜 둔 앱으로 돌아와도) 누르지 않고 음성 대화 시작(voice.start({auto: true})), 대화는 하루 메신저 API 그대로라 하루 탭 목록에 남음.
                        웹앱은 손으로 열었는지 말로 열었는지 알 수 없어서 말로 열 때만 쓰는 문을 따로 둔 것 — 안드로이드 '하이 빅스비, 하루 음성 열어 줘'.
                        아이폰은 누르지 않은 마이크를 브라우저가 막아 시트만 열림(시리 단축어 사용). 하루 앱 쪽에는 자동 시작을 넣지 말 것(손으로 열 때도 켜져 사용자가 거절)
public/transit/         대중교통 화면, 홈 위젯(widgets.js), transit.css, 전용 아이콘(icons.js)
modules/schedule/       예약 모듈(때 맞춰 휴대폰 알림). 두 가지를 따로 둠 — 알림: store(SQL, schedules 표)·service(규칙·시각 계산·tick)·tools(하루 도구 add·list·update·delete),
                        브리핑: briefing-store(briefings·briefing_items 표)·briefing-service·briefing-tools(schedule_briefing_add·list·update·delete). 때 계산(plan·nextTime)만 같이 씀. 아래 '예약 규칙'
                        모니터링(코드 이름 watch): watch-store(watches 표)·watch-service·watch-tools(schedule_watch_add·list·update·delete), 전부 멈춤: pause.mjs
  (core/hunbis/)        watch.mjs  모니터링 확인(웹사이트는 일꾼에게 확인만 시키고, 하루 앱 안의 내 자료는 하루에게 보는 도구만 쓰는 차례로 묻고, 알릴 때만 대화에)
public/schedule/        예약 메인 화면(알림·브리핑으로 들어가는 두 줄(걸어 둔 수/최대 수) + '다가올 예약' 가까운 순 몇 개), schedule.css는 세 화면이 같이 씀
  notice/               알림 화면: 걸어 둔 알림 목록, 켜고 끄기, 지우기(시트로 확인), 누르면 고치기, '새 알림' 시트(글·반복·요일·날짜·시각, 10분·30분·1시간 뒤 바로 채우기)
  watch/                모니터링 화면: 하루에게 맡긴 모니터링 목록(이름·내용·보는 곳·간격·끝나는 날·마지막 확인 결과), 켜고 끄기, 지우기만. 맡기는 것·고치는 것은 하루에게 말로
  briefing/             브리핑 화면: 시간대 목록(켜고 끄기·지우기·누르면 고치기)과 '새 시간대' 시트(반복·시각 → 이때 알고 싶은 것 여러 칸 → 이름), '한 번만' 목록과 '한 번 브리핑' 시트
public/calendar/        캘린더 화면: 월(밀어서 달 넘기기, 날 길게 눌러 새 일정, 날을 누르면 달력이 줄어 일정은 색깔 점으로·아래 손잡이로 다시 펼침)·목록·검색, 왼쪽 캘린더 패널(체크로 겹쳐 보기, 길게 눌러 이것만 보기, 초대),
                        sheets.js(일정·캘린더 설정·공유·월 고르기 시트), dates.js(날짜 계산), 홈 위젯 '다가오는 일정'
tests/                  서버·홈·설정·관리자·스타일 규칙 테스트 (기능 모듈 테스트는 modules/<id>/ 안에)
scripts/check.mjs       문법 검사
scripts/mini-fonts.mjs  미니앱이 골라 쓰는 글씨체 받기 (data/mini-fonts/, 한 번만)
scripts/calendar-lunar-data.mjs  음력 표 만들기 (천문연 API, 한 번만: node scripts/calendar-lunar-data.mjs 1990 2050)
scripts/transit-fast-transfer-data.mjs  빠른 환승 표 만들기 (공공데이터포털 '서울교통공사_서울 도시철도 환승정보' CSV → modules/transit/fast-transfer-data.mjs)
scripts/hunbis-sync.mjs 미니서버에서 계정별 하루 비서 에이전트·작업 폴더·하루 MCP 연결·도구 정책을 오픈클로에 맞춤 (npm run hunbis:sync)
scripts/worker-sandbox/Dockerfile  일꾼의 격리된 방에 넣는 프로그램 (미니서버에서 docker build -t haru-worker-sandbox:3 scripts/worker-sandbox, 먼저 오픈클로 기본 이미지 openclaw-sandbox:trixie-slim 필요)
scripts/worker-browser/  일꾼의 격리 브라우저 이미지 (Dockerfile·block-private.pac·chromium-shim.sh, 미니서버에서 docker build -t haru-worker-browser:5 scripts/worker-browser, 먼저 오픈클로 브라우저 이미지 openclaw-sandbox-browser:trixie-slim 필요)
scripts/hunbis-auth.mjs 미니서버에서 하루 로그인 복구: 사용 한도가 풀렸는데도 막혀 있을 때 (npm run hunbis:auth, 게이트웨이 멈춤·다시 켬까지 자동)
scripts/update-minipc.mjs  노트북에서 미니서버 서버 갱신 (ssh로 아래 파일 실행)
scripts/update-server.ps1  미니서버에서 받기 → 테스트 → 통과 시 재시작 → 응답 확인, 로그 5MB 넘으면 넘김
                        (Windows PowerShell 5.1이 한글을 읽도록 UTF-8 BOM 유지)
docs/개발기록.md         작업 기록 (작업 후 갱신)
```

## 하루 그림(브랜드) 규칙
- 사용자가 만든 기준 그림: `docs/images/haru-brand.webp`(앱 아이콘·로고: 주황→파랑 바탕, 흰 시계 말풍선 + 웃는 얼굴 + 반짝이, '하루')와
  `docs/images/haru-character.webp`(하루 캐릭터: 흰 로봇, 파란 눈, 머리 위 별, 남색 조끼·주황 테두리, 태블릿). **하루 관련 그림을 새로 쓰거나 만들 때는 이 둘을 따릅니다.**
- 시계 말풍선 그림은 한 벌: 앱 아이콘(public/icons/haru-icon.svg → PNG), 하단 '하루' 탭(shell.js ICONS.haru), 오른쪽 위 로고(.brand-mark, 그림 + '하루'), 로그인·환영 화면 큰 로고(.login-logo).
  색은 디자인 값 `--brand-1`(주황)·`--brand-2`(파랑)·`--brand-text`.

## 화면 스타일 규칙
3층으로 나눕니다. 앱 전체를 바꿀 때는 ①·②만, 한 화면만 바꿀 때는 ③만 고칩니다.
1. **디자인 값** (`public/style.css` 맨 위 `:root`): 색·그림자·모서리. 색 이름은 색이 아니라 용도로 짓습니다 (`--card`, `--accent`, `--mint-soft`).
   - 색은 **`light-dark(라이트, 다크)`로 한 줄에 짝지어** 적습니다. 다크 블록(`:root[data-theme='dark']`)에는 그림자처럼 색이 아닌 값만 둡니다.
   - 파스텔 6색(peach·mint·sky·lavender·butter·rose)은 `-soft`(바탕)와 `-ink`(글자·아이콘) 짝입니다. 요소에 `hue-<색>` 클래스를 붙이면 `--hue-soft/--hue-ink`로 씁니다.
   - 시간대·날씨에 따라 바뀔 바탕 빛은 `--glow-1~3`입니다.
   - 캘린더 12색은 `--cal-<색>`, 일요일·토요일 글자는 `--sun`·`--sat`.
2. **공통 부품** (`public/style.css` 아래쪽): 카드, 버튼, 아이콘 버튼, 탭 바, 토스트, 시트, 묶음 목록 행, 들어가는 목록 행(`a.row.row-link`, 오른쪽 ›), 하위 화면 뒤로 링크(`.back-link`), 스위치, 여러 개 중 하나 고르기, 옆 패널(`.side-panel` + `sidePanel()`).
   **두 화면 이상에서 쓰면 공통 부품**으로 올립니다.
3. **화면별 배치** (`public/<화면>/<화면>.css`): 그 화면에만 있는 모양. **색·그림자 값을 직접 적지 않고 변수만** 씁니다 (`tests/style-rules.test.mjs`가 검사).
- 기능 모듈의 CSS(`public/<id>/<id>.css`)는 그 기능 화면이 불러오고, 홈 위젯용으로는 `widgets.js`가 `loadStyle()`로 불러옵니다.
- 기능 색과 아이콘은 공통 파일이 아니라 **모듈 정의**(`hue`, `icon`)에 적습니다. 한 기능에서만 쓰는 아이콘은 그 기능 폴더(`public/<id>/icons.js`)에 둡니다.
- 지하철 노선 색은 알아보기 쉽도록 공식 색을 씁니다 (`public/transit/line-colors.js`).

## 화면 넘김 규칙 (옆으로 넘어가는 모션)
하루의 좌우 이동과 위아래로 줄이기·펼치기는 **모두 같은 모션(같은 속도·곡선)**입니다(사용자 결정 2026-12-11): 앞 내용이 옆으로 빠지고 새 내용이 반대쪽에서 들어옴. 브라우저의 화면 전환(View Transitions)을 씁니다
(아이폰 iOS 18.2+, 크롬. 지원하지 않으면 그냥 바뀜, '동작 줄이기'를 켠 기기는 끔).
- 페이지 이동(탭 넘기기·탭 누르기·기능/설정 안으로·뒤로): `style.css`의 `@view-transition` + `theme.js`가 떠난 주소와 새 주소로 방향을 정해 `<html data-nav="forward|back">`
  (`navDirection`: 탭 순서, 같은 탭이면 깊이. 로그인·환영·위젯·하루 음성은 효과 없음). 내용(`.page`)만 넘어가고 하단 탭·로고·맨 위 띠는 제자리.
- 화면 안에서 넘기기(캘린더 달): 넘어갈 곳에 `class="slide-area"`, 바꿀 때 `slideSwap('forward'|'back', update)`(shell.js). **새로 좌우로 넘기는 곳을 만들면 이 함수를 씁니다.**
- 화면 안에서 위아래로 줄이기·펼치기(캘린더 달력 손잡이·날 누르기): 크기가 바뀌는 곳 `slide-area`, 그 아래 따라 움직일 곳 `slide-follow`, 바꿀 때 `morphSwap(update)`(shell.js).
  시트는 원래 아래에서 올라오고 끌어내리면 내려감(같은 계열, shell.js closeSheet).
- 속도·곡선은 `--nav-time`·`--nav-ease` 한 곳. 손가락을 따라 끌려오는 방식은 아님(손을 뗀 뒤 재생).
- 새 탭이나 탭 밖 화면을 만들면 `theme.js`의 `NAV_TABS`·`NAV_OUTSIDE`에 넣습니다.

## 시트 규칙 (아래에서 올라오는 창)
목록 고르기·검색·설명·입력처럼 화면 위에 잠깐 띄우는 창은 **모두 같은 시트**로 만듭니다. 그러면 아이폰식 닫기 제스처가 자동으로 붙습니다.
- 구조: `<dialog class="sheet">` 맨 위에 `<div class="sheet-grip"></div>`, 그다음 제목 `<h2 tabindex="-1" autofocus>`(첫 초점을 제목에 두어 버튼에 초점 테두리가 생기지 않게).
- 여는 것은 `dialog.showModal()`. 닫는 버튼을 두더라도 아래 제스처는 `shell.js`가 모든 `dialog.sheet`에 공통으로 붙입니다 (따로 코드 불필요):
  손잡이·제목 부분을 **아래로 끌어내리면 닫힘**(조금만 끌면 제자리), **바깥을 눌러도 닫힘**, 열 때 아래에서 올라옴.
- 시트 안에서 제목 위에 다른 요소를 두지 않습니다 (끌기 영역은 시트 위쪽 76px).
- 시트 바닥 버튼은 `.sheet-actions` (두 개: 취소·확인, 하나: `.sheet-actions.single`).
- 새 시트를 만들면 손잡이를 끌어 닫히는지 화면에서 확인합니다.

## 데이터(DB) 규칙
- DB는 SQLite 파일 하나(`data/haru.db`, 위치는 `HARU_DB_PATH`로 바꿀 수 있음). 서버를 켤 때(`startDatabase`) 열고 구조를 최신으로 맞춥니다.
- **표 구조는 `core/migrations/NNN-이름.sql`로만 바꿉니다.** 이미 적용된 파일은 고치지 않고 다음 번호 파일을 추가합니다 (`tests/db.test.mjs`가 번호·적용을 검사).
- **SQL은 `core/db.mjs`와 저장소 코드(`core/*-store.mjs`, `modules/<id>/store.mjs`)에만** 둡니다. API·화면 코드는 저장소 함수만 부릅니다.
- 나중에 바꾸기 어려운 약속: ID는 `newId()` 무작위 문자열(순번은 밖으로 안 드러나는 사용 기록만), 시간은 UTC 밀리초 정수, 계정은 보통 `status`로 정지(완전 삭제는 관리자가 정지한 계정만),
  표는 `STRICT`, 늘어날 수 있는 값(역할·로그인 방법)은 CHECK 대신 코드에서 검사, 사진·동영상 같은 큰 파일은 DB에 넣지 않음.
- 테스트는 `openDb(':memory:')`를 씁니다. 실제 DB 파일을 만들지 않습니다.

## 로그인·권한 규칙
- 켜지는 조건: 서버 `.env`에 `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `HARU_ADMIN_EMAIL`이 모두 있을 때. 하나라도 비면 로그인이 꺼진 채 지금처럼 누구나 쓰고,
  로그인·계정·관리자 API는 503(설정 필요)으로 거절합니다.
- 켜지면: 로그인 전 사람이 화면을 열면 서버가 `/login/?next=`로, 환영 화면을 안 마친 사람은 `/welcome/`으로 보냅니다 (스크립트·스타일 파일은 공개).
- 가입: `HARU_ADMIN_EMAIL` 구글 계정은 처음 로그인하면 관리자. 그 밖에는 관리자가 가입 허용 목록에 넣은 이메일만. 새 계정은 모든 기능 모듈 권한을 받고 하루는 꺼짐.
- 계정은 보통 정지(`status: disabled`) — 정지하면 모든 기기 로그아웃. 사용 중인 관리자는 최소 한 명.
- 완전 삭제(`POST /api/admin/account/delete`): 정지된 다른 사람 계정만, 화면에서 이름을 입력해 확인. 계정·로그인 방법·세션·토큰·권한·저장 값·초대와
  메신저 대화·첨부(파일 폴더째)를 지우고, 사용 기록은 남기되 누구였는지 비움(`admin.account.delete` 기록에 이름만). 다른 저장소의 지우기는
  `createAuth({accountCleanup})`로 같은 트랜잭션에서. 그 뒤 하루 동기화가 오픈클로 비서·작업 폴더·대화 기억을 지움(기록된 계정만 대상).
  오픈클로는 지운 파일을 `~/.Trash/.fs-safe-trash-*`로 옮기므로 하루 동기화가 지우기 전후 목록을 비교해 새로 생긴 것만 완전히 지움(휴지통이 6초 조용할 때까지 기다림).
  하루 DB 백업(`data/backups/`, 14개)에는 지우기 전 사본이 새 백업 14개가 쌓일 때까지 남음.
- 관리자가 로그인 방법을 끊으면 같은 이메일로 새 구글 계정이 자동 연결되지 않습니다 (`unlinked`).
- 세션: 쿠키 `haru_session`(HttpOnly·SameSite=Lax·HTTPS면 Secure), DB에는 SHA-256 해시만, 마지막 사용 후 90일.
- 로컬에서 실제 구글 로그인은 `http://localhost:4317`로 접속해야 합니다 (구글 콘솔에 등록된 주소. 127.0.0.1은 안 됨).

## 계정별 저장 (설정·위젯·저장한 길·날씨 지역·기능 순서)
- 화면은 기기의 localStorage에서 바로 읽고, 바꿀 때는 `/sync.js`의 `syncedStorage`로 씁니다 → 기기에 저장 + 서버(`/api/account/data`)로 보냄.
- 화면을 열 때·앱으로 돌아올 때 서버 값을 받아, 다른 기기에서 바뀐 값이 있으면 기기에 넣고 화면을 한 번 새로 엽니다. 아직 못 보낸 이 기기 변경은 덮지 않습니다.
- 이 기기에 다른 계정 값이 남아 있으면 지우고 받습니다. 로그인 전에 쓰던 값은 처음 로그인한 계정으로 옮깁니다. 로그아웃하면 기기 값을 지웁니다.
- 새 항목을 계정별로 저장하려면 이름을 `public/sync.js`의 `SYNCED_KEYS`와 `core/user-data.mjs`의 `USER_DATA_KEYS`에 함께 넣습니다 (`tests/sync.test.mjs`가 검사).
  값은 JSON 객체·배열, 60KB까지. 세부 형식은 그 화면의 저장 코드가 검사합니다. 기기마다 달라야 하는 값(마지막으로 본 지역, 날씨 캐시)은 넣지 않습니다.

## API 규칙
- 공통: `GET /api/status`, `GET /api/modules`(로그인했으면 쓸 수 있는 기능만)
- 모듈: `/api/<모듈 id>/<경로>`. 모듈의 `routes` 배열에 `{method, path, handle}`로 등록합니다.
- 공통 경로는 `rawBody`(본문을 직접 읽음, 파일 올리기)·`ownResponse`(res에 직접 씀, 파일 보내기·흘려보내기)를 쓸 수 있습니다.
- `handle({url, body, account})`는 JSON으로 보낼 객체를 돌려주고, 사용자에게 보여줄 오류는 `ApiError(status, message)`로 던집니다.
  `account`는 로그인한 계정(로그인이 꺼져 있으면 null).
- 권한: 경로에 `access`를 적습니다. 기본은 `'feature:<모듈 id>'`(그 기능 권한이 있는 사람, 관리자는 전부). 그 밖에 `'public'`·`'user'`·`'admin'`.

## 하루(AI 비서) 규칙
- 하루 = 미니서버의 오픈클로(127.0.0.1:18789, 토큰은 ~/.openclaw/openclaw.json에만). 하루와는 MCP로 연결: 오픈클로가 `/api/mcp`를 부릅니다.
- **기능 모듈이 자기 도구를 정의**합니다: 모듈 정의의 `tools: [{name, description, input, run({args, account, userData})}]` (보통 `modules/<id>/tools.mjs`).
  MCP 서버가 모아 `<모듈 id>_<이름>`으로 보여주고, 그 계정의 기능 권한이 있는 도구만 노출·실행합니다. 새 모듈에 tools를 적으면 하루가 자동으로 씁니다.
  `userData(key)`는 그 계정의 계정별 저장 값(저장한 길 등). 결과는 AI가 읽으므로 짧게, 사용자용 오류는 `ApiError`로.
- **미리 챙기기**(core/hunbis/prefetch.mjs): 도구에 `prefetch({text, userData}) → args | null`을 적으면, 질문이 맞을 때 하루 서버가 그 도구를 먼저 돌려
  결과를 `[하루 앱 자료]`로 질문 앞에 붙여 보냅니다(하루의 도구 왕복 한 번 절약, 앱 채팅·음성 대화·시리 모두). 글만 보고 빨리 정하고(네트워크 없이),
  확실하지 않으면 기본값(저장한 지역 등)이나 null. 권한 없는 기능은 안 돌리고, 3초 넘거나 실패하면 빼고 보냄(그땐 하루가 직접 도구를 씀). 대화 기록엔 안 남음.
  **새 기능을 만들 때 자주 물을 만한 도구에는 prefetch를 함께 적습니다**(예: 날씨 = 날씨 말 + '날씨' 앞 지역, 교통 = 출발·도착 → 저장한 길 이름 → 길 목록).
  서버 로그에 `미리 챙기기: <도구> <ms>`가 남습니다(질문·장소는 안 남김).
  이어 묻기: 이번 질문에 맞는 도구가 없고 30자 이하면 같은 대화의 바로 앞 질문(5분 안)을 뒤에 붙여 한 번 더 봅니다('오늘이랑 비교해줘', '부산은?').
  그래서 prefetch는 '이번 말 + 앞 말'이 이어 붙은 글도 받을 수 있게, 이번 말 쪽(앞부분)을 우선해 짭니다.
  **깨울 때 미리 받기**: 도구에 `warm({userData}) → args | null`을 적으면 미리 깨우기(아래) 때 그 인자로 도구를 돌려 모듈 캐시를 채워 둡니다
  (기다리지 않고 뒤에서 동시에, 결과는 버림). 몇 분 지나도 쓸 만한 자료만(날씨 = 저장한 첫 지역, 10분 캐시). 실시간 도착 정보처럼 금방 바뀌는 건 적지 않음.
  모듈 캐시는 받는 중인 promise를 저장해야 질문이 먼저 와도 같은 요청을 이어받습니다. 로그: `깨울 때 미리 받기: <도구> <ms>`.
- **미리 깨우기**(gateway.mjs `wakeHunbis`): 오픈클로는 몇 분 쉬면 내부 준비를 정리해 쉰 뒤 첫 질문이 모델에 가기까지 ~3초 더 걸림.
  글 입력칸에 초점·음성 시트 열기(`/api/hunbis/wake`)·시리 단축어 맨 앞(`/api/hunbis/siri/wake`, 시리 토큰)에서 세션 `haru-wake`로 요청을 보내고
  1.5초 뒤 끊음 → 모델 호출 전이라 ChatGPT 사용량·대화 기록 없음. 3분 안에 쓴(답하는 중 포함) 비서는 깨어 있어 끊기 전에 모델까지 갈 수 있으니 건너뜀.
  보내는 내용(도구 설명·시스템 프롬프트) 줄이기는 효과 없음을 확인(캐시 여부와 상관없이 모델 쪽 4~7초, 2026-12-07).
- 인증은 계정별 기기 토큰(`haru_...`, scopes `hunbis`, DB엔 해시만). 관리자가 하루를 끄면 즉시 막힙니다.
- **도구를 바꾸면**: 오픈클로는 도구 목록을 기억해 이어지는 대화에 옛 목록을 씀 → 하루 동기화가 MCP 주소에 도구 목록 표시(?tools=…, mcp.mjs toolsMark)를 붙여, 도구가 바뀐 채 서버가 켜지면 새 목록을 받게 함(2026-12-23).
- 하루 권한 계정마다 오픈클로 비서 `hunbis-<계정 표시>`와 작업 폴더(문서 주고받는 곳)를 따로 둡니다. 관리자가 계정의 역할·상태·권한을 바꾸면 하루 서버가
  `scripts/hunbis-sync.mjs`를 자동으로 실행합니다(core/hunbis/auto-sync.mjs, 서버 켤 때도 한 번, 오픈클로가 없거나 `HUNBIS_AUTO_SYNC=0`이면 안 함). 손으로는 `npm run hunbis:sync`.
- 도구 순서: 하루 도구 먼저, 없거나 실패하면 오픈클로 자체 도구. 자체 도구 중 미니서버를 다루는 것(명령 실행·PC 파일·설정·자동 실행 등)과 다른 계정의 하루 도구는 막습니다.
- 하루 메신저(하루 탭): 화면 → `/api/hunbis/send` → 하루 서버가 오픈클로 `/v1/responses`(stream, model `openclaw/hunbis-<표시>`, user = 대화의 session 값)에 묻고
  답을 한 줄씩(NDJSON) 화면에 흘려보내며 DB에 저장합니다. 오픈클로는 요청 연결이 끊기면 답을 멈추므로 하루 서버가 끝까지 받습니다(화면을 닫아도 저장).
  오픈클로가 빈 답이나 'No response from OpenClaw.'를 주면 실패로 처리(글은 저장 안 함). 게이트웨이 토큰은 `OPENCLAW_GATEWAY_TOKEN` 또는 ~/.openclaw/openclaw.json에서 읽고 화면·로그에 내지 않습니다. 답하는 중엔 새로 못 보냄(409), 10분 넘게 '답하는 중'이면 실패로 바뀜.
  **대화는 하루 비서 하나**(2026-12-22 사용자 결정 — 피클처럼): 앱·음성 앱·시리로 한 말, 브리핑·모니터링·작업 결과가 모두 하루 비서 대화(messenger.room)에. 새 대화 만들기 없음(startChat은 대화를 안 주면 하루 비서 대화).
  예전에 나눴던 대화는 화면에서 없앰(2026-12-22 사용자 결정). 내용도 모두 지움(첨부·오픈클로 세션까지). 하루 비서가 아닌 대화로 글을 보내면 409. 대화 이름 바꾸기·고정·지우기, 새 대화 제목 짓기(title.mjs), 시간대별 브리핑 대화, 시리 대화는 걷어냄.
  오픈클로 세션은 대화마다 따로(session `haru-c-<16자리>`, 004 이전의 대화 하나는 `haru-messenger`).
  오픈클로 세션 키는 `agent:<비서>:openresponses-user:<session>`.
  대화 지우기: 글·첨부(파일까지)·대화 행을 지우고 `openclaw sessions delete`(뒤에서). 오픈클로는 `.jsonl.deleted.<시각>` 보관본을 남기고,
  보관본은 `session.maintenance.resetArchiveRetention: "1d"`(하루 동기화가 유지)로 하루 뒤 게이트웨이가 지움(1분마다 확인, 기본값은 디스크 한도까지 보관).
  드리밍(오픈클로가 밤마다 대화를 정리해 쌓는 장기 기억: 작업 폴더 memory/·DREAMS.md, 비서 DB 기억 색인)은 사용자 결정으로 그대로 둠 → 지운 대화에서 나온 기억 조각은 남을 수 있음
  (지우는 `openclaw memory forget`은 게이트웨이를 멈춰야 돌아감). 답하는 중인 대화는 못 지움(409). 답은 계정 전체에서 한 번에 하나.
  알림 제목의 앞말(messenger.mjs noticeLead, 2026-12-15): 알림만 보고 무엇을 해야 하는지 알게 — 답에 `[승인 요청]`이 있으면 '승인이 필요해요', `[로그인 화면 열기]`면 '로그인이 필요해요', 작업이 실패하면 '끝내지 못했어요', 작업이 끝나면 '작업이 끝났어요', 보통 답은 '하루' (뒤에 ' · <대화 제목>').
  답 알림: 답이 끝났을 때 요청 연결이 끊겼거나(앱 닫음) 하루 화면이 안 보이면(presence, 10분 지나면 안 보는 것으로) notifyUser로 휴대폰 알림
  (제목 '하루 · <대화 제목>', 본문은 마크다운을 걷어 낸 답 앞 120자, 누르면 그 대화). 알림을 켠 기기가 없으면 아무것도 안 함. 뒤 작업을 시작한 답(작업 시작 말)에는 알림을 안 보냄(run 결과의 started — 결과 글이 올라올 때 알림이 감, 사용자 결정 2026-12-15).
- 시리 단축어: 단축어가 `POST /api/hunbis/ask {text}`(Authorization: Bearer 시리 토큰, scopes `siri`만 — MCP용 `hunbis` 토큰과 서로 못 씀, 쿠키 로그인 안 받음)
  → {answer, next}. 시리 대화 모드: 단축어가 반복 안에서 받아쓰기 → 묻기 → 읽기를 되풀이하다 next가 `stop`이면 멈춤(정상 답은 `listen`,
  끝내는 말(덧붙는 말 '그래·이제·해' 등은 빼고 봄, '중단 해 이제'·'그래 고마워'·'그래 고생했어'도 끝)이면 하루에게 묻지 않고 인사 후 `stop`, 방금(60초 안) 한 말과 똑같은 말이 다시 오면(조용할 때 시리 받아쓰기가 앞 말을 다시 줌) `stop`, 오류·'준비 중'도 `stop`). 목록에 없는 끝인사는 하루가 판단해 답 끝에 `[대화 끝]`(END_MARK)을 붙이면 서버가 떼고 `stop`/`end` — 끝내는 말을 목록에 하나하나 더하지 말 것. 하루에게는 VOICE_HINT(두세 문장, 목록·링크·마크다운 없이, 끝인사면 [대화 끝])를 앞에 붙여 보내고
  대화 기록엔 사용자 말만 저장. 45초 안에 안 끝나면 '준비 중'이라고 먼저 답하고 다 되면 알림. 앱과 같은 하루 비서 대화에 이어짐.
  실시간 음성(끼어들기·바로 대답)은 오픈클로가 음성 모델을 지원하게 되면 다시 검토(사용자 결정, 2026-12-06).
  오류도 answer에 사람 말로 담음(단축어가 그대로 읽음). 토큰은 설정 › 음성 대화에서 계정당 5개까지, 원문은 만들 때 한 번만. 아이폰에서 테일스케일이 켜져 있어야 닿음.
  첨부: 사진 JPG·PNG·GIF·WebP·HEIC 10MB, 파일 PDF·글·코드(txt·md·csv·json·html·xml·yaml·py·js 등 — 화면이 확장자를 보고 글 파일로 올림, hunbis.js TEXT_EXTS) 5MB, 문서 워드·엑셀·파워포인트·한글·zip·옛 doc/xls/ppt·오픈오피스·rtf·epub·bmp·tiff 10MB(아래 '받은 문서 파일'), 한 번에 8개. 컴퓨터에서는 대화 화면에 끌어다 놓기·입력칸에 붙여 넣기로도 첨부(hunbis.js). 먼저 올리고(글에 안 붙은 파일은 하루 뒤 삭제) 보낼 때 붙입니다. 남의 파일은 못 봄.
- 오픈클로 주의: 게이트웨이가 켜져 있으면 `openclaw models auth ...`가 저장되지 않음(작업 스케줄러 "OpenClaw Gateway"를 멈추고 실행).
  ChatGPT 사용 한도에 걸리면 오픈클로가 따로 약 40분 대기(cooldown)를 걸어 한도가 풀려도 막힘 → 미니서버에서 `npm run hunbis:auth`.
  ChatGPT 구독 로그인에서는 /v1/responses의 요청별 tools가 모델에 전달되지 않아서 MCP를 씁니다.
  도구 정책에서 `group:openclaw`을 막으면 웹 검색·웹 읽기·PDF까지 막힙니다(기본 도구 전체 묶음). PC 차단은 runtime·fs·automation 등 개별 묶음으로.
- 하루 목소리(하루 동기화가 유지): `tts.provider: microsoft`, `tts.providers.microsoft.speakerVoice`(hunbis-sync.mjs VOICE, 열쇠 필요 없음). `tts.auto`는 꺼 둠(켜면 모든 답에 소리가 붙음).
  게이트웨이 tts.speak는 글만 받고 목소리는 설정에서 정해짐. 실시간 음성은 아래 참고.
- **하루 비서 대화**(core/hunbis/memory.mjs, 2026-12-14): 피클·닷츠·뮤즈처럼 한 대화에서 비서 일을 계속 맡기는 고정 대화. 계정마다 하나(chat_conversations.source `assistant`, 제목 '하루 비서'), 목록 맨 위 고정, 이름 바꾸기·지우기 없음(서버 400). 하루 탭을 열 때는 예전대로(사용자 결정).
  기억: 사용자가 계속 지키라고 한 것을 하루가 도구 hunbis_memory_save·list·delete로 적음(30가지·300자, user_settings `haru-assistant-memory-v1` — 화면이 쓰는 값이 아니라 USER_DATA_KEYS에 없음). 그 대화에 글을 보낼 때마다 서버가 ROOM_HINT + 목록을 앞머리에 붙임(대화 기록엔 안 남음, 오픈클로가 대화를 압축해도 안 잊게). 다른 대화에는 안 붙음.
  기억 목록은 화면에서도 봄: 하루 비서 대화 위쪽 책갈피 버튼 → '기억해 둔 것' 시트(지우기만, /api/hunbis/memory·memory/delete — 적는 것은 하루에게 말로).
  되풀이 작업: 이 대화에서 건 브리핑(schedule_briefing_add)은 이 대화에 묶임(MCP가 도구에 `talk` {conversationId, room}을 넘김 → briefings.conversation_id) → 때가 되면 묻는 글 없이 **결과 글만** 올림(맨 위에 이름 한 줄, messenger.report의 head·quiet, 기억도 함께). **이 대화에는 사용자가 직접 타이핑·음성으로 한 말만 남기고, 뒤에서 도는 일은 결과만 보여 줌**(사용자 결정 2026-12-14).
  오픈클로는 대화가 모델 한도에 가까워지면 앞부분을 요약(자동 압축, 기본값 그대로) — 하루 DB의 대화 기록은 그대로 남음.
  **뒤 실행 분리**(2026-12-21, 대화를 하루 비서 하나로 모으기 위한 첫 단계 — 피클·닷츠·뮤즈도 뒤에서 도는 일은 본 대화와 따로 돌리고 결과만 올림): 하루 비서 대화에 묶인 브리핑과 모니터링(내 자료 확인·웹 확인의 알림 글)은 그 대화의 오픈클로 세션이 아니라 **뒤 실행 전용 비서**(`haru-bg-<표시>`, 하루 동기화가 만듦, 지침·도구 제한은 하루 비서와 같음)의 **한 번 쓰고 버리는 세션**(`haru-bg-<무작위>`, 끝나면 지움 — messenger.report의 `apart: true` → reportApart)에서 물음 → 날마다 도는 묻는 글·도구 결과가 대화의 기억에 쌓이지 않음. 필요한 것(기억해 둔 것·부탁·미리 챙긴 자료·지난번 확인)은 서버가 붙여 줌.
  그렇게 올린 글은 대화의 세션이 모르므로 chat_messages.apart = 1로 표시해 두었다가(하루가 답하지 못해 서버가 그대로 올린 글도 같음), 사용자가 그 대화에서 다음 말을 할 때(또는 작업 결과처럼 대화의 세션으로 묻는 글에) `[하루가 뒤에서 올린 글]`로 함께 넘기고 답이 오면 표시를 지움(messenger.mjs apartNote: 최근 5개·하나 3000자·합쳐 8000자) — '아까 브리핑에서 말한 그 메일'을 알아듣게. 화면·대화 기록에는 안 남음.
  **지난 대화 찾아보기**(2026-12-22, core/hunbis/recall.mjs): 오픈클로가 앞부분을 요약했거나 다른 대화에서 한 이야기를 하루가 스스로 찾아 읽는 보기 전용 도구 둘 — hunbis_talk_search(낱말·한국 날짜, 그 계정의 모든 대화, 최근 10개를 잘라서. 방금 한 질문 자신은 뺌) · hunbis_talk_read(찾은 글과 앞뒤 글). 위의 '함께 넘기기'에서 빠진 오래된 글(6개째부터)도 이것으로 찾음. 언제 찾을지는 하루가 판단(도구 설명에는 무엇이 들어 있는지만). 지운 대화는 안 나옴.
  오픈클로 자체의 memory_search는 드리밍이 쌓은 기억 파일만 찾음(대화 기록은 없음 — 하루가 헷갈려 하루 안내에 적어 둠). 낱말 검색으로 둠(memory.search.provider `none`, 하루 동기화가 유지 — 비우면 OpenAI API 열쇠가 필요한 의미 검색을 쓰려다 멈춤).
  **동시 실행**(2026-12-22): 뒤 실행은 답하는 글(pending)을 미리 만들지 않고 끝난 뒤에 결과 글만 올리므로, 도는 동안에도 사용자는 하루와 대화할 수 있음(뒤 실행끼리는 계정마다 하나씩 차례로 — messenger inBackLine). 도구 호출이 어느 쪽 것인지는 **토큰**으로 가림: 뒤 실행 비서는 scopes `hunbis-back`인 다른 토큰(mcp.servers.haru-bg-<표시>)을 쓰고, talk.mjs가 그 호출을 지금 도는 뒤 실행의 대화로 넘김(talk.back). 오픈클로는 도구를 부를 때 세션을 알려 주지 않아 비서를 나눈 것(2026.12.2 확인).
  뒤 실행의 호출은 사용자의 승인을 쓰지 못하고(askedAt·pressedAt 없음), 사용자가 시킨 작업을 멈추거나 바꾸지 못하며, 도는 뒤 실행이 없으면 보는 도구만 됨. 새 도구가 '어느 대화인지' 알아야 하면 pendingReply를 직접 보지 말고 **run({talk})의 talk을 쓸 것**. 작업 결과(reportPrompt)는 사용자가 그 대화에서 시킨 일이라 대화의 세션 그대로.
- **미니앱**(core/hunbis/mini.mjs, 2026-12-23, 설계·조사 docs/미니앱-설계.md — 기준: 다른 곳에서 만들 수 있는 앱이면 하루도 만들 수 있게): 하루 권한 계정마다 20개. 목록은 따로 화면 없이 하루 탭 왼쪽 패널에 앱마다 한 줄(사용자 결정 2026-12-23, 피클처럼 — 지난번에 연 뒤 바뀌었으면 점, 이 기기에만 기억 seen.js), 맨 아래 '새 미니앱 만들기'.
  만들기: 하루 도구 hunbis_app_make·app_edit → 뒤 작업과 같은 카드·중지·알림(work.start의 custom) → 바깥 자료가 필요하면 **일꾼이 먼저 찾아 정리**하고(lookup) → **만드는 비서**(haru-mini-<표시>, 하루 동기화가 만듦, 도구 전부 막음)가 그 글만 받아 코드를 씀 →
  코드 검사(checkCode) → 미니서버 엣지로 실제로 열어 입력하고 눌러 봄(인터넷 끊음) → 문제가 있으면 두 번까지 고치게 하고 끝내 안 되면 주지 않음 → 찍은 화면을 보여 주고 한 번 다듬게 함.
    모양은 앱마다 따로(사용자 결정 2026-12-23 — 하루 앱과 똑같이 맞추지 않음): 하루 색·카드는 @layer 안의 시작점일 뿐이고 앱의 CSS가 언제나 이김, 위쪽 막대도 앱 바탕색을 따라감.
    글씨체 15종(mini-fonts.mjs, OFL)은 `node scripts/mini-fonts.mjs`로 data/mini-fonts/에 받아 둠(git 제외, 23MB — 없으면 기본 고딕만). 앱 코드에 이름이 나온 것만 틀에 넣고, 폰은 화면에 나온 글자 묶음만 받음(/api/mini/font, 쿠키 없이 오므로 공개, 틀 정책은 이 주소 하나만 허락).
    날짜·요일 계산은 만드는 비서가 짜지 않게 haru.today·weekday·addDays·daysBetween을 줌(직접 짜다 요일을 틀렸음).
    **효과음**: GPT가 기본으로 받는 안내에 '소리는 Sound 플러그인으로, 없으면 빼라'가 있어(2026-12-25, 비서에게 물어 확인) 하루와 만드는 비서가 효과음을 뺐음 → haru.sound는 이미 있는 신호음을 울리는 함수라고 두 안내에 적고, 앱에 플러그인 안내가 있으면 코드 검사가 돌려보냄. 이 말을 지우지 말 것.
    BUILD_GUIDE에 모양을 한정하는 말을 넣지 말 것. 사용자가 보낸 사진(참고 화면)도 만드는 비서에게 넘김. 만드는 비서에게 웹·파일·하루 도구를 주지 말 것(웹 글에 속아 나쁜 코드를 넣는 길).
  돌리기: 하루가 쓴 스크립트라 **반드시 가둔 틀에서만**(iframe sandbox + 응답 보안 정책 두 겹, allow-same-origin 금지). 앱은 창구(window.haru)로만 하루와 이야기하고, 폰 기능·유튜브는 하루 화면이 대신 함(PAGE_EXTRA는 그 화면만). 새 기능은 창구에 더하고 BUILD_GUIDE에 사실로 적을 것.
    폰 시험(2026-12-23): 틀 안의 복사는 갤럭시에서, 웹 오디오는 아이폰에서 안 됨 → haru.copy·haru.sound(소리 파일).
  내용: 앱마다 JSON 하나(400KB). 하루가 말로(app_write) 바꾼 것과 화면에서 바꾼 것은 서버가 항목 id로 합침 — 화면은 받아 가지 않은 변경을 지운 것으로 치지 않음(sync.js). 되돌리기는 화면과 내용을 함께(고치기 10·하루가 씀 5·되돌리기 3개).
  그래프: 하루가 그림(haru.chart — 막대·선·도넛·진행률·달력 색칠), 앱은 숫자만 넘김. mini-chart.mjs의 chartKit은 **소스가 글로 틀에 들어가므로** 바깥 값·import를 쓰지 말 것. 색은 앱의 색을 따라감.
  합계: 기간별·분류별 합계는 서버가 셈(app_read의 sums·sum, mini-data.mjs summarize) — AI가 더하지 않게.
  **같이 쓰기**(2026-12-23 사용자 결정): 만든 사람이 초대 → 상대가 수락 → 같은 앱·같은 내용. 하루 권한 계정끼리 10명까지. 내용은 모두 읽고 쓰고, 앱 고치기·되돌리기·지우기·사람 관리는 만든 사람만(ownerOnly), 보기만 권한은 없음.
    끊기 = 빼기·초대 취소·모두 끝내기·나가기, 적은 내용은 앱에 남음, 열어 둔 화면은 4초 안에 닫힘. 사본은 만든 사람이 허락했거나(copy_ok) 빼면서 줄 때만. 만든 사람 계정이 지워지면 가장 오래 함께 쓴 사람이 이어받음.
    앱에는 이름과 표시(personId)만 알려 주고 계정 ID·이메일은 주지 말 것(haru.me·haru.people). 새 미니앱 API를 만들면 ours(함께 쓰는 사람까지)·mine(만든 사람만) 가운데 하나를 꼭 거칠 것.
  **알림**(mini-notify.mjs, 2026-12-23, AI 안 거침, 20초마다 확인): ① 같이 쓰는 사람이 내용을 바꾸면 바뀐 항목을 견줘 '누가 무엇을 넣었어요'로 **바로**(사용자 결정 2026-12-24, 잇달아 누른 것만 5초 묶음), 이미 화면으로 본 사람에게는 안 보냄.
    **여럿이 함께 적는 내용만**(사용자 결정): 앱의 `together`(만드는 비서가 정하는 저장 이름 목록)가 바뀔 때만 — 물 마시기처럼 각자 자기 기록을 쓰는 앱은 []라 안 알림. 표시가 없는 옛 앱은 togetherOf가 짐작(personId가 있으면 각자).
    ② 앱이 정해 둔 때(haru.alarms.set — 부를 때마다 목록을 통째로 바꿈, 사람마다 또는 모두의 것). each로 맡기면 목록 항목의 시각·사람을 따라가 내용이 바뀔 때 때도 다시 계산(refresh — **내용을 저장하는 길을 새로 만들면 notices.changed와 refresh를 함께 부를 것**). 조건(when)과 남은 수는 울리는 순간에 서버가 셈.
    끄기는 사람마다 앱마다(mini_quiet, ⋯ 메뉴나 app_notice). ②는 예약의 '전부 멈춤'도 따름. 알림을 안 쓰는 화면으로 고치거나 되돌리면 맡긴 알림도 지움(dropAlarms).
  **하루 자료**(mini-sources.mjs, 2026-12-25, 보기만): haru.weather·events·trips·arrivals. 앱을 연 사람 자신의 것만, 일정·길은 사람마다 앱마다 처음에 허락(mini_grants, ⋯ 메뉴에서 바꿈), 그 기능 권한이 없는 계정은 403.
    기능 모듈의 도구·서비스를 그대로 부름(새 길을 만들지 않음). 일정의 메모·좌표는 안 줌. 길은 **저장한 것만**(아무 곳이나 찾게 하면 ODsay 30회를 다 씀). 같은 물음은 잠시 기억(KEEP_MS).
    같이 쓰는 앱에 내 일정·길의 글이 저장되려 하면 화면이 먼저 물음(host.js guard, leaks.js). 새 자료를 더할 때는 SOURCES·NEEDS·sampleSources(시험용, 진짜와 같은 모양 — 테스트가 견줌)·만들기 안내를 함께 고칠 것.
  **앱 안의 AI**(mini-ai.mjs, 2026-12-25): haru.ai(글, {like: 예시}) → 답하는 비서(haru-ask-<표시>, 하루 동기화가 만듦, 도구 전부 막음, 만드는 비서와 따로)에게 새 세션으로 묻고 지움. 사람마다 하나씩 차례로.
    횟수(사용자 결정): 한 사람이 앱마다 하루 20번·모두 합쳐 50번, 한국 시간 0시에 다시, 답을 못 받은 것은 안 셈. **남은 횟수를 앱 화면 위쪽에 늘 보이고, 다 쓰면 어느 한도인지 알림**(사용자 요구 — 빼지 말 것). 앱 코드에는 횟수 표시를 만들지 않게 함.
    사용자가 누른 바로 뒤에만(host.js — 앱이 저절로 부르면 거절. 사진을 고르고 돌아온 것도 누른 것으로 봄). 도구나 인터넷을 주지 말 것.
    **사진 읽기**(photos, 4장까지 — 틀이 1600px로 줄여 보냄, /api/mini/ai만 본문 9MB): 읽은 값은 앱이 보여 주고 사용자가 확인한 뒤 저장(만들기 안내). 사진은 하루 서버에 저장하지 않음.
    **남는 기록 지우기**(wipe-traces.mjs): 오픈클로 세션을 지워도 코덱스(비서마다 agent/codex-home)와 클로드(~/.claude/projects)에 대화 전체가 사진까지 남음(2026-12-25 확인) → 세션을 지울 때 그 세션이 쓰던 기록을 연결표(state/openclaw.sqlite)에서 찾아 함께 지움(codex delete + VACUUM, 모든 비서 — 사용자 결정 2026-12-25). 한 번 쓰고 버리는 비서(ask·mini·work·bg)는 남은 것도 모두 지움(wipe). 하루 비서에는 wipe를 쓰지 말 것.
    실제 오픈클로로 시험한 스크립트는 끝나기 전에 forget을 기다릴 것(idle) — 먼저 끝나면 세션이 남음.
  **지도**(mini-map.mjs, 2026-12-25): haru.map(칸, {pins, path, onPin…})·haru.places(장소 찾기, 카카오 로컬). 카카오 지도는 카카오 스크립트를 돌려야 해서 **하루 화면과 다른 주소**(ALLOWED_HOSTS의 다른 포트, :8443)의 /api/mini/map에 지도만 띄우고 하루 화면이 얹음.
    그 화면은 카카오의 스크립트·그림만 되고 연결·안쪽 틀·새 창은 막음, 자기와 같은 주소에는 안 얹힘(mapParents). **카카오 스크립트를 하루 화면에서 직접 부르거나 connect-src를 열지 말 것.** 지도는 앱의 것 위에 얹히므로 앱이 창을 띄울 때 지도 칸을 숨기게 함.
    **내 위치**(haru.here, 2026-12-26): 허락(mini_grants location)만 서버가 보고, 좌표는 폰의 하루 화면이 앱에 바로 건넴 — 서버 기록·로그에 좌표를 남기지 말 것(haru.addressAt은 카카오에 물으려고 서버를 지나가기만 함). 앱이 열려 있을 때 부른 그때만. 같이 쓰는 앱에 내 위치가 적히려 하면 먼저 물음(leaksSpot).
    키는 `.env`의 KAKAO_JS_KEY, 하루 주소를 카카오 콘솔의 JavaScript SDK 도메인에 등록해야 함(주소·포트를 바꾸면 다시).
  앱 이름이 나온 말에는 그 앱의 내용을 미리 붙임(prefetch). 뒤 실행(브리핑 등)에서는 만들기·고치기·지우기 안 됨.
- **둘러보기**(core/hunbis/explore.mjs, 2026-12-15 사용자 결정 — 피클처럼 하루가 해 줄 수 있는 일을 쉽게 보이게): 업무 9가지(알림 설정·브리핑·모니터링·메일 정리 및 요약·문서 작성 및 수정·물건 구매·일정 관리·대중교통 길 안내·날씨 안내)를 한 곳(SERVICES)에 적어 두고 세 군데서 씀 — ① 화면: 대화 목록의 하루 비서 바로 아래 '둘러보기'를 누르면 대화 자리에 업무 카드가 대신 뜸(public/hunbis/explore.js, /api/hunbis/explore — 카드를 펼치면 설명·준비할 것·예시, 예시는 새 대화 입력칸에 채우고 '하루와 시작하기'는 새 대화에서 startText를 대신 보냄), ② 하루 도구 hunbis_services(보기만): 업무 목록과 이 계정의 준비 상태·준비 방법, ③ 미리 챙기기: 무엇을 할 수 있는지 묻거나 둘러보기에서 고른 말에 먼저 붙임.
  **준비됐는지는 코드가 확인**(기능 권한, 메일 연결 수, 알림 켠 기기 수, 저장한 길·날씨 지역, 길 안내 켬 — needs = 꼭 필요, nice = 있으면 좋음), 어떻게 이끌지는 하루가 판단(setup에는 사실만). **새 업무를 만들면 SERVICES에 한 항목을 더할 것**(화면·도구에 함께 나옴).
  미리 챙기기 장치는 기능 모듈이 아닌 도구 묶음도 prefetch.add()로 받음(server.mjs — 그 전에는 메일 도구의 prefetch가 실제로는 돌지 않았음).
- **나의 하루**(core/hunbis/usage.mjs, 2026-12-22): 하루에 연결된 AI의 5시간·주간 한도를 막대로. GPT는 게이트웨이 WebSocket의 usage.status(읽기 권한만 — 이메일·잔액은 버림), 클로드는 미니서버 Claude Code의 `claude -p /usage`(모델을 안 부름, 요금 0. 로그인 토큰을 직접 읽지 않음. 하루 서버의 비밀값은 넘기지 않음).
  Claude Code가 그 말을 명령이 아니라 질문으로 받으면(num_turns가 0이 아님) 사용량이 나가므로 서버를 다시 켤 때까지 더 부르지 않음. 값은 1분 동안 기억. 클로드 한도는 사용자의 클로드 앱·Claude Code와 같이 쓰는 것. 모두 비율만 보여 주고 토큰 수는 구독 회사가 주지 않음.
- **뒤 작업**(core/hunbis/work.mjs, 2026-12-11): 글·문서·메일 초안, 여러 곳을 찾아 정리하기, 웹사이트 열어 보기처럼 오래 걸리는 일은 하루 앱 기능으로 만들지 않고 하루에게 비서 일처럼 시킴(사용자 결정).
  하루가 도구 `hunbis_work_start {task}`를 부르면 하루 서버가 그 계정의 **일꾼 비서**(오픈클로 `haru-work-<표시>`, 하루 동기화가 만듦)에게 따로 물어 시키고(세션 `haru-work-<무작위>`, 15분까지, 끝나면 세션 지움),
  하루는 바로 "알겠습니다. 작업을 시작하고 끝나면 알려드릴게요. 작업이 진행되는 동안 다른 말씀 하셔도 돼요."(WORK_SAY, 사용자가 정한 말 — 바꾸지 말 것)라고 답함. 작업 중에도 하루와 계속 대화할 수 있음.
  일꾼이 끝나면 하루 서버가 같은 대화에서 하루에게 '[작업 결과] …'(reportPrompt)를 보내 받은 답을 하루 글로 올림(messenger.report — 사용자 글 없이 하루 글만) + 휴대폰 알림(화면을 보고 있으면 안 보냄, 꼬리표는 매번 다름).
  하루가 다른 답을 하는 중이면 30초씩 20번까지 기다리고, 하루가 정리하지 못하면 결과 글을 그대로 올림. 대화가 지워졌거나 하루 권한이 꺼졌으면 버림.
  **사용자에게는 하루 하나만 보임**: 하루는 언제나 자기가 하는 일로 말하고 일꾼·다른 비서·맡긴다는 말을 하지 않음(도구 설명·하루 안내·결과 안내에 모두 적음).
  **작업 카드와 멈추기**(2026-12-14, 네 비서 공통 구조): 화면은 messages 응답·send의 working/done 줄에 붙는 works [{id, task, startedAt}]로 작업 카드(무슨 일인지·몇 분째·'중지' 단추)를 그림. 중지 = /api/hunbis/work/stop 또는 하루 도구 hunbis_work_stop →
  하루 서버가 일꾼과의 연결을 끊음(askHunbis signal — 오픈클로가 그 실행을 멈춤), 결과 글은 안 올라옴, 이미 한 일은 되돌려지지 않음(화면·도구 설명이 그렇게 알림).
  **진행 단계**(2026-12-15, core/hunbis/progress.mjs): 작업 카드의 '작업하는 중' 자리에 지금 하는 일(브라우저로 보는 중·웹에서 찾는 중·파일 쓰는 중 등, works의 step·steps)을 보여 줌. 일꾼에게 묻는 HTTP 연결은 끝날 때 결과만 주므로(실험으로 확인),
  하루 서버가 게이트웨이 WebSocket에 토큰으로 붙어(operator.read만, 보는 작업이 있을 때만 열고 끊기면 5초 뒤 다시) `agent` 이벤트 중 자기 작업 세션의 도구 시작만 씀 — 도구 이름만(인자·결과·경로는 안 씀), 모르는 도구는 말을 안 바꿈. 연결이 안 되면 단계 없이 그대로 돎. HARU_WORK_STEPS=0이면 끔. 이 연결로 게이트웨이에 쓰는 일(operator.write 등)은 하지 말 것.
  **덧붙이기·정정 = 멈추고 다시**(사용자 결정): 하던 일에 조건을 덧붙이거나 고쳐 말하면 하루가 hunbis_work_start {task: 고친 전체 일, replace: true}로 그 대화의 작업을 멈추고 새로 시작(하루 말은 REDO_SAY), 새 일꾼에게는 '[앞서 멈춘 작업]'으로 앞 일을 알려 이미 해 둔 것을 살피게 함. 쓸지 말지는 하루가 판단(상관없는 새 일이면 차례로).
  오픈클로의 끼워 넣기(steer)는 게이트웨이 WebSocket이 필요해 안 씀(조사: reports/피클 닷츠 뮤즈 비서 구조.md — git에는 없음).
  작업이 시작된 대화 = 그때 하루가 답하던 대화(pendingReply). 계정당 3개까지 받되(WORK_MAX) **일꾼에게는 한 번에 하나씩 차례로 맡김**(work.mjs inTurn — 오픈클로가 일꾼마다 브라우저 연결을 하나만 둬서, 도는 중에 그 일꾼의 새 세션이 시작되면 먼저 돌던 작업의 브라우저가 끊김, 2026-12-14 재현. 동시에 돌리게 바꾸지 말 것), task 4000자. 하는 중인 작업은 서버 메모리에만 → 서버를 다시 켜면 사라짐(반영할 때 주의).
  화면: messages 응답·send의 done 줄에 working(그 대화의 작업 수) → 하루 화면이 결과가 올라올 때까지 3초마다 다시 받음(바뀐 때만 다시 그림).
  일꾼 도구(hunbis-sync.mjs workerTools): 웹 검색·웹 읽기·브라우저 + 자기 작업 폴더 안 파일(tools.fs.workspaceOnly) + 격리된 방 안의 명령 실행(아래). 설정·자동 실행·기기·다른 비서·대화방·외부 메신저·원격 기기 파일·**하루 도구 전부**(다시 작업을 시작하지 않게) 차단.
  **파일**: 일꾼이 자기 작업 폴더의 out/<작업 id>/ 에 만든 파일은 하루 서버가 읽어 결과 글의 첨부로 옮기고 그 폴더를 지움(collectFiles: 보통 파일만, 형식 OUT_TYPES(md·txt·csv·json·html·pdf·그림·docx·xlsx·pptx), 8개·한 개 10MB, 못 준 파일은 하루에게 이름을 알림).
  사용자가 방금 보낸 글의 첨부는 일꾼에게 같이 넘김('이 파일 고쳐 줘', messenger.attachedContent).
  그 대화의 최근 글(12개·4만 자까지)도 서버가 '[이 대화의 앞 내용]'으로 일꾼에게 넘김(work.mjs contextText) — 하루는 task를 짧게 쓰고 '바로 앞의 해설을 PDF로'처럼 가리키기만 함(옮겨 적게 하면 느리고, 안 넘기면 일꾼에게 본문이 없어 실패 2026-12-14).
  **워드·엑셀·파워포인트·PDF는 하루 서버 코드가 만듦**(core/office.mjs: 외부 패키지 없이 ZIP 묶기 + XML, 마크다운 읽기 parseMarkdown은 넷이 같이 씀): 일꾼은 명령을 못 돌려 글만 쓰므로, '이름.docx.md'(마크다운 → 워드: 제목·목록·표·굵게),
  '이름.pptx.md'(→ 파워포인트 16:9: 맨 위 '# 제목'은 표지, '#'·'##'·'---'마다 새 슬라이드, 넘치면 '(계속)' 장으로 나눔, 표), '이름.xlsx.csv'·'이름.xlsx.json'({sheets: [{name, rows}]} → 엑셀: 시트 여러 개·숫자·수식·첫 줄 굵게),
  '이름.pdf.md'(→ PDF: core/pdf.mjs가 인쇄용 HTML로 바꿔 미니서버의 엣지를 화면 없이 띄워 'PDF로 인쇄', 3초쯤, 임시 프로필·한 번에 하나, HTML은 글자만 넣고 보안 정책으로 밖의 주소 차단, 브라우저 위치 HARU_PDF_BROWSER)으로 쓰면 collectFiles가 바꿔 첨부. 틀린 형식·인쇄 실패는 못 준 파일로 알림.
  **명령 실행은 격리된 방 안에서만**(2026-12-14, 오픈클로 격리 실행 + 도커 데스크톱(WSL2)): 일꾼마다 컨테이너 하나(hunbis-sync.mjs WORKER_SANDBOX: mode all·scope agent·network none·메모리 4GB·CPU 4개),
  방에 연결되는 것은 그 일꾼의 작업 폴더뿐(/workspace), 방 안에서는 인터넷·하루 서버·오픈클로에 안 닿고 시스템 영역은 읽기 전용·권한 없음(도커에서 직접 확인). 방 밖 실행(tools.elevated)·모델 쪽 code_execution은 막음.
  방에 든 프로그램 = 이미지 haru-worker-sandbox:3(scripts/worker-sandbox/Dockerfile: 파이썬 pandas·matplotlib·openpyxl·python-docx·python-pptx 등, ffmpeg, ImageMagick, 한글 글꼴. 방 안은 인터넷이 없어 필요한 것은 이미지에 미리 넣음 — 바꾸면 꼬리표 숫자와 SANDBOX_IMAGE를 같이 올림).
  격리 상태에서는 오픈클로가 도구를 한 번 더 걸러서 웹 검색·웹 읽기·PDF·브라우저를 tools.sandbox.tools.alsoAllow로 다시 열어 둠(브라우저는 전부터 쓰던 미니서버 브라우저, sandbox.browser.allowHostControl).
  하루 동기화가 도커 상태를 보고 정함(sandboxState): 방 이미지가 있으면 켬, 도커·이미지가 없거나 HARU_WORKER_SANDBOX=0이면 끄고 예전처럼 명령 실행 묶음을 막음, 도커가 꺼져 있어 모르면 그대로 둠. **격리 없이 명령 실행을 여는 설정은 만들지 말 것**(웹을 읽는 일꾼이 미니서버 전체를 건드릴 수 있음, 테스트가 검사).
  도커 데스크톱은 윈도우에 로그인해야 켜짐 → 재부팅 뒤 로그인 전에는 일꾼 작업이 실패함. 오픈클로 2026.12.2 윈도우 버그로 작업 폴더에 skills 폴더 셋이 없으면 방을 못 만듦(하루 동기화가 미리 만듦, SANDBOX_DIRS).
  **받은 문서 파일**(2026-12-14): 워드·엑셀·파워포인트·한글(hwp·hwpx)·zip을 첨부로 받음(messenger.mjs DOC_TYPES, 10MB). 모델이 바로 못 읽는 형식이라 하루에게는 파일 대신 안내 글(docNote: 내용이 안 보이니 작업을 시작하라)만 보내고,
  작업을 시작하면 하루 서버가 원본을 일꾼 작업 폴더의 in/<작업 id>/ 에 넣어 줌(work.mjs placeDocs, 끝나면 지움) → 일꾼이 방 안의 python-docx·openpyxl·python-pptx·hwp5txt로 읽고, 고친 것은 같은 형식으로 out/에 직접 저장.
  .hwp는 글 읽기만(고친 결과는 워드·PDF로), .hwpx는 결과 형식에도 있음. 방 이미지 꼬리표는 3(옛 doc·xls·ppt 읽는 catdoc 추가). 소리·영상 파일은 아직 안 받음(받아쓰기 도구 없음, 크기).
  로그인·인증·캡차·결제·접속 차단을 만나면 멈추고 보고하게 함. 메일 발송·블로그 게시는 계정 연결이 없어 아직 초안까지만.
  **로그인해서 대신 하기**(네이버, 2026-12-14): **일꾼마다 격리 브라우저**(오픈클로 sandbox.browser, 일꾼별 도커 컨테이너 — 하루 동기화 workerSandbox(…, {browser}), 이미지 haru-worker-browser:5 = scripts/worker-browser/)를 쓰고,
  사용자가 **설정 › 사이트 로그인**에서 자기 브라우저 화면을 열어 직접 로그인함(core/hunbis/browser-view.mjs: 일꾼에게 로그인 화면을 열게 한 뒤 컨테이너의 화면 창(noVNC, 127.0.0.1에만 열림)을 하루 서버가 /browser-view/ 로 중계 —
  하루 권한 계정의 자기 일꾼 컨테이너만(꼬리표 openclaw.sessionKey·연결 폴더로 찾음, 이름은 해시), 웹소켓은 같은 주소(Origin)에서 연 것만, 하루 쿠키는 컨테이너로 안 넘김, 화면 창 비밀번호는 그 계정에게만 주소 # 뒤로).
  **로그인은 일하다 필요해질 때 대화창에서**(사용자 결정 2026-12-14 — 뮤즈·닷츠·피클처럼, 네이버뿐 아니라 어느 사이트든 같게): 일꾼은 로그인 화면을 만나면 그 화면을 연 채 멈추고 '<사이트> 로그인이 필요해요'라고 보고(work.mjs siteHint — 일꾼 전용 브라우저를 쓰는 모든 작업에 붙음),
  하루가 무슨 일 때문인지 말하고 답에 `[로그인 화면 열기]`를 적음(work_start 도구 설명·reportPrompt) → 화면이 단추로 바꿈(markdown.js) → 누르면 그 브라우저가 지금 보고 있는 화면을 대화창 위 시트(#site-sheet, iframe)로 띄움(/api/browser/open에 site 없이)
  (일꾼 보고의 '로그인 주소:' 줄을 서버가 떼어 기억했다가, 단추를 누르면 컨테이너 안 크로미움에 직접 물어(browserTabs, docker exec) 그 사이트 탭을 앞으로 가져오거나 새로 엶 — 브라우저가 새로 켜졌어도 다시 뜸. **탭은 닫지 않음**(다 닫히면 브라우저가 꺼짐), 열 것이 없으면 빈 화면 대신 안내)
  시트 위쪽의 입력칸·단추(지우기·다음 칸·엔터·작게·크게)로 적은 글을 서버가 브라우저에 대신 넣음(/api/browser/type, xdotool — 폰에서는 화면 창 안에서 자판이 안 올라옴. 글은 표준 입력으로만, 기록·GPT 없음).
  브라우저는 주소창·탭 없이 페이지만 보임(이미지의 --kiosk — 적은 글이 주소창으로 들어가 검색어로 나가지 않게, **빼지 말 것**), 사이트 주소는 시트 제목에.
  → '로그인했어요'를 누르면 시트를 닫고 그 말을 대신 보내 하루가 하던 일을 다시 시작해 이어 함. 미리 로그인해 둘 때는 `[네이버 로그인]`(markdown.js LOGIN_SITES)이나 설정 › 사이트 로그인. **새 사이트를 위해 코드를 더할 필요 없음.** 아이디·비밀번호는 그 화면에 직접 넣으므로 하루(GPT)에게 안 감(대화로 받지 않게 안내). 중계 응답은 같은 주소에서만 틀에 넣을 수 있음(frame-ancestors 'self').
  미니서버 브라우저는 일꾼이 못 씀(allowHostControl: false → 다른 계정 프로필을 이름으로 쓰는 길이 없음). 로그인은 일꾼 작업 폴더의 .browser-profile 에 남고(컨테이너를 새로 만들어도 유지), 명령 실행 방·파일 도구에서는 그 폴더가 빈 폴더로 보이게 가림(tmpfs).
  **브라우저에서 임의 스크립트 실행은 꺼 둠**(2026-12-15, 하루 동기화가 유지: `browser.evaluateEnabled: false` — hunbis-sync.mjs BROWSER_EVALUATE): 오픈클로 브라우저 도구의 act:evaluate·wait --fn은 페이지 안에서 아무 자바스크립트나 돌려서, 일꾼이 읽은 웹 글에 속으면 로그인한 사이트의 쿠키·저장소(스크립트가 읽을 수 있는 것)를 꺼내거나 화면 확인 없이 요청을 보낼 수 있음. 보기·누르기·입력·기다리기는 그대로. 쿠키·저장소를 직접 읽는 동작은 원래 일꾼 도구에 없음(오픈클로 CLI·제어 서비스에만). **다시 켜지 말 것**(꼭 필요하면 사용자와 결정, HARU_BROWSER_EVALUATE=1이면 하루 동기화가 안 건드림).
  브라우저는 미니서버(게이트웨이)·집 안 망·테일스케일 주소에 못 닿음: 주소 이동은 오픈클로 기본 정책(browser.ssrfPolicy — 사설망 허용을 켜지 말 것), 페이지 안 요청은 이미지의 차단 규칙(block-private.pac, 크로미움을 감싼 chromium-shim.sh).
  하루 동기화가 이미지 유무로 정함(없거나 HARU_WORKER_BROWSER=0이면 예전처럼 미니서버 브라우저), 설정이 바뀐 일꾼의 옛 컨테이너는 지움(안 지우면 그 일꾼 요청이 500). 일꾼에게는 작업·앞 대화에 네이버가 나올 때 work.mjs naverHint를 붙임(로그인이 안 돼 있으면 설정 › 사이트 로그인을 안내하게).
  옛 방식(.env HARU_NAVER_PROFILES = 이메일=프로필 — 미니서버의 오픈클로 프로필 지정)은 격리 브라우저가 꺼져 있을 때만 통함(켜지면 그 프로필은 거절되므로 줄을 지울 것). 새 사이트는 browser-view.mjs SITES에 더함.
  규칙(꼭 필요한 제한만 — 갈 곳·찾는 방법은 한정하지 않음): 상품을 어디서 어떻게 찾을지는 일꾼이 판단(통합검색·쇼핑 검색 화면의 정렬·필터 모두 가능 — 사용자 결정 2026-12-14: 찾는 방법을 안내 글로 한정하지 말 것. 한 곳이 접속 제한이면 다른 화면으로), 장바구니처럼 되돌리기 쉬운 일은 끝까지, **결제·예약 확정처럼 돈이 나가거나 되돌리기 번거로운 일은 마지막 단추 앞에서 멈추고 정리해 물은 뒤 사용자가 진행하라고 해야**(사용자 결정), 결제는 승인이 있어도 비밀번호 화면 직전까지(비밀번호는 하루에게 안 줌), 캡차·차단은 멈추고 보고(돌아가지 않음 — UA 위장 등 금지).
  **승인은 단추 또는 그러라는 답으로만**(2026-12-14, 피클·닷츠·뮤즈·듀엣 모두 승인 카드의 단추 + 사용자 요청으로 음성도 되게): 일꾼이 마지막 단추 앞에서 멈추고 "이대로 진행할까요?"라고 보고하면 하루가 답 끝에 `[승인 요청]`을 적음(reportPrompt) → 화면이 승인·거절 단추로 바꿈(markdown.js) →
  '승인'을 누르면 서버가 기록(/api/hunbis/approve — 그 대화의 마지막 글이 승인을 요청한 하루 글일 때만, 10분, 한 번만 쓰임)한 뒤 "승인했어요"를 대신 보냄 → 그 대화에서 다음에 시작하는 작업의 맨 위에 서버가 `[승인]` 줄과 승인한 내용을 붙임(work.mjs approvedHint).
  일꾼은 그 줄이 있을 때만 마지막 단추를 누름 — **'진행해'·'응'·'좋아' 같은 말은 승인이 아님**(하루가 사용자의 말을 잘못 알아듣는 길을 없앰).
  **말로 하는 승인**(음성·시리·글, 사용자 요청): 승인을 요청한 하루 글 바로 다음에 사용자가 한 말 전체가 그러라는 답(응·좋아·네 진행해 주세요·승인할게요 — work.mjs saidApproval: 낱말이 모두 YES_WORDS·YES_FILLERS에 있어야 함, 6낱말까지)이면 서버가 승인으로 봄(work.mjs said·take, 10분·한 번만) — 하루(GPT)의 판단이 아니라 코드가 DB에 저장된 사용자의 말을 직접 봄. 사용자 결정(2026-12-15)으로 '승인'만 받던 것을 '응'·'좋아'까지 넓힘 — 하루가 "이대로 진행할까요?"라고 물은 바로 다음의 '응'은 실제 승인. 조건을 바꾸는 말('응 근데 2개로')·아니라는 말·목록에 없는 낱말이 하나라도 섞이면 승인이 아님(그땐 하루가 새로 정리해 다시 승인받음). 서버가 승인으로 보면 하루에게 가는 글 앞에 `[승인 확인]` 줄을 붙여 알림(messenger turnNote) — 승인인지는 하루가 판단하지 않음. 승인했다는 사실은 코드가 확인하지만, 일꾼이 그 줄 없이 누르지 않는 것은 여전히 안내 글로 지키는 것(브라우저 클릭을 코드로 막지는 못함 — 계정 사이 분리는 위처럼 코드·설정으로 막음).
  오픈클로 하위 비서 기능(sessions_spawn)은 안 씀: 하루 앱은 질문 하나에 답 하나를 받는 연결이라 늦게 끝난 결과를 받을 곳이 없고, 기다리게 하면 네 번 중 한 번만 제대로 돌아옴(2026-12-11 시험). 그래서 하루 비서의 차단 목록은 그대로(group:sessions 포함).
- 실시간 음성 대화(전화하듯 바로 대답·끼어들기)는 2026-12-09~10에 만들어 시험한 뒤 **걷어냄**(사용자 결정 2026-12-10). 이유: ChatGPT 로그인으로 쓰는 음성 모델(`gpt-live-1-codex`)은
  잡담만 직접 답하고(하루 비서 설정·도구 없음, 이름·존댓말은 시작 때 부탁 말을 소리로 들려주는 꼼수로 맞춤, 시작 10초), 도구가 필요한 질문은 비서에게 맡겨 9~12초로 기존 방식보다 느림.
  모든 말을 비서가 답하게 하는 `consultRouting: force-agent-consult`는 이 모델에서 세션이 안 만들어짐(OpenAI API 열쇠가 있는 gpt-realtime 계열만).
  **오픈클로가 '음성 모델 + 비서가 전부 답하기'를 ChatGPT 로그인에서 지원하게 되면 그때 제공하는 설정에 맞춰 새로 만들 것.** 예전 구현은 git 기록(커밋 a27476b까지의
  core/hunbis/live.mjs·public/hunbis/live.js·tests/hunbis-live.test.mjs, 게이트웨이 talk.session.* gateway-relay 중계)과 개발기록 '실시간 음성 마무리 정리'에 있음.
- 답 속도(하루 동기화가 유지): 비서별 `tools.codeMode: false`(기본 Code Mode면 하루 도구를 코드로 검색해 불러 왕복 2번 더),
  전체 `tools.toolSearch: false`(도구 설명 먼저 받기 끔), 웹 검색은 `tools.web.search.provider`를 비워 모델 내장 검색
  ('codex'는 검색마다 별도 Codex 작업이라 ~30초). 생각 수준(thinkingDefault low)은 빨라지지 않아 기본값 유지. 모델 한 번 왕복이 2~9초로 들쭉날쭉한 건 ChatGPT 쪽.
- **대체 모델 = 클로드**(2026-12-17 사용자 결정, 하루 동기화가 유지 — hunbis-sync.mjs FALLBACK): 기본은 GPT(ChatGPT 구독), GPT가 한도에 걸리면 `anthropic/claude-sonnet-5-5`가 대신 답함(하루 비서·일꾼 모두).
  **API 열쇠가 아니라 미니서버의 Claude Code 로그인(Team 구독)으로만 돌게** `agents.defaults.models`에 `agentRuntime: claude-cli`를 고정 — 따로 요금이 안 나가고 구독 한도(클로드 앱·Claude Code와 같이 씀)에서 차감.
  비서 설정의 model이 문자열이면 기본 대체 모델을 안 받아서 비서마다 `{primary, fallbacks}`로 적음(primary는 지금 값 그대로). 클로드로 돌 때도 오픈클로는 클로드 자체의 파일·명령 도구를 주지 않고 도구 정책을 거친 오픈클로 도구만 줌 → 미니서버 차단·격리된 방 그대로(시험으로 확인).
  Claude Code 로그인은 한 달쯤마다 끝남(`claude auth status`, 이번은 2027-01-01~04) — 끝나면 대체 모델만 실패. 제미나이는 구글 로그인이 AI Ultra 요금제만 받아(AI Pro 거절 확인) 보류, API 열쇠는 사용자가 보류. `HUNBIS_FALLBACK=''`이면 대체 모델 없음.
- 연결된(페어링된) 기기의 파일·명령 도구(dir_list·file_fetch·file_write·node_exec 등, NODE_TOOLS)는 묶음에 안 들어 있어 하루 비서·일꾼 모두 이름으로 막음(2026-12-17 — 하루 비서가 '미니서버 폴더 목록'에 dir_list를 실제로 불렀음, 연결된 기기가 없어 실패).

## 백그라운드 알림(웹 푸시) 규칙
- 표준만 씀(외부 라이브러리 없음): 브라우저가 준 구독(endpoint·p256dh·auth)으로 내용을 RFC 8291(aes128gcm)로 암호화, VAPID(ES256 JWT, 12시간)로 서버 증명.
  서버 키는 `data/push-keys.json`(위치는 `HARU_PUSH_KEYS_FILE`), 바꾸면 모든 기기가 다시 켜야 함. VAPID sub는 `HARU_PUSH_SUBJECT` 또는 https://<ALLOWED_HOSTS 첫 주소>.
- 아이폰에는 **선언형 웹 푸시**(push.mjs pushPayload, iOS 18.4+)로 보냄: 아이폰이 sw.js를 깨우지 않고 직접 띄움. 2026-12-24 출근 알림이 폰에 닿고도 워커가 멈춰, 다음 알림이 올 때 같이 떴음(집을 나서 와이파이→모바일로 바뀌는 때).
  sw.js의 알림에는 **하루 서버에서 받아 와야 하는 것(아이콘 등)을 애플 기기에서 넣지 말 것.** 누르면 갈 주소는 ALLOWED_HOSTS 첫 주소.
- 구독 주소는 브라우저 회사 푸시 서버만 받음(애플·구글 FCM·모질라·윈도우). 푸시 서버가 404·410이면 구독을 지움. 로그엔 호스트만(구독 주소 전체 안 남김). 계정당 기기 10개.
- 아이폰: Safari '홈 화면에 추가'한 앱(iOS 16.4+)에서만, 권한 요청은 사용자가 누른 스위치 안에서, 받은 푸시마다 알림을 꼭 띄움(sw.js).
- 알림을 누르면 그 알림의 url로 감: 워커(sw.js)가 갈 곳을 적어 두고(Cache Storage haru-open-v1) 열린 화면에 알리고 직접 옮기기도 함 → 화면(push.js followOpen)이 열릴 때·앱으로 돌아올 때 적힌 곳을 읽어 이동(아이폰은 자던 앱에 워커의 말이 안 닿음). **새 알림에는 꼭 그 일에 해당하는 화면 url을 넣을 것.**
- 다른 기능이 알림을 보내려면 `push.notifyUser(userId, {title, body, url, tag})` (같은 tag는 알림 하나로 바뀜).
  **같은 tag로 바뀌는 알림은 폰에 지난 알림이 남아 있으면 배너·소리 없이 내용만 바뀜** → 매번 울려야 하는 알림(길 안내 등)은 tag에 시각을 넣어 다르게(2026-12-10 퇴근 때 못 봄). 안드로이드는 sw.js가 renotify로 다시 울림.
- 앱을 다시 설치하면 알림 권한이 처음으로 돌아가고 자동으로 켤 수 없음(권한은 누를 때만 물을 수 있음) → 알림을 쓰는 계정(알림 켠 기기가 있었거나 길 안내·구역 알림을 켬)인데
  이 기기가 꺼져 있으면 홈 맨 위에 '켜기' 띠(public/home/push-nudge.js, 닫으면 그 기기에선 다시 안 띄움).

## 캘린더 규칙
- 네이버 캘린더 같은 구조(연동 아님): 캘린더 여러 개, 하루 계정끼리 공유(owner·editor·viewer, 초대하면 받는 사람이 수락), 체크한 캘린더를 겹쳐 봄.
- 캘린더 색은 사람마다 따로(calendar_members.color), 일정 색은 공유한 모두에게 같음(calendar_events.color, 비면 캘린더 색).
- 시간은 KST 고정(`recur.mjs`의 날 번호). 일정은 UTC 밀리초 [start, end), 하루 종일은 첫날 0시 ~ 마지막 날 다음 날 0시.
- 반복은 JSON `{freq: daily|weekly|monthly|yearly|lunar, interval, days?, until?}`, 뺀 날은 exdates, 범위 검색용 last_end_at.
  고치기·지우기 범위: 이 일정만(one)·이후(after)·전체(all). 음력은 1990~2050 표 안에서만.
- 공휴일·음력 표는 천문연 API(`KMA_API_KEY` 또는 `KASI_API_KEY`, data.go.kr 같은 키). 공휴일은 12시간+파일 캐시, 실패하면 공휴일 없이 보여줌.
- 일정 알림: 새 일정은 알림 없음이 기본(화면·하루 도구 모두, 사용자가 고르거나 말할 때만). 사람마다 따로(calendar_reminders.minutes, 하루 종일은 그날 0시 기준이라 -540 = 그날 오전 9시), 1분마다 확인, 다시 켜면 10분 안에 놓친 것만 보냄.
  공유 캘린더의 일정이 바뀌면 알림을 켠 다른 사람에게 알림.
- 모듈 연결: `createModules({env, db, accounts, notify})`로 DB·계정·알림을 받고, 모듈의 `removeUser(userId)`는 계정 완전 삭제 트랜잭션에서,
  `start()`는 서버 켤 때 부름. 지운 계정이 나간 캘린더는 남은 사람이 없으면 지우고, 관리자가 없으면 편집자 먼저·오래된 사람 순으로 관리자.

## 예약 규칙 (때 맞춰 알림)
- 하루에게 말로 겁니다("20분 뒤에 빨래 꺼내라고 알려 줘", "매주 월요일 8시에 분리수거 알려 줘") → 하루 도구 `schedule_add`(글·음성·시리 모두). 화면(/schedule/)의 '새 예약'으로도 만듦(`POST /api/schedule/create`, 같은 규칙 — 처음엔 하루에게만 맡겼다가 사용자 요청으로 추가, 2026-12-11).
- 때는 하루 서버가 잼(20초마다 확인, 오픈클로 자동 실행은 안 씀). 알림은 코드가 바로 보냄(AI 안 거침): 제목 = 알림 글, 꼬리표는 울릴 때마다 다름.
- 시각 계산은 서버가(한국 시간 고정): `inMinutes`(몇 분 뒤) 또는 `time`(HH:MM) + `date`(없으면 오늘, 지났으면 내일). 반복 `{freq: daily|weekly|monthly, clock, days?, day?}`(평일 = weekly 월~금, 없는 날짜의 달은 건너뜀).
- 고치기(`schedule_update`, `POST /api/schedule/update`): 글만 주면 글만, 때를 하나라도 주면 때를 통째로 다시 정함(만들 때와 같은 규칙). 고치면 다시 켜짐, 끝난 예약은 못 고침.
- 서버가 꺼져 있던 동안 지난 예약은 10분 안의 것만 늦게 보내고 나머지는 다음 때로 넘김. 한 번짜리는 울린 뒤 '지난 예약'으로 하루 남았다가 지워짐. 계정당 30개, 글 200자.
- **전부 멈춤**(2026-12-15, modules/schedule/pause.mjs): 알림·브리핑·모니터링을 한 번에 멈추는 계정별 스위치(예약 메인 화면, 하루 도구 schedule_pause, /api/schedule/pause). 멈춘 동안에는 때가 와도 보내지 않고 다음 때로 넘김(한 번짜리는 울리지 않고 지나감, 걸어 둔 예약은 그대로). 값은 user_settings `haru-schedule-pause-v1`(화면이 직접 쓰는 값이 아니라 USER_DATA_KEYS에 없음). 길 안내·일정 알림은 이 스위치와 상관없음.
- 예약은 **알림**과 **브리핑** 두 가지이고 표·규칙·API·하루 도구·화면을 모두 따로 둠(사용자 결정 2026-12-11: 한 화면·한 표에 섞지 않기). 위까지는 알림 규칙. 예매·가격 지켜보기는 아래 모니터링. 미니서버에 스피커가 없어 소리로 말하기는 안 함.
- 브리핑(2026-12-11): 때가 되면 담긴 부탁을 하루에게 대신 물어(core/hunbis/briefing.mjs, 뒤 실행 — messenger.report의 apart, 안내 BRIEFING_HINT) 답을 알림 하나로(제목 '하루 브리핑 · <이름>', 본문 답 앞 160자, 누르면 그 대화).
  **시간대 방식**(사용자 결정): 반복 브리핑 = '시간대'(계정당 5개), 시간대 하나에 부탁 5개까지 담아 한 번에 물음(briefings 한 줄 + briefing_items). 이름을 비우면 시각으로 지음('아침 브리핑', 자동 이름은 시각을 바꾸면 따라감). 같은 때(같은 반복·시각)로 또 만들면 그 시간대에 부탁을 더함(merged). 반복 없는 한 번짜리는 따로 5개까지, 울리면 지워짐. 부족하면 늘리기로 함.
  대화: 반복·한 번짜리 모두 하루 비서 대화에 결과 글만(briefings.conversation_id는 예전 값이 남아 있어도 안 봄). 하루가 할 수 있는 일은 평소 대화와 같음(막아 둔 도구를 열지 않음).
  예약 권한 + 하루 권한(`hunbis`)이 있어야 함(없으면 브리핑 화면에 안내만, API는 403). 못 만들면 '브리핑을 만들지 못했어요' 알림만. 늦은 것(10분 넘음)·권한 꺼진 계정은 조용히 넘김. 브리핑을 만드는 동안에도 사용자는 하루와 대화할 수 있음.
  예약 모듈은 메신저를 모르므로 server.mjs가 메신저를 만든 뒤 `setBriefer`로 묻는 함수를 넣음(없으면 브리핑을 못 검). API는 /api/schedule/briefing/list·create·update·toggle·delete.
- **모니터링**(2026-12-15, 예전 이름 '감시'와 '먼저 챙기기'를 하나로 합침 — modules/schedule/watch-*.mjs, 표 watches, core/hunbis/watch.mjs. 코드 이름은 watch 그대로): 알림·브리핑과 또 따로 둠. **전부 하루에게 말로 맡기고, 화면(/schedule/watch/)은 맡긴 목록을 보고 끄거나 지우기만**(사용자 결정 2026-12-15: 무엇을 챙길지는 사람마다 다르므로 '내 일정·메일 챙기기' 같은 고정 항목·켜고 끄는 설정 화면을 두지 않음 — 메일만, 일정만, 상품 하나만 따로 걸 수 있게).
  하루 도구 schedule_watch_add {task, look?, name?, everyMinutes?, time?, days?, repeat?}·list·update·delete. 보는 곳(look, 걸 때 하루가 정함)은 두 가지이고 길이 다름:
  **web(웹사이트)**: 하루 서버가 **일꾼에게 대화 없이 확인만** 시키고(work.mjs check — 작업 카드·결과 글 없음, 작업 수에 안 들어가고 그 계정의 다른 작업과 같은 줄에서 차례로) 보고 끝 줄의 `알림: 예/아니오/확인 못 함`을 **코드가** 읽음(watch.mjs readVerdict). 아니오 → 하루를 부르지 않음. 예 → 맡긴 대화에서 하루가 정리한 글을 올림. 확인하다 로그인이 필요해지면 평소처럼 `[로그인 화면 열기]`로 알리고 멈춰 둠(하루가 schedule_watch_update enabled: true로 다시 켬).
  **mine(하루 앱 안의 내 자료 — 일정·메일함·날씨 등)**: 맡긴 대화에서 하루에게 직접 묻되(묻는 글은 대화에 안 남음) **그 차례에는 보는 도구만**(안내 글이 아니라 코드가 막음): messenger.report({apart: true, readOnly: true}) → talk.mjs의 readOnly → core/hunbis/mcp.mjs가 **도구 정의에 `readOnly: true`가 없는 도구를 거절**(LOOK_ONLY). 알릴 것이 없으면 하루가 상태 한 줄 + `[알릴 것 없음]`이라고 답하고 그 답은 올리지 않음(messenger.report의 skip — 답하던 글을 지우고 한 줄만 마지막 확인 결과로 남김). 확인할 것(task)에 맞는 자료는 서버가 미리 챙기기 장치로 먼저 받아 붙임(prefetch.gather — 하루가 아무것도 안 보고 넘기지 않게).
  지금 보는 도구: 일정·음력·캘린더 목록, 날씨, 저장한 길 목록, 예약·브리핑·모니터링 목록, 메일함 목록·메일 찾기(보낸 사람·제목)·메일 본문 읽기(고른 메일 하나씩), 기억 목록, 작업 목록. **새 도구를 만들 때 아무것도 바꾸지 않는 도구에만 readOnly: true를 적을 것**(안 적으면 막힘 — 안전한 쪽). 경로 검색(transit_routes, ODsay 하루 30회)은 일부러 뺌. 메일 본문 읽기(mail_read)는 사용자 결정(2026-12-15)으로 열어 둠 — 뒤에서 도는 확인 차례에도 메일 본문이 GPT로 감. 테스트(tests/hunbis-lookonly.test.mjs)가 목록을 검사.
  공통: 알릴 일이 없으면 조용(대화·알림 없음, 마지막 확인 결과만 적어 다음 확인 때 '지난번'으로 넘김). 알릴 일이면 맡긴 대화(하루 비서 대화)에 글(맨 위 '**모니터링 · 이름**')과 휴대폰 알림(제목 앞말 '모니터링 알림') → 한 번 알리면 꺼짐(repeat면 계속) — 이렇게 목표를 이뤄 꺼진 모니터링은 **고쳐도 꺼진 채로**, enabled: true로 분명히 켤 때만 다시 지켜봄(2026-12-17 사용자 결정, 인증 완료 메일을 알린 뒤 '2시간마다로 바꿔'에 다시 켜져 계속 돌았음). **확인만 함**(담기·예매·결제·만들기·고치기·보내기는 알림을 받은 사용자가 시키면 그때 평소 작업·승인 규칙대로). 세 번 잇따라 확인하지 못하면 멈추고 알림 — 단 하루(모델)가 아예 답하지 못한 것(사용 한도·연결 끊김, 결과의 model)은 세지 않고 다음 때로(2026-12-17 사용자 결정, GPT 한도로 멀쩡한 모니터링이 멈췄음). 하루가 답했는데 확인 못 함·일꾼이 확인 시간(6분)을 다 쓴 것은 셈. 기간이 끝나면 알리고 지움. 전부 멈춤이면 쉼.
  때: 간격 60~1440분(없으면 180분). time(HH:MM, 한국 시간)을 주면 그 시각부터, 안 주면 걸자마자 한 번 — 간격 1440분 + time이면 날마다 그 시각(다음 때는 정해 둔 때에서 간격만큼씩 넘겨 밀리지 않음). 고치거나 다시 켜면 정해 둔 때는 그대로 두고 곧 한 번 확인(watches.soon). 기간 1~30일(없으면 7일), days 0이면 끌 때까지(until_at 0).
  한도(하루(GPT) 사용량을 지키려는 것 — 확인 한 번이 뒤 작업 또는 하루에게 묻기 한 번): 계정당 5개(2026-12-15 사용자 결정으로 3 → 5), 계정당 하루 48번(서버 메모리), 웹 확인 한 번 6분까지. 늘리려면 사용량을 보고 사용자와 정할 것.
  반영 직후 몇 분은 하루가 새 도구를 못 봄(하루 동기화가 끝나고 오픈클로가 도구 목록을 다시 받아야 함). 예전 먼저 챙기기 값(user_settings `haru-nudge-v1`)은 안 씀(남아 있어도 무해).
- 새 기능 모듈이라 기존 계정은 관리자 화면에서 '예약' 권한을 켜 줘야 보임(관리자는 바로 보임).

## 메일 규칙 (지메일·네이버 메일)
- 방식은 IMAP(읽기·옮기기)·SMTP(보내기) 표준 + **앱 비밀번호**(2026-12-14 사용자 결정: 두 메일에 같은 코드·같은 규칙, 계정별). 외부 패키지 없이 core/mail/에 직접 구현.
  브라우저로 메일 화면을 다루는 방식은 느리고 확인 절차를 코드로 못 막아서 안 씀.
- 연결: 설정 › 메일에서 사용자가 앱 비밀번호를 직접 입력 → 서버가 실제 로그인·휴지통 폴더를 확인한 뒤 저장. 계정당 4개(BOX_MAX).
  비밀번호는 AES-256-GCM으로 암호화해 mail_accounts.secret에(열쇠는 DB 밖 data/mail-key.json, 위치 HARU_MAIL_KEY_FILE — 잃으면 다시 연결), 화면·로그·하루(GPT)에게 보내지 않음. 네이버는 아이디(@ 앞)로, 지메일은 주소로 로그인.
- **하루가 대신 연결**(2026-12-15 사용자 결정, 피클처럼): 사용자가 맡기면 뒤 작업으로 일꾼이 로그인된 브라우저에서 앱 비밀번호를 만들고(네이버는 IMAP/SMTP 사용도 켬) 작업 폴더의 out/<작업 id>/mail-link.txt 에 한 줄씩 `<gmail|naver> <주소> <값>`을 적음(보고 끝 줄 `메일 연결: …`도 받음 — 처음엔 보고 줄만 받았더니 일꾼이 '보고문에 비밀번호를 드러내는 것은 안전하지 않다'며 만들지 않고 멈춰서 파일로 바꿈, 메일 연결을 맡긴 것이 곧 승인이라 다시 묻지 않게 안내) → 하루 서버가 그 파일을 읽고 바로 지워(첨부로 안 감, work.mjs takeLinkFile·takeMailKeys·linkMail) mail.connect로 직접 연결하고 결과만 '[하루 서버] …연결했어요'로 덧붙임.
  **값은 일꾼(GPT)만 봄** — 하루 본체·대화 기록·알림·로그에는 안 남김(테스트가 검사). 일꾼 안내(mailLinkHint)는 메일 연결·앱 비밀번호 이야기가 나온 작업에만 붙음. 2단계 인증이 꺼져 있으면 켜지 않고 보고, 재확인·인증 화면은 로그인 화면처럼 사용자가 직접. 연결 끊기는 설정 › 메일에서(하루 도구 없음). 연결된 뒤의 메일 찾기·정리·보내기는 뒤 작업이 아니라 하루 메일 도구가 하는 일(몇 초) — 일꾼이 메일 웹 화면을 브라우저로 다루면 몇 분씩 걸려서(2026-12-15 광고 메일 9통 정리가 뒤 작업으로 감), 작업 시작 도구 설명·일꾼 안내·연결 결과 글에 그 사실을 적어 둠.
- 하루 도구(hunbis_mail_*, 하루 권한): boxes · search · read · clean_scan · trash_plan · trash_run · draft · send. 가리키는 번호(ref·group·plan·draft)는 서버 메모리(1시간, 계획·초안 30분) — 서버를 다시 켜면 사라짐.
- **하루에게 가는 것**: 찾기·정리에는 보낸 사람·제목·날짜만, 본문은 read로 고른 메일 하나(6000자, 메일 모니터링의 확인 차례에도 읽을 수 있음). 읽어도 읽음 표시는 안 바뀜(BODY.PEEK).
- **정리 = 휴지통으로 옮기기만**(완전 삭제 없음, 네이버 MOVE·지메일은 휴지통에 복사 + 지움 표시). 휴지통 폴더는 서버가 알려 주는 표시(Trash) 먼저, 없으면 이름.
- **승인 규칙(코드가 확인)**: trash_plan·draft를 만든 뒤 **같은 대화에서 사용자가 승인 단추를 눌러야** trash_run·send가 됨(2026-12-14, 뒤 작업의 승인과 같은 단추 — 하루가 답 끝에 `[승인 요청]`을 적으면 화면이 승인·거절 단추로 바꿈, 누르면 /api/hunbis/approve가 기록).
  서버는 둘을 봄: server.mjs talk의 askedAt(사용자 글 바로 뒤의 답일 때만 있음)과 pressedAt()(그 대화에서 승인 단추를 눌렀거나 승인 요청 바로 다음에 그러라고만 답한 시각 — 응·좋아·보내 줘, 10분·한 번만 쓰임, 계획·초안보다 뒤여야 함). 다른 말이 섞인 답은 안 통함. 음성·시리에서도 같음.
  같은 차례에 계획하고 바로 실행, 브리핑·작업 결과처럼 뒤에서 도는 차례, 다른 대화·계정은 409. 계획·초안은 한 번만 씀. 사용자 결정: 정리는 매번 승인(한 번 승인한 보낸 사람을 자동으로 넘기지 않음).
  (단추로 바꾸기 전에는 사용자의 말을 하루가 승인으로 잘못 알아듣는 길이 있었음 — 이제는 단추 기록이 없으면 서버가 거절.) 승인 기록은 서버 메모리라 서버를 다시 켜면 다시 눌러야 함.
- 폴더가 그동안 바뀌면(uidValidity) 번호가 다른 메일을 가리킬 수 있어 멈춤. 한 번에 옮기는 수 5000통, 정리할 때 보는 수 폴더마다 최근 1000통.
- **폴더**(2026-12-15): 찾기·훑어보기·계획은 받은편지함만이 아니라 그 밖의 폴더·자동 분류함도 봄(네이버 SNS·프로모션·청구, 지메일 라벨 — service.mjs mailFolders: 휴지통·스팸·보낸·임시·전체보관·별표·중요·내게쓴메일함 제외). 받은편지함만 보던 때는 네이버가 SNS 함으로 나눠 둔 Facebook 메일을 못 찾아 하루가 브라우저 작업으로 돌아갔고 두 번 끊김.
- **조건으로 전부 고르기**: mail_trash_plan의 match [{from, subject, box, folder}] = 그 조건의 메일 전부(기간·수 제한 없이 서버가 직접 찾음). 네이버 IMAP은 폴더마다 최근 1000통쯤만 내놓으므로, 옮긴 뒤 같은 조건으로 다시 찾아 이어 옮김(10번까지, 합쳐 5000통). 승인은 그 조건에 대한 것.
- 옮기다 일부만 되면 된 만큼을 폴더별로 돌려줌(moved·error), 하나도 못 옮겼으면 오류.
- **속도**: 네이버는 머리말 받기가 한 통에 0.05초쯤(300통 18초) → 연결을 6개까지 열어 나눠 받고(headers) 메일함끼리도 동시에. 두 메일함 훑어보기 44초 → 8초(실측).
- **연결된 메일함의 메일 지우기는 뒤 작업으로 받지 않음**(work.mjs isMailCleanup → 409로 메일 도구를 알림): 브라우저로는 몇 분씩 걸리다 끊기고 서버의 승인 확인을 비켜 감. 연결한 메일이 없거나 연결을 맡기는 작업이면 그대로 받음.

## 날씨를 빨리 보여 주기
- 느린 곳은 폰이 현재 위치를 잡는 시간(몇 초)과 서버가 그 격자의 날씨를 처음 받을 때(약 1초, 단기예보 getVilageFcst. 그 뒤 10분은 바로)입니다(2026-12-10 측정).
- 날씨 화면·홈 위젯은 `watchWeather(place, show)`(public/weather/weather-data.js → weather-quick.js)로 받습니다: 지난번 날씨(3시간 안)를 먼저 그리고,
  현재 위치는 지난번 위치로 먼저 물은 뒤 폰이 새 위치를 잡아 달라졌을 때만 다시 받습니다. 2분 안에 받은 날씨는 다시 안 받습니다.
- 받아 둔 날씨·마지막 위치(약 1km로 줄인 값)는 이 기기에만 두고(`haru-weather-cache-v1`·`haru-weather-position-v1`), 로그아웃·계정이 바뀌면 지웁니다(sync.js `DEVICE_KEYS`).

## 홈 위젯 규칙
홈 화면은 기능 목록이 아니라 사용자가 고른 위젯을 보여줍니다. 기능마다 위젯을 제공할 수 있습니다.
- 서버: 모듈 정의에 `widgets: [{type, name, description}]`를 적습니다. `/api/modules`로 공개됩니다.
- 화면: `public/<id>/widgets.js`가 `export const widgets = {<type>: {options?, render}}`를 내보냅니다.
  - `options()`(선택): 추가할 때 고를 설정 `{choices: [{label, detail, settings}], empty}`
  - `render(frame, settings)`: `frame.body`에 그리고 정리 함수를 돌려줍니다. `frame.setTitle/setLink/onRefresh`를 쓸 수 있습니다.
- 배치(순서·설정)는 `haru-home-widgets-v1`에 저장합니다. 기기(localStorage)에 두고 로그인했으면 계정별 서버에도 저장합니다 (아래 '계정별 저장').
- 위젯은 자주 그려지므로 외부 API 호출을 아낍니다 (경로 검색은 열 때·새로고침 때만, 실시간 정보만 30초 갱신).

## 새 모듈 추가 순서
1. `modules/<id>/index.mjs`에 `create<Name>Module({env, fetchJson})` 작성 → `{id, name, description, page, hue, icon, widgets, routes}` 반환
   (`hue`: 파스텔 6색 중 하나, `icon`: 24×24 SVG 안쪽 그림 문자열)
2. `modules/index.mjs` 목록에 추가
3. `public/<id>/index.html`과 스크립트 작성. `<head>`는 다른 화면(예: `public/weather/index.html`)의 머리말을 그대로 복사합니다
   (viewport-fit=cover, theme-color, PWA 태그 7줄 — `tests/pwa.test.mjs`가 검사). 그 뒤 `/theme.js`, `/style.css`, `/<id>/<id>.css`를 불러오고, 스크립트는 절대 경로로 불러옵니다.
   화면에 `<main class="page">`, `<p id="toast" class="toast">`, `<nav id="tabbar" class="tabbar">`를 두고 `shell.js`를 import하면 탭·로고가 붙습니다.
4. 홈 위젯이 있으면 `public/<id>/widgets.js` 작성 (맨 위에서 `loadStyle('/<id>/<id>.css')`)
5. `modules/<id>/*.test.mjs` 테스트 작성, `npm test`와 `npm run check` 통과 확인
6. `docs/개발기록.md`에 기록

## 확인 명령
- **실제 오픈클로로 시험할 때는 사용자의 대화·알림을 건드리지 않게**(사용자 요청 2026-12-15, 대화가 하나가 되어 2026-12-22 고침): 시험 스크립트가 DB 사본(`VACUUM INTO`)을 열어 메신저를 만들고 하루 비서 대화의 session을 시험용 이름으로 바꿔 물은 뒤, 그 세션을 지우고(forget-session) 사본도 지움. notify를 안 넣으면 알림이 안 감.
  실제 서버에 꼭 보내야 하면 `/api/hunbis/send` 본문에 `quiet: true`(그 글의 답·작업 결과만 알림 없음) — 단 시험 글이 사용자의 하루 비서 대화에 남음. 다른 알림(예약·브리핑·길 안내)을 시험할 때도 사용자의 폰에 보내지 않는 방법을 먼저 마련할 것.
- `npm test` : 전체 테스트 (`**/*.test.mjs`)
- `npm run check` : 문법 검사
- `npm start` : 로컬 실행 → http://127.0.0.1:4317
- `npm run update:minipc` : 미니서버 서버를 GitHub 최신 코드로 갱신 (커밋·푸시한 것만 반영, 테스트 실패 시 재시작 안 함)
- 환경변수 `HOST`, `PORT`, `ALLOWED_HOSTS`(쉼표 구분 `호스트:포트`)로 미니서버 등에서 접속 주소를 정합니다.

## 작업 방식
- 사용자는 한국어로 소통합니다. 화면 문구와 주석도 한국어로 씁니다.
- 기능을 바꾸면 테스트도 함께 고치거나 추가합니다.
- 커밋·푸시·배포는 사용자가 요청할 때만 합니다.
- 작업을 마치면 `docs/개발기록.md`에 날짜, 한 일, 남은 일을 적습니다.
