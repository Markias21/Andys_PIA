/** 실행기가 쓰는 Supabase 창구. 웹앱과 같은 계정으로 로그인하므로 RLS 가 그대로 적용된다. */

import { api } from "../public/api.js";
import { currentUser, insert, rpc, signIn, update, upsert } from "../public/supabase.js";

export { isConfigured } from "../public/supabase.js";

const byId = (id) => ({ id: `eq.${id}` });

export const store = {
  loadSnapshot: api.loadSnapshot,
  refreshPrices: api.refreshPrices,
  searchAssets: api.searchAssets,

  signIn: ({ email, password }) => signIn(email, password),

  /** 오래 켜 두면 세션이 끊길 수 있다. 거부된 경우에만 다시 로그인한다. */
  async keepSignedIn(login) {
    if ((await currentUser()) === null) await signIn(login.email, login.password);
  },

  /** @param {{name: string, broker: string, kind: string, tail: string}} account */
  async createAccount({ tail, ...account }) {
    await insert("pia_accounts", [{ ...account, account_tail: tail }]);
  },

  async linkAccount(id, tail) {
    await update("pia_accounts", byId(id), { account_tail: tail });
  },

  async applySync(accountId, { updates, inserts }) {
    await rpc("pia_apply_sync", { p_account_id: accountId, p_updates: updates, p_inserts: inserts });
  },

  async applyTransactions(accountId, from, to, rows) {
    await rpc("pia_apply_transactions", { p_account_id: accountId, p_from: from, p_to: to, p_rows: rows });
  },

  async reportSyncError(accountId, message) {
    await update("pia_accounts", byId(accountId), { sync_error: message });
  },

  async recordDaily(date, accounts) {
    const rows = accounts.map(({ id, total }) => ({ account_id: id, date, value: total }));
    await upsert("pia_daily_snapshots", "account_id,date", rows);
  },
};
