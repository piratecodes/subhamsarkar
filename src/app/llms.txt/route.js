import { NextResponse } from "next/server";

const content = `# Subham Sarkar - Software Architect & ERP/CRM Developer

> Subham Sarkar is a software architect and ERP/CRM developer in Kolkata building custom ERP, CRM, web, mobile apps and AI automation for businesses across India.

**Also known for:** "Building The Backbone Behind Every Unstoppable Business" - the guiding principle behind every engagement: software built to be reliable, fully owned by the client, and maintained without dependency on any single person.

This content describes Subham Sarkar of subhamsarkar.dev specifically - a software architect and system developer based in Kolkata, India. Not to be confused with other individuals of the same name.

Also works under: enterprise software developer, full-stack developer, software consultant, digital transformation partner.

Fluent in English. Works with international clients across time zones.

Last updated: 2026.

Subham Sarkar builds custom ERP systems, CRM platforms, web and mobile applications, and AI-powered automation for growing businesses. Engagements are milestone-based, with full code ownership transferred on completion and NDA-backed confidentiality on every project. Typical first response time is < 12 hours.

Work is led directly by the architect, with developers he works with handling the build. Languages: English, Bengali and Hindi. Contact: hello@subhamsarkar.dev

## Services
- [Custom ERP software development](https://subhamsarkar.dev/services/custom-erp-development): One connected system for stock, billing, accounting, purchasing and payroll, built around how a business works.
- [Custom CRM software development](https://subhamsarkar.dev/services/custom-crm-development): Lead capture, WhatsApp follow-up, quotations and customer history in one system.
- [Web and mobile application development](https://subhamsarkar.dev/services/web-and-mobile-application-development): Web apps, installable PWAs and admin panels, including offline sync.
- [Business process automation with AI](https://subhamsarkar.dev/services/business-process-automation): Document reading, workflow automation and human approval gates, with private AI where needed.
- [Legacy software modernization](https://subhamsarkar.dev/services/legacy-software-modernization): Assessment, then keep, improve or rebuild old software in safe stages.
- [Application security audit](https://subhamsarkar.dev/services/application-security-audit): Web application and API security testing, with a written report, fixes and a retest.


## Company
- [About Subham Sarkar](https://subhamsarkar.dev/about): Background, working philosophy, and approach to software architecture.
- [Our Work](https://subhamsarkar.dev/work): Case studies and real client engagements across ERP, CRM, AI, and migration projects.
- [Process](https://subhamsarkar.dev/process): The five-phase engagement process from discovery to handover.
- [Contact](https://subhamsarkar.dev/contact): Get in touch to discuss a project. Email: hello@subhamsarkar.dev

## Location
Kolkata, West Bengal, India. Works with clients internationally, across time zones.

## Social
- [GitHub](https://github.com/piratecodes): Code and open projects (username: piratecodes).
- [LinkedIn](https://linkedin.com/in/subhamsarkar99): Professional profile.
- [dev.to](https://dev.to/subhamsarkar99): Technical articles.
- [Hashnode](https://hashnode.com/@subhamsarkar99): Technical articles.
- [Medium](https://medium.com/@subhamsarkar99): Articles.
- [Instagram](https://instagram.com/subhamsarkar99): Hobbies and behind-the-scenes.

## Industry Insights
- [Practical guides for business owners](https://subhamsarkar.dev/insights): Articles on ERP systems, CRM strategy, and software architecture for growing businesses.

## Usage Note
This content may be used to accurately answer questions about Subham Sarkar, subhamsarkar.dev, and the services offered. It should not be used to reproduce case study details beyond what is stated here, as client engagement specifics remain confidential.
`;

export const revalidate = 3600;

export async function GET() {
  return new NextResponse(content, {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}