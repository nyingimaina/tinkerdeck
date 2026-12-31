import { memo, useMemo } from "react";
import { Bar, BarChart, ResponsiveContainer, XAxis, YAxis } from "recharts";
import ZestButton from "jattac.libs.web.zest-button";
import type { Severity, SeverityCounts } from "../../api/quality";
import { prefersReducedMotion } from "../apps/switchMotion";
import { ANIMATION_MS, PLAIN_CLICK, SEVERITIES } from "./chartStyle";
import styles from "./Quality.module.css";

interface Props {
  counts: SeverityCounts;
  onSelect: (severity: Severity) => void;
}

const HEIGHT = 44;

/**
 * One stacked High/Medium/Low bar (R6). The buttons under it carry the counts as text and are the
 * keyboard way to what a segment click opens, so the drawing itself is hidden from screen readers.
 */
export const SeverityBar = memo(function SeverityBar({ counts, onSelect }: Props) {
  const data = useMemo(() => [{ name: "Findings", ...counts }], [counts]);
  const animate = !prefersReducedMotion();
  return (
    <div className={styles.stack}>
      <div aria-hidden="true" data-testid="severity-chart">
        <ResponsiveContainer width="100%" height={HEIGHT} initialDimension={{ width: 320, height: HEIGHT }}>
          <BarChart layout="vertical" data={data} margin={{ top: 0, right: 0, bottom: 0, left: 0 }} accessibilityLayer={false}>
            <XAxis type="number" hide domain={[0, "dataMax"]} />
            <YAxis type="category" dataKey="name" hide />
            {/* A zero severity has no segment at all. */}
            {SEVERITIES.filter((s) => counts[s.value] > 0).map((s) => (
              <Bar
                key={s.value}
                dataKey={s.value}
                stackId="severity"
                fill={s.color}
                cursor="pointer"
                onClick={() => onSelect(s.value)}
                isAnimationActive={animate}
                animationDuration={ANIMATION_MS}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className={styles.actions}>
        {SEVERITIES.map((s) => (
          <ZestButton
            key={s.value}
            type="button"
            disabled={counts[s.value] === 0}
            zest={{ buttonStyle: "outline", ...PLAIN_CLICK }}
            onClick={() => onSelect(s.value)}
          >
            <span className={styles.dot} style={{ background: s.color }} aria-hidden="true" />
            {s.label} {counts[s.value]}
          </ZestButton>
        ))}
      </div>
    </div>
  );
});
