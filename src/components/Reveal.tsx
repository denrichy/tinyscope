"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";

interface ScrollRevealProps {
  children: ReactNode;
  className?: string;
  delayMs?: number;
  style?: CSSProperties;
}

/**
 * Scroll-triggered entrance wrapper using IntersectionObserver.
 * Once visible, stays revealed permanently (no flicker when scrolling back up)
 * and respects prefers-reduced-motion.
 */
export function ScrollReveal({
  children,
  className = "",
  delayMs = 0,
  style,
}: ScrollRevealProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    if (prefersReduced || typeof IntersectionObserver === "undefined") {
      const id = window.requestAnimationFrame(() => setRevealed(true));
      return () => window.cancelAnimationFrame(id);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting || entry.boundingClientRect.bottom <= 0) {
            setRevealed(true);
            observer.unobserve(entry.target);
          }
        }
      },
      {
        threshold: 0.01,
        rootMargin: "0px 0px -8px 0px",
      },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      data-revealed={revealed ? "true" : "false"}
      className={`ts-scroll-reveal ${className}`.trim()}
      style={
        {
          ...style,
          "--reveal-delay": `${delayMs}ms`,
        } as CSSProperties
      }
    >
      {children}
    </div>
  );
}

/**
 * Observes all `[data-row-reveal]` elements inside a container (such as a tbody)
 * and smoothly reveals each row with a deliberate, unhurried stagger as it enters view.
 */
export function useRowScrollReveal(
  containerRef: React.RefObject<HTMLElement | null>,
  depsKey: string,
) {
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const rows = Array.from(container.querySelectorAll<HTMLElement>("[data-row-reveal]"));
    if (rows.length === 0) return;

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    if (prefersReduced || typeof IntersectionObserver === "undefined") {
      rows.forEach((row) => {
        row.dataset.revealed = "true";
      });
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        let batchIdx = 0;
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          const passedAbove = entry.boundingClientRect.bottom <= 0;
          if (!entry.isIntersecting && !passedAbove) continue;

          if (el.dataset.revealed !== "true") {
            const delay = passedAbove ? 0 : Math.min(batchIdx * 55, 440);
            el.style.setProperty("--row-delay", `${delay}ms`);
            el.dataset.revealed = "true";
            if (!passedAbove) batchIdx += 1;
          }
          observer.unobserve(el);
        }
      },
      {
        threshold: 0.01,
        rootMargin: "0px 0px -8px 0px",
      },
    );

    rows.forEach((row) => {
      if (row.dataset.revealed !== "true") {
        observer.observe(row);
      }
    });

    return () => observer.disconnect();
  }, [containerRef, depsKey]);
}
