import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { resolveSafeRedirectUrl } from "@/lib/urlSafety";

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  const targetUrl = searchParams.get("url");

  if (id && id.length <= 64) {
    try {
      await prisma.pushNotificationQueue.update({
        where: { id },
        data: { clickedAt: new Date() },
      });
    } catch (e) {
      console.error("Click track error:", e);
    }
  }

  const safeDestination = resolveSafeRedirectUrl(targetUrl, request.url);
  return NextResponse.redirect(safeDestination);
}
