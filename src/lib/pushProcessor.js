import webpush from "web-push";
import { prisma } from "@/lib/prisma";

let vapidConfigured = false;

/**
 * Lazily configures web-push VAPID details when keys exist,
 * avoiding import-time crashes if env vars are absent during builds/tests.
 */
export function ensureVapidConfigured() {
  if (vapidConfigured) return true;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) {
    return false;
  }
  webpush.setVapidDetails("mailto:contact@subhamsarkar.dev", publicKey, privateKey);
  vapidConfigured = true;
  return true;
}

function getNextLocalTime(timezone, targetHour) {
  try {
    const now = new Date();
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "numeric",
      hourCycle: "h23",
    });
    const currentLocalHourStr = formatter.format(now);
    const currentLocalHour = parseInt(currentLocalHourStr, 10);

    let hoursToAdd = targetHour - currentLocalHour;
    if (hoursToAdd <= 0) {
      hoursToAdd += 24;
    }

    const scheduledFor = new Date(now.getTime() + hoursToAdd * 60 * 60 * 1000);
    scheduledFor.setMinutes(0, 0, 0);
    return scheduledFor;
  } catch {
    return new Date();
  }
}

/**
 * Enqueues pending campaigns and dispatches due push notifications in batches.
 * Safe to call directly from both /api/push/send and /api/cron/queue-processor.
 */
export async function processPushQueue() {
  if (!ensureVapidConfigured()) {
    return { success: false, message: "VAPID keys are not configured", processed: 0, sent: 0, failed: 0 };
  }

  // STEP 1: Generate queue items for new campaigns
  const pendingCampaigns = await prisma.pushCampaign.findMany({
    where: { status: "PENDING" },
    take: 2,
  });

  for (const campaign of pendingCampaigns) {
    // Atomic claim prevents duplicate queue generation if cron + immediate send overlap
    const claimed = await prisma.pushCampaign.updateMany({
      where: { id: campaign.id, status: "PENDING" },
      data: { status: "PROCESSING" },
    });
    if (claimed.count === 0) continue;

    const filters =
      typeof campaign.filters === "string"
        ? JSON.parse(campaign.filters)
        : campaign.filters || {};

    const filterConditions = {
      hasSubmittedForm: false,
      unsubscribedAt: null,
    };

    if (filters.categories?.length) filterConditions.category = { in: filters.categories };
    if (filters.recency?.length) filterConditions.recencyState = { in: filters.recency };
    if (filters.vpn === "vpn_only") filterConditions.isVpn = true;
    if (filters.vpn === "exclude_vpn") filterConditions.isVpn = false;
    if (filters.country && filters.country !== "all") filterConditions.countryCode = filters.country;

    const subscriptions = await prisma.pushSubscription.findMany({
      where: filterConditions,
      select: { id: true, timezone: true },
    });

    const queueItems = subscriptions.map((sub) => {
      let scheduledFor = campaign.scheduledFor || new Date();
      if (filters.timezoneOptimized && sub.timezone) {
        scheduledFor = getNextLocalTime(sub.timezone, filters.targetLocalHour || 9);
      }

      return {
        campaignId: campaign.id,
        subscriberId: sub.id,
        scheduledFor,
        status: "PENDING",
      };
    });

    if (queueItems.length > 0) {
      await prisma.pushNotificationQueue.createMany({ data: queueItems });
    } else {
      await prisma.pushCampaign.update({
        where: { id: campaign.id },
        data: { status: "COMPLETED" },
      });
    }
  }

  // STEP 2: Dispatch due queue items
  const now = new Date();
  const itemsToDispatch = await prisma.pushNotificationQueue.findMany({
    where: {
      status: "PENDING",
      scheduledFor: { lte: now },
    },
    include: {
      campaign: true,
      subscriber: true,
    },
    take: 50,
  });

  if (itemsToDispatch.length === 0) {
    return { success: true, message: "Queue is empty", processed: 0, sent: 0, failed: 0 };
  }

  let sent = 0;
  let failed = 0;
  const campaignStats = {};
  const hostUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://subhamsarkar.dev";

  const promises = itemsToDispatch.map(async (item) => {
    if (!campaignStats[item.campaignId]) {
      campaignStats[item.campaignId] = { sent: 0, failed: 0 };
    }

    const sub = item.subscriber;
    const pushSub = {
      endpoint: sub.endpoint,
      keys: { p256dh: sub.p256dh, auth: sub.auth },
    };

    const trackingUrl = `${hostUrl}/api/push/track?id=${item.id}&url=${encodeURIComponent(
      item.campaign.url || hostUrl
    )}`;

    const payload = JSON.stringify({
      title: item.campaign.title,
      body: item.campaign.message,
      url: trackingUrl,
      image: item.campaign.image,
      requireInteraction: item.campaign.requireInteraction,
    });

    try {
      await webpush.sendNotification(pushSub, payload);
      await prisma.pushNotificationQueue.update({
        where: { id: item.id },
        data: { status: "SENT", deliveredAt: new Date() },
      });
      sent++;
      campaignStats[item.campaignId].sent++;
    } catch (error) {
      await prisma.pushNotificationQueue.update({
        where: { id: item.id },
        data: {
          status: "FAILED",
          errorReason: error.statusCode ? `HTTP ${error.statusCode}` : error.message,
        },
      });

      if (error.statusCode === 410 || error.statusCode === 404) {
        await prisma.pushSubscription.update({
          where: { id: sub.id },
          data: { unsubscribedAt: new Date() },
        });
      }

      failed++;
      campaignStats[item.campaignId].failed++;
    }
  });

  await Promise.allSettled(promises);

  for (const [campaignId, stats] of Object.entries(campaignStats)) {
    await prisma.pushCampaign.update({
      where: { id: campaignId },
      data: {
        sentCount: { increment: stats.sent },
        failedCount: { increment: stats.failed },
      },
    });

    const pendingLeft = await prisma.pushNotificationQueue.count({
      where: { campaignId, status: "PENDING" },
    });

    if (pendingLeft === 0) {
      await prisma.pushCampaign.update({
        where: { id: campaignId },
        data: { status: "COMPLETED" },
      });
    }
  }

  return { success: true, processed: itemsToDispatch.length, sent, failed };
}

