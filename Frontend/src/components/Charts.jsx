import "./Charts.css";

/**
 * DonutChart: Clean SVG ring chart for percentages / proportions.
 * segments: [{ label, value, color }]
 */
export function DonutChart({ title, centerValue, centerLabel, segments = [] }) {
  const total = segments.reduce((sum, s) => sum + (Number(s.value) || 0), 0);
  const r = 44;
  const c = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="chart-card">
      {title && <h3 className="chart-title">{title}</h3>}
      <div className="donut-wrap">
        <svg viewBox="0 0 120 120" className="donut-svg" role="img" aria-label={title || "Donut chart"}>
          <circle cx="60" cy="60" r={r} fill="none" stroke="var(--bg-subtle)" strokeWidth="14" />
          {total > 0 &&
            segments.map((seg, i) => {
              const frac = (Number(seg.value) || 0) / total;
              const dash = frac * c;
              const el = (
                <circle
                  key={i}
                  cx="60"
                  cy="60"
                  r={r}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth="14"
                  strokeDasharray={`${dash} ${c - dash}`}
                  strokeDashoffset={-offset}
                  transform="rotate(-90 60 60)"
                />
              );
              offset += dash;
              return el;
            })}
          <text x="60" y="57" textAnchor="middle" className="donut-center-val">
            {centerValue}
          </text>
          {centerLabel && (
            <text x="60" y="73" textAnchor="middle" className="donut-center-lbl">
              {centerLabel}
            </text>
          )}
        </svg>

        <div className="chart-legend">
          {segments.map((seg, i) => (
            <div key={i} className="chart-legend-row">
              <span className="legend-dot" style={{ background: seg.color }} />
              <span className="legend-lbl">{seg.label}</span>
              <strong className="legend-val">{seg.value}</strong>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * BarChart: Horizontal bar chart with optional threshold marker (e.g. 75%).
 * items: [{ label, value, displayValue, color }]
 */
export function BarChart({ title, items = [], max = 100, threshold }) {
  return (
    <div className="chart-card">
      {title && <h3 className="chart-title">{title}</h3>}
      <div className="bar-list">
        {items.map((item, i) => {
          const pct = Math.min(100, Math.max(0, ((Number(item.value) || 0) / max) * 100));
          return (
            <div key={i} className="bar-row">
              <div className="bar-meta">
                <span className="bar-lbl" style={{ display: "inline-flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <span>{item.label}</span>
                  {item.badge}
                </span>
                <strong className="bar-val">{item.displayValue ?? `${item.value}%`}</strong>
              </div>
              <div className="bar-track">
                <div
                  className="bar-fill"
                  style={{ width: `${pct}%`, background: item.color || "var(--accent)" }}
                />
                {threshold !== undefined && (
                  <span
                    className="bar-threshold"
                    style={{ left: `${(threshold / max) * 100}%` }}
                    title={`${threshold}% threshold`}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * LineChart: Clean SVG polyline + area chart for trends.
 * points: [{ label, value }]
 */
export function LineChart({
  title,
  points = [],
  max = 100,
  threshold = 75,
  color = "var(--accent)",
}) {
  if (points.length === 0) return null;

  const w = 480;
  const h = 150;
  const padX = 20;
  const padY = 18;
  const innerW = w - padX * 2;
  const innerH = h - padY * 2;

  const coords = points.map((p, i) => {
    const x = points.length === 1 ? w / 2 : padX + (i / (points.length - 1)) * innerW;
    const y = padY + innerH - (Math.min(max, Math.max(0, Number(p.value) || 0)) / max) * innerH;
    return { x, y, ...p };
  });

  const linePts = coords.map((c) => `${c.x},${c.y}`).join(" ");
  const areaPts = `${coords[0].x},${padY + innerH} ${linePts} ${coords[coords.length - 1].x},${padY + innerH}`;
  const hasThreshold = threshold !== null && threshold !== undefined;
  const thresholdY = hasThreshold
    ? padY + innerH - (Math.min(max, Math.max(0, Number(threshold) || 0)) / max) * innerH
    : null;

  return (
    <div className="chart-card">
      {title && <h3 className="chart-title">{title}</h3>}
      <svg viewBox={`0 0 ${w} ${h}`} className="line-svg" role="img" aria-label={title || "Line chart"}>
        {hasThreshold && (
          <line
            x1={padX}
            y1={thresholdY}
            x2={w - padX}
            y2={thresholdY}
            stroke="var(--red-text)"
            strokeDasharray="4 4"
            strokeWidth="1"
            opacity="0.55"
          />
        )}
        <polygon points={areaPts} fill="var(--accent-soft)" opacity="0.7" />
        <polyline fill="none" stroke={color} strokeWidth="2.4" points={linePts} />
        {coords.map((c, i) => (
          <circle key={i} cx={c.x} cy={c.y} r="3.5" fill={color}>
            <title>{`${c.label}: ${c.value}%`}</title>
          </circle>
        ))}
      </svg>
      <div className="line-axis">
        <span>{points[0]?.label}</span>
        <span>{hasThreshold ? `${threshold}% threshold` : ""}</span>
        <span>{points[points.length - 1]?.label}</span>
      </div>
    </div>
  );
}
