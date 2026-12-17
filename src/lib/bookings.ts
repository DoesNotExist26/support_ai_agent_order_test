import { loadKnowledgeDocuments } from "./knowledge";
import { loadOrderExport, orderHeaders, type OrderStatus, type ParsedOrder } from "./orders";
import type { Booking } from "./types";

export interface BookingDraft {
  conversationId: string;
  customerName: string;
  phone: string;
  fullAddress: string;
  applianceType: string;
  brand: string;
  faultDescription: string;
  visitDate: string;
  timeWindow: string;
  note?: "warranty";
}

export type BookingCheck =
  | { kind: "missing"; fields: string[] }
  | { kind: "not-supported"; message: string }
  | { kind: "cannot-book"; message: string }
  | { kind: "handoff"; reason: string }
  | { kind: "confirmed"; booking: Omit<Booking, "id" | "createdAt">; zone: "A" | "B"; sameDay: boolean };

type ApplianceKey = "washer" | "dryer" | "dishwasher" | "refrigerator" | "freezer" | "oven" | "cooktop" | "microwave";

interface Technician {
  name: string;
  zones: string[];
  applianceText: string;
  workingDays: string;
}

const assignmentDate = "2026-12-01";
const windows = new Map<string, string>([
  ["morning", "8:00-12:00"],
  ["8-12", "8:00-12:00"],
  ["8:00-12:00", "8:00-12:00"],
  ["afternoon", "12:00-16:00"],
  ["12-16", "12:00-16:00"],
  ["12:00-16:00", "12:00-16:00"],
  ["evening", "16:00-19:00"],
  ["16-19", "16:00-19:00"],
  ["16:00-19:00", "16:00-19:00"],
]);

function bulletsUnderHeading(content: string, heading: string): string[] {
  const lines = content.split(/\r?\n/);
  const headingIndex = lines.findIndex((line) => line.trim().startsWith(`## ${heading}`));
  if (headingIndex < 0) return [];
  const section: string[] = [];
  for (const line of lines.slice(headingIndex + 1)) {
    if (/^##\s/.test(line.trim())) break;
    const item = /^\s*-\s+(.+?)\s*$/.exec(line);
    if (item) section.push(item[1].replaceAll("**", "").trim());
  }
  return section;
}

async function loadServiceAreas(): Promise<{ A: string[]; B: string[] }> {
  const documents = await loadKnowledgeDocuments();
  const source = documents.find((document) => document.path === "company/service-areas.md");
  if (!source) throw new Error("Service area document is missing.");
  return {
    A: bulletsUnderHeading(source.content, "Zone A (no travel fee)"),
    B: bulletsUnderHeading(source.content, "Zone B (travel fee applies, see the current price list)"),
  };
}

async function loadTechnicians(): Promise<Technician[]> {
  const documents = await loadKnowledgeDocuments();
  const source = documents.find((document) => document.path === "internal/technician-roster.md");
  if (!source) throw new Error("Technician roster is missing.");
  return source.content.split(/\r?\n/)
    .filter((line) => line.trim().startsWith("|") && !/^\|\s*[-:| ]+\|?$/.test(line.trim()))
    .map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()))
    .filter((cells) => cells.length === 5 && cells[0] !== "Technician")
    .map((cells) => ({
      name: cells[0],
      zones: cells[1].split(",").map((zone) => zone.trim()),
      applianceText: cells[2].toLowerCase(),
      workingDays: cells[3].toLowerCase(),
    }));
}

function normalizeAppliance(value: string): ApplianceKey | undefined {
  const appliance = value.trim().toLowerCase();
  if (/\b(gas|commercial|restaurant|countertop|portable|air conditioning|heating|ventilation|television|tv|electronics|toaster|kettle|blender|coffee machine)\b/.test(appliance)) return undefined;
  if (/\b(washing machine|washer)\b/.test(appliance)) return "washer";
  if (/\b(tumble dryer|dryer)\b/.test(appliance)) return "dryer";
  if (/\bdishwasher\b/.test(appliance)) return "dishwasher";
  if (/\b(refrigerator|fridge)\b/.test(appliance)) return "refrigerator";
  if (/\bfreezer\b/.test(appliance)) return "freezer";
  if (/\b(?:electric\s+)?oven\b/.test(appliance)) return "oven";
  if (/\b(?:electric\s+)?cooktop\b/.test(appliance)) return "cooktop";
  if (/\bbuilt[- ]in microwave\b/.test(appliance)) return "microwave";
  return undefined;
}

function phoneIsPresent(value: string): boolean {
  return value.replace(/\D/g, "").length >= 7;
}

function normalizeWindow(value: string): string | undefined {
  return windows.get(value.trim().toLowerCase().replace(/\s+/g, "")) ??
    windows.get(value.trim().toLowerCase());
}

function validISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function weekdayName(date: string): string {
  return new Intl.DateTimeFormat("en", { weekday: "long", timeZone: "UTC" })
    .format(new Date(`${date}T00:00:00Z`)).toLowerCase();
}

