/** 로그인 화면. 계정은 Supabase 대시보드에서 만들며 앱에는 가입 기능이 없다. */

import { el, field, form } from "../ui.js";

export function authView({ onSignIn }) {
  const email = el("input", { type: "email", autocomplete: "email", required: true });
  const password = el("input", { type: "password", autocomplete: "current-password", required: true });

  return el(
    "section",
    { class: "auth" },
    el("h1", { text: "Andys PIA" }),
    el("p", { text: "여러 계좌의 자산을 목표 비중으로 관리합니다" }),
    el(
      "div",
      { class: "card" },
      form(
        { submitText: "로그인", onSubmit: () => onSignIn(email.value.trim(), password.value) },
        field("이메일", email),
        field("비밀번호", password),
      ),
    ),
  );
}
