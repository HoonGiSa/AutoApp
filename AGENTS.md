# 하루(AutoApp) 작업 지침

AI 코딩 도구(Codex, Claude Code 등)가 이 저장소에서 작업할 때 먼저 읽는 문서입니다.
`CLAUDE.md`는 이 파일을 그대로 불러옵니다. 지침은 이 파일 하나만 고칩니다.

## 프로젝트 한 줄 요약
**하루**는 일상 기능을 모은 개인 생활 자동화 서비스입니다 (저장소·배포 이름은 아직 AutoApp). 사용자는 웹 화면(아이폰)으로 쓰고,
AI 비서 "훈비스"(오픈클로 + 텔레그램, 별도 프로젝트)는 AutoApp의 API를 도구로 호출합니다.

## 설계 원칙
- **기능은 모듈 단위**: `modules/<id>/index.mjs`가 API를 정의하고, `public/<id>/`가 화면입니다.
  `modules/index.mjs` 목록에 한 줄을 추가하거나 빼서 기능을 켜고 끕니다. 메인 화면은 `/api/modules`로 목록을 자동으로 받습니다.
- **정확한 계산은 코드가, 대화는 AI가**: 경로 정렬·합계·파일 생성 같은 일은 AutoApp 코드가 맡습니다.
- **권한은 AutoApp이 검사**: 훈비스가 속더라도 AutoApp이 허락하지 않은 일은 못 하게 합니다. (로그인·권한은 아직 미구현)
- **비밀값 보호**: API 키는 환경변수(`.env`, Vercel 환경변수)에만 둡니다. 오류 메시지·로그·토큰에 키나 키가 든 URL을 담지 않습니다.
- **외부 패키지 없음**: Node.js 24 내장 기능만 씁니다. 추가가 꼭 필요하면 사용자와 먼저 상의합니다.

## 구조
```
server.mjs              진입점 (로컬: npm start / Vercel: 기본 내보내기)
core/                   공통 기반: 라우팅·정적 파일·본문 검사(app), 환경변수(env), 외부 호출(upstream), 오류(errors)
modules/index.mjs       기능 모듈 목록
modules/transit/        대중교통 모듈 (서버 로직, 테스트, tools/ 실서비스 진단 도구)
public/                 화면. index.html=홈(사용자 위젯), apps/=기능 선택, settings/=설정, style.css=공통 스타일
                        shell.js=하단 탭(홈·기능·설정)·아이콘·토스트, home-layout.js=홈 위젯 배치 저장
                        settings.js=설정 저장, theme.js=테마 적용(모든 화면 <head>에서 일반 스크립트로 불러옴)
public/admin/           관리자 화면 (계정 목록·검색·역할·이용 기능·훈비스 사용). 로그인 전이라 예시 데이터,
                        로컬(127.0.0.1·localhost)에서만 탭 표시. 로그인 후 /api/admin/accounts + 서버 권한 검사로 교체
public/transit/         대중교통 화면과 홈 위젯(widgets.js)
api/                    Vercel 함수 진입점. API 경로 하나당 파일 하나 (server.mjs를 다시 내보냄)
scripts/check.mjs       문법 검사
docs/개발기록.md         작업 기록 (작업 후 갱신)
```

## API 규칙
- 공통: `GET /api/status`, `GET /api/modules`
- 모듈: `/api/<모듈 id>/<경로>`. 모듈의 `routes` 배열에 `{method, path, handle}`로 등록합니다.
- 새 경로를 만들면 Vercel용 `api/<모듈 id>/<경로>.js`도 추가합니다 (Vercel을 쓰는 동안).
- `handle({url, body})`는 JSON으로 보낼 객체를 돌려주고, 사용자에게 보여줄 오류는 `ApiError(status, message)`로 던집니다.

## 홈 위젯 규칙
홈 화면은 기능 목록이 아니라 사용자가 고른 위젯을 보여줍니다. 기능마다 위젯을 제공할 수 있습니다.
- 서버: 모듈 정의에 `widgets: [{type, name, description}]`를 적습니다. `/api/modules`로 공개됩니다.
- 화면: `public/<id>/widgets.js`가 `export const widgets = {<type>: {options?, render}}`를 내보냅니다.
  - `options()`(선택): 추가할 때 고를 설정 `{choices: [{label, detail, settings}], empty}`
  - `render(frame, settings)`: `frame.body`에 그리고 정리 함수를 돌려줍니다. `frame.setTitle/setLink/onRefresh`를 쓸 수 있습니다.
- 배치(순서·설정)는 지금은 기기별 localStorage(`haru-home-widgets-v1`)에 저장합니다. 로그인이 생기면 사용자별 서버 저장으로 바꿉니다.
- 위젯은 자주 그려지므로 외부 API 호출을 아낍니다 (경로 검색은 열 때·새로고침 때만, 실시간 정보만 30초 갱신).

## 새 모듈 추가 순서
1. `modules/<id>/index.mjs`에 `create<Name>Module({env, fetchJson})` 작성 → `{id, name, description, page, widgets, routes}` 반환
2. `modules/index.mjs` 목록에 추가
3. `public/<id>/index.html`과 스크립트 작성 (공통 `/style.css` 사용, 스크립트는 절대 경로로 불러오기)
4. 홈 위젯이 있으면 `public/<id>/widgets.js` 작성, 아이콘은 `public/shell.js`의 ICONS에 `<id>` 이름으로 추가
5. `api/<id>/<경로>.js` 추가
6. `modules/<id>/*.test.mjs` 테스트 작성, `npm test`와 `npm run check` 통과 확인
7. `docs/개발기록.md`에 기록

## 확인 명령
- `npm test` : 전체 테스트 (`**/*.test.mjs`)
- `npm run check` : 문법 검사
- `npm start` : 로컬 실행 → http://127.0.0.1:4317
- 환경변수 `HOST`, `PORT`, `ALLOWED_HOSTS`(쉼표 구분 `호스트:포트`)로 미니PC 등에서 접속 주소를 정합니다.

## 작업 방식
- 사용자는 한국어로 소통합니다. 화면 문구와 주석도 한국어로 씁니다.
- 기능을 바꾸면 테스트도 함께 고치거나 추가합니다.
- 커밋·푸시·배포는 사용자가 요청할 때만 합니다.
- 작업을 마치면 `docs/개발기록.md`에 날짜, 한 일, 남은 일을 적습니다.
