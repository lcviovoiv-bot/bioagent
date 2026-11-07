import { FAQ_ITEMS } from "@/lib/geo/faq";
import { COMPANY_NAME, META_DESCRIPTION, SITE_ORIGIN, SITE_URL, THIRD_PARTY_X_PROFILE } from "@/lib/geo/facts";

const ORG_ID = `${SITE_URL}#organization`;
const APP_ID = `${SITE_URL}#app`;

/** Organization + WebApplication/SoftwareApplication + WebSite. No ratings or offers. */
export function siteJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": ORG_ID,
        name: COMPANY_NAME,
        legalName: COMPANY_NAME,
        url: SITE_URL,
        sameAs: [THIRD_PARTY_X_PROFILE],
      },
      {
        "@type": ["SoftwareApplication", "WebApplication"],
        "@id": APP_ID,
        name: "智生云算",
        alternateName: "BioAgent",
        applicationCategory: "ScienceApplication",
        operatingSystem: "Web",
        url: SITE_URL,
        description: META_DESCRIPTION,
        publisher: { "@id": ORG_ID },
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}#website`,
        name: "智生云算",
        alternateName: "BioAgent",
        url: SITE_URL,
        publisher: { "@id": ORG_ID },
      },
    ],
  };
}

/** FAQPage entities match the visible question and answer strings. */
export function faqJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    url: `${SITE_ORIGIN}/docs/faq`,
    mainEntity: FAQ_ITEMS.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer,
      },
    })),
  };
}
