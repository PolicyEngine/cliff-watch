import ClientApp from "./ClientApp";
import { HOUSEHOLD_PARAMS, moveHouseholdOutOfQuery } from "../src/utils/urlState.js";

const CANONICAL_URL = "https://policyengine.org/cliffwatch";
const OG_IMAGE = "https://policyengine.org/cliffwatch/cliffwatch-og.png";
const TITLE = "CliffWatch — PolicyEngine benefit cliff explorer";
const DESCRIPTION =
  "CliffWatch maps benefit cliffs and marginal tax rates by household: see how SNAP, TANF, EITC, CTC, Medicaid, CHIP, ACA, housing, and child care benefits change as wages rise across all 50 US states.";

export const metadata = {
  title: TITLE,
  description: DESCRIPTION,
  keywords: [
    "benefit cliff",
    "marginal tax rate",
    "MTR",
    "SNAP",
    "EITC",
    "CTC",
    "Medicaid",
    "CHIP",
    "ACA",
    "TANF",
    "WIC",
    "Section 8",
    "housing voucher",
    "child care subsidy",
    "tax credits",
    "PolicyEngine",
    "US benefits",
    "income support",
    "welfare cliff",
  ],
  alternates: {
    canonical: CANONICAL_URL,
  },
  openGraph: {
    type: "website",
    url: CANONICAL_URL,
    siteName: "PolicyEngine",
    title: TITLE,
    description: DESCRIPTION,
    locale: "en_US",
    images: [
      {
        url: OG_IMAGE,
        width: 1200,
        height: 630,
        alt: "CliffWatch — PolicyEngine benefit cliff explorer",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    site: "@PolicyEngine",
    creator: "@PolicyEngine",
    title: TITLE,
    description: DESCRIPTION,
    images: [OG_IMAGE],
  },
};

const usJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "CliffWatch",
  alternateName: "PolicyEngine CliffWatch",
  url: CANONICAL_URL,
  description: DESCRIPTION,
  applicationCategory: "FinanceApplication",
  operatingSystem: "All",
  browserRequirements: "Requires JavaScript and modern web browser",
  isAccessibleForFree: true,
  inLanguage: "en-US",
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "USD",
  },
  publisher: {
    "@type": "Organization",
    name: "PolicyEngine",
    url: "https://policyengine.org",
    logo: {
      "@type": "ImageObject",
      url: "https://policyengine.org/policyengine-logo.png",
    },
  },
  audience: {
    "@type": "Audience",
    audienceType:
      "Policy researchers, social workers, journalists, and households",
  },
  featureList: [
    "Plot net household income against wages for any US household",
    "Identify benefit cliffs and dead zones",
    "Visualize marginal tax rates across the income distribution",
    "Break down individual program contributions (SNAP, EITC, Medicaid, CHIP, ACA, TANF, WIC, housing, child care)",
    "All 50 US states and Washington, DC",
  ],
};

// Server-rendered crawler-visible content. The interactive app is hydrated
// client-side via `<ClientApp />`. CliffWatch is a static export, so this
// markup is what crawlers (Googlebot, Bingbot, social previews) see before
// JavaScript executes.
export default function Page() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: `(${moveHouseholdOutOfQuery})(${JSON.stringify(HOUSEHOLD_PARAMS)})` }} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(usJsonLd) }}
      />
      <section
        className="seo-static-content"
        aria-hidden="false"
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: "hidden",
          clip: "rect(0, 0, 0, 0)",
          whiteSpace: "nowrap",
          border: 0,
        }}
      >
        <h1>CliffWatch — PolicyEngine benefit cliff explorer</h1>
        <p>
          CliffWatch is a free, open-source tool from PolicyEngine that maps
          benefit cliffs and marginal tax rates for US households. Enter a
          household&apos;s state, marital status, number of dependents, and
          starting income to see how net resources change as wages and salaries
          rise, with cliff zones, dead zones, and program-level contributions
          (SNAP, TANF, EITC, CTC, Medicaid, CHIP, ACA premium tax credits, WIC,
          housing assistance, child care subsidies, Head Start, and more)
          highlighted along the curve.
        </p>
        <h2>What CliffWatch shows</h2>
        <ul>
          <li>Net household income as wages and salaries rise</li>
          <li>Benefit cliffs where small wage gains cause large net losses</li>
          <li>Marginal tax rates across the income distribution</li>
          <li>Program-level breakdowns for federal and state benefits and taxes</li>
          <li>Side-by-side comparisons across all 50 US states and DC</li>
        </ul>
        <h2>Programs modeled</h2>
        <p>
          SNAP, TANF, EITC, Child Tax Credit, Medicaid, CHIP, ACA premium tax
          credits, WIC, free school meals, Head Start, Early Head Start, child
          care subsidies, housing assistance, SSI, and federal and state income
          taxes including refundable tax credits.
        </p>
      </section>
      <ClientApp />
    </>
  );
}
