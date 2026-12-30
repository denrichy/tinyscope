import type { Metadata } from "next";
import { Suspense } from "react";
import { AllViewPage, AllViewSkeleton } from "@/components/AllViewPage";

export const metadata: Metadata = {
  title: "All Verified Settlements — TinyScope",
  description:
    "Complete verified oracle settlement ledger across Tiny Exchange, recomputed from raw prices and official final scores.",
};

export default function AllSettlementsPage() {
  return (
    <Suspense fallback={<AllViewSkeleton mode="all-settlements" />}>
      <AllViewPage mode="all-settlements" />
    </Suspense>
  );
}
