"use client";

import type { ReactNode } from "react";
import { ChartTooltip, useChartTip } from "@/components/charts/chart-kit";
import { formatK } from "@/components/home/home-format";
import { useElementWidth } from "@/components/home/use-element-width";

export interface Column {
  key: string;
  label: string;
  /** One per color, bottom to top. Negative ones go below the line. */
  values: number[];
  /** Drawn softer, so the others stand out. */
  soft?: boolean;
  tip: ReactNode;
  /** The same facts as `tip`, for screen readers. */
  description: string;
}

const PAD = { left: 38, right: 4, top: 10, bottom: 22 };
const GAP = 2;

/** 1, 2 or 5 times a power of ten, giving about `count` lines. */
function tickStep(span: number, count: number): number {
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const lead = raw / power;
  return (lead > 5 ? 10 : lead > 2 ? 5 : lead > 1 ? 2 : 1) * power;
}

export function StackedColumns({ data, colors, height }: { data: Column[]; colors: string[]; height: number }) {
  const [wrapRef, width] = useElementWidth<HTMLDivElement>();
  const { containerRef, tip, show, hide } = useChartTip<HTMLDivElement>();
  const up = data.map((d) => d.values.reduce((s, v) => s + Math.max(0, v), 0));
  const down = data.map((d) => d.values.reduce((s, v) => s + Math.min(0, v), 0));
  const step = tickStep(Math.max(1, Math.max(0, ...up) - Math.min(0, ...down)), 3);
  const max = Math.max(step, Math.ceil(Math.max(0, ...up) / step) * step);
  const min = Math.floor(Math.min(0, ...down) / step) * step;
  const plot = height - PAD.top - PAD.bottom;
  const y = (v: number) => PAD.top + ((max - v) / (max - min)) * plot;
  const ticks = Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => min + i * step);
  const slot = data.length > 0 ? (width - PAD.left - PAD.right) / data.length : 0;
  const bar = Math.min(34, slot * 0.62);
  // Month names need about 34px each.
  const every = Math.max(1, Math.ceil(34 / Math.max(1, slot)));

  return (
    <div
      ref={(el) => {
        wrapRef.current = el;
        containerRef.current = el;
      }}
      className="relative w-full"
      dir="ltr"
      style={{ minHeight: height }}
      onMouseLeave={hide}
    >
      {width > 0 ? (
        <svg width={width} height={height} className="block">
          {ticks.map((v) => (
            <g key={v}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} className={v === 0 ? "stroke-foreground/30" : "stroke-border"} />
              <text x={PAD.left - 7} y={y(v)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[10.5px] tabular-nums">
                {v < 0 ? "−" : ""}
                {formatK(Math.abs(v))}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const x = PAD.left + slot * i + (slot - bar) / 2;
            let above = 0;
            let below = 0;
            return (
              <g key={d.key} className="group/column">
                {d.values.map((v, k) => {
                  if (v === 0) return null;
                  const from = v > 0 ? above : below;
                  if (v > 0) above += v;
                  else below += v;
                  const top = y(Math.max(from, from + v));
                  const tall = y(Math.min(from, from + v)) - top;
                  return (
                    <rect
                      key={k}
                      x={x}
                      y={top}
                      width={bar}
                      height={Math.max(1, tall - (from !== 0 || tall > GAP * 2 ? GAP : 0))}
                      rx={Math.min(3, tall / 2)}
                      fill={colors[k]}
                      opacity={d.soft ? 0.5 : 1}
                      className="transition-[filter] group-hover/column:brightness-110"
                    />
                  );
                })}
                {(data.length - 1 - i) % every === 0 ? (
                  <text x={x + bar / 2} y={height - 6} textAnchor="middle" className="fill-muted-foreground text-[10.5px]">
                    {d.label}
                  </text>
                ) : null}
                <rect
                  x={PAD.left + slot * i}
                  y={PAD.top}
                  width={slot}
                  height={plot}
                  fill="transparent"
                  tabIndex={0}
                  role="img"
                  aria-label={d.description}
                  className="rounded outline-none focus-visible:stroke-ring focus-visible:stroke-2"
                  onMouseEnter={(e) => show(e.currentTarget, d.tip)}
                  onFocus={(e) => show(e.currentTarget, d.tip)}
                  onBlur={hide}
                />
              </g>
            );
          })}
        </svg>
      ) : null}
      <ChartTooltip tip={tip && { ...tip, y: PAD.top, below: true }} width={width} />
    </div>
  );
}
