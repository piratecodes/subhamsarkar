import WebMobileHero from "@/components/services/web-mobile/WebMobileHero";
import WebMobileProblem from "@/components/services/web-mobile/WebMobileProblem";
import WebMobileArchitecture from "@/components/services/web-mobile/WebMobileArchitecture";
import WebMobileShowcase from "@/components/services/web-mobile/WebMobileShowcase";
import ProgressiveWebApps from "@/components/services/web-mobile/ProgressiveWebApps";
import WebOrMobileFirst from "@/components/services/web-mobile/WebOrMobileFirst";
import WebMobileProcess from "@/components/services/web-mobile/WebMobileProcess";
import CostAndTimeline from "@/components/services/web-mobile/CostAndTimeline";
import WebMobileFAQ from "@/components/services/web-mobile/WebMobileFAQ";
import ServiceInsightsSection from "@/components/services/ServiceInsightsSection";
import WebMobileCTA from "@/components/services/web-mobile/WebMobileCTA";
import { prisma } from "@/lib/prisma";
import PageTracker from "@/components/PageTracker";
import { getWebMobileServiceSchema } from "@/lib/schema/page";
import JsonLd from "@/components/seo/JsonLd";
import { SERVICES } from "@/data/pageMeta";

const svc = SERVICES.find((s) => s.slug === "web-and-mobile-application-development");

export const metadata = {
  title: svc.baseTitle,
  description: svc.description,
  alternates: {
    canonical: `/services/${svc.slug}`,
  },
  openGraph: {
    title: svc.title,
    description: svc.description,
    url: `https://subhamsarkar.dev/services/${svc.slug}`,
    siteName: "Subham Sarkar",
    locale: "en_IN",
    type: "website",
    images: [{ url: "/icons/icon-512x512.png", width: 512, height: 512, alt: "Subham Sarkar" }],
  },
  twitter: {
    card: "summary_large_image",
    title: svc.title,
    description: svc.description,
    images: ["/icons/icon-512x512.png"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
};

export const revalidate = 3600;

export default async function WebMobileServicePage() {
  let projects = [];
  try {
    projects = await prisma.dossier.findMany({
      where: {
        isPublished: true,
        assignedServices: {
          array_contains: "web-mobile"
        }
      },
      orderBy: { createdAt: "desc" },
      take: 4
    });

    if (projects.length === 0) {
      const allPublished = await prisma.dossier.findMany({
        where: { isPublished: true },
        orderBy: { createdAt: "desc" },
        take: 50
      });
      projects = allPublished.filter((d) => {
        const srv = Array.isArray(d.assignedServices)
          ? d.assignedServices
          : (typeof d.assignedServices === "string" ? JSON.parse(d.assignedServices || "[]") : []);
        return Array.isArray(srv) && srv.includes("web-mobile");
      }).slice(0, 4);
    }
  } catch (error) {
    console.error("Failed to query web-mobile dossiers:", error);
    try {
      const allPublished = await prisma.dossier.findMany({
        where: { isPublished: true },
        orderBy: { createdAt: "desc" },
        take: 50
      });
      projects = allPublished.filter((d) => {
        const srv = Array.isArray(d.assignedServices)
          ? d.assignedServices
          : (typeof d.assignedServices === "string" ? JSON.parse(d.assignedServices || "[]") : []);
        return Array.isArray(srv) && srv.includes("web-mobile");
      }).slice(0, 4);
    } catch (fallbackError) {
      console.error("Fallback query failed:", fallbackError);
    }
  }

  const schema = getWebMobileServiceSchema();

  return (
    <>
      <JsonLd data={schema} />
      <PageTracker pageType="service-web-and-mobile-application-development" />
      <WebMobileHero />
      <WebMobileProblem />
      <WebMobileArchitecture />
      <WebMobileShowcase projects={projects} />
      <ProgressiveWebApps />
      <WebOrMobileFirst />
      <WebMobileProcess />
      <CostAndTimeline />
      <WebMobileFAQ />
      <ServiceInsightsSection
        serviceKeys="web-mobile"
        serviceName="Web & Mobile Applications"
        tag="[APP-GUIDES]"
        title="Practical Web & Mobile Product Engineering Guides"
        description="Clear decisions on PWA vs native apps, MVP cost control, performance optimization, and scalable customer portals."
      />
      <WebMobileCTA />
    </>
  );
}
