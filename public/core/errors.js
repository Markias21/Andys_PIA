/** 앱 전체가 공유하는 오류 타입. 화면은 message 를 그대로 사용자에게 보여준다. */

export class ApiError extends Error {
  /**
   * @param {number} status HTTP 상태 코드. 0 은 네트워크에 닿지 못한 경우.
   * @param {string} message 사용자에게 그대로 보여줄 수 있는 한국어 문구.
   */
  constructor(status, message) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/** 서버에 보내기 전에 걸러낸 입력값 오류. 400 으로 다룬다. */
export class ValidationError extends ApiError {
  constructor(message) {
    super(400, message);
    this.name = "ValidationError";
  }
}
