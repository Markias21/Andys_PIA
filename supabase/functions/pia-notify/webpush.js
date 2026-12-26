/**
 * 웹 푸시 한 건을 암호화하고 서명한다.
 *
 * 푸시 서비스(구글 등)는 내용을 읽을 수 없고 전달만 한다. 규격은 RFC 8291(암호화), RFC 8188(본문 형식),
 * RFC 8292(서명)다. Edge Function(Deno)과 테스트(Node)가 함께 쓰므로 둘 다 가진 Web Crypto 만 쓴다.
 */

const CURVE = { name: "ECDH", namedCurve: "P-256" };
const SIGNING = { name: "ECDSA", namedCurve: "P-256" };
const RECORD_SIZE = 4096; // 규격이 모든 푸시 서비스에 보장하는 본문 크기
const LAST_RECORD = 2; // 마지막 조각임을 나타내는 구분자
const TOKEN_LIFETIME_SECONDS = 12 * 60 * 60; // 규격의 상한은 24시간이다
const DELIVERY_SECONDS = 24 * 60 * 60; // 휴대폰이 꺼져 있으면 푸시 서비스가 이만큼 보관한다

// 구독 주소는 브라우저가 보낸 값이다. 서버가 엉뚱한 곳으로 요청을 보내는 데 쓰이지 않도록 푸시 서비스만 허용한다.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /\.push\.services\.mozilla\.com$/,
  /\.push\.apple\.com$/,
  /\.notify\.windows\.com$/,
];

const encoder = new TextEncoder();

export function isPushEndpoint(value) {
  if (!URL.canParse(value)) return false;
  const { protocol, hostname, port } = new URL(value);
  return protocol === "https:" && port === "" && PUSH_HOSTS.some((host) => host.test(hostname));
}

/** 서명 키 한 쌍. 비밀 키까지 든 JWK 다. */
export async function createSigningKey() {
  const { privateKey } = await crypto.subtle.generateKey(SIGNING, true, ["sign"]);
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey("jwk", privateKey);
  return { kty, crv, x, y, d };
}

/** 브라우저가 구독할 때 쓰는 공개 키(base64url). */
export function publicKeyOf({ x, y }) {
  return toBase64Url(concat([4], fromBase64Url(x), fromBase64Url(y)));
}

/**
 * @param {{endpoint: string, p256dh: string, auth: string}} subscription
 * @param {string} text 보낼 내용
 * @param {{signingKey: object, contact: string}} sender contact 는 푸시 서비스가 문제를 알릴 주소(https: 또는 mailto:)
 * @returns {Promise<{url: string, options: object}>} fetch 에 넘길 값
 */
export async function buildPush(subscription, text, { signingKey, contact }, now = Date.now()) {
  const claims = {
    aud: new URL(subscription.endpoint).origin,
    exp: Math.floor(now / 1000) + TOKEN_LIFETIME_SECONDS,
    sub: contact,
  };
  return {
    url: subscription.endpoint,
    options: {
      method: "POST",
      headers: {
        Authorization: `vapid t=${await signToken(claims, signingKey)}, k=${publicKeyOf(signingKey)}`,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(DELIVERY_SECONDS),
        Urgency: "high", // 절전 중인 휴대폰에도 바로 전달한다
      },
      body: await encrypt(subscription, text),
    },
  };
}

async function signToken(claims, signingKey) {
  const part = (value) => toBase64Url(encoder.encode(JSON.stringify(value)));
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part(claims)}`;
  const key = await crypto.subtle.importKey("jwk", signingKey, SIGNING, false, ["sign"]);
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, encoder.encode(unsigned));
  return `${unsigned}.${toBase64Url(new Uint8Array(signature))}`;
}

/** salt 와 보내는 쪽 키는 매번 새로 만든다. 인자로 받는 것은 규격의 예제로 시험하기 위해서다. */
export async function encrypt({ p256dh, auth }, text, salt = randomSalt(), ownKeys = null) {
  const { publicKey, privateKey } = ownKeys ?? (await crypto.subtle.generateKey(CURVE, true, ["deriveBits"]));
  const ownPublic = new Uint8Array(await crypto.subtle.exportKey("raw", publicKey));
  const theirPublic = fromBase64Url(p256dh);
  const theirKey = await crypto.subtle.importKey("raw", theirPublic, CURVE, false, []);
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: theirKey }, privateKey, 256);

  const info = concat(encoder.encode("WebPush: info\0"), theirPublic, ownPublic);
  const secret = await derive(shared, fromBase64Url(auth), info, 32);
  const key = await derive(secret, salt, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const iv = await derive(secret, salt, encoder.encode("Content-Encoding: nonce\0"), 12);

  const aes = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]);
  const plain = concat(encoder.encode(text), [LAST_RECORD]);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aes, plain));

  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, RECORD_SIZE);
  return concat(salt, recordSize, [ownPublic.length], ownPublic, sealed);
}

async function derive(input, salt, info, bytes) {
  const key = await crypto.subtle.importKey("raw", input, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

function randomSalt() {
  return crypto.getRandomValues(new Uint8Array(16));
}

function concat(...parts) {
  return Uint8Array.from(parts.flatMap((part) => [...part]));
}

function toBase64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function fromBase64Url(value) {
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
}
