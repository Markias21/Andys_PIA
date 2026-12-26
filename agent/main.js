/**
 * PC 실행기. 켜져 있는 동안 증권사 잔고와 거래내역을 정해진 간격으로 앱에 반영한다. 주문하지 않는다.
 *
 * 사용: node agent/main.js (끝내려면 Ctrl+C)
 */

import { setTimeout as sleep } from "node:timers/promises";

import { ApiError } from "../public/core/errors.js";
import { connect } from "./brokers/kiwoom.js";
import { KEY_FOLDER, openKeys } from "./keys.js";
import { linkAccounts } from "./link.js";
import { ask, askHidden } from "./prompt.js";
import { syncAll } from "./sync.js";

const BROKER = "kiwoom";
const SYNC_INTERVAL_MINUTES = 30;
const WRONG_LOGIN = 400; // 이메일이나 비밀번호가 틀렸을 때 Supabase 가 주는 상태 코드

try {
  await main();
} catch (failure) {
  // 자세한 오류 객체에는 요청 내용이 섞일 수 있어 문구만 보여준다.
  console.error(`\n${failure.message}`);
  process.exitCode = 1;
}

async function main() {
  // store.js 는 write-config.js 가 .env 로 만든 접속 정보를 읽으므로 순서를 지켜야 한다.
  await import("../scripts/write-config.js");
  const { isConfigured, store } = await import("./store.js");
  if (!isConfigured()) {
    throw new Error("저장소의 .env 파일에 SUPABASE_URL 과 SUPABASE_ANON_KEY 를 적은 뒤 다시 실행해 주세요. (README 참고)");
  }

  console.log("비밀번호는 입력해도 화면에 보이지 않습니다.");
  const vault = await openKeys(askHidden);
  if (vault.accounts.length === 0) {
    console.log("키 파일이 없습니다. 키움에서 내려받은 파일을 아래 폴더로 옮긴 뒤 다시 실행해 주세요.");
    console.log(KEY_FOLDER);
    return;
  }
  if (vault.added > 0) console.log(`${vault.added}개 계좌의 키를 암호화하고 원래 파일을 지웠습니다.`);

  const login = await signIn(vault, store);
  await store.prepareServer().catch(({ message }) => {
    console.log(`실행기를 끈 동안 서버가 자산 추이를 추정하지 못할 수 있습니다. ${message}`);
  });
  await linkAccounts(vault.accounts, { broker: BROKER, store, ask, say: console.log });

  console.log(`\n잔고와 거래내역을 ${SYNC_INTERVAL_MINUTES}분마다 앱에 반영합니다. 이 창을 닫으면 멈춥니다.`);
  console.log("지난 1년의 거래내역을 처음 받을 때는 계좌마다 1분쯤 걸릴 수 있습니다.");
  for (;;) {
    await syncOnce(vault.accounts, login, store);
    await sleep(SYNC_INTERVAL_MINUTES * 60_000);
  }
}

/** 저장된 정보로 로그인한다. 없거나 비밀번호가 바뀌었으면 새로 물어 암호화 파일에 저장한다. */
async function signIn(vault, store) {
  if (vault.login !== null) {
    try {
      await store.signIn(vault.login);
      return vault.login;
    } catch (failure) {
      if (!(failure instanceof ApiError) || failure.status !== WRONG_LOGIN) throw failure;
    }
  }
  console.log("\nPIA 앱에 로그인할 때 쓰는 이메일과 비밀번호를 입력해 주세요. 키와 함께 암호화해 보관합니다.");
  const login = { email: (await ask("PIA 이메일: ")).trim(), password: await askHidden("PIA 비밀번호: ") };
  await store.signIn(login);
  vault.saveLogin(login);
  return login;
}

/** 인터넷이 끊겨도 실행기를 끝내지 않고 다음 차례에 다시 시도한다. */
async function syncOnce(keys, login, store) {
  const say = (text) => console.log(`[${new Date().toLocaleString("ko-KR")}] ${text}`);
  try {
    await store.keepSignedIn(login);
    const { results, isRecorded, confirmedDays } = await syncAll(keys, { broker: BROKER, connect, store });
    for (const { name, error } of results) say(error === null ? `${name}: 반영했습니다.` : `${name}: 실패 - ${error}`);
    if (!isRecorded) say("환율을 확인하지 못해 오늘의 자산 추이는 남기지 못했습니다.");
    if (confirmedDays === null) say("꺼져 있던 날의 자산 추이를 확정하지 못했습니다. 다음 차례에 다시 시도합니다.");
    if (confirmedDays > 0) say(`꺼져 있던 날의 자산 추이 ${confirmedDays}건을 거래내역으로 확정했습니다.`);
  } catch (failure) {
    say(`동기화하지 못했습니다. ${failure.message}`);
  }
}
