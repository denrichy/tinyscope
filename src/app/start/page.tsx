import type { Metadata } from "next";
import { Suspense } from "react";
import { AllViewPage, AllViewSkeleton } from "@/components/AllViewPage";

export const metadata: Metadata = {
  title: "Learn Tiny in 60 Seconds — TinyScope",
  description:
    "Plain-English interactive guide to Tiny Exchange: see how shares pay out, check if your daily goal is realistic, try a risk-free practice trade with live prices, and avoid the 3 mistakes that wipe out new accounts.",
};

export default function StartPage() {
  return (
    <Suspense fallback={<AllViewSkeleton mode="start" />}>
      <AllViewPage mode="start" />
    </Suspense>
  );
}
