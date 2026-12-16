import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  checkRateLimit,
  checkStagingAuth,
  ensureDemoMint,
  executeSponsorSession,
  getSponsorHealth,
  type SponsorRequestBody,
} from "./sponsorCore";

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";
const DIST_DIR = path.resolve(import.meta.dirname, "../dist");
const MAX_BODY_BYTES = 4_096;
const CORS_ALLOW_ORIGIN = process.env.CORS_ALLOW_ORIGIN || "";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

function applySecurityHeaders(res: http.ServerResponse) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
  if (CORS_ALLOW_ORIGIN) {
    res.setHeader("Access-Control-Allow-Origin", CORS_ALLOW_ORIGIN);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Staging-Token");
  }
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown) {
  applySecurityHeaders(res);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

function serveStaticFile(res: http.ServerResponse, filePath: string): boolean {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return false;
  const ext = path.extname(filePath).toLowerCase();
  applySecurityHeaders(res);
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

  if (req.method === "OPTIONS" && url.pathname.startsWith("/api/")) {
    applySecurityHeaders(res);
    res.statusCode = 204;
    res.end();
    return;
  }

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
    if (req.method !== "POST") {
      return sendJson(res, 405, { error: "Method Not Allowed" });
    }

    if (!checkStagingAuth(req.headers)) {
      return sendJson(res, 401, { error: "Unauthorized — valid staging access token required." });
    }

    const clientIp =
      (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() ||
      req.socket.remoteAddress ||
      "unknown";
    if (!checkRateLimit(clientIp)) {
      return sendJson(res, 429, {
        error: "Rate limit exceeded — wait 60s before requesting another demo session.",
      });
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let overflow = false;
    req.on("data", (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        overflow = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", async () => {
      if (overflow) {
        return sendJson(res, 413, { error: "Request body too large" });
      }
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as SponsorRequestBody;
        const result = await executeSponsorSession(body, "standalone");
        sendJson(res, 200, result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const status =
          msg.includes("Missing required") || msg.includes("Invalid base58") || msg.includes("distinct")
            ? 400
            : 500;
        sendJson(res, status, { error: msg });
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

  // Pre-warm Demo USDC mint asynchronously so first browser session hits 0ms cold-start!
  void ensureDemoMint()
    .then((mint) => {
      console.log(`Pre-warmed Demo USDC mint ready: ${mint.toBase58()}`);
    })
    .catch((err) => {
      console.warn(
        `Demo mint pre-warm skipped (will initialize on first request): ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    });
});

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
  });
}
