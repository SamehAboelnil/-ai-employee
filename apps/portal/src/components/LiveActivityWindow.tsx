"use client";

import type { PresenceWindowRow } from "@/lib/api";

type Props = {
  rows: PresenceWindowRow[];
  emptyLabel?: string;
  onRowClick?: (type: string) => void;
  /** Highlight a type (Live → Audit deep link). */
  highlightType?: string | null;
};

/** Production-manager narrative feed — not a raw event dump. */
export function LiveActivityWindow({
  rows,
  emptyLabel = "Waiting for the first message.",
  onRowClick,
  highlightType,
}: Props) {
  return (
    <div className="live-window">
      <div className="live-window-head">Live window</div>
      <ul className="live-window-list activity-list">
        {rows.length === 0 ? (
          <li className="quiet">{emptyLabel}</li>
        ) : (
          rows.map((row, i) => (
            <li
              key={row.id ?? `${row.type}-${i}`}
              data-active={highlightType === row.type}
              onClick={
                onRowClick
                  ? () => {
                      onRowClick(row.type);
                    }
                  : undefined
              }
              style={onRowClick ? { cursor: "pointer" } : undefined}
              title={onRowClick ? "Open matching audit trail" : undefined}
            >
              {row.label}
            </li>
          ))
        )}
      </ul>
    </div>
  );
}
