import { memo, useMemo, useState, type KeyboardEvent } from "react";
import { Bar, BarChart, LabelList, ResponsiveContainer, XAxis, YAxis } from "recharts";
import type { FileCounts } from "../../api/quality";
import { prefersReducedMotion } from "../apps/switchMotion";
import { ANIMATION_MS } from "./chartStyle";
import { shortPath } from "./reportModel";
import styles from "./Quality.module.css";

/** Most files drawn; the rest are counted in words. */
export const MAX_CHART_FILES = 20;
const ROW = 44;
const LABEL_WIDTH = 170;

interface TickProps {
  x: number;
  y: number;
  file: string;
  total: number;
  onSelect: (file: string) => void;
  onFocus: (file: string | null) => void;
}

/** A file's row: the focusable, full-width, 44px target behind its name. */
function FileRow({ x, y, file, total, onSelect, onFocus }: TickProps) {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onSelect(file);
  };
  return (
    <g
      className={styles.fileRow}
      role="button"
      tabIndex={0}
      aria-label={`${file}: ${total} ${total === 1 ? "finding" : "findings"}`}
      cursor="pointer"
      onClick={() => onSelect(file)}
      onKeyDown={onKeyDown}
      onFocus={() => onFocus(file)}
      onBlur={() => onFocus(null)}
    >
      <title>{file}</title>
      <rect x={0} y={y - ROW / 2} width="100%" height={ROW} fill="transparent" />
      <text x={x - 4} y={y} textAnchor="end" dominantBaseline="central" fill="var(--text)" fontSize={12}>
        {shortPath(file)}
      </text>
    </g>
  );
}

interface Props {
  /** Most findings first, as the core sends them. */
  files: FileCounts[];
  onSelect: (file: string) => void;
}

/** Findings per file as one bar each, with its count on it (R6). */
export const FileChart = memo(function FileChart({ files, onSelect }: Props) {
  const [focused, setFocused] = useState<string | null>(null);
  const data = useMemo(
    () => files.slice(0, MAX_CHART_FILES).map((f) => ({ file: f.file, total: f.high + f.medium + f.low })),
    [files],
  );
  const height = data.length * ROW;
  const more = files.length - data.length;
  return (
    <div className={styles.stack} role="group" aria-label="Findings per file">
      <ResponsiveContainer width="100%" height={height} initialDimension={{ width: 320, height }}>
        <BarChart layout="vertical" data={data} margin={{ top: 0, right: 40, bottom: 0, left: 0 }} accessibilityLayer={false}>
          <XAxis type="number" hide domain={[0, "dataMax"]} />
          <YAxis
            type="category"
            dataKey="file"
            width={LABEL_WIDTH}
            interval={0}
            axisLine={false}
            tickLine={false}
            tick={(tick: { x: number | string; y: number | string; index: number }) => {
              const row = data[tick.index];
              return (
                <FileRow
                  key={row.file}
                  x={Number(tick.x)}
                  y={Number(tick.y)}
                  file={row.file}
                  total={row.total}
                  onSelect={onSelect}
                  onFocus={setFocused}
                />
              );
            }}
          />
          <Bar
            dataKey="total"
            fill="var(--accent)"
            barSize={20}
            cursor="pointer"
            onClick={(_: unknown, index: number) => onSelect(data[index].file)}
            isAnimationActive={!prefersReducedMotion()}
            animationDuration={ANIMATION_MS}
          >
            <LabelList dataKey="total" position="right" fill="var(--text)" />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      {/* A title only shows on hover; a keyboard user reads the full path here. */}
      {focused && <p className={styles.path}>{focused}</p>}
      {more > 0 && <p className={styles.hint}>and {more} more {more === 1 ? "file" : "files"}</p>}
    </div>
  );
});
