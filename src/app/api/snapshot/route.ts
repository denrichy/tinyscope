import { NextResponse } from "next/server";
import { metric } from "@vercel/functions";
import { getTinyScopeSnapshot } from "@/lib/tiny-client";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const startedAt = performance.now();
  const url = new URL(request.url);
  const force = url.searchParams.get("refresh") === "1";

  try {
    const snapshot = await getTinyScopeSnapshot(force);
    metric("tinyscope.snapshot.fetch", 1, { outcome: "success" });
    metric("tinyscope.snapshot.duration_ms", Math.round(performance.now() - startedAt));

    return NextResponse.json(snapshot, {
      status: 200,
      headers: {
        "Cache-Control": force
          ? "no-store"
          : "public, s-maxage=10, stale-while-revalidate=30",
      },
    });
  } catch (err) {
    metric("tinyscope.snapshot.fetch", 1, { outcome: "error" });
    metric("tinyscope.snapshot.duration_ms", Math.round(performance.now() - startedAt));
    const message = err instanceof Error ? err.message : "Snapshot unavailable";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
