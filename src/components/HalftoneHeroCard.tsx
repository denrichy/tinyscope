"use client";

import { useEffect, useRef } from "react";

export type BannerMood = "liquidity" | "settlements" | "onchain";

interface HalftoneHeroCardProps {
  mood: BannerMood;
  eyebrow: string;
  title: string;
  description: string;
  autoRefresh: boolean;
  refreshing: boolean;
  refreshError: string | null;
  updatedLabel: string;
  onToggleAuto: () => void;
  onRefresh: () => void;
}

const VERT_SRC = `
attribute vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

// Flowing silk-ribbon wave field -> 4x4 Bayer dither -> crisp rounded-square halftone grid
const FRAG_SRC = `
precision highp float;

uniform vec2 u_res;
uniform float u_time;
uniform float u_dpr;
uniform vec2 u_mouse;
uniform vec3 u_colA;
uniform vec3 u_colB;
uniform vec3 u_colC;

float bayer4(vec2 p) {
  vec2 c = mod(floor(p), 4.0);
  int x = int(c.x);
  int y = int(c.y);
  int idx = y * 4 + x;
  if (idx == 0) return 0.0 / 16.0;
  if (idx == 1) return 8.0 / 16.0;
  if (idx == 2) return 2.0 / 16.0;
  if (idx == 3) return 10.0 / 16.0;
  if (idx == 4) return 12.0 / 16.0;
  if (idx == 5) return 4.0 / 16.0;
  if (idx == 6) return 14.0 / 16.0;
  if (idx == 7) return 6.0 / 16.0;
  if (idx == 8) return 3.0 / 16.0;
  if (idx == 9) return 11.0 / 16.0;
  if (idx == 10) return 1.0 / 16.0;
  if (idx == 11) return 9.0 / 16.0;
  if (idx == 12) return 15.0 / 16.0;
  if (idx == 13) return 7.0 / 16.0;
  if (idx == 14) return 13.0 / 16.0;
  return 5.0 / 16.0;
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += amp * vnoise(p);
    p = rot * p * 2.02 + vec2(17.1, 31.7);
    amp *= 0.5;
  }
  return v;
}

