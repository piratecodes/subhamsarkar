import { NextResponse } from "next/server";
import { getClientIp, runSecurityDigest } from "@/lib/security";
import { processPushQueue } from "@/lib/pushProcessor";

export const dynamic = "force-dynamic";

export async function GET(request) {
  try {
    const cronSecret = process.env.CRON_SECRET?.trim();
    const authHeader = request.headers.get("authorization");
    const clientIp = getClientIp(request);
    const isLocalLoopback = clientIp === "127.0.0.1" || clientIp === "::1";

    if (cronSecret) {
      if (authHeader !== `Bearer ${cronSecret}`) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
    } else if (!isLocalLoopback) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Run 24-hour honeypot/firewall digest check safely if due
    runSecurityDigest({ force: false }).catch((err) =>
      console.error("[Cron] Background security digest check failed:", err)
    );

    const result = await processPushQueue();
    return NextResponse.json(result);
  } catch (error) {
    console.error("Cron Error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
