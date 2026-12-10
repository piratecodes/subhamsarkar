import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recalculateSubscriberState } from "@/actions/push";

const ALLOWED_EVENT_TYPES = new Set([
  "page_view",
  "scroll_depth",
  "form_submit",
  "engagement",
  "cta_click",
]);

export async function POST(request) {
  try {
    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const rawEventType = typeof body?.eventType === "string" ? body.eventType.trim() : "";
    const rawPage = typeof body?.page === "string" ? body.page.trim() : "";
    const rawSessionId = typeof body?.sessionId === "string" ? body.sessionId.trim() : "";

    if (!rawEventType || !rawPage || !rawSessionId) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    if (!ALLOWED_EVENT_TYPES.has(rawEventType)) {
      return NextResponse.json({ error: "Unsupported eventType" }, { status: 400 });
    }

    if (rawPage.length > 255 || rawSessionId.length > 128) {
      return NextResponse.json({ error: "Field exceeds maximum length" }, { status: 400 });
    }

    let scrollPercent = null;
    if (body.scrollPercent !== undefined && body.scrollPercent !== null) {
      const parsed = Number(body.scrollPercent);
      if (!Number.isFinite(parsed)) {
        return NextResponse.json({ error: "Invalid scrollPercent" }, { status: 400 });
      }
      scrollPercent = Math.max(0, Math.min(100, Math.round(parsed)));
    }

    const subscriber = await prisma.pushSubscription.findFirst({
      where: {
        events: {
          some: { sessionId: rawSessionId },
        },
      },
      select: { id: true },
    });

    await prisma.visitorEvent.create({
      data: {
        eventType: rawEventType,
        page: rawPage,
        scrollPercent,
        sessionId: rawSessionId,
        subscriberId: subscriber ? subscriber.id : null,
      },
    });

    if (subscriber) {
      await recalculateSubscriberState(subscriber.id);
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Tracking error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
