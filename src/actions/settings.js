"use server";

import { prisma } from "@/lib/prisma";
import { verifyAdminSession } from "./auth";
import { revalidatePath, unstable_cache, updateTag } from "next/cache";

const getCachedSiteSettings = unstable_cache(
  async () => {
    const existing = await prisma.siteSettings.findUnique({
      where: { id: 1 },
    });
    if (existing) return existing;

    return prisma.siteSettings.upsert({
      where: { id: 1 },
      update: {},
      create: { id: 1 },
    });
  },
  ["site-settings-v1"],
  { tags: ["site-settings"], revalidate: 3600 }
);

export async function getSiteSettings() {
  return getCachedSiteSettings();
}

export async function updateSiteSettings(formData) {
  const session = await verifyAdminSession();
  if (!session) return { success: false, error: "Unauthorized" };

  try {
    const data = {
      whatsapp: formData.get("whatsapp") || null,
      email: formData.get("email") || null,
      address: formData.get("address") || null,
      facebook: formData.get("facebook") || null,
      instagram: formData.get("instagram") || null,
      linkedin: formData.get("linkedin") || null,
      github: formData.get("github") || null,
      twitter: formData.get("twitter") || null,
      medium: formData.get("medium") || null,
      devto: formData.get("devto") || null,
    };

    await prisma.siteSettings.upsert({
      where: { id: 1 },
      update: data,
      create: { id: 1, ...data },
    });

    updateTag("site-settings");
    revalidatePath("/sudo/settings");
    revalidatePath("/", "layout");
    revalidatePath("/about");
    revalidatePath("/contact");
    revalidatePath("/insights");
    revalidatePath("/privacy-policy");
    revalidatePath("/terms-and-conditions");

    return { success: true };
  } catch (error) {
    console.error("Failed to update site settings:", error);
    return { success: false, error: "Failed to update settings" };
  }
}
