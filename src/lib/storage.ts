import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { neon } from "@neondatabase/serverless";
import type {
  Booking,
  Conversation,
  Handoff,
  Message,
  MessageSpeaker,
  StaffConversation,
  StoreState,
} from "./types";

const emptyState = (): StoreState => ({
  conversations: [],
  messages: [],
  handoffs: [],
  bookings: [],
});

const storePath = () => path.join(process.cwd(), "data", "state.json");

let writeQueue: Promise<void> = Promise.resolve();
let schemaReady: Promise<void> | undefined;

function usesDatabase(): boolean {
  return process.env.VERCEL === "1";
}

async function database() {
  const connectionUrl = process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? process.env.POSTGRES_URL_NON_POOLING;
  if (!connectionUrl) throw new Error("Neon database environment variables are missing.");
  const sql = neon(connectionUrl);
  schemaReady ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS tidewell_conversations (id text PRIMARY KEY, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL)`;
    await sql`CREATE TABLE IF NOT EXISTS tidewell_messages (id text PRIMARY KEY, conversation_id text NOT NULL REFERENCES tidewell_conversations(id) ON DELETE CASCADE, speaker text NOT NULL, text text NOT NULL, created_at timestamptz NOT NULL)`;
    await sql`CREATE TABLE IF NOT EXISTS tidewell_handoffs (id text PRIMARY KEY, conversation_id text NOT NULL REFERENCES tidewell_conversations(id) ON DELETE CASCADE, summary text NOT NULL, created_at timestamptz NOT NULL)`;
    await sql`CREATE TABLE IF NOT EXISTS tidewell_bookings (id text PRIMARY KEY, conversation_id text NOT NULL REFERENCES tidewell_conversations(id) ON DELETE CASCADE, customer_name text NOT NULL, phone text NOT NULL, full_address text NOT NULL, appliance_type text NOT NULL, brand text NOT NULL, fault_description text NOT NULL, visit_date text NOT NULL, time_window text NOT NULL, note text, created_at timestamptz NOT NULL)`;
  })();
  await schemaReady;
  return sql;
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return new Date(value).toISOString();
  throw new Error("Database timestamp is invalid.");
}

function isStoreState(value: unknown): value is StoreState {
  if (typeof value !== "object" || value === null) return false;
  const state = value as Record<string, unknown>;
  return ["conversations", "messages", "handoffs", "bookings"].every((key) =>
    Array.isArray(state[key]),
  );
}

async function readState(): Promise<StoreState> {
  try {
    const raw = await readFile(storePath(), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!isStoreState(parsed)) throw new Error("Persistent store has an invalid shape.");
    return parsed;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyState();
    throw error;
  }
}

async function writeState(state: StoreState): Promise<void> {
  const filePath = storePath();
  const directory = path.dirname(filePath);
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  await mkdir(directory, { recursive: true });
  try {
    await writeFile(temporaryPath, JSON.stringify(state), { encoding: "utf8", flag: "wx", mode: 0o600 });
    await rename(temporaryPath, filePath);
  } finally {
    await unlink(temporaryPath).catch(() => undefined);
  }
}

function updateState<T>(update: (state: StoreState) => T): Promise<T> {
  const operation = writeQueue.then(async () => {
    const state = await readState();
    const result = update(state);
    await writeState(state);
    return result;
  });
  writeQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

export async function createConversation(): Promise<Conversation> {
  if (!usesDatabase()) {
    return updateState((state) => {
      const now = new Date().toISOString();
      const conversation: Conversation = { id: randomUUID(), createdAt: now, updatedAt: now };
      state.conversations.push(conversation);
      return conversation;
    });
  }
  const sql = await database();
  const id = randomUUID();
  const now = new Date();
  await sql`INSERT INTO tidewell_conversations (id, created_at, updated_at) VALUES (${id}, ${now}, ${now})`;
  return { id, createdAt: now.toISOString(), updatedAt: now.toISOString() };
}

export async function getConversation(id: string): Promise<Conversation | undefined> {
  if (!usesDatabase()) {
    await writeQueue;
    const state = await readState();
    return state.conversations.find((conversation) => conversation.id === id);
  }
  const sql = await database();
  const rows = await sql`SELECT id, created_at, updated_at FROM tidewell_conversations WHERE id = ${id} LIMIT 1`;
  if (rows.length === 0) return undefined;
  const row = rows[0] as Record<string, unknown>;
  return { id: String(row.id), createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) };
}

export async function appendMessage(conversationId: string, speaker: MessageSpeaker, text: string): Promise<Message> {
  if (!usesDatabase()) {
    return updateState((state) => {
      const conversation = state.conversations.find((item) => item.id === conversationId);
      if (!conversation) throw new Error("Conversation does not exist.");
      const message: Message = { id: randomUUID(), conversationId, speaker, text, createdAt: new Date().toISOString() };
      state.messages.push(message);
      conversation.updatedAt = message.createdAt;
      return message;
    });
  }
  const sql = await database();
  const existing = await sql`SELECT id FROM tidewell_conversations WHERE id = ${conversationId} LIMIT 1`;
  if (existing.length === 0) throw new Error("Conversation does not exist.");
  const id = randomUUID();
  const now = new Date();
  await sql`INSERT INTO tidewell_messages (id, conversation_id, speaker, text, created_at) VALUES (${id}, ${conversationId}, ${speaker}, ${text}, ${now})`;
  await sql`UPDATE tidewell_conversations SET updated_at = ${now} WHERE id = ${conversationId}`;
  return { id, conversationId, speaker, text, createdAt: now.toISOString() };
}

export async function recordHandoff(conversationId: string, summary: string): Promise<Handoff> {
  if (!usesDatabase()) {
    return updateState((state) => {
      if (!state.conversations.some((item) => item.id === conversationId)) throw new Error("Conversation does not exist.");
      const handoff: Handoff = { id: randomUUID(), conversationId, summary, createdAt: new Date().toISOString() };
      state.handoffs.push(handoff);
      return handoff;
    });
  }
  const sql = await database();
  const existing = await sql`SELECT id FROM tidewell_conversations WHERE id = ${conversationId} LIMIT 1`;
  if (existing.length === 0) throw new Error("Conversation does not exist.");
  const id = randomUUID();
  const now = new Date();
  await sql`INSERT INTO tidewell_handoffs (id, conversation_id, summary, created_at) VALUES (${id}, ${conversationId}, ${summary}, ${now})`;
  return { id, conversationId, summary, createdAt: now.toISOString() };
}

export async function saveAssistantTurn(input: { conversationId: string; text: string; handoffSummary?: string; booking?: Omit<Booking, "id" | "createdAt"> }): Promise<Message> {
  if (!usesDatabase()) {
    return updateState((state) => {
      const conversation = state.conversations.find((item) => item.id === input.conversationId);
      if (!conversation) throw new Error("Conversation does not exist.");
      const now = new Date().toISOString();
      if (input.handoffSummary) state.handoffs.push({ id: randomUUID(), conversationId: input.conversationId, summary: input.handoffSummary, createdAt: now });
      if (input.booking) state.bookings.push({ ...input.booking, id: randomUUID(), createdAt: now });
      const message: Message = { id: randomUUID(), conversationId: input.conversationId, speaker: "assistant", text: input.text, createdAt: now };
      state.messages.push(message);
      conversation.updatedAt = now;
      return message;
    });
  }
  const sql = await database();
  const existing = await sql`SELECT id FROM tidewell_conversations WHERE id = ${input.conversationId} LIMIT 1`;
  if (existing.length === 0) throw new Error("Conversation does not exist.");
  const now = new Date();
  if (input.handoffSummary) await sql`INSERT INTO tidewell_handoffs (id, conversation_id, summary, created_at) VALUES (${randomUUID()}, ${input.conversationId}, ${input.handoffSummary}, ${now})`;
  if (input.booking) await sql`INSERT INTO tidewell_bookings (id, conversation_id, customer_name, phone, full_address, appliance_type, brand, fault_description, visit_date, time_window, note, created_at) VALUES (${randomUUID()}, ${input.conversationId}, ${input.booking.customerName}, ${input.booking.phone}, ${input.booking.fullAddress}, ${input.booking.applianceType}, ${input.booking.brand}, ${input.booking.faultDescription}, ${input.booking.visitDate}, ${input.booking.timeWindow}, ${input.booking.note ?? null}, ${now})`;
  const messageId = randomUUID();
  await sql`INSERT INTO tidewell_messages (id, conversation_id, speaker, text, created_at) VALUES (${messageId}, ${input.conversationId}, 'assistant', ${input.text}, ${now})`;
  await sql`UPDATE tidewell_conversations SET updated_at = ${now} WHERE id = ${input.conversationId}`;
  return { id: messageId, conversationId: input.conversationId, speaker: "assistant", text: input.text, createdAt: now.toISOString() };
}

export async function getAllBookings(): Promise<Booking[]> {
  if (!usesDatabase()) {
    await writeQueue;
    return (await readState()).bookings;
  }
  const sql = await database();
  const rows = await sql`SELECT * FROM tidewell_bookings ORDER BY created_at ASC`;
  return rows.map((row) => {
    const value = row as Record<string, unknown>;
    return { id:String(value.id), conversationId:String(value.conversation_id), customerName:String(value.customer_name), phone:String(value.phone), fullAddress:String(value.full_address), applianceType:String(value.appliance_type), brand:String(value.brand), faultDescription:String(value.fault_description), visitDate:String(value.visit_date), timeWindow:String(value.time_window), ...(value.note ? { note:"warranty" as const } : {}), createdAt:iso(value.created_at) };
  });
}

export async function getStaffConversations(): Promise<StaffConversation[]> {
  if (!usesDatabase()) {
    await writeQueue;
    const state = await readState();
    return state.conversations.map((conversation) => ({
      ...conversation,
      messages: state.messages.filter((message) => message.conversationId === conversation.id),
      handoffs: state.handoffs.filter((handoff) => handoff.conversationId === conversation.id),
      bookings: state.bookings.filter((booking) => booking.conversationId === conversation.id),
    }));
  }
  const sql = await database();
  const conversations = await sql`SELECT id, created_at, updated_at FROM tidewell_conversations ORDER BY created_at ASC`;
  const messages = await sql`SELECT id, conversation_id, speaker, text, created_at FROM tidewell_messages ORDER BY created_at ASC`;
  const handoffs = await sql`SELECT id, conversation_id, summary, created_at FROM tidewell_handoffs ORDER BY created_at ASC`;
  const bookings = await sql`SELECT * FROM tidewell_bookings ORDER BY created_at ASC`;
  return conversations.map((row) => {
    const conversation = row as Record<string, unknown>;
    const id = String(conversation.id);
    const conversationMessages: Message[] = messages
      .filter((item) => String((item as Record<string, unknown>).conversation_id) === id)
      .map((item) => { const value=item as Record<string, unknown>; return { id:String(value.id), conversationId:id, speaker:String(value.speaker) as MessageSpeaker, text:String(value.text), createdAt:iso(value.created_at) }; });
    const conversationHandoffs: Handoff[] = handoffs
      .filter((item) => String((item as Record<string, unknown>).conversation_id) === id)
      .map((item) => { const value=item as Record<string, unknown>; return { id:String(value.id), conversationId:id, summary:String(value.summary), createdAt:iso(value.created_at) }; });
    const conversationBookings: Booking[] = bookings
      .filter((item) => String((item as Record<string, unknown>).conversation_id) === id)
      .map((item) => { const value=item as Record<string, unknown>; return { id:String(value.id), conversationId:id, customerName:String(value.customer_name), phone:String(value.phone), fullAddress:String(value.full_address), applianceType:String(value.appliance_type), brand:String(value.brand), faultDescription:String(value.fault_description), visitDate:String(value.visit_date), timeWindow:String(value.time_window), ...(value.note ? { note:"warranty" as const } : {}), createdAt:iso(value.created_at) }; });
    return { id, createdAt:iso(conversation.created_at), updatedAt:iso(conversation.updated_at), messages:conversationMessages, handoffs:conversationHandoffs, bookings:conversationBookings };
  });
}

export async function getConversationMessages(id: string): Promise<Message[]> {
  if (!usesDatabase()) {
    await writeQueue;
    const state = await readState();
    return state.messages
      .filter((message) => message.conversationId === id)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }
  const sql = await database();
  const rows = await sql`SELECT id, conversation_id, speaker, text, created_at FROM tidewell_messages WHERE conversation_id = ${id} ORDER BY created_at ASC`;
  return rows.map((row) => {
    const value = row as Record<string, unknown>;
    return { id:String(value.id), conversationId:id, speaker:String(value.speaker) as MessageSpeaker, text:String(value.text), createdAt:iso(value.created_at) };
  });
}