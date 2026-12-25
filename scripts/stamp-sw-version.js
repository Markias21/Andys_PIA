/**
 * 서비스 워커의 캐시 버전을 배포 식별자로 바꾼다.
 *
 * 버전이 그대로면 브라우저가 이전 캐시를 계속 쓰기 때문에, 새로 배포한 화면이
 * 사용자에게 보이지 않는다. 배포 때마다 자동으로 바뀌도록 CI 에서 부른다.
 *
 * 사용: BUILD_VERSION=<커밋 SHA> node scripts/stamp-sw-version.js
 */

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SERVICE_WORKER = join(ROOT, "public", "sw.js");

const version = (process.env.BUILD_VERSION ?? "").trim().slice(0, 12) || "dev";
const source = readFileSync(SERVICE_WORKER, "utf8");
const stamped = source.replace(/^const VERSION = ".*";$/m, `const VERSION = "${version}";`);

if (stamped === source) {
  throw new Error("sw.js 에서 VERSION 줄을 찾지 못했습니다.");
}
writeFileSync(SERVICE_WORKER, stamped, "utf8");
console.log(`서비스 워커 캐시 버전: ${version}`);
