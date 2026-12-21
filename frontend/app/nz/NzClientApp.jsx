"use client";

import dynamic from "next/dynamic";

const NzApp = dynamic(() => import("../../src/components/nz/NzApp.jsx"), {
  ssr: false,
  loading: () => (
    <div
      className="app-loading"
      style={{
        padding: "48px 24px",
        textAlign: "center",
        color: "#475569",
        fontSize: 14,
      }}
    >
      Loading New Zealand CliffWatch…
    </div>
  ),
});

export default function NzClientApp() {
  return <NzApp />;
}
