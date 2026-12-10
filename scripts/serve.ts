import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { handler } from "../functions/handler.ts";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const DIST = join(ROOT, "dist");
const HOST = process.env.HOST ?? "127.0.0.1";
const PORT = Number(process.env.PORT ?? 4173);

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

const HASHED_ASSET = /-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/;

function isFunctionRoute(pathname: string): boolean {
  return pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/functions/v1/app/");
}

async function readBody(request: IncomingMessage): Promise<Buffer | undefined> {
  if (request.method === "GET" || request.method === "HEAD") return undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function toWebRequest(
  request: IncomingMessage,
  url: URL,
): Promise<Request> {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else if (typeof value === "string") {
      headers.set(key, value);
    }
  }
  const body = await readBody(request);
  return new Request(url, {
    method: request.method,
    headers,
    body: body ? new Uint8Array(body) : undefined,
  });
}

async function sendStatic(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
): Promise<void> {
  let target = decodeURIComponent(pathname);
  if (target.includes("\0")) {
    response.writeHead(400).end("bad path");
    return;
  }
  if (target.endsWith("/")) target += "index.html";

  const file = resolve(join(DIST, target));
  if (file !== DIST && !file.startsWith(DIST + sep)) {
    response.writeHead(403).end("forbidden");
    return;
  }

  let content: Buffer;
  let served = file;
  try {
    content = await readFile(file);
  } catch {
    if (extname(target) !== "") {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" })
        .end("not found");
      return;
    }
    served = join(DIST, "index.html");
    content = await readFile(served);
  }

  const name = served.slice(DIST.length + 1);
  response.writeHead(200, {
    "content-type": MIME[extname(served)] ?? "application/octet-stream",
    "cache-control": HASHED_ASSET.test(name)
      ? "public, max-age=31536000, immutable"
      : "no-cache",
  });
  response.end(request.method === "HEAD" ? undefined : content);
}

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", `http://${HOST}:${PORT}`);

  if (isFunctionRoute(url.pathname)) {
    toWebRequest(request, url)
      .then((webRequest) => handler(webRequest))
      .then(async (result) => {
        const payload = Buffer.from(await result.arrayBuffer());
        result.headers.forEach((value, key) => response.setHeader(key, value));
        response.writeHead(result.status);
        response.end(request.method === "HEAD" ? undefined : payload);
      })
      .catch((cause: unknown) => {
        response.writeHead(500, { "content-type": "application/json" }).end(
          JSON.stringify({
            ok: false,
            error: "internal_error",
            message: cause instanceof Error ? cause.message : "服务异常",
          }),
        );
      });
    return;
  }

  sendStatic(request, response, url.pathname).catch(() => {
    response.writeHead(500, { "content-type": "text/plain; charset=utf-8" })
      .end("static error");
  });
});

server.listen(PORT, HOST, () => {
  console.log(`ReviewLens 已启动：http://${HOST}:${PORT}`);
  console.log("按 Ctrl+C 停止。");
});
