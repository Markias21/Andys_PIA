/** 키마다 앱의 어느 계좌인지 한 번만 물어 연결한다. 이후에는 계좌번호 끝 네 자리로 찾는다. */

import { ACCOUNT_KINDS, describeAccount } from "../public/core/accounts.js";

/**
 * @param {{tail: string}[]} keys
 * @param {{broker: string, store: object, ask: (question: string) => Promise<string>, say: (text: string) => void}} context
 */
export async function linkAccounts(keys, { broker, store, ask, say }) {
  assertDistinct(keys);
  for (const { tail } of keys) {
    const { accounts } = await store.loadSnapshot();
    const ofBroker = accounts.filter((account) => account.broker === broker);
    if (ofBroker.some((account) => account.tail === tail)) continue;

    const choices = [
      ...ofBroker
        .filter((account) => account.tail === null)
        .map((account) => ({
          text: `앱에 있는 '${account.name}' (${describeAccount(account)})`,
          run: () => store.linkAccount(account.id, tail),
        })),
      ...ACCOUNT_KINDS.map(({ code, label }) => ({
        text: `새 계좌로 추가: ${label}`,
        run: () => store.createAccount({ name: `${label} ${tail}`, broker, kind: code, tail }),
      })),
    ];
    say(`\n끝자리 ${tail} 계좌는 앱의 어느 계좌인가요?`);
    choices.forEach(({ text }, index) => say(`  ${index + 1}. ${text}`));
    await (await choose(choices, ask)).run();
  }
}

/** 끝 네 자리로 계좌를 구분하므로, 겹치면 한 계좌의 잔고가 다른 계좌를 덮어쓴다. */
function assertDistinct(keys) {
  const tails = keys.map(({ tail }) => tail);
  const repeated = tails.find((tail, index) => tails.indexOf(tail) !== index);
  if (repeated !== undefined) {
    throw new Error(`끝 네 자리가 ${repeated}로 같은 계좌가 둘 있어 구분할 수 없습니다. 아직 지원하지 않는 경우입니다.`);
  }
}

async function choose(choices, ask) {
  for (;;) {
    const choice = choices[Number(await ask(`번호 (1-${choices.length}): `)) - 1];
    if (choice) return choice;
  }
}
