/**
 * 금액·비율 계산용 십진수.
 *
 * 파이썬 Decimal 을 대신한다. 부동소수점을 아예 거치지 않도록
 * 값을 `units / 10^scale` 형태의 BigInt 로만 보관한다.
 * 예: 12.34 → units=1234n, scale=2
 *
 * 반올림은 항상 ROUND_HALF_UP(사사오입) 이며, 음수는 절댓값 기준으로 반올림한다.
 */

const DECIMAL_PATTERN = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

export class Dec {
  /** 직접 부르지 말고 dec() 를 쓴다. */
  constructor(units, scale) {
    this.units = units;
    this.scale = scale;
  }

  toString() {
    const negative = this.units < 0n;
    const digits = (negative ? -this.units : this.units).toString().padStart(this.scale + 1, "0");
    const point = digits.length - this.scale;
    const body = this.scale === 0 ? digits : `${digits.slice(0, point)}.${digits.slice(point)}`;
    return negative ? `-${body}` : body;
  }

  /** 차트·정렬처럼 정밀도가 필요 없는 곳에서만 쓴다. */
  toNumber() {
    return Number(this.toString());
  }

  /** 저장소에 보낼 때 정밀도를 잃지 않도록 문자열로 내보낸다. */
  toJSON() {
    return this.toString();
  }
}

/** 문자열·숫자·Dec 를 Dec 로 바꾼다. */
export function dec(value) {
  if (value instanceof Dec) return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError(`십진수로 바꿀 수 없는 값: ${value}`);
    return parseDecimal(numberToPlainString(value));
  }
  if (typeof value === "string") return parseDecimal(value.trim());
  throw new TypeError(`십진수로 바꿀 수 없는 값: ${String(value)}`);
}

/** 십진수로 읽을 수 있는 문자열/숫자인지 확인한다. 입력값 검증에 쓴다. */
export function isDecimal(value) {
  try {
    dec(value);
    return true;
  } catch {
    return false;
  }
}

export const ZERO = new Dec(0n, 0);

function parseDecimal(text) {
  if (!DECIMAL_PATTERN.test(text)) throw new TypeError(`십진수 형식이 아닙니다: ${text}`);
  const [mantissa, exponent = "0"] = text.split(/[eE]/);
  const negative = mantissa.startsWith("-");
  const [whole, fraction = ""] = mantissa.replace(/^[+-]/, "").split(".");
  const units = BigInt(`${whole || "0"}${fraction}`) * (negative ? -1n : 1n);
  return normalize(new Dec(units, fraction.length - Number(exponent)));
}

/** 음수 scale(=10의 거듭제곱 배수)을 없애 항상 scale >= 0 이 되게 한다. */
function normalize(value) {
  if (value.scale >= 0) return value;
  return new Dec(value.units * 10n ** BigInt(-value.scale), 0);
}

/**
 * 1e21 이상/1e-7 이하에서 자바스크립트가 쓰는 지수 표기를 십진 문자열로 되돌린다.
 * (parseDecimal 이 지수를 읽으므로 그대로 넘겨도 되지만, 표기를 한 곳에서 정리해 둔다.)
 */
function numberToPlainString(value) {
  return Number.isInteger(value) && Math.abs(value) < 1e21 ? value.toFixed(0) : String(value);
}

function shift(value, scale) {
  return value.units * 10n ** BigInt(scale - value.scale);
}

/** 두 값을 같은 scale 로 맞춘다. */
function align(a, b) {
  const scale = Math.max(a.scale, b.scale);
  return [shift(a, scale), shift(b, scale), scale];
}

export function add(a, b) {
  const [left, right, scale] = align(dec(a), dec(b));
  return new Dec(left + right, scale);
}

export function subtract(a, b) {
  const [left, right, scale] = align(dec(a), dec(b));
  return new Dec(left - right, scale);
}

export function multiply(a, b) {
  const left = dec(a);
  const right = dec(b);
  return new Dec(left.units * right.units, left.scale + right.scale);
}

/** 나눗셈은 무한소수가 될 수 있으므로 결과 자릿수를 반드시 지정해 반올림한다. */
export function divide(a, b, scale) {
  const left = dec(a);
  const right = dec(b);
  if (right.units === 0n) throw new RangeError("0으로 나눌 수 없습니다.");
  // 몫이 scale+1 자리가 되도록 분자나 분모를 10의 거듭제곱만큼 미리 키운다.
  // (BigInt 는 음수 지수를 못 쓰므로 방향에 따라 키우는 쪽이 달라진다.)
  const power = scale + 1 + right.scale - left.scale;
  const numerator = power >= 0 ? left.units * 10n ** BigInt(power) : left.units;
  const denominator = power >= 0 ? right.units : right.units * 10n ** BigInt(-power);
  // BigInt 나눗셈은 0 쪽으로 버리므로 절댓값이 줄어든다. 마지막 자리는 quantize 가 올린다.
  return quantize(new Dec(numerator / denominator, scale + 1), scale);
}

/** 몫의 정수 부분. 돈으로 살 수 있는 주식 수처럼 반드시 버려야 하는 계산에 쓴다. 둘 다 0 이상이어야 한다. */
export function wholeQuotient(a, b) {
  const [left, right] = align(dec(a), dec(b));
  if (right <= 0n || left < 0n) throw new RangeError("0 이상의 값을 양수로만 나눌 수 있습니다.");
  return new Dec(left / right, 0);
}

export function compare(a, b) {
  const [left, right] = align(dec(a), dec(b));
  if (left < right) return -1;
  return left > right ? 1 : 0;
}

export function minimum(a, b) {
  return compare(a, b) <= 0 ? dec(a) : dec(b);
}

export function isZero(value) {
  return dec(value).units === 0n;
}

export function abs(value) {
  const target = dec(value);
  return target.units < 0n ? new Dec(-target.units, target.scale) : target;
}

export function sum(values) {
  return values.reduce((total, value) => add(total, value), ZERO);
}

/** 소수점 아래 scale 자리로 사사오입한다. */
export function quantize(value, scale) {
  const target = dec(value);
  if (scale >= target.scale) return new Dec(shift(target, scale), scale);

  const divisor = 10n ** BigInt(target.scale - scale);
  const negative = target.units < 0n;
  const magnitude = negative ? -target.units : target.units;
  // 나머지의 2배가 나누는 수 이상이면 올린다 (0.5 는 항상 올림).
  const quotient = magnitude / divisor + ((magnitude % divisor) * 2n >= divisor ? 1n : 0n);
  return new Dec(negative ? -quotient : quotient, scale);
}
