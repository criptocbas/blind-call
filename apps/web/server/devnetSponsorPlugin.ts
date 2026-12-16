import type { Plugin } from "vite";
import {
  checkRateLimit,
  executeSponsorSession,
  getSponsorHealth,
  type SponsorRequestBody,
} from "./sponsorCore";

/**
 * Local Vite dev convenience plugin delegating to the shared `sponsorCore` module.
 * Production & staging deployments run `server/prodServer.ts` (standalone) or `api/sponsor-session.ts` (Vercel).
 */
export function devnetSponsorPlugin(): Plugin {
  const attachMiddleware = (middlewares: {
    use: (
      route: string,
      handler: (
        req: {
          method?: string;
          socket?: { remoteAddress?: string };
          on: (ev: string, cb: (chunk?: Buffer) => void) => void;
        },
        res: {
          statusCode: number;
          setHeader: (k: string, v: string) => void;
          end: (body: string) => void;
        }
      ) => void
    ) => void;
  }) => {
    middlewares.use("/api/health", (_req, res) => {
      void getSponsorHealth()
        .then((health) => {
          res.statusCode = health.ok ? 200 : 503;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ ...health, runtime: "vite-dev" }));
        })
        .catch((err) => {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
        });
    });

    middlewares.use("/api/sponsor-session", (req, res) => {
      if (req.method !== "POST") {
        res.statusCode = 405;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: "Method Not Allowed" }));
        return;
      }

      const ip = req.socket?.remoteAddress || "local";
      if (!checkRateLimit(ip)) {
        res.statusCode = 429;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: "Rate limit exceeded — wait 60s" }));
        return;
      }

      const chunks: Buffer[] = [];
      req.on("data", (chunk?: Buffer) => {
        if (chunk) chunks.push(chunk);
      });
      req.on("end", async () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as SponsorRequestBody;
          const result = await executeSponsorSession(body, "vite-dev");
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(result));
        } catch (err) {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : String(err),
            })
          );
        }
      });
    });
  };

  return {
    name: "blind-call-devnet-sponsor",
    configureServer(server) {
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares);
    },
  };
}
