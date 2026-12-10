import ErpHero from "@/components/services/erp/ErpHero";
import ErpProblem from "@/components/services/erp/ErpProblem";
import ErpArchitecture from "@/components/services/erp/ErpArchitecture";
import ErpShowcase from "@/components/services/erp/ErpShowcase";
import ErpModules from "@/components/services/erp/ErpModules";
import ErpProcess from "@/components/services/erp/ErpProcess";
import ErpCostAndTimeline from "@/components/services/erp/ErpCostAndTimeline";
import ErpFAQ from "@/components/services/erp/ErpFAQ";
import ServiceInsightsSection from "@/components/services/ServiceInsightsSection";
import ErpCTA from "@/components/services/erp/ErpCTA";
import { prisma } from "@/lib/prisma";
import PageTracker from "@/components/PageTracker";
import { getErpServiceSchema } from "@/lib/schema/page";
import JsonLd from "@/components/seo/JsonLd";
import { SERVICES } from "@/data/pageMeta";

const svc = SERVICES.find((s) => s.slug === "custom-erp-development");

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

export default async function ErpServicePage() {
  let projects = [];
  try {
    projects = await prisma.dossier.findMany({
      where: {
        isPublished: true,
        assignedServices: {
          array_contains: "erp"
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
        return Array.isArray(srv) && srv.includes("erp");
      }).slice(0, 4);
    }
  } catch (error) {
    console.error("Failed to query ERP dossiers:", error);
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
        return Array.isArray(srv) && srv.includes("erp");
      }).slice(0, 4);
    } catch (fallbackError) {
      console.error("Fallback query failed:", fallbackError);
    }
  }

  const schema = getErpServiceSchema();

  return (
    <>
      <JsonLd data={schema} />
      <PageTracker pageType="service-custom-erp-development" />
      <ErpHero />
      <ErpProblem />
      <ErpArchitecture />
      <ErpShowcase projects={projects} />
      <ErpModules />
      <ErpProcess />
      <ErpCostAndTimeline />
      <ErpFAQ />
      <ServiceInsightsSection
        serviceKeys="erp"
        serviceName="Custom ERP Development"
        tag="[ERP-GUIDES]"
        title="Practical Custom ERP Guides for Business Leaders"
        description="Real-world advice on ERP scoping, build-vs-buy trade-offs, data migration, and rolling out new operations software smoothly."
      />
      <ErpCTA />
    </>
  );
}

