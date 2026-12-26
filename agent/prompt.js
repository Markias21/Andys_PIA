/**
 * 터미널에서 비밀번호를 묻는다. 입력한 글자는 화면에 보이지 않는다.
 *
 * 명령줄 인수나 환경 변수로는 받지 않는다. 명령 기록이나 설정 파일에 비밀번호가 남기 때문이다.
 */

import { createInterface } from "node:readline";
import { Writable } from "node:stream";

export function askHidden(question, { input = process.stdin, output = process.stdout } = {}) {
  if (!input.isTTY) {
    return Promise.reject(new Error("비밀번호는 터미널 창에서 직접 입력해야 합니다."));
  }
  const silent = new Writable({ write: (chunk, encoding, done) => done() });

  return new Promise((resolve, reject) => {
    const terminal = createInterface({ input, output: silent, terminal: true, historySize: 0 });
    terminal.once("line", (text) => {
      resolve(text);
      terminal.close();
    });
    // Ctrl+C 를 누르면 line 없이 닫힌다. 이미 입력을 받았다면 reject 는 아무 일도 하지 않는다.
    terminal.once("close", () => {
      output.write("\n");
      reject(new Error("입력을 취소했습니다."));
    });
    output.write(question);
  });
}
