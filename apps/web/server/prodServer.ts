import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  checkRateLimit,
  executeSponsorSession,
  getSponsorHealth,
  type SponsorRequestBody,
} from "./sponsorCore";

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";
const DIST_DIR = path.resolve(import.meta.dirname, "../dist");

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

function sendJson(res: http.ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

function serveStaticFile(res: http.ServerResponse, filePath: string): boolean {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return false;
  const ext = path.extname(filePath).toLowerCase();
  res.statusCode = 200;
  res.setHeader("Content-Type", MIME_TYPES[ext] || "application/octet-stream");
  if (filePath.includes(`${path.sep}assets${path.sep}`)) {
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  } else {
    res.setHeader("Cache-Control", "no-cache");
  }
  fs.createReadStream(filePath).pipe(res);
  return true;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (url.pathname === "/api/health") {
    try {
      const health = await getSponsorHealth();
      return sendJson(res, health.ok ? 200 : 503, { ...health, runtime: "standalone-staging" });
    } catch (err) {
      return sendJson(res, 500, {
        ok: false,
        runtime: "standalone-staging",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (url.pathname === "/api/sponsor-session") {
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }
    if (req.method !== "POST") {
      return sendJson(res, 405, { error: "Method Not Allowed" });
    }

    const clientIp =
      (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() ||
      req.socket.remoteAddress ||
      "unknown";
    if (!checkRateLimit(clientIp)) {
      return sendJson(res, 429, { error: "Rate limit exceeded — wait 60s before requesting another demo session." });
    }

    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", async () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as SponsorRequestBody;
        const result = await executeSponsorSession(body, "standalone");
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
      }
    });
    return;
  }

  // Static production SPA asset serving (zero Vite dependency!)
  const safePath = path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, "");
  const candidate = path.join(DIST_DIR, safePath === "/" ? "index.html" : safePath);
  if (candidate.startsWith(DIST_DIR) && serveStaticFile(res, candidate)) {
    return;
  }

  // SPA fallback to index.html for client routes
  const indexHtml = path.join(DIST_DIR, "index.html");
  if (serveStaticFile(res, indexHtml)) return;

  sendJson(res, 404, { error: "Not Found — run `bun run build:web` first" });
});

server.listen(PORT, HOST, () => {
  console.log(`BLIND CALL standalone staging server listening at http://${HOST}:${PORT}`);
  console.log(`Serving production bundle from ${DIST_DIR} + /api/sponsor-session + /api/health`);
});
