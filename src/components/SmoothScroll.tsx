"use client";

import { useEffect, useRef } from "react";
import Lenis from "lenis";

interface SmoothScrollProps {
  paused?: boolean;
}

let activeLenis: Lenis | null = null;

export function smoothScrollToTop() {
  if (activeLenis) {
    activeLenis.scrollTo(0, { duration: 1.0 });
  } else if (typeof window !== "undefined") {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}

export function refreshSmoothScroll() {
  if (!activeLenis) return;
  activeLenis.dimensions.resize();
}

export function stopSmoothScrollInertia() {
  if (!activeLenis) return;
  activeLenis.reset();
}

export function SmoothScroll({ paused = false }: SmoothScrollProps) {
  const lenisRef = useRef<Lenis | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const prefersReduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) return;

    const lenis = new Lenis({
      duration: 1.25,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
      wheelMultiplier: 0.9,
      touchMultiplier: 1.1,
      autoRaf: true,
      // Always read live scrollHeight/clientHeight so expanding tables, filter
      // changes, and route transitions never hit a stale cached scroll limit.
      naiveDimensions: true,
      stopInertiaOnNavigate: true,
    });

    lenisRef.current = lenis;
    activeLenis = lenis;

    // Keep internal dimensions in sync when document.body grows or shrinks
    // without calling lenis.resize() (which would reset targetScroll mid-glide).
    let bodyObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && document.body) {
      bodyObserver = new ResizeObserver(() => {
        lenis.dimensions.resize();
      });
      bodyObserver.observe(document.body);
    }

    return () => {
      bodyObserver?.disconnect();
      if (activeLenis === lenis) {
        activeLenis = null;
      }
      lenis.destroy();
      lenisRef.current = null;
    };
  }, []);

  useEffect(() => {
    const lenis = lenisRef.current;
    if (!lenis) return;
    if (paused) {
      lenis.stop();
    } else {
      lenis.start();
      lenis.dimensions.resize();
    }
  }, [paused]);

  return null;
}
