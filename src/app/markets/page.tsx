import type { Metadata } from "next";
import { Suspense } from "react";
import { AllViewPage, AllViewSkeleton } from "@/components/AllViewPage";

export const metadata: Metadata = {
  title: "All Active Markets — TinyScope",
  description:
    "Full live directory of every active Tiny Exchange orderbook, spread, depth ladder, and fee-adjusted impact simulator.",
};

export default function AllMarketsPage() {
  return (
    <Suspense fallback={<AllViewSkeleton mode="all-markets" />}>
      <AllViewPage mode="all-markets" />
    </Suspense>
  );
}
