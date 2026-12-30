import type { Metadata } from "next";
import { Suspense } from "react";
import { AllViewPage, AllViewSkeleton } from "@/components/AllViewPage";

export const metadata: Metadata = {
  title: "Before Your First $20 — TinyScope Start Lab",
  description:
    "Interactive Tiny Exchange starter lab: test daily profit targets with a 30-day Monte Carlo simulator, try a live $0-risk orderbook trade, and explore Tiny's exact fee curve.",
};

export default function StartPage() {
  return (
    <Suspense fallback={<AllViewSkeleton mode="start" />}>
      <AllViewPage mode="start" />
    </Suspense>
  );
}
