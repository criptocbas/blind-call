import { getSponsorHealth } from "../server/sponsorCore";

export default async function handler(
  _req: unknown,
  res: { status: (code: number) => { json: (body: unknown) => void } }
) {
  try {
    const health = await getSponsorHealth();
    return res.status(health.ok ? 200 : 503).json({ ...health, runtime: "vercel" });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
}
