import { getTinyScopeSnapshot } from "@/lib/tiny-client";
import { TinyScopeApp } from "@/components/TinyScopeApp";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const initialSnapshot = await getTinyScopeSnapshot();
  return <TinyScopeApp initialSnapshot={initialSnapshot} />;
}
