/**
 * 증권사 연결 확인. 계좌마다 잔고를 조회해 이 화면에만 보여준다.
 * 주문하지 않고, Supabase 에 저장하지 않으며, 잔고를 파일로 남기지도 않는다.
 * 암호화하지 않은 키 파일이 있으면 먼저 비밀번호로 암호화한다.
 *
 * 사용: node agent/check.js
 */

import { multiply } from "../public/core/decimal.js";
import { connect } from "./brokers/kiwoom.js";
import { KEY_FOLDER, maskAccount, openKeys } from "./keys.js";
import { askHidden } from "./prompt.js";

const won = (amount) => `${String(amount).replace(/\B(?=(\d{3})+$)/g, ",")}원`;
const dollar = (amount) => `$${amount}`;

try {
  await main();
} catch (failure) {
  // 자세한 오류 객체에는 요청 내용이 섞일 수 있어 문구만 보여준다.
  console.error(`\n${failure.message}`);
  process.exitCode = 1;
}

async function main() {
  console.log("비밀번호는 입력해도 화면에 보이지 않습니다.");
  const { accounts, added } = await openKeys(askHidden);
  if (accounts.length === 0) {
    console.log("키 파일이 없습니다. 키움에서 내려받은 파일을 아래 폴더로 옮긴 뒤 다시 실행해 주세요.");
    console.log(KEY_FOLDER);
    return;
  }
  if (added > 0) console.log(`${added}개 계좌의 키를 암호화하고 원래 파일을 지웠습니다.`);

  for (const { tail, ...keys } of accounts) {
    console.log(`\n■ 키 파일 ****${tail}`);
    await attempt("연결", () => checkAccount(keys));
  }
  console.log("\n키움증권 앱의 잔고와 같은지 비교해 주세요. 계좌가 다루지 않는 자산은 '실패'로 나옵니다.");
}

async function checkAccount(keys) {
  const account = await connect(keys);
  try {
    await attempt("계좌번호", async () => {
      console.log(`  계좌번호: ${maskAccount(await account.getAccountNumber())}`);
    });
    // 계좌 종류를 알려주는 API 가 없어 모두 물어본다. 그 계좌에서 다루지 않는 자산의 오류는 정상이다.
    await attempt("국내 주식", async () => {
      printHoldings("국내 주식", await account.getStocks());
      printDeposit(await account.getDeposit());
    });
    await attempt("미국 주식", async () => {
      printHoldings("미국 주식", await account.getUsStocks(), dollar);
      printDeposit(await account.getUsDeposit(), dollar);
    });
    await attempt("금현물", async () => {
      const gold = await account.getGold();
      printHoldings("금현물", gold.holdings);
      printDeposit(gold.deposit);
    });
  } finally {
    await attempt("토큰 폐기", () => account.close());
  }
}

/** 하나가 실패해도 나머지를 계속 확인한다. */
async function attempt(title, run) {
  try {
    await run();
  } catch (failure) {
    console.log(`  ${title}: 실패 - ${failure.message}`);
  }
}

function printHoldings(title, holdings, format = won) {
  console.log(`  ${title}: ${holdings.length === 0 ? "보유 종목 없음" : `${holdings.length}종목`}`);
  for (const { name, symbol, quantity, price } of holdings) {
    console.log(`    ${name} (${symbol}) ${quantity} × ${format(price)} = ${format(multiply(quantity, price))}`);
  }
}

function printDeposit({ today, settled }, format = won) {
  console.log(`    예수금 ${format(today)}, 결제 반영 후 ${format(settled)}`);
}
