import { money } from '@hcf/core';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  axisTicks,
  chartBars,
  compactMoney,
  groupingOf,
  shownLabels,
  type ChartDay,
} from './chartRules';

/**
 * "Sales by day" on the Reports pages (owner, 2026-12-13): one bar per day, per week or per month,
 * depending on how long the period is. The exact amount is in a tooltip: pointing at a bar, Tab or
 * ← / → on the keyboard, or a tap.
 */
export function SalesChart({ days }: { days: ChartDay[] }) {
  const bars = useMemo(() => chartBars(days), [days]);
  const ticks = useMemo(() => axisTicks(bars.map((b) => b.value)), [bars]);
  const chart = useRef<HTMLDivElement>(null);
  const plot = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const title = `Sales by ${groupingOf(days.length)}`;

  useEffect(() => {
    if (!plot.current) return;
    const watch = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    watch.observe(plot.current);
    return () => watch.disconnect();
  }, []);

  // A tap somewhere else puts the tooltip away.
  useEffect(() => {
    if (!activeKey) return;
    const outside = (e: PointerEvent) => {
      if (!chart.current?.contains(e.target as Node)) setActiveKey(null);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [activeKey]);

  const labelled = shownLabels(
    bars.map((b) => b.label),
    width,
  );
  const top = ticks[ticks.length - 1]!;
  const bottom = ticks[0]!;
  /** How high an amount is in the chart, in % from the bottom. */
  const height = (v: number) => (top === bottom ? 0 : ((v - bottom) / (top - bottom)) * 100);
  const index = bars.findIndex((b) => b.key === activeKey);
  const active = bars[index];
  const middle = ((index + 0.5) / bars.length) * 100;

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Escape') return setActiveKey(null);
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const all = [...(plot.current?.querySelectorAll('button') ?? [])];
    all[all.indexOf(e.currentTarget) + (e.key === 'ArrowRight' ? 1 : -1)]?.focus();
  };

  return (
    <div className="chart" ref={chart} role="group" aria-label={title} data-testid="sales-chart">
      <div className="chart__axis" aria-hidden="true">
        {ticks.map((t) => (
          <span key={t} style={{ bottom: `${height(t)}%` }} data-testid="chart-tick">
            {compactMoney(t)}
          </span>
        ))}
      </div>
      <div className="chart__plot" ref={plot}>
        {ticks.map((t) => (
          <span
            key={t}
            className={`chart__line${t === 0 ? ' chart__line--zero' : ''}`}
            style={{ bottom: `${height(t)}%` }}
          />
        ))}
        <div className="chart__slots">
          {bars.map((b, k) => {
            const value = money(b.value).toNumber();
            return (
              <div key={b.key} className="chart__slot" data-testid={`slot-${b.key}`}>
                {value !== 0 && (
                  <button
                    type="button"
                    className="chart__hit"
                    aria-label={b.tooltip}
                    data-testid={`bar-${b.key}`}
                    onPointerEnter={(e) => e.pointerType === 'mouse' && setActiveKey(b.key)}
                    onPointerLeave={(e) => e.pointerType === 'mouse' && setActiveKey(null)}
                    onFocus={() => setActiveKey(b.key)}
                    onBlur={() => setActiveKey(null)}
                    onClick={() => setActiveKey(b.key)}
                    onKeyDown={onKeyDown}
                  >
                    <span
                      className={`chart__bar${value < 0 ? ' chart__bar--below' : ''}`}
                      style={{
                        bottom: `${height(Math.min(0, value))}%`,
                        height: `${height(Math.abs(value) + bottom)}%`,
                      }}
                    />
                  </button>
                )}
                <span className="chart__tick" />
                {labelled.has(k) && (
                  <span className="chart__label" data-testid="chart-label">
                    {b.label}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {bars.every((b) => money(b.value).isZero()) && (
          <p className="chart__empty muted">No sales in this period.</p>
        )}
        {active && (
          <div
            className="chart__tooltip"
            role="tooltip"
            data-testid="chart-tooltip"
            // Shifted by the same share as its place, so it never leaves the chart at either side.
            style={{
              left: `${middle}%`,
              transform: `translateX(-${middle}%)`,
              bottom: `calc(${height(Math.max(0, money(active.value).toNumber()))}% + 6px)`,
            }}
          >
            {active.tooltip}
          </div>
        )}
      </div>
    </div>
  );
}
