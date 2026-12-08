import { currentPlan, STANDARD_RATE } from "./plans";
import { ledgerOf, usageOf, type LedgerId } from "./ledger";
import type { State } from "./store";

/**
 * A client's usage as rows for a spreadsheet: each day (UTC) and repository, with awake and asleep hours, the
 * size-weighted hours that are billed, and what that cost on Pay as you go. Mayfly keeps the last 31 days.
 */
export type UsageRow = {
  day: string;
  repository: string;
  awakeHours: number;
  asleepHours: number;
  billedHours: number;
  /** Rupees on Pay as you go; 0 on plans that don't bill by the hour. */
  cost: number;
};

function hours(seconds: number) {
  return Math.round((seconds / 3600) * 100) / 100;
}

export function usageRows(state: State, id: LedgerId): UsageRow[] {
  const usage = usageOf(state, id);
  const billed = currentPlan(ledgerOf(state, id).plan).billed;
  const rows: UsageRow[] = [];
  for (const [day, totals] of Object.entries(usage?.days ?? {})) {
    const repos = Object.entries(totals.repos ?? {});
    const entries = repos.length
      ? repos
      : totals.awakeSeconds || totals.asleepSeconds
        ? [["(all repositories)", totals] as const]
        : [];
    for (const [repository, item] of entries) {
      const weighted = item.awakeWeighted ?? item.awakeSeconds;
      rows.push({
        day,
        repository,
        awakeHours: hours(item.awakeSeconds),
        asleepHours: hours(item.asleepSeconds),
        billedHours: hours(weighted),
        cost: billed ? Math.round((weighted / 3600) * STANDARD_RATE * 100) / 100 : 0,
      });
    }
  }
  return rows.sort((a, b) => a.day.localeCompare(b.day) || a.repository.localeCompare(b.repository));
}

function cell(value: string | number) {
  if (typeof value === "number") return String(value);
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function usageCsv(rows: UsageRow[]) {
  const head = ["Day (UTC)", "Repository", "Awake hours", "Asleep hours", "Billed hours (size-weighted)", "Cost (INR)"].map(cell).join(",");
  const lines = rows.map((row) => [row.day, row.repository, row.awakeHours, row.asleepHours, row.billedHours, row.cost].map(cell).join(","));
  const sum = (key: "awakeHours" | "asleepHours" | "billedHours" | "cost") => Math.round(rows.reduce((total, row) => total + row[key], 0) * 100) / 100;
  const totals = [cell("Total"), cell(""), sum("awakeHours"), sum("asleepHours"), sum("billedHours"), sum("cost")].join(",");
  return `﻿${[head, ...lines, totals].join("\r\n")}\r\n`;
}
