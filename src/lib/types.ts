export type MessageSpeaker = "customer" | "assistant";

export interface Conversation {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export interface Message {
  id: string;
  conversationId: string;
  speaker: MessageSpeaker;
  text: string;
  createdAt: string;
}

export interface Handoff {
  id: string;
  conversationId: string;
  summary: string;
  createdAt: string;
}

export interface Booking {
  id: string;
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
  createdAt: string;
}

export interface StoreState {
  conversations: Conversation[];
  messages: Message[];
  handoffs: Handoff[];
  bookings: Booking[];
}

export interface StaffConversation extends Conversation {
  messages: Message[];
  handoffs: Handoff[];
  bookings: Booking[];
}