function technicianWorksOn(workingDays: string, weekday: string): boolean {
  const intervals: Record<string, string[]> = {
    "monday to friday": ["monday", "tuesday", "wednesday", "thursday", "friday"],
    "monday to saturday": ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday"],
    "tuesday to saturday": ["tuesday", "wednesday", "thursday", "friday", "saturday"],
    "monday to thursday": ["monday", "tuesday", "wednesday", "thursday"],
  };
  return intervals[workingDays]?.includes(weekday) ?? false;
}

function technicianSupports(technician: Technician, appliance: ApplianceKey): boolean {
  const text = technician.applianceText;
  if (text.includes("all appliance types we service")) return true;
  const skills: Record<ApplianceKey, RegExp> = {
    washer: /washing machines?/,
    dryer: /dryers?/,
    dishwasher: /dishwashers?/,
    refrigerator: /refrigerators?/,
    freezer: /freezers?/,
    oven: /ovens?/,
    cooktop: /cooktops?/,
    microwave: /microwaves?/,
  };
  return skills[appliance].test(text);
}

function normalizeTechnicianName(value: string, technicians: Technician[]): string | undefined {
  const normalized = value.trim().toLowerCase().replaceAll(".", "");
  const exact = technicians.find((technician) => technician.name.toLowerCase() === normalized);
  if (exact) return exact.name;
  const firstName = normalized.split(/\s+/)[0];
  const candidates = technicians.filter((technician) => technician.name.toLowerCase().startsWith(`${firstName} `));
  return candidates.length === 1 ? candidates[0].name : undefined;
}

function orderWindow(value: string): string | undefined {
  const match = /^(\d{1,2})(?::\d{2})?\s*-\s*(\d{1,2})(?::\d{2})?$/.exec(value.trim());
  if (!match) return undefined;
  return normalizeWindow(`${match[1]}-${match[2]}`);
}

function orderSignature(order: ParsedOrder): string {
  return orderHeaders.map((header) => order[header]).join("\u001f");
}

function uniqueOrders(orders: ParsedOrder[]): ParsedOrder[] {
  const signatures = new Set<string>();
  return orders.filter((order) => {
    const signature = orderSignature(order);
    if (signatures.has(signature)) return false;
    signatures.add(signature);
    return true;
  });
}

function applianceZoneFromAddress(address: string, areas: { A: string[]; B: string[] }): "A" | "B" | undefined {
  const neighbourhood = address.split(",").at(-1)?.trim().toLowerCase();
  if (!neighbourhood) return undefined;
  if (areas.A.some((area) => area.toLowerCase() === neighbourhood)) return "A";
  if (areas.B.some((area) => area.toLowerCase() === neighbourhood)) return "B";
  return undefined;
}

function eligibleTechnicians(
  technicians: Technician[],
  zone: "A" | "B",
  appliance: ApplianceKey,
  weekday: string,
): Technician[] {
  return technicians.filter((technician) =>
    technician.zones.includes(zone) &&
    technicianSupports(technician, appliance) &&
    technicianWorksOn(technician.workingDays, weekday),
  );
}

function isActive(status: OrderStatus): boolean {
  return status === "scheduled" || status === "in-progress" || status === "unknown";
}

