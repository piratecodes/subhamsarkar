import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyAdminSession } from '@/actions/auth';
import { revalidatePath } from 'next/cache';
import { processPushQueue } from '@/lib/pushProcessor';

export async function POST(request) {
  try {
    const session = await verifyAdminSession();
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await request.json();
    const { categories, recency, title, message, actionUrl, imageUrl, requireInteraction, vpn, country, scheduledFor, timezoneOptimized, targetLocalHour } = body;

    if (!categories || !recency || !Array.isArray(categories) || !Array.isArray(recency)) {
      return NextResponse.json({ error: 'Invalid targeting filters' }, { status: 400 });
    }

    const filters = {
      categories,
      recency,
      vpn,
      country,
      timezoneOptimized: !!timezoneOptimized,
      targetLocalHour: targetLocalHour || 9 // Default to 9:00 AM local time if timezone optimized
    };

    const campaign = await prisma.pushCampaign.create({
      data: {
        title,
        message,
        url: actionUrl || "https://subhamsarkar.dev",
        image: imageUrl || null,
        requireInteraction: requireInteraction === true,
        filters,
        status: "PENDING",
        scheduledFor: scheduledFor ? new Date(scheduledFor) : null,
      }
    });

    // If it's an immediate broadcast, trigger the shared processor directly in the background
    if (!scheduledFor) {
      processPushQueue().catch((err) =>
        console.error('Background immediate push dispatch error:', err)
      );
    }

    revalidatePath('/sudo/notifications');

    return NextResponse.json({ success: true, campaignId: campaign.id, queued: !!scheduledFor });
  } catch (error) {
    console.error('Send Error:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
