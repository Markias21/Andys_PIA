/**
 * 서비스 워커의 사전 캐시 목록이 실제 파일과 어긋나지 않는지 확인한다.
 *
 * 새 파일을 추가하고 sw.js 에 넣는 것을 잊으면, 첫 방문 직후 오프라인일 때
 * 빈 화면이 뜬다. 그 실수를 여기서 잡는다.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const SERVICE_WORKER = join(PUBLIC, "sw.js");

// sw.js 는 브라우저가 따로 관리하므로 자기 자신은 캐시하지 않는다.
const EXCLUDED = new Set(["sw.js"]);

function precacheEntries() {
  const source = readFileSync(SERVICE_WORKER, "utf8");
  const match = /const PRECACHE = (\[[\s\S]*?\]);/.exec(source);
  assert.ok(match, "sw.js 에서 PRECACHE 목록을 찾지 못했습니다.");
  const body = match[1].replace(/\/\/.*/g, "").replace(/,(\s*])/, "$1");
  return JSON.parse(body);
}

function shippedFiles(directory = PUBLIC) {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return shippedFiles(path);
    return /\.(js|css|json)$/.test(entry) && !EXCLUDED.has(entry)
      ? [`./${relative(PUBLIC, path).split(/[/\\]/).join("/")}`]
      : [];
  });
}

test("모든 js·css·json 파일이 사전 캐시 목록에 있다", () => {
  const precached = new Set(precacheEntries());
  const missing = shippedFiles().filter((file) => !precached.has(file));

  assert.deepEqual(missing, [], `sw.js 의 PRECACHE 에 빠진 파일: ${missing.join(", ")}`);
});

test("목록에만 있고 실제로는 없는 파일이 없다", () => {
  // 없는 파일이 하나라도 있으면 addAll 이 실패해 서비스 워커 설치 자체가 안 된다.
  const missing = precacheEntries()
    .map((entry) => (entry === "./" ? "./index.html" : entry))
    .filter((entry) => !existsSync(join(PUBLIC, entry)));

  assert.deepEqual(missing, [], `sw.js 의 PRECACHE 에 있으나 실제로 없는 파일: ${missing.join(", ")}`);
});

test("경로가 전부 상대 경로다", () => {
  // GitHub Pages 프로젝트 페이지에서는 앱이 /저장소이름/ 아래에 놓인다.
  const absolute = precacheEntries().filter((entry) => entry.startsWith("/"));

  assert.deepEqual(absolute, [], `상대 경로여야 합니다: ${absolute.join(", ")}`);
});
