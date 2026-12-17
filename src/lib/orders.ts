import { readFile } from "node:fs/promises";
import path from "node:path";

export const orderHeaders = [
  "order_id",
  "customer_name",
  "phone",
  "email",
  "address",
  "zone",
  "appliance",
  "issue",
  "status",
  "technician",
  "scheduled_date",
  "time_window",
  "total_amount",
  "paid",
  "updated_at",
  "notes",
] as const;

export type OrderStatus =
  | "completed"
  | "scheduled"
  | "in-progress"
  | "awaiting-parts"
  | "cancelled"
  | "unknown";

export interface RawOrder {
  sourceRowNumber: number;
  order_id: string;
  customer_name: string;
  phone: string;
  email: string;
  address: string;
  zone: string;
  appliance: string;
  issue: string;
  status: string;
  technician: string;
  scheduled_date: string;
  time_window: string;
  total_amount: string;
  paid: string;
  updated_at: string;
  notes: string;
}

export interface ParsedOrder extends RawOrder {
  normalizedOrderId: string;
  normalizedStatus: OrderStatus;
  normalizedScheduledDate?: string;
}

export interface OrderParseResult {
  orders: ParsedOrder[];
  issues: string[];
}

export type OrderLookupResult =
  | { kind: "unverified" }
  | { kind: "conflict" }
  | {
      kind: "verified";
      order: Pick<ParsedOrder, "normalizedOrderId" | "normalizedStatus" | "normalizedScheduledDate" | "time_window">;
    };

function parseCsvRows(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index];
    if (inQuotes) {
      if (character === '"' && csv[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        inQuotes = false;
      } else {
        field += character;
      }
      continue;
    }

    if (character === '"' && field.length === 0) {
      inQuotes = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && csv[index + 1] === "\n") index += 1;
      row.push(field);
      if (row.some((value) => value.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }

  if (inQuotes) throw new Error("Order CSV contains an unterminated quoted field.");
  row.push(field);
  if (row.some((value) => value.length > 0)) rows.push(row);
  return rows;
}

function normalizeStatus(value: string): OrderStatus {
  const status = value.trim().toLowerCase().replace(/[\s_-]+/g, " ");
  if (status === "completed" || status === "done") return "completed";
  if (status === "scheduled") return "scheduled";
  if (status === "in progress") return "in-progress";
  if (status === "awaiting parts") return "awaiting-parts";
  if (status === "cancelled" || status === "canceled") return "cancelled";
  return "unknown";
}

const monthNumbers: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9,
  sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
  dec: 12, december: 12,
};

function formatValidDate(year: number, month: number, day: number): string | undefined {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return undefined;
  }
  return `${year.toString().padStart(4, "0")}-${month.toString().padStart(2, "0")}-${day.toString().padStart(2, "0")}`;
}

export function normalizeOrderDate(value: string): string | undefined {
  const input = value.trim();
  if (!input) return undefined;

  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(input);
  if (match) return formatValidDate(Number(match[1]), Number(match[2]), Number(match[3]));

  match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(input);
  if (match) return formatValidDate(Number(match[3]), Number(match[1]), Number(match[2]));

  match = /^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/.exec(input);
  if (match) {
    const month = monthNumbers[match[1].toLowerCase()];
    return month ? formatValidDate(Number(match[3]), month, Number(match[2])) : undefined;
  }

  match = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/.exec(input);
  if (match) {
    const month = monthNumbers[match[2].toLowerCase()];
    return month ? formatValidDate(Number(match[3]), month, Number(match[1])) : undefined;
  }

  return undefined;
}

export function parseOrders(csv: string): OrderParseResult {
  const rows = parseCsvRows(csv);
  const headers = rows.shift();
  if (!headers || headers.length !== orderHeaders.length || !orderHeaders.every((header, index) => headers[index] === header)) {
    throw new Error("Order CSV header does not match the expected source schema.");
  }

  const orders: ParsedOrder[] = [];
  const issues: string[] = [];
  rows.forEach((values, index) => {
    const sourceRowNumber = index + 2;
    if (values.length !== orderHeaders.length) {
      issues.push(`Row ${sourceRowNumber} has ${values.length} fields; expected ${orderHeaders.length}.`);
      return;
    }
    const raw = Object.fromEntries(orderHeaders.map((header, column) => [header, values[column]])) as Omit<RawOrder, "sourceRowNumber">;
    const normalizedOrderId = raw.order_id.trim().toUpperCase();
    if (!normalizedOrderId) {
      issues.push(`Row ${sourceRowNumber} has no order ID.`);
      return;
    }
    orders.push({
      sourceRowNumber,
      ...raw,
      normalizedOrderId,
      normalizedStatus: normalizeStatus(raw.status),
      normalizedScheduledDate: normalizeOrderDate(raw.scheduled_date),
    });
  });
  return { orders, issues };
}

function sameRawRow(left: ParsedOrder, right: ParsedOrder): boolean {
  return orderHeaders.every((header) => left[header] === right[header]);
}

function lastFour(value: string): string {
  return value.replace(/\D/g, "").slice(-4);
}

export function lookupOrder(
  orders: ParsedOrder[],
  requestedId: string,
  verificationFactor: string,
): OrderLookupResult {
  const normalizedId = requestedId.trim().toUpperCase();
  if (!normalizedId) return { kind: "unverified" };

  const matches = orders.filter((order) => order.normalizedOrderId === normalizedId);
  if (matches.length === 0) return { kind: "unverified" };

  const provided = verificationFactor.trim();
  const isVerified = matches.every((order) => {
    const phoneOnFile = order.phone.trim();
    return phoneOnFile
      ? lastFour(provided).length === 4 && lastFour(phoneOnFile) === lastFour(provided)
      : Boolean(order.email.trim()) && provided.toLowerCase() === order.email.trim().toLowerCase();
  });
  if (!isVerified) return { kind: "unverified" };

  const distinct = matches.filter((order, index) =>
    matches.findIndex((candidate) => sameRawRow(candidate, order)) === index,
  );
  if (distinct.length !== 1) return { kind: "conflict" };

  const order = distinct[0];
  return {
    kind: "verified",
    order: {
      normalizedOrderId: order.normalizedOrderId,
      normalizedStatus: order.normalizedStatus,
      normalizedScheduledDate: order.normalizedScheduledDate,
      time_window: order.time_window,
    },
  };
}

let cachedOrders: Promise<OrderParseResult> | undefined;

export function loadOrderExport(): Promise<OrderParseResult> {
  cachedOrders ??= (async () => {
    const csvPath = path.join(process.cwd(), "tidewell-data-pack", "tidewell-data-pack", "orders.csv");
    return parseOrders(await readFile(csvPath, "utf8"));
  })();
  return cachedOrders;
}