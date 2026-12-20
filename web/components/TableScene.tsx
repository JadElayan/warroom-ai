"use client";
import { useEffect, useRef } from "react";
import { tourProgress } from "../lib/tour";

export function TableScene({ compact = false }: { compact?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const sections = compact ? [] : Array.from(document.querySelectorAll("[data-chapter]"));
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const events = new AbortController();
    const options = { signal: events.signal };
    let frame = 0,
      visible = true;
    void import("../lib/table")
      .then(({ paint }) => {
        if (events.signal.aborted) return;
        let last = -100,
          time = 0,
          w = 0,
          h = 0,
          ratio = 1,
          progress = 0,
          x = 0,
          y = 0,
          angle = 0,
          tilt = 0;
        function request() {
          if (!frame && visible && !document.hidden) frame = requestAnimationFrame(draw);
        }
        const draw = (now: number) => {
          frame = 0;
          const small = compact ? w <= 750 : w < 800,
            still = motion.matches;
          if (!still) request();
          if (!still && now - last < (small ? 60 : 32)) return;
          time += Math.min(80, now - last) / 1000;
          last = now;
          angle += (x - angle) * 0.08;
          tilt += (y - tilt) * 0.08;
          const scale = compact
            ? Math.min(w / (small ? 530 : 1090), h / 391)
            : small
              ? Math.min(w / 520, h / 1250)
              : Math.min(w / 970, h / 500);
          ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
          ctx.clearRect(0, 0, w, h);
          if (compact) ctx.translate(w * (small ? 0.5 : 0.715), h * 0.55);
          else ctx.translate(w * (small ? 0.5 : 0.742), h * (small ? 0.815 : 0.56));
          ctx.scale(scale, scale);
          paint(
            ctx,
            still ? Math.round(progress) : progress,
            still ? 0 : time,
            still ? 0 : angle + Math.sin(time * 0.23) * 0.085,
            still ? 0 : tilt,
          );
          canvas.style.opacity = "1";
        };
        const scroll = () => {
          progress = tourProgress(
            sections.map((s) => {
              const box = s.getBoundingClientRect();
              return box.top + box.height / 2;
            }),
            canvas.getBoundingClientRect().top + h / 2,
          );
          request();
        };
        const resize = () => {
          w = canvas.clientWidth;
          h = canvas.clientHeight;
          ratio = Math.min(devicePixelRatio, 1.6);
          canvas.width = Math.round(w * ratio);
          canvas.height = Math.round(h * ratio);
          scroll();
        };
        const size = new ResizeObserver(resize);
        size.observe(canvas);
        for (const section of sections) size.observe(section);
        const view = new IntersectionObserver(([item]) => {
          visible = Boolean(item?.isIntersecting);
          request();
        });
        view.observe(canvas);
        events.signal.addEventListener("abort", () => {
          size.disconnect();
          view.disconnect();
        });
        window.addEventListener(
          "pointermove",
          (e) => {
            if (!motion.matches && w >= 800 && e.pointerType === "mouse") {
              x = (e.clientX / w - 0.5) * 0.54;
              y = compact ? 0.025 : (e.clientY / h - 0.5) * 0.22;
            }
          },
          options,
        );
        if (!compact) window.addEventListener("scroll", scroll, options);
        document.addEventListener("visibilitychange", request, options);
        motion.addEventListener("change", request, options);
        resize();
      })
      .catch(() => {
        canvas.style.opacity = "0";
      });
    return () => {
      events.abort();
      cancelAnimationFrame(frame);
    };
  }, [compact]);
  return (
    <div className={compact ? "project-scene" : "stagecraft"} aria-hidden="true">
      <img src="/mark.svg" alt="" />
      <canvas ref={ref} />
    </div>
  );
}
