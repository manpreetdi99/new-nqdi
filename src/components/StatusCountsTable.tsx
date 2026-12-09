/**
 * StatusCountsTable — η μικρή σύνοψη ανά location στα headers του All Sessions
 * ("All Calls": Complete / Sys Rel / Drop / Fail / Total, "Data Session": Pass / Fail / Sessions).
 *
 * Κάθε γραμμή status είναι βαμμένη ολόκληρη στο χρώμα της (αριθμοί + απαλή λωρίδα φόντου), ώστε
 * να διαβάζεται με μια ματιά. Με το ποντίκι πάνω σε ένα location φωτίζεται όλη η στήλη του.
 */
import { useState } from "react";

export interface StatusCountsRow {
  key: string;
  label: string;
  /** Tailwind bg-* για την τελεία της ετικέτας· χωρίς τελεία για τη γραμμή του συνόλου. */
  dotClassName?: string;
  /** Χρώμα κειμένου των αριθμών της γραμμής (π.χ. text-emerald-400). */
  toneClassName?: string;
  /** Απαλό φόντο σε όλη τη γραμμή (π.χ. bg-emerald-500/[0.07]). */
  bandClassName?: string;
  /** Μία τιμή ανά στήλη, με τη σειρά του `columns`. */
  values: number[];
  total: number;
  /** Γραμμή συνόλου: διαχωριστικό από πάνω και έντονοι αριθμοί. */
  isTotal?: boolean;
}

interface StatusCountsTableProps {
  columns: string[];
  rows: StatusCountsRow[];
  /** Στήλη "Total" όταν υπάρχουν πάνω από μία στήλες. */
  showTotalColumn?: boolean;
}

/** Φωτισμός της στήλης κάτω από το ποντίκι — inset shadow, ώστε να πατάει πάνω σε κάθε φόντο γραμμής. */
const COLUMN_HOVER = "shadow-[inset_0_0_0_999px_rgba(255,255,255,0.06)]";

const Count = ({ value, className }: { value: number; className: string }) =>
  value > 0 ? (
    <span className={className}>{value.toLocaleString("en-US")}</span>
  ) : (
    <span className="text-muted-foreground/40">—</span>
  );

export function StatusCountsTable({ columns, rows, showTotalColumn = columns.length > 1 }: StatusCountsTableProps) {
  // Ποια στήλη είναι κάτω από το ποντίκι: index του location, columns.length = η στήλη Total.
  const [hoverCol, setHoverCol] = useState<number | null>(null);
  const colClass = (index: number) => (hoverCol === index ? COLUMN_HOVER : "");
  const hoverProps = (index: number) => ({
    onMouseEnter: () => setHoverCol(index),
    onMouseLeave: () => setHoverCol(null),
  });

  return (
    <table className="border-collapse text-[11px] leading-tight">
      <thead>
        <tr className="text-muted-foreground">
          <th className="pr-3 pb-1 text-left font-medium" />
          {columns.map((column, index) => (
            <th
              key={column}
              {...hoverProps(index)}
              className={`whitespace-nowrap rounded-t px-3 pb-1 pt-0.5 text-right font-medium transition-shadow duration-100 ${
                hoverCol === index ? `${COLUMN_HOVER} text-foreground` : ""
              }`}
            >
              {column}
            </th>
          ))}
          {showTotalColumn && (
            <th
              {...hoverProps(columns.length)}
              className={`border-l border-border pl-3 pr-1 pb-1 pt-0.5 text-right font-medium ${colClass(columns.length)}`}
            >
              Total
            </th>
          )}
        </tr>
      </thead>
      <tbody className="font-mono tabular-nums">
        {rows.map((row) => {
          const tone = row.isTotal ? "font-semibold text-foreground" : row.toneClassName ?? "text-foreground/90";
          return (
            <tr key={row.key} className={`${row.isTotal ? "border-t border-border" : ""} ${row.bandClassName ?? ""}`}>
              <td className={`whitespace-nowrap pl-1 pr-3 py-px font-sans ${row.isTotal ? "pt-1 font-medium text-foreground" : `font-medium ${row.toneClassName ?? "text-muted-foreground"}`}`}>
                <span className="inline-flex items-center gap-1.5">
                  {row.dotClassName && <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${row.dotClassName}`} />}
                  {row.label}
                </span>
              </td>
              {row.values.map((value, index) => (
                <td
                  key={columns[index] ?? index}
                  {...hoverProps(index)}
                  className={`px-3 py-px text-right transition-shadow duration-100 ${row.isTotal ? "pt-1" : ""} ${colClass(index)}`}
                >
                  <Count value={value} className={tone} />
                </td>
              ))}
              {showTotalColumn && (
                <td
                  {...hoverProps(columns.length)}
                  className={`border-l border-border pl-3 pr-1 py-px text-right ${row.isTotal ? "pt-1" : ""} ${colClass(columns.length)}`}
                >
                  <Count value={row.total} className={`font-semibold ${row.isTotal ? "text-foreground" : row.toneClassName ?? "text-foreground"}`} />
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