void main() {
  // Square halftone cell pitch (~7.5 CSS px)
  float cellSize = max(6.0, 7.5 * u_dpr);
  vec2 cellId = floor(gl_FragCoord.xy / cellSize);
  vec2 cellLocal = fract(gl_FragCoord.xy / cellSize) - 0.5;
  vec2 cellCenter = (cellId + 0.5) * cellSize;

  vec2 uv = cellCenter / u_res;
  vec2 p = (cellCenter - 0.5 * u_res) / min(u_res.x, u_res.y);

  // Subtle pointer drift
  p += (u_mouse - 0.5) * 0.14;

  float t = u_time * 0.24;

  // Domain-warped sweeping diagonal silk ribbons
  vec2 q = vec2(
    fbm(p * 1.1 + vec2(t * 0.42, -t * 0.24)),
    fbm(p * 1.1 + vec2(-t * 0.32 + 4.2, t * 0.30 + 1.8))
  );

  vec2 r = p + 0.68 * (q - 0.5);

  float diag = r.x * 1.45 + r.y * 1.75;
  float wave1 = sin(diag * 2.5 - t * 1.2 + q.x * 3.0);
  float wave2 = sin((r.x * 1.15 - r.y * 1.9) * 2.05 + t * 0.85 + q.y * 2.6);
  float ridge1 = pow(clamp(0.5 + 0.5 * wave1, 0.0, 1.0), 2.1);
  float ridge2 = pow(clamp(0.5 + 0.5 * wave2, 0.0, 1.0), 2.55);

  // Dramatic pure-black diagonal canyon carving clean negative space
  float canyon = smoothstep(-0.35, 0.45, abs(r.x * 0.7 + r.y * 0.92 - 0.08 * sin(t + r.x * 2.0)));
  float lum = clamp((ridge1 * 0.78 + ridge2 * 0.48) * (0.2 + 0.88 * canyon), 0.0, 1.0);

  // Ordered 4x4 Bayer dithering mixed subtly into cell luminance
  float dither = (bayer4(cellId) - 0.5) * 0.11;
  float lumDithered = clamp(lum + dither, 0.0, 1.0);

  // Color ramp: deep cobalt -> warm champagne -> whisper accent -> luminous white crests
  float colorBand = clamp(0.5 + 0.5 * sin(diag * 1.35 + q.y * 3.4 - t * 0.55), 0.0, 1.0);
  vec3 midTint = mix(u_colA, u_colB, smoothstep(0.16, 0.78, colorBand));
  vec3 accentTint = mix(midTint, u_colC, smoothstep(0.76, 0.98, ridge2) * 0.52);
  vec3 dotColor = mix(accentTint * 0.84, vec3(1.0, 0.985, 0.96), smoothstep(0.60, 0.93, lum));

  float halfExtent = mix(0.0, 0.445, smoothstep(0.09, 0.96, lumDithered));
  vec2 d = abs(cellLocal) - vec2(halfExtent);
  float sqDist = max(d.x, d.y);

  float aa = 1.15 / cellSize;
  float mask = 1.0 - smoothstep(-aa, aa, sqDist);

  vec3 bg = vec3(0.015, 0.016, 0.02);
  vec3 finalCol = mix(bg, dotColor, mask * smoothstep(0.06, 0.16, lumDithered));

  // Gentle top & bottom depth vignette for effortless UI legibility
  float bottomFade = mix(0.72, 1.0, smoothstep(0.0, 0.36, uv.y));
  float topFade = mix(0.86, 1.0, smoothstep(1.0, 0.78, uv.y));
  finalCol *= bottomFade * topFade;

  gl_FragColor = vec4(finalCol, 1.0);
}
`;

const PALETTES: Record<
  BannerMood,
  {
    colA: [number, number, number];
    colB: [number, number, number];
    colC: [number, number, number];
  }
> = {
  // Cobalt sky + warm champagne + whisper of Tiny emerald
  liquidity: {
    colA: [0.22, 0.6, 0.96],
    colB: [0.98, 0.84, 0.68],
    colC: [0.16, 0.84, 0.52],
  },
  // Tiny emerald + warm ivory + ice blue
  settlements: {
    colA: [0.14, 0.82, 0.5],
    colB: [0.97, 0.86, 0.72],
    colC: [0.28, 0.65, 0.96],
  },
  // Deep cerulean + emerald proof + warm ivory
  onchain: {
    colA: [0.2, 0.56, 0.95],
    colB: [0.22, 0.85, 0.56],
    colC: [0.97, 0.88, 0.74],
  },
};

const BAYER_4X4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

function draw2DFallback(
  canvas: HTMLCanvasElement,
  t: number,
  palette: (typeof PALETTES)[BannerMood],
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const step = Math.max(7, Math.round(8 * dpr));

  ctx.fillStyle = "#040406";
  ctx.fillRect(0, 0, w, h);

  const cols = Math.ceil(w / step);
  const rows = Math.ceil(h / step);
  const minDim = Math.min(w, h) || 1;

  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const cx = (gx + 0.5) * step;
      const cy = (gy + 0.5) * step;
      const px = (cx - w * 0.5) / minDim;
      const py = (cy - h * 0.5) / minDim;

      const diag = px * 1.45 + py * 1.75;
      const w1 = 0.5 + 0.5 * Math.sin(diag * 2.4 - t * 0.55 + Math.cos(py * 2.2) * 0.8);
      const w2 = 0.5 + 0.5 * Math.sin((px * 1.1 - py * 1.85) * 2.0 + t * 0.42);
      const canyon = Math.min(1, Math.max(0.2, Math.abs(px * 0.7 + py * 0.92) * 1.65));
      const bayer = (BAYER_4X4[(gy % 4) * 4 + (gx % 4)] / 16 - 0.5) * 0.11;
      const lum = Math.min(
        1,
        Math.max(0, (Math.pow(w1, 2.1) * 0.76 + Math.pow(w2, 2.5) * 0.46) * canyon + bayer),
      );

      if (lum < 0.11) continue;

      const band = 0.5 + 0.5 * Math.sin(diag * 1.35 - t * 0.25);
      const rMix = palette.colA[0] * (1 - band) + palette.colB[0] * band;
      const gMix = palette.colA[1] * (1 - band) + palette.colB[1] * band;
      const bMix = palette.colA[2] * (1 - band) + palette.colB[2] * band;

      const whiteMix = Math.min(1, Math.max(0, (lum - 0.58) / 0.35));
      const r = Math.round((rMix * (1 - whiteMix) + whiteMix) * 255);
      const g = Math.round((gMix * (1 - whiteMix) + 0.985 * whiteMix) * 255);
      const b = Math.round((bMix * (1 - whiteMix) + 0.96 * whiteMix) * 255);

      const size = Math.max(1, (step - 1.5) * Math.min(1, (lum - 0.08) / 0.88));
      const offset = (step - size) * 0.5;
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(gx * step + offset, gy * step + offset, size, size);
    }
  }
}

export function HalftoneHeroCard({
  mood,
  eyebrow,
  title,
  description,
  autoRefresh,
  refreshing,
  refreshError,
  updatedLabel,
  onToggleAuto,
  onRefresh,
}: HalftoneHeroCardProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const moodRef = useRef<BannerMood>(mood);
  const mouseRef = useRef<{ x: number; y: number; tx: number; ty: number }>({
    x: 0.5,
    y: 0.5,
    tx: 0.5,
    ty: 0.5,
  });

  useEffect(() => {
    moodRef.current = mood;
  }, [mood]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      return dpr;
    };

    let dpr = resize();

    const gl = canvas.getContext("webgl", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
    });

    let rafId = 0;
    let isVisible = true;
    const startTime = performance.now();

    const ro = new ResizeObserver(() => {
      dpr = resize();
    });
    ro.observe(wrap);

    const io = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.02 },
    );
    io.observe(wrap);

    if (!gl) {
      const render2D = (now: number) => {
        if (isVisible && document.visibilityState === "visible") {
          const t = prefersReduced ? 1.8 : (now - startTime) / 1000;
          draw2DFallback(canvas, t, PALETTES[moodRef.current]);
        }
        if (!prefersReduced) {
          rafId = window.requestAnimationFrame(render2D);
        }
      };
      rafId = window.requestAnimationFrame(render2D);
      return () => {
        window.cancelAnimationFrame(rafId);
        ro.disconnect();
        io.disconnect();
      };
    }

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = vs && fs ? gl.createProgram() : null;
    if (!prog || !vs || !fs) {
      draw2DFallback(canvas, 1.8, PALETTES[moodRef.current]);
      return () => {
        ro.disconnect();
        io.disconnect();
      };
    }

    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      draw2DFallback(canvas, 1.8, PALETTES[moodRef.current]);
      return () => {
        ro.disconnect();
        io.disconnect();
      };
    }

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );

    const aPos = gl.getAttribLocation(prog, "a_pos");
    const uRes = gl.getUniformLocation(prog, "u_res");
    const uTime = gl.getUniformLocation(prog, "u_time");
    const uDpr = gl.getUniformLocation(prog, "u_dpr");
    const uMouse = gl.getUniformLocation(prog, "u_mouse");
    const uColA = gl.getUniformLocation(prog, "u_colA");
    const uColB = gl.getUniformLocation(prog, "u_colB");
    const uColC = gl.getUniformLocation(prog, "u_colC");

    const curA = [...PALETTES[moodRef.current].colA];
    const curB = [...PALETTES[moodRef.current].colB];
    const curC = [...PALETTES[moodRef.current].colC];

    const renderGL = (now: number) => {
      if (isVisible && document.visibilityState === "visible") {
        const target = PALETTES[moodRef.current];
        for (let i = 0; i < 3; i++) {
          curA[i] += (target.colA[i] - curA[i]) * 0.06;
          curB[i] += (target.colB[i] - curB[i]) * 0.06;
          curC[i] += (target.colC[i] - curC[i]) * 0.06;
        }
        mouseRef.current.x += (mouseRef.current.tx - mouseRef.current.x) * 0.05;
        mouseRef.current.y += (mouseRef.current.ty - mouseRef.current.y) * 0.05;

        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.useProgram(prog);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

        gl.uniform2f(uRes, canvas.width, canvas.height);
        gl.uniform1f(uTime, prefersReduced ? 4.2 : (now - startTime) / 1000);
        gl.uniform1f(uDpr, dpr);
        gl.uniform2f(uMouse, mouseRef.current.x, mouseRef.current.y);
        gl.uniform3f(uColA, curA[0], curA[1], curA[2]);
        gl.uniform3f(uColB, curB[0], curB[1], curB[2]);
        gl.uniform3f(uColC, curC[0], curC[1], curC[2]);

        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }

      if (!prefersReduced) {
        rafId = window.requestAnimationFrame(renderGL);
      }
    };

    rafId = window.requestAnimationFrame(renderGL);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      io.disconnect();
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, []);

  return (
    <div className="ts-media-wrap">
      {/* Soft ambient blurred reflection underneath the hero card */}
      <div className="ts-media-underblur" aria-hidden="true" />

      <section
        ref={wrapRef}
        className="ts-media-card"
        aria-label={title}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            mouseRef.current.tx = (e.clientX - rect.left) / rect.width;
            mouseRef.current.ty = 1 - (e.clientY - rect.top) / rect.height;
          }
        }}
        onPointerLeave={() => {
          mouseRef.current.tx = 0.5;
          mouseRef.current.ty = 0.5;
        }}
      >
        <canvas ref={canvasRef} className="ts-media-canvas" />

        {/* Subtle top gradient + progressive frosted bottom blur + dark silk scrim */}
        <div className="ts-media-top-scrim" aria-hidden="true" />
        <div className="ts-media-blur-layer" aria-hidden="true" />
        <div className="ts-media-scrim" aria-hidden="true" />

        {/* Top Bar Inside Hero Card: Eyebrow + Glass Refresh Controls */}
        <div className="ts-media-top">
          <span className="ts-media-eyebrow mono">{eyebrow}</span>

          <div className="ts-media-actions">
            <button
              id="toggle-auto-refresh"
              type="button"
              className={`ts-media-glass-btn mono ${autoRefresh ? "ts-media-glass-btn-on" : ""}`}
              onClick={onToggleAuto}
              title="Toggle 15-second auto refresh"
            >
              <span className={`ts-dot ${autoRefresh ? "ts-dot-ok" : ""}`} />
              {refreshError
                ? `Err: ${refreshError}`
                : autoRefresh
                  ? `Auto · ${updatedLabel}`
                  : "Auto: OFF"}
            </button>

            <button
              id="manual-refresh-btn"
              type="button"
              className="ts-media-refresh-btn"
              disabled={refreshing}
              onClick={onRefresh}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
                className={refreshing ? "ts-spinning" : ""}
              >
                <path
                  d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1M13.5 2.5V5.5H10.5"
                  stroke="currentColor"
                  strokeWidth="1.65"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              {refreshing ? "Refreshing…" : "Refresh"}
            </button>
          </div>
        </div>

        {/* Bottom Editorial Title + Description Over Progressive Frosted Blur */}
        <div className="ts-media-caption">
          <h1 className="ts-media-title">{title}</h1>
          <p className="ts-media-desc">{description}</p>
        </div>
      </section>
    </div>
  );
}
