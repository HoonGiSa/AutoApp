// API 처리 함수가 JSON 말고 다른 응답(쿠키 설정, 다른 주소로 보내기)이 필요할 때 돌려주는 값입니다.
// 기능 모듈은 지금처럼 보통 객체를 돌려주면 되고, 로그인 처리(core/auth)만 이것을 씁니다.
export class Reply {
  constructor({status = 200, body = null, location = null, cookies = []}) {
    Object.assign(this, {status, body, location, cookies});
  }
}

export const redirect = (location, cookies = []) => new Reply({status: 302, location, cookies});
export const withCookies = (body, cookies) => new Reply({body, cookies});
