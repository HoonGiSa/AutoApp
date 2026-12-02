// 사용자에게 그대로 보여줘도 되는 오류입니다.
// status가 있는 오류만 메시지를 응답에 담고, 그 밖의 오류는 일반 문구로 바꿔서 내부 정보가 새지 않게 합니다.
export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
