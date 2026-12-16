import {
  checkRateLimit,
  executeSponsorSession,
  type SponsorRequestBody,
} from "../server/sponsorCore";

/**
 * Vercel Serverless Function (`POST /api/sponsor-session`).
 * Requires `DEVNET_SPONSOR_SECRET_JSON` env var configured in Vercel project settings.
 */
export default async function handler(
  req: { method?: string; headers?: Record<string, string | string[] | undefined>; body?: unknown },
  res: { status: (code: number) => { json: (body: unknown) => void } }
) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method Not Allowed" });
  }
  const fwd = req.headers?.["x-forwarded-for"];
  const ip = Array.isArray(fwd) ? fwd[0] : (fwd?.split(",")[0]?.trim() || "vercel");
  if (!checkRateLimit(ip)) {
    return res.status(429).json({ error: "Rate limit exceeded" });
  }
  try {
    const body = (typeof req.body === "string" ? JSON.parse(req.body) : req.body) as SponsorRequestBody;
    const result = await executeSponsorSession(body, "vercel");
    return res.status(200).json(result);
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
}
