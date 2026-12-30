"use client";

import { useEffect, useRef } from "react";
import type { CSSProperties, ReactNode } from "react";

export type ArtPlateVariant = "petals" | "asterisk" | "halftone" | "grain";

const PLATE_SRC: Record<ArtPlateVariant, string> = {
  petals: "/art/plate-petals.webp",
  asterisk: "/art/plate-asterisk.webp",
  halftone: "/art/plate-halftone.webp",
  grain: "/art/plate-grain.webp",
};

interface ArtPlateProps {
  variant: ArtPlateVariant;
  className?: string;
  /** 0..1 intensity scalar that gently modulates brightness/scale reactivity */
  intensity?: number;
  /** Increment to trigger a subtle diagonal light sheen sweep across the plate */
  pulseKey?: number;
  children?: ReactNode;
}

/**
 * Animated gallery artwork container backed by the curated WebP art plates.
 * Runs smooth GPU-only ambient drift plus pointer-tracked parallax (lerped via
 * CSS variables with zero React re-renders on mousemove) and honors reduced motion.
 */
export function ArtPlate({
  variant,
  className = "",
  intensity = 0.5,
  pulseKey = 0,
  children,
}: ArtPlateProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = hostRef.current;
    if (!el || typeof window === "undefined") return;

    const prefersReduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) return;

    let tx = 0;
    let ty = 0;
    let cx = 0;
    let cy = 0;
    let rafId = 0;

    const tick = () => {
      cx += (tx - cx) * 0.08;
      cy += (ty - cy) * 0.08;
      el.style.setProperty("--art-px", `${cx.toFixed(2)}px`);
      el.style.setProperty("--art-py", `${cy.toFixed(2)}px`);

      if (Math.abs(tx - cx) > 0.05 || Math.abs(ty - cy) > 0.05) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(tick);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      tx = nx * -18;
      ty = ny * -14;
      schedule();
    };

    const onPointerLeave = () => {
      tx = 0;
      ty = 0;
      schedule();
    };

    el.addEventListener("pointermove", onPointerMove, { passive: true });
    el.addEventListener("pointerleave", onPointerLeave, { passive: true });

    return () => {
      el.removeEventListener("pointermove", onPointerMove);
      el.removeEventListener("pointerleave", onPointerLeave);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  const clamped = Math.max(0, Math.min(1, intensity));
  const styleVars = {
    "--art-intensity": clamped.toFixed(2),
  } as CSSProperties;

  return (
    <div
      ref={hostRef}
      className={`ts-art-plate ts-art-${variant} ${className}`.trim()}
      style={styleVars}
    >
      <div className="ts-art-media" aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={PLATE_SRC[variant]}
          alt=""
          className="ts-art-img"
          decoding="async"
          loading={variant === "petals" ? "eager" : "lazy"}
        />
      </div>
      <div className="ts-art-scrim" aria-hidden="true" />
      {pulseKey > 0 ? <div key={pulseKey} className="ts-art-sheen" aria-hidden="true" /> : null}
      <div className="ts-art-content">{children}</div>
    </div>
  );
}
