import NzClientApp from "./NzClientApp";
import { guardNzHouseholdLinks } from "../../src/utils/nzHousehold.js";

const NZ_CANONICAL_URL = "https://policyengine.org/cliffwatch/nz";
const OG_IMAGE = "https://policyengine.org/cliffwatch/cliffwatch-og.png";
const TITLE = "New Zealand CliffWatch (Preview)";
const DESCRIPTION =
  "Preview TY2026–27 New Zealand benefit cliffs and marginal tax rates across 9 representative households modeled with PolicyEngine NZ and Axiom's statutory MSD Childcare Subsidy rules.";

export const metadata = {
  title: TITLE,
  description: DESCRIPTION,
  keywords: [
    "New Zealand benefit cliff",
    "effective marginal tax rate",
    "EMTR",
    "Working for Families",
    "Family Tax Credit",
    "In-Work Tax Credit",
    "Best Start",
    "Accommodation Supplement",
    "Childcare Subsidy",
    "FamilyBoost",
    "Sole Parent Support",
    "Jobseeker Support",
    "Winter Energy Payment",
    "PolicyEngine NZ",
    "MSD",
  ],
  alternates: {
    canonical: NZ_CANONICAL_URL,
  },
  openGraph: {
    type: "website",
    url: NZ_CANONICAL_URL,
    siteName: "PolicyEngine",
    title: TITLE,
    description: DESCRIPTION,
    locale: "en_NZ",
    images: [
      {
        url: OG_IMAGE,
        width: 1200,
        height: 630,
        alt: "New Zealand CliffWatch — PolicyEngine benefit cliff explorer",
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

const nzJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "New Zealand CliffWatch",
  alternateName: "PolicyEngine New Zealand CliffWatch",
  url: NZ_CANONICAL_URL,
  description: DESCRIPTION,
  applicationCategory: "FinanceApplication",
  operatingSystem: "All",
  browserRequirements: "Requires JavaScript and modern web browser",
  isAccessibleForFree: true,
  inLanguage: "en-NZ",
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "NZD",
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
      "Policy researchers, social workers, journalists, and New Zealand households",
  },
  featureList: [
    "Explore TY2026–27 net household income and effective marginal tax rates across 9 representative New Zealand households",
    "Inspect MSD Childcare Subsidy Schedule 2 cliffs and FamilyBoost interactions",
    "Break down Income Tax, ACC Earners' Levy, Working for Families, Accommodation Supplement, Jobseeker Support, Sole Parent Support, Winter Energy Payment, Childcare Subsidy, and FamilyBoost",
  ],
};

export default function NewZealandPage() {
  return (
    <>
      {/* Runs even when the household form is off, so a link made while it was on stays private. */}
      <script dangerouslySetInnerHTML={{ __html: `(${guardNzHouseholdLinks})()` }} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(nzJsonLd) }}
      />
      <div
        className="seo-static-content"
        aria-hidden="true"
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
        <p>
          New Zealand CliffWatch (Preview) — explore precomputed TY2026–27 New
          Zealand benefit cliffs and marginal tax rates across 9 representative
          households modeled with PolicyEngine NZ and Axiom&apos;s statutory
          rulespec-nz Childcare Subsidy rules as at 7 December 2026.
        </p>
        <p>
          Programs covered: Income Tax, ACC Earners&apos; Levy, Independent
          Earner Tax Credit (IETC), Working for Families (Family Tax Credit,
          In-Work Tax Credit, Minimum Family Tax Credit, Best Start), Jobseeker
          Support, Sole Parent Support, Accommodation Supplement, Winter Energy
          Payment, MSD Childcare Subsidy (Schedule 2), and FamilyBoost.
        </p>
        <p>
          Exclusions: Student Loan repayments, KiwiSaver contributions,
          Temporary Additional Support, Disability Allowance, and 20 Hours ECE.
        </p>
      </div>
      <NzClientApp />
    </>
  );
}
