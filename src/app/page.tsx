import { getTinyScopeSnapshot } from "@/lib/tiny-client";
import { TinyScopeApp, type ActiveTab } from "@/components/TinyScopeApp";

export const dynamic = "force-dynamic";

interface HomePageProps {
  searchParams: Promise<{ tab?: string }>;
}

export default async function HomePage({ searchParams }: HomePageProps) {
  const params = await searchParams;
  const initialTab: ActiveTab =
    params.tab === "settlements" || params.tab === "onchain" || params.tab === "start"
      ? params.tab
      : "liquidity";
  const initialSnapshot = await getTinyScopeSnapshot();
  return <TinyScopeApp initialSnapshot={initialSnapshot} initialTab={initialTab} />;
}
