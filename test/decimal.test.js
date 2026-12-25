/** 십진수 모듈. 여기가 틀리면 금액·비율이 전부 틀어진다. */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  abs,
  add,
  compare,
  dec,
  divide,
  isDecimal,
  multiply,
  quantize,
  subtract,
  minimum,
  sum,
  wholeQuotient,
} from "../public/core/decimal.js";

test("부동소수점이었다면 어긋났을 덧셈이 정확하다", () => {
  // 0.1 + 0.2 를 부동소수점으로 더하면 0.30000000000000004 가 된다.
  assert.equal(add("0.1", "0.2").toString(), "0.3");
  assert.equal(sum(["0.1", "0.2", "0.3"]).toString(), "0.6");
});

test("자릿수가 다른 값을 더하고 뺀다", () => {
  assert.equal(add("1000", "0.25").toString(), "1000.25");
  assert.equal(subtract("1000", "0.25").toString(), "999.75");
  assert.equal(subtract("1", "3").toString(), "-2");
});

test("곱셈은 자릿수를 잃지 않는다", () => {
  assert.equal(multiply("10.5", "71300").toString(), "748650.0");
  assert.equal(multiply("0.001", "0.001").toString(), "0.000001");
});

test("나눗셈은 지정한 자리에서 사사오입한다", () => {
  assert.equal(divide("1", "3", 4).toString(), "0.3333");
  assert.equal(divide("2", "3", 4).toString(), "0.6667");
  assert.equal(divide("1", "8", 2).toString(), "0.13");
});

test("나눌 값의 자릿수가 결과보다 많아도 계산한다", () => {
  assert.equal(divide("33340100.02", "100", 0).toString(), "333401");
  assert.equal(divide("0.0001", "2", 2).toString(), "0.00");
});

test("0으로 나누면 거부한다", () => {
  assert.throws(() => divide("1", "0", 2), RangeError);
});

test("반올림은 절댓값 기준 사사오입이다", () => {
  assert.equal(quantize("2.5", 0).toString(), "3");
  assert.equal(quantize("-2.5", 0).toString(), "-3");
  assert.equal(quantize("2.4999", 0).toString(), "2");
  assert.equal(quantize("1.005", 2).toString(), "1.01");
});

test("자릿수를 늘리는 반올림은 0을 채운다", () => {
  assert.equal(quantize("7", 2).toString(), "7.00");
});

test("크기를 비교한다", () => {
  assert.equal(compare("1.10", "1.1"), 0);
  assert.equal(compare("1.10", "1.2"), -1);
  assert.equal(compare("-1", "-2"), 1);
});

test("절댓값은 부호만 없앤다", () => {
  assert.equal(abs("-5.25").toString(), "5.25");
  assert.equal(abs("5.25").toString(), "5.25");
  assert.equal(abs("0").toString(), "0");
});

test("사람이 입력할 법한 표기를 읽는다", () => {
  assert.equal(dec("  12.5  ").toString(), "12.5");
  assert.equal(dec(".5").toString(), "0.5");
  assert.equal(dec("+3").toString(), "3");
  assert.equal(dec(1e21).toString(), "1000000000000000000000");
  assert.equal(dec("1.5e-3").toString(), "0.0015");
});

test("숫자가 아닌 입력은 거른다", () => {
  for (const bad of ["", "12원", "abc", "1.2.3", null, undefined, Number.NaN]) {
    assert.equal(isDecimal(bad), false, `${String(bad)} 는 숫자가 아니어야 한다`);
  }
  assert.equal(isDecimal("0"), true);
});

test("정수 몫은 언제나 버린다", () => {
  assert.equal(wholeQuotient("99999", "10000").toString(), "9");
  assert.equal(wholeQuotient("0.3", "0.1").toString(), "3");
  assert.equal(wholeQuotient("0", "5").toString(), "0");
  assert.throws(() => wholeQuotient("1", "0"), RangeError);
  assert.throws(() => wholeQuotient("-1", "2"), RangeError);
});

test("두 값 중 작은 값을 고른다", () => {
  assert.equal(minimum("1.10", "1.2").toString(), "1.10");
  assert.equal(minimum("3", "-2").toString(), "-2");
});
