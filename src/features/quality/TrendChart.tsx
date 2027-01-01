import { memo, useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Severity } from "../../api/quality";
import { SEVERITIES } from "./chartStyle";
import { savedTime } from "./SavedReport";
import { missedText, type ChartRow } from "./trendModel";
import styles from "./Quality.module.css";

const HEIGHT = 220;
/** Room above the plot for rule-change marks, clear of the partly checked diamond below. */
const FLAG_BAND = 56;
const FLAG_Y = 22;

/** A flag: told apart from the severity and partly checked marks by shape, not colour. */
const Flag = ({ x, y }: { x: number; y: number }) => (
  <path d={`M${x - 5} ${y + 10}V${y - 10}L${x + 9} ${y - 5}L${x - 5} ${y}`} fill="none" stroke="var(--text)" strokeWidth={2} />
);

/** Each severity differs by dash and marker shape, so colour is never the only cue. */
const LOOK: Record<Severity, { dash?: string; shape: "circle" | "square" | "triangle"; words: string }> = {
  high: { shape: "circle", words: "solid line, circles" },
  medium: { dash: "8 4", shape: "square", words: "dashed line, squares" },
  low: { dash: "2 4", shape: "triangle", words: "dotted line, triangles" },
};

function Marker({ shape, x, y, color }: { shape: string; x: number; y: number; color: string }) {
  if (shape === "circle") return <circle cx={x} cy={y} r={4} fill={color} />;
  if (shape === "square") return <rect x={x - 4} y={y - 4} width={8} height={8} fill={color} />;
  return <path d={`M${x} ${y - 5}L${x + 5} ${y + 4}H${x - 5}Z`} fill={color} />;
}

interface DotProps {
  cx?: number | null;
  cy?: number | null;
  index?: number;
  payload?: ChartRow;
}

interface Props {
  title: string;
  rows: ChartRow[];
}

/** One area's findings by severity over the drawn checks (R3). */
export const TrendChart = memo(function TrendChart({ title, rows }: Props) {
  const [told, setTold] = useState<string | null>(null);

  const marked = rows.some((row) => row.flag !== null);

  // At a fixed height, so it also shows where the area has no values (all its rules removed).
  const flagDot = ({ cx, index, payload }: DotProps) => {
    if (cx == null || !payload?.changes) return <g key={`none-${index}`} />;
    const words = `Rules changed, ${savedTime(payload.time)}. ${payload.changes}`;
    const tell = () => setTold(words);
    return (
      <g
        key={`flag-${payload.id}`}
        className={styles.mark}
        role="button"
        tabIndex={0}
        aria-label={words}
        onFocus={tell}
        onMouseEnter={tell}
        onClick={tell}
      >
        <title>{words}</title>
        <circle cx={cx} cy={FLAG_Y} r={22} fill="transparent" />
        <Flag x={cx} y={FLAG_Y} />
      </g>
    );
  };

  const partlyDot = ({ cx, cy, index, payload }: DotProps) => {
    if (cx == null || cy == null || payload?.partly == null) return <g key={`none-${index}`} />;
    const words = `Partly checked, ${savedTime(payload.time)}. ${missedText(payload.missed)}`;
    const tell = () => setTold(words);
    return (
      <g
        key={`partly-${payload.id}`}
        className={styles.mark}
        role="button"
        tabIndex={0}
        aria-label={words}
        onFocus={tell}
        onMouseEnter={tell}
        onClick={tell}
      >
        <title>{words}</title>
        {/* A hollow diamond round the point, and an unseen circle big enough for a finger. */}
        <circle cx={cx} cy={cy} r={22} fill="transparent" />
        <path d={`M${cx} ${cy - 11}L${cx + 11} ${cy}L${cx} ${cy + 11}L${cx - 11} ${cy}Z`} fill="none" stroke="var(--text)" strokeWidth={2} />
      </g>
    );
  };

  return (
    <figure className={`${styles.stack} ${styles.chart}`} aria-label={`${title} trend`}>
      <figcaption className={styles.heading}>{title}</figcaption>
      <ResponsiveContainer width="100%" height={HEIGHT} initialDimension={{ width: 320, height: HEIGHT }}>
        <LineChart data={rows} margin={{ top: marked ? FLAG_BAND : 12, right: 16, bottom: 0, left: 0 }} accessibilityLayer={false}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          {/* Keyed by check, so two checks of one day stay two points. */}
          <XAxis
            dataKey="id"
            tickFormatter={(_id, index) => (rows[index] ? savedTime(rows[index].time) : "")}
            interval="preserveStartEnd"
            minTickGap={24}
            tick={{ fill: "var(--muted)", fontSize: 12 }}
          />
          <YAxis allowDecimals={false} width={32} tick={{ fill: "var(--muted)", fontSize: 12 }} />
          <Tooltip
            labelFormatter={(_label, shown) => {
              const row = shown?.[0]?.payload as ChartRow | undefined;
              return row ? savedTime(row.time) : "";
            }}
            contentStyle={{ background: "var(--panel-2)", border: "1px solid var(--border)", color: "var(--text)" }}
          />
          {SEVERITIES.map((s) => (
            <Line
              key={s.value}
              dataKey={s.value}
              name={s.label}
              stroke={s.color}
              strokeWidth={2}
              strokeDasharray={LOOK[s.value].dash}
              connectNulls={false}
              isAnimationActive={false}
              dot={({ cx, cy, index, payload }: DotProps) =>
                cx == null || cy == null || payload?.[s.value] == null ? (
                  <g key={`none-${index}`} />
                ) : (
                  <g key={payload.id} data-point={s.value}>
                    <Marker shape={LOOK[s.value].shape} x={cx} y={cy} color={s.color} />
                  </g>
                )
              }
            />
          ))}
          <Line
            dataKey="flag"
            stroke="none"
            tooltipType="none"
            activeDot={false}
            isAnimationActive={false}
            dot={flagDot}
          />
          <Line
            dataKey="partly"
            stroke="none"
            tooltipType="none"
            activeDot={false}
            isAnimationActive={false}
            dot={partlyDot}
          />
        </LineChart>
      </ResponsiveContainer>
      <ul className={styles.legend} aria-label={`${title} key`}>
        {SEVERITIES.map((s) => (
          <li key={s.value}>
            <svg width="12" height="12" aria-hidden="true">
              <Marker shape={LOOK[s.value].shape} x={6} y={6} color={s.color} />
            </svg>
            {s.label} ({LOOK[s.value].words})
          </li>
        ))}
        <li>◇ Partly checked</li>
        <li>
          <svg width="18" height="24" aria-hidden="true">
            <Flag x={7} y={12} />
          </svg>
          Rules changed
        </li>
      </ul>
      {told && <p role="status">{told}</p>}
    </figure>
  );
});
