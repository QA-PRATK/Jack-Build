const short = (paise: number) => {
  const r = paise / 100;
  if (r >= 1e7) return `${+(r / 1e7).toFixed(1)}Cr`;
  if (r >= 1e5) return `${+(r / 1e5).toFixed(1)}L`;
  if (r >= 1e3) return `${+(r / 1e3).toFixed(1)}k`;
  return String(Math.round(r));
};
const niceMax = (v: number) => {
  if (v <= 0) return 100;
  const pow = 10 ** Math.floor(Math.log10(v));
  const n = v / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
};

/** A plain SVG bar chart: money in paise, one bar per label. */
export function BarChart({ title, data, color, format }: { title: string; data: { label: string; value: number }[]; color: string; format: (paise: number) => string }) {
  const W = 640, H = 230, left = 46, bottom = 26, top = 10, right = 8;
  const max = niceMax(Math.max(0, ...data.map((d) => d.value)));
  const bw = (W - left - right) / data.length;
  const y = (v: number) => top + (H - top - bottom) * (1 - v / max);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const total = data.reduce((a, d) => a + d.value, 0);
  return (
    <figure className="card">
      <figcaption className="mb-2 flex items-baseline justify-between"><span className="font-medium">{title}</span><span className="text-sm text-slate-500">12 months: {format(total)}</span></figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}. ${data.map((d) => `${d.label} ${format(d.value)}`).join(', ')}`} className="w-full">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={left} x2={W - right} y1={y(t)} y2={y(t)} className="stroke-slate-200 dark:stroke-ink-600" strokeWidth={1} />
            <text x={left - 6} y={y(t) + 4} textAnchor="end" className="fill-slate-500" fontSize={11}>{short(t)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = left + i * bw + bw * 0.18, w = bw * 0.64, h = H - bottom - y(d.value);
          return (
            <g key={d.label}>
              <rect x={x} y={y(d.value)} width={w} height={Math.max(h, d.value > 0 ? 1 : 0)} rx={2} fill={color}><title>{`${d.label}: ${format(d.value)}`}</title></rect>
              <text x={left + i * bw + bw / 2} y={H - 8} textAnchor="middle" className="fill-slate-500" fontSize={10}>{d.label}</text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
