import NzClientApp from "./NzClientApp";

const NZ_CANONICAL_URL = "https://policyengine.org/cliffwatch/nz";
const OG_IMAGE = "https://policyengine.org/cliffwatch/cliffwatch-og.png";
const TITLE = "New Zealand CliffWatch (Preview)";
const DESCRIPTION =
  "Preview TY2026–27 New Zealand benefit cliffs and marginal tax rates across 9 representative households modeled with PolicyEngine NZ and Axiom's statutory MSD Childcare Subsidy rules.";

export const metadata = {
  title: TITLE,
  description: DESCRIPTION,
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

export default function NewZealandPage() {
  return (
    <>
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
        <h1>New Zealand CliffWatch (Preview)</h1>
        <p>
          Explore precomputed TY2026–27 New Zealand benefit cliffs and marginal
          tax rates across 9 representative households modeled with PolicyEngine
          NZ and Axiom&apos;s statutory rulespec-nz Childcare Subsidy rules as at
          7 December 2026.
        </p>
        <h2>Programs covered</h2>
        <p>
          Income Tax, ACC Earners&apos; Levy, Independent Earner Tax Credit
          (IETC), Working for Families (Family Tax Credit, In-Work Tax Credit,
          Minimum Family Tax Credit, Best Start), Jobseeker Support, Sole Parent
          Support, Accommodation Supplement, Winter Energy Payment, MSD
          Childcare Subsidy (Schedule 2), and FamilyBoost.
        </p>
        <h2>Exclusions</h2>
        <p>
          Excludes Student Loan repayments, KiwiSaver contributions, Temporary
          Additional Support, Disability Allowance, and 20 Hours ECE.
        </p>
      </section>
      <NzClientApp />
    </>
  );
}
