import { prisma } from "@/lib/prisma";
import InsightsShowcaseSection from "@/components/insights/InsightsShowcaseSection";

export default async function LatestInsights() {
  let posts = [];
  try {
    posts = await prisma.insight.findMany({
      where: { isPublished: true },
      select: {
        id: true,
        title: true,
        slug: true,
        excerpt: true,
        coverImage: true,
        coverImageAlt: true,
        category: true,
        readTime: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 3,
    });
  } catch (error) {
    console.error("Failed to fetch latest insights for landing page:", error);
  }

  if (!posts || posts.length === 0) return null;

  return (
    <InsightsShowcaseSection
      id="latest-insights"
      eyebrow="PRACTICAL FOUNDER GUIDES"
      tag="[LATEST-INSIGHTS]"
      title="Software Guides for Growing Businesses"
      description="Clear answers on custom software costs, ERP and CRM planning, security checks, and system scalability without technical jargon."
      ctaLabel="Read All Insights"
      ctaHref="/insights"
      posts={posts}
    />
  );
}