export async function validateBookingDraft(
  draft: BookingDraft,
  existingBookings: Booking[],
  now = new Date(),
): Promise<BookingCheck> {
  const requiredFields: [keyof BookingDraft, string][] = [
    ["customerName", "full name"],
    ["phone", "phone number"],
    ["fullAddress", "full address including neighbourhood"],
    ["applianceType", "appliance type"],
    ["brand", "brand"],
    ["faultDescription", "short fault description"],
    ["visitDate", "visit date in YYYY-MM-DD format"],
    ["timeWindow", "visit window (morning, afternoon, or evening)"],
  ];
  const missing = requiredFields.filter(([key]) => !draft[key]?.trim()).map(([, label]) => label);
  if (draft.customerName.trim().split(/\s+/).length < 2 && !missing.includes("full name")) missing.push("full name");
  if (!phoneIsPresent(draft.phone) && !missing.includes("phone number")) missing.push("phone number");
  if (!normalizeWindow(draft.timeWindow) && !missing.includes("visit window (morning, afternoon, or evening)")) {
    missing.push("visit window (morning, afternoon, or evening)");
  }
  if (!validISODate(draft.visitDate) && !missing.includes("visit date in YYYY-MM-DD format")) {
    missing.push("visit date in YYYY-MM-DD format");
  }
  if (missing.length) return { kind: "missing", fields: missing };

  let areas: { A: string[]; B: string[] };
  let technicians: Technician[];
  let orderExport: Awaited<ReturnType<typeof loadOrderExport>>;
  try {
    [areas, technicians, orderExport] = await Promise.all([
      loadServiceAreas(),
      loadTechnicians(),
      loadOrderExport(),
    ]);
  } catch {
    return { kind: "handoff", reason: "Booking rules or availability data could not be loaded." };
  }
  if (orderExport.issues.length > 0) {
    return { kind: "handoff", reason: "Malformed source order rows prevent reliable availability checks." };
  }

  const zone = applianceZoneFromAddress(draft.fullAddress, areas);
  if (!zone) {
    return { kind: "not-supported", message: "That neighbourhood is not in Tidewell’s current service area, so I can’t confirm a visit there." };
  }

  const appliance = normalizeAppliance(draft.applianceType);
  if (!appliance) {
    return { kind: "not-supported", message: "Tidewell does not repair that appliance type, so I can’t book a visit for it." };
  }
  if (/\b(vellmar|osterby)\b/i.test(draft.brand) && appliance !== "washer" && appliance !== "dryer" && appliance !== "dishwasher" && appliance !== "refrigerator" && appliance !== "freezer") {
    return { kind: "not-supported", message: "Tidewell does not repair Vellmar or Osterby premium built-in appliances." };
  }

  const normalizedWindow = normalizeWindow(draft.timeWindow);
  if (!normalizedWindow) return { kind: "missing", fields: ["visit window (morning, afternoon, or evening)"] };
  const weekday = weekdayName(draft.visitDate);
  if (draft.visitDate < assignmentDate) {
    return { kind: "cannot-book", message: "That date is before the assignment’s current date. Please choose a later date." };
  }
  if (weekday === "sunday") return { kind: "cannot-book", message: "Tidewell does not schedule Sunday visits. Please choose another date." };
  if (weekday === "saturday" && normalizedWindow === "16:00-19:00") {
    return { kind: "cannot-book", message: "Saturday visits are available in the morning or afternoon only." };
  }
  const closures = new Set(["2026-12-24", "2026-12-25", "2026-12-26", "2027-01-01"]);
  if (closures.has(draft.visitDate)) {
    return { kind: "cannot-book", message: "Tidewell is closed on that date. Please choose another date." };
  }
  if (draft.visitDate === "2026-12-01" && now.getHours() >= 10) {
    return { kind: "cannot-book", message: "Same-day visits can only be requested before 10:00. Please choose another date." };
  }

  const activeOrders = uniqueOrders(orderExport.orders).filter((order) => isActive(order.normalizedStatus));
  const knownOpenDate = activeOrders.some((order) => order.normalizedStatus === "scheduled" && order.normalizedScheduledDate === draft.visitDate);
  if (!knownOpenDate) {
    return { kind: "handoff", reason: "The supplied documents do not establish whether the requested date is a national public holiday or an open service date." };
  }

  const candidates = eligibleTechnicians(technicians, zone, appliance, weekday);
  if (candidates.length === 0) {
    return { kind: "handoff", reason: "No rostered technician is listed for this area, appliance, and working day." };
  }

  const counts = new Map<string, number>();
  for (const order of activeOrders) {
    if (order.normalizedScheduledDate !== draft.visitDate || orderWindow(order.time_window) !== normalizedWindow) continue;
    if (order.normalizedStatus === "unknown") {
      return { kind: "handoff", reason: "An order with an unrecognized status makes this visit window uncertain." };
    }
    const technicianName = normalizeTechnicianName(order.technician, technicians);
    if (!technicianName) {
      return { kind: "handoff", reason: "A scheduled order has no reliably identified technician for this visit window." };
    }
    counts.set(technicianName, (counts.get(technicianName) ?? 0) + 1);
  }

  for (const booking of [...existingBookings].sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))) {
    if (booking.visitDate !== draft.visitDate || normalizeWindow(booking.timeWindow) !== normalizedWindow) continue;
    const bookingZone = applianceZoneFromAddress(booking.fullAddress, areas);
    const bookingAppliance = normalizeAppliance(booking.applianceType);
    if (!bookingZone || !bookingAppliance) {
      return { kind: "handoff", reason: "An existing booking cannot be assigned reliably for this visit window." };
    }
    const bookingCandidates = eligibleTechnicians(technicians, bookingZone, bookingAppliance, weekday);
    const assigned = bookingCandidates.find((technician) => (counts.get(technician.name) ?? 0) < 2);
    if (!assigned) return { kind: "handoff", reason: "Existing bookings prevent a reliable capacity calculation." };
    counts.set(assigned.name, (counts.get(assigned.name) ?? 0) + 1);
  }

  const available = candidates.some((technician) => (counts.get(technician.name) ?? 0) < 2);
  if (!available) {
    return { kind: "handoff", reason: "No eligible technician has capacity in the requested visit window." };
  }

  const booking: Omit<Booking, "id" | "createdAt"> = {
    conversationId: draft.conversationId,
    customerName: draft.customerName.trim(),
    phone: draft.phone.trim(),
    fullAddress: draft.fullAddress.trim(),
    applianceType: draft.applianceType.trim(),
    brand: draft.brand.trim(),
    faultDescription: draft.faultDescription.trim(),
    visitDate: draft.visitDate,
    timeWindow: normalizedWindow,
    ...(draft.note === "warranty" ? { note: "warranty" as const } : {}),
  };
  return { kind: "confirmed", booking, zone, sameDay: draft.visitDate === assignmentDate };
}