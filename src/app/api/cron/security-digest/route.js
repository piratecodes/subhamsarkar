import { NextResponse } from "next/server";
import { getClientIp, runSecurityDigest } from "@/lib/security";

export const dynamic = "force-dynamic";

function isCronAuthorized(request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = request.headers.get("authorization");

  if (cronSecret && authHeader === `Bearer ${cronSecret}`) {
    return true;
  }

  // Fallback for local server crontab pings if CRON_SECRET isn't passed on localhost
  const ip = getClientIp(request);
  if (!cronSecret && (ip === "127.0.0.1" || ip === "::1")) {
    return true;
  }

  return false;
}

export async function GET(request) {
  try {
    if (!isCronAuthorized(request)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const force = request.nextUrl.searchParams.get("force") === "1";
    const result = await runSecurityDigest({ force });

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error("[Cron] Security digest error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

