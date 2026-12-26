/**
 * 터미널에서 묻는다.
 *
 * 비밀번호는 명령줄 인수나 환경 변수로 받지 않는다. 명령 기록이나 설정 파일에 남기 때문이다.
 */

import { createInterface } from "node:readline";
import { Writable } from "node:stream";

export function ask(question, { input = process.stdin, output = process.stdout } = {}) {
  return askOn(question, input, output, output);
}

/** 입력한 글자를 화면에 보여주지 않는다. */
export function askHidden(question, { input = process.stdin, output = process.stdout } = {}) {
  const silent = new Writable({ write: (chunk, encoding, done) => done() });
  return askOn(question, input, output, silent);
}

/** @param echo 입력한 글자를 내보낼 곳 */
function askOn(question, input, output, echo) {
  if (!input.isTTY) return Promise.reject(new Error("터미널 창에서 직접 실행해 주세요."));

  return new Promise((resolve, reject) => {
    const terminal = createInterface({ input, output: echo, terminal: true, historySize: 0 });
    terminal.once("line", (text) => {
      resolve(text);
      terminal.close();
    });
    // Ctrl+C 를 누르면 line 없이 닫힌다. 이미 입력을 받았다면 reject 는 아무 일도 하지 않는다.
    terminal.once("close", () => {
      if (echo !== output) output.write("\n");
      reject(new Error("입력을 취소했습니다."));
    });
    if (echo === output) {
      // 글자를 지울 때 줄 전체를 다시 그리므로 질문도 readline 에 맡긴다.
      terminal.setPrompt(question);
      terminal.prompt();
    } else {
      output.write(question);
    }
  });
}
