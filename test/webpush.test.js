/** 웹 푸시의 암호화와 서명. 규격(RFC 8291 5장)의 예제와 같은 결과가 나와야 한다. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { buildPush, createSigningKey, encrypt, isPushEndpoint, publicKeyOf } from "../supabase/functions/pia-notify/webpush.js";

const RECEIVER = {
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
};
const SENDER_PUBLIC = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
const SENDER_PRIVATE = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";
const SALT = "DGv6ra1nlYgDCS1FRnbzlw";
const EXPECTED =
  "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN";

const bytes = (value) => new Uint8Array(Buffer.from(value, "base64url"));

async function senderKeys() {
  const point = Buffer.from(SENDER_PUBLIC, "base64url");
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: point.subarray(1, 33).toString("base64url"),
    y: point.subarray(33).toString("base64url"),
  };
  const load = (key, usages) => crypto.subtle.importKey("jwk", key, { name: "ECDH", namedCurve: "P-256" }, true, usages);
  return { publicKey: await load(jwk, []), privateKey: await load({ ...jwk, d: SENDER_PRIVATE }, ["deriveBits"]) };
}

test("규격의 예제와 똑같이 암호화한다", async () => {
  const body = await encrypt(RECEIVER, "When I grow up, I want to be a watermelon", bytes(SALT), await senderKeys());

  assert.equal(Buffer.from(body).toString("base64url"), EXPECTED);
});

test("푸시 서비스가 공개 키로 확인할 수 있는 서명을 붙인다", async () => {
  const signingKey = await createSigningKey();
  const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
  const now = Date.parse("2026-12-26T00:00:00Z");
  const { url, options } = await buildPush({ endpoint, ...RECEIVER }, "내용", { signingKey, contact: "https://example.test" }, now);

  assert.equal(url, endpoint);
  const [, token, key] = /^vapid t=(.+), k=(.+)$/.exec(options.headers.Authorization);
  assert.equal(key, publicKeyOf(signingKey));
  assert.equal(bytes(key).length, 65);

  const [header, claims, signature] = token.split(".");
  const algorithm = { name: "ECDSA", namedCurve: "P-256" };
  const verifier = await crypto.subtle.importKey("raw", bytes(key), algorithm, false, ["verify"]);
  const signed = new TextEncoder().encode(`${header}.${claims}`);
  assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verifier, bytes(signature), signed));
  assert.deepEqual(JSON.parse(Buffer.from(claims, "base64url")), {
    aud: "https://fcm.googleapis.com",
    exp: now / 1000 + 12 * 60 * 60,
    sub: "https://example.test",
  });
});

test("푸시 서비스가 아닌 주소로는 보내지 않는다", () => {
  assert.ok(isPushEndpoint("https://fcm.googleapis.com/fcm/send/abc"));
  assert.ok(isPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc"));
  for (const value of [
    "http://fcm.googleapis.com/x",
    "https://fcm.googleapis.com.example.test/x",
    "https://fcm.googleapis.com:8443/x",
    "https://example.test/fcm.googleapis.com",
    "https://169.254.169.254/",
    "주소 아님",
  ]) {
    assert.equal(isPushEndpoint(value), false, value);
  }
});
