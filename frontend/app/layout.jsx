import { PolicyEngineShell } from "@policyengine/ui-kit/layout";
import "@policyengine/ui-kit/styles.css";
import "policyengine-household-wizard/styles.css";

import Script from "next/script";
import { Inter } from "next/font/google";
import "./globals.css";
const inter = Inter({ subsets: ["latin"] });
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

const CANONICAL_URL = "https://policyengine.org/cliffwatch";
const OG_IMAGE = "https://policyengine.org/cliffwatch/cliffwatch-og.png";

const TITLE = "CliffWatch — PolicyEngine benefit cliff explorer";
const DESCRIPTION =
  "CliffWatch maps benefit cliffs and marginal tax rates by household: see how benefits, refundable tax credits, and taxes change as wages rise.";

export const metadata = {
  metadataBase: new URL("https://policyengine.org"),
  title: {
    default: TITLE,
    template: "%s | CliffWatch",
  },
  description: DESCRIPTION,
  applicationName: "CliffWatch",
  authors: [{ name: "PolicyEngine", url: "https://policyengine.org" }],
  creator: "PolicyEngine",
  publisher: "PolicyEngine",
  category: "Public policy",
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
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  icons: {
    icon: [
      { url: `${basePath}/favicon.svg`, type: "image/svg+xml" },
    ],
    apple: [{ url: `${basePath}/favicon.svg` }],
  },
  manifest: `${basePath}/manifest.webmanifest`,
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#2C7A7B",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body className={inter.className}>
        <PolicyEngineShell country="us">
          {children}
        </PolicyEngineShell>
        {/* Google Analytics: policyengine.org's GA4 property; this app is served at policyengine.org/cliffwatch through a rewrite, where the main site's GA does not reach. */}
        {process.env.NODE_ENV === "production" && (
          <>
            <Script
              src="https://www.googletagmanager.com/gtag/js?id=G-2YHG89FY0N"
              strategy="afterInteractive"
            />
            <Script id="google-analytics" strategy="afterInteractive">
              {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
// Keep the household fragment out of the New Zealand page location.
gtag('config', 'G-2YHG89FY0N', /\\/nz\\/?$/.test(location.pathname)
  ? { page_location: location.origin + location.pathname + location.search }
  : {});`}
            </Script>
          </>
        )}
      </body>
    </html>
  );
}
