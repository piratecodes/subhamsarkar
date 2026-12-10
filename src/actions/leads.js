"use server";

import { prisma } from "@/lib/prisma";
import { verifySession, verifyAdminSession } from "./auth";
import { revalidatePath } from "next/cache";
import { sendClientConfirmationEmail } from "@/lib/mail";
import { headers } from "next/headers";
import { getClientIp, getClientCountry, detectContactSpamOrXss, isIpBlocked, isIpWhitelisted } from "@/lib/security";
import { consumeTokenBucket } from "@/lib/rateLimit";

export async function getLeads() {
  const session = await verifyAdminSession();
  if (!session) return { success: false, error: "Unauthorized" };

  try {
    const leads = await prisma.lead.findMany({
      orderBy: { createdAt: "desc" }
    });
    return { success: true, leads };
  } catch (error) {
    console.error("Failed to fetch leads:", error);
    return { success: false, error: "Failed to fetch leads" };
  }
}

export async function createLead(formData) {
  try {
    const headerList = await headers();
    const ip = getClientIp(headerList);
    const country = getClientCountry(headerList);
    const userAgent = headerList.get("user-agent") || null;

    // 1. Perimeter check: Blocked IP check
    const blockStatus = await isIpBlocked(ip);
    if (blockStatus.isBlocked) {
      return { success: false, error: "Access denied. Network restrictions in place." };
    }

    // 2. Honeypot Trap: Silent bot deflection
    const honeypot = formData.get("company_fax")?.toString();
    if (honeypot && honeypot.trim() !== "") {
      console.warn(`[Security Alert] Spambot deflected via honeypot from IP: ${ip}`);
      return { success: true, lead: { id: "bot-deflected" } };
    }

    // 3. Per-IP Atomic Token Bucket Rate Limiter (fixes global count race/lockout)
    const bucket = await consumeTokenBucket({
      tier: "LEAD_FORM",
      ip,
      identifier: "createLead",
      userAgent,
      country,
      bypass: isIpWhitelisted(ip),
    });

    if (!bucket.allowed) {
      const waitMins = Math.max(1, Math.ceil(bucket.retryAfterSeconds / 60));
      return {
        success: false,
        error: `Too many inquiries submitted from your network. Please wait ${waitMins} minute(s) and try again.`,
      };
    }

    const firstName = formData.get("first-name")?.toString().trim() || "";
    const lastName = formData.get("last-name")?.toString().trim() || "";
    const email = formData.get("contact-email")?.toString().trim().toLowerCase() || "";
    const rawPhone = formData.get("contact-phone")?.toString().trim() || "";
    const phone = rawPhone ? rawPhone.slice(0, 32) : null;
    const rawTimeline = formData.get("timeline")?.toString().trim() || "";
    const scope = formData.get("project-scope")?.toString().trim().slice(0, 120) || "";
    const rawComments = (formData.get("system-specs")?.toString() || "").trim();
    const requiresNda = formData.get("nda-checkbox") === "on";

    if (!firstName || !lastName || !email) {
      return { success: false, error: "Please fill in your name and email address." };
    }

    if (firstName.length > 100 || lastName.length > 100 || email.length > 160 || rawComments.length > 4000) {
      return { success: false, error: "Submitted text exceeds maximum allowed length." };
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { success: false, error: "Please enter a valid email address." };
    }

    // 4. Payload inspection: allow natural English punctuation (apostrophes, quotes) while blocking XSS/SQLi
    if (
      detectContactSpamOrXss(firstName).isMalicious ||
      detectContactSpamOrXss(lastName).isMalicious ||
      detectContactSpamOrXss(email).isMalicious ||
      detectContactSpamOrXss(rawComments).isMalicious
    ) {
      return { success: false, error: "Submission rejected: Suspicious script or command pattern detected." };
    }

    let timeline = 'JUST_EXPLORING';
    if (rawTimeline === 'immediate') timeline = 'IMMEDIATE';
    else if (rawTimeline === 'quarterly') timeline = 'ONE_TO_THREE_MONTHS';

    const comments = scope ? `[Scope: ${scope}]\n\n${rawComments}` : rawComments;

    const lead = await prisma.lead.create({
      data: {
        firstName,
        lastName,
        email,
        phone,
        timeline,
        comments,
        requiresNda,
        status: 'NEW'
      }
    });
    
    // Alert the admin dashboard
    revalidatePath("/sudo/leads");

    // Send auto-responder email to Client asynchronously
    sendClientConfirmationEmail({
      firstName,
      lastName,
      email,
      phone: phone || "Not provided",
      service: scope || timeline,
      message: rawComments || "No additional comments"
    }).catch(console.error);

    return { success: true, lead };
  } catch (error) {
    console.error("Failed to create lead:", error);
    return { success: false, error: "Failed to create lead" };
  }
}

export async function updateLeadStatus(id, newStatus) {
  const session = await verifyAdminSession();
  if (!session) return { success: false, error: "Unauthorized" };

  try {
    const lead = await prisma.lead.update({
      where: { id },
      data: { status: newStatus }
    });
    
    revalidatePath("/sudo/leads");
    return { success: true, lead };
  } catch (error) {
    console.error("Failed to update lead:", error);
    return { success: false, error: "Failed to update lead" };
  }
}

export async function updateLeadNotes(id, adminNotes) {
  const session = await verifyAdminSession();
  if (!session) return { success: false, error: "Unauthorized" };

  try {
    const lead = await prisma.lead.update({
      where: { id },
      data: { adminNotes }
    });
    
    revalidatePath("/sudo/leads");
    return { success: true, lead };
  } catch (error) {
    console.error("Failed to update lead notes:", error);
    return { success: false, error: "Failed to update lead notes" };
  }
}

export async function deleteLead(id) {
  const session = await verifyAdminSession();
  if (!session) return { success: false, error: "Unauthorized" };

  try {
    await prisma.lead.delete({
      where: { id }
    });
    
    revalidatePath("/sudo/leads");
    return { success: true };
  } catch (error) {
    console.error("Failed to delete lead:", error);
    return { success: false, error: "Failed to delete lead" };
  }
}
