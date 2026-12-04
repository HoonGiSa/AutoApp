// 로그인 화면: 구글 로그인 버튼에 돌아갈 주소(next)를 붙이고, 실패해서 돌아왔으면 이유를 보여줍니다.
import '/shell.js';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);

// 서버(core/auth/routes.mjs)가 /login/?error=<이름>으로 보냅니다.
export const LOGIN_ERRORS = {
  'not-invited': '초대받지 않은 구글 계정이에요. 관리자에게 이 이메일을 가입 허용 목록에 넣어 달라고 해 주세요.',
  disabled: '정지된 계정이에요. 관리자에게 문의해 주세요.',
  unlinked: '이 구글 계정은 연결이 끊겼어요. 관리자에게 문의해 주세요.',
  cancelled: '로그인을 취소했어요.',
  expired: '로그인 시간이 지났어요. 다시 시도해 주세요.',
  'email-unverified': '구글에서 이메일 확인을 마치지 않은 계정이에요.',
  'google-failed': '구글과 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.',
  'not-ready': '로그인 설정이 아직 끝나지 않았어요.',
};

const next = params.get('next');
if (next) $('google-login').href = `/api/auth/google/start?${new URLSearchParams({next})}`;

const error = params.get('error');
if (error) {
  $('login-error').textContent = LOGIN_ERRORS[error] || '로그인하지 못했어요. 다시 시도해 주세요.';
  $('login-error').hidden = false;
}

// 로그인이 아직 꺼져 있으면(서버 .env 설정 전) 버튼 대신 안내를 보여줍니다.
fetch('/api/auth/me').then(r => r.json()).then(me => {
  if (me.enabled !== false) return;
  document.querySelector('.login-card').hidden = true;
  $('login-off').hidden = false;
  $('login-off-detail').textContent = `서버 .env에 ${me.missing.join(', ')} 값을 넣고 다시 시작하면 구글 계정으로 로그인할 수 있어요.`;
}).catch(() => {});
