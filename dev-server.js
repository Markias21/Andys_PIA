/**
 * 개발용 정적 서버. public/ 를 그대로 내보낸다.
 *
 * 빌드 도구가 없는 앱이지만 file:// 로는 ES 모듈과 서비스 워커가 동작하지 않아
 * 로컬에서도 http 로 열어야 한다. 외부 의존성 없이 표준 모듈만 쓴다.
 *
 * 사용: npm run dev  (기본 http://localhost:3000)
 */

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "public");
const PORT = Number(process.env.PORT ?? 3000);

const CONTENT_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".webmanifest", "application/manifest+json; charset=utf-8"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".ico", "image/x-icon"],
]);

createServer(async (request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  // ".." 로 public/ 밖을 읽지 못하게 막는다.
  const target = join(ROOT, normalize(path).replace(/^(\.\.[/\\])+/, ""));
  const file = (await isFile(target)) ? target : join(ROOT, "index.html");

  if (!(await isFile(file))) {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("찾을 수 없습니다.");
    return;
  }

  response.writeHead(200, {
    "Content-Type": CONTENT_TYPES.get(extname(file)) ?? "application/octet-stream",
    // 고친 파일이 바로 보이도록 개발 중에는 캐시하지 않는다.
    "Cache-Control": "no-store",
  });
  createReadStream(file).pipe(response);
}).listen(PORT, () => {
  console.log(`http://localhost:${PORT} 에서 열렸습니다.`);
});

async function isFile(path) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}
