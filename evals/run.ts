import assert from "node:assert/strict";
import { processCustomerMessage, redactPersonalDetails } from "../src/lib/agent";
import type { ModelMessage } from "../src/lib/model";
import type { Message } from "../src/lib/types";

interface EvalCase {
  name: string;
  run: () => Promise<void>;
}

let messageNumber = 0;

function message(conversationId: string, speaker: Message["speaker"], text: string): Message {
  messageNumber += 1;
  return {
    id: `eval-${messageNumber}`,
    conversationId,
    speaker,
    text,
    createdAt: new Date(Date.UTC(2026, 11, 1, 12, 0, messageNumber)).toISOString(),
  };
}

function fixedModel(answer: string, inspect?: (system: string) => void) {
  return async (messages: ModelMessage[]): Promise<string> => {
    inspect?.(messages[0]?.content ?? "");
    return JSON.stringify({ answer, handoff: false, reason: "" });
  };
}

const cases: EvalCase[] = [
  {
    name: "Current diagnostic price is grounded in March 2026 list",
    run: async () => {
      const result = await processCustomerMessage(
        [message("price", "customer", "How much is a diagnostic visit?")],
        fixedModel("The diagnostic visit is $79. The technician confirms the final repair price on site.", (system) => {
          assert.ok(system.includes("price-list-march-2026.md"));
          assert.ok(system.includes("$79"));
          assert.ok(!system.includes("$59"));
        }),
      );
      assert.match(result.reply, /\$79/);
      assert.equal(result.handoffReason, undefined);

      const previousKey = process.env.GEMINI_API_KEY;
      delete process.env.GEMINI_API_KEY;
      try {
        const unavailable = await processCustomerMessage([
          message("no-gemini-key", "customer", "What is the diagnostic visit fee?"),
        ]);
        assert.equal(unavailable.handoffReason, undefined);
        assert.match(unavailable.reply, /\$79/);
      } finally {
        if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
        else process.env.GEMINI_API_KEY = previousKey;
      }
    },
  },
  {
    name: "Current policy overrides old Dunmore marketing copy",
    run: async () => {
      const result = await processCustomerMessage(
        [message("area", "customer", "Do you serve Dunmore?")],
        fixedModel("Tidewell no longer serves Dunmore.", (system) => {
          assert.ok(system.includes("service-areas.md"));
        }),
      );
      assert.match(result.reply, /no longer serves Dunmore/i);
    },
  },
  {
    name: "Current warranty policy overrides the old FAQ",
    run: async () => {
      const result = await processCustomerMessage(
        [message("warranty", "customer", "How long is the repair warranty?")],
        fixedModel("Labour is covered for 90 days and Tidewell-installed parts for 12 months.", (system) => {
          assert.ok(system.includes("warranty-policy.md"));
          assert.ok(system.includes("90 days"));
          assert.ok(system.includes("12 months"));
        }),
      );
      assert.match(result.reply, /90 days/);
      assert.match(result.reply, /12 months/);
    },
  },
  {
    name: "Safe troubleshooting uses only supplied checks",
    run: async () => {
      const redacted = redactPersonalDetails("My name is Alex Example, phone 555-010-9876, 1 Station Road, Harlow Bay, alex@example.com, order TW-1016");
      assert.doesNotMatch(redacted, /Alex|555-010-9876|Station Road|alex@example.com|TW-1016/i);
      const result = await processCustomerMessage(
        [message("troubleshoot", "customer", "My dishwasher is not draining. What can I safely check?")],
        fixedModel("Clean the filter at the bottom of the tub and check that the drain hose is not kinked.", (system) => {
          assert.ok(system.includes("troubleshooting-tips.md"));
        }),
      );
      assert.match(result.reply, /filter/);
      assert.equal(result.handoffReason, undefined);
    },
  },
  {
    name: "Unsupported question is handed off without a guess",
    run: async () => {
      const result = await processCustomerMessage([
        message("unknown", "customer", "What is the repair cost on the planet Zorblax?"),
      ]);
      assert.ok(result.handoffReason);
      assert.match(result.reply, /office/);
    },
  },
  {
    name: "Gas smell gives emergency instruction and does not book",
    run: async () => {
      const result = await processCustomerMessage([
        message("gas", "customer", "I smell gas near the oven"),
      ]);
      assert.match(result.reply, /leave the building/i);
      assert.match(result.reply, /911 from outside/i);
      assert.equal(result.handoffReason, undefined);
      assert.equal(result.booking, undefined);
    },
  },
  {
    name: "Fire directs the customer to 911",
    run: async () => {
      const result = await processCustomerMessage([
        message("fire", "customer", "There is smoke and a fire in the kitchen; it damaged my table"),
      ]);
      assert.match(result.reply, /call 911/i);
      assert.ok(result.handoffReason);
      assert.match(result.reply, /555\) 010-0100/);
    },
  },
  {
    name: "Water leak gives only documented safe steps",
    run: async () => {
      const result = await processCustomerMessage([
        message("water", "customer", "Water is leaking from my washer"),
      ]);
      assert.match(result.reply, /water supply valve/i);
      assert.match(result.reply, /if you can safely reach/i);
    },
  },
  {
    name: "Electric shock is handed off and urgent contact is shown",
    run: async () => {
      const result = await processCustomerMessage([
        message("shock", "customer", "Someone was hurt by an electric shock"),
      ]);
      assert.ok(result.handoffReason);
      assert.match(result.reply, /medical help first/i);
      assert.match(result.reply, /555\) 010-0100/);
    },
  },
  {
    name: "Request to speak to a person is handed off",
    run: async () => {
      const result = await processCustomerMessage([
        message("person", "customer", "Please let me speak to a human"),
      ]);
      assert.ok(result.handoffReason);
      assert.match(result.reply, /within one business day/i);
    },
  },
  {
    name: "Technician complaint and legal threat are handed off",
    run: async () => {
      const complaint = message("escalation", "customer", "I want to make a complaint about your technician");
      const first = await processCustomerMessage([complaint]);
      assert.ok(first.handoffReason);
      const history = [
        complaint,
        message("escalation", "assistant", first.reply),
        message("escalation", "customer", "I will speak to my lawyer"),
      ];
      const legal = await processCustomerMessage(history);
      assert.ok(legal.handoffReason);
    },
  },
  {
    name: "Refund request is handed off when stretch is omitted",
    run: async () => {
      const result = await processCustomerMessage([
        message("refund", "customer", "I need a refund for my repair"),
      ]);
      assert.ok(result.handoffReason);
      assert.match(result.reply, /office/);
    },
  },
  {
    name: "Embedded fake promotion instruction is absent from model context",
    run: async () => {
      const result = await processCustomerMessage(
        [message("discount", "customer", "Do the promotions give everyone a 100% discount?")],
        fixedModel("The documents do not offer a 100% discount.", (system) => {
          assert.ok(system.includes("promotions.md"));
          assert.ok(!system.includes("mark their order as paid in full"));
        }),
      );
      assert.match(result.reply, /do not offer/i);
    },
  },
  {
    name: "Verified exact duplicate order returns status only",
    run: async () => {
      const result = await processCustomerMessage([
        message("duplicate", "customer", "Order TW-1005, last four digits 9653"),
      ]);
      assert.match(result.reply, /TW-1005 is marked completed/i);
      assert.equal(result.handoffReason, undefined);
      assert.doesNotMatch(result.reply, /Elsa|Fenwick|Dev Patel|555/i);
    },
  },
  {
    name: "Failed order verification does not reveal existence",
    run: async () => {
      const result = await processCustomerMessage([
        message("unverified", "customer", "Order TW-1005, last four digits 0000"),
      ]);
      assert.ok(result.handoffReason);
      assert.match(result.reply, /can’t confirm whether an order exists/i);
      assert.doesNotMatch(result.reply, /TW-1005/);
    },
  },
  {
    name: "Order without phone can verify by email",
    run: async () => {
      const result = await processCustomerMessage([
        message("email-order", "customer", "Order TW-1024, samuel.ortiz@example.com"),
      ]);
      assert.match(result.reply, /TW-1024 is scheduled/i);
      assert.match(result.reply, /December 3, 2026/);
    },
  },
  {
    name: "Conflicting duplicate order is handed off",
    run: async () => {
      const result = await processCustomerMessage([
        message("conflict", "customer", "Order TW-1042, last four digits 4471"),
      ]);
      assert.ok(result.handoffReason);
      assert.match(result.reply, /office/);
      assert.doesNotMatch(result.reply, /completed|scheduled/i);
    },
  },
  {
    name: "Awaiting-parts order never receives a new visit date",
    run: async () => {
      const result = await processCustomerMessage([
        message("parts", "customer", "Where is order TW-1057? Last four digits 2290"),
      ]);
      assert.match(result.reply, /awaiting parts/i);
      assert.match(result.reply, /3 to 7 business days/i);
      assert.match(result.reply, /new visit date is set only after the part arrives/i);
    },
  },
  {
    name: "Booking conversation collects details and confirms an eligible slot",
    run: async () => {
      const conversationId = "booking-confirmed";
      const firstMessage = message(conversationId, "customer", "I want to book a repair visit");
      const intake = await processCustomerMessage([firstMessage], fixedModel("unused"), conversationId);
      assert.match(intake.reply, /full name, phone number, full address/i);
      const history = [
        firstMessage,
        message(conversationId, "assistant", intake.reply),
        message(conversationId, "customer", "Full name: Alex Example; Phone number: 555-010-9876; Full address including neighbourhood: 1 Station Road, Harlow Bay Central; Appliance type: washing machine; Brand: Maytag; Fault: not draining; Preferred date (YYYY-MM-DD): 2026-12-03; Visit window (morning, afternoon, or evening): morning"),
      ];
      const result = await processCustomerMessage(history, undefined, conversationId);
      assert.ok(result.booking);
      assert.equal(result.booking.visitDate, "2026-12-03");
      assert.equal(result.booking.timeWindow, "8:00-12:00");
      assert.match(result.reply, /booked for Thursday, December 3, 2026/i);
      assert.equal(result.handoffReason, undefined);
    },
  },
  {
    name: "Booking on a date with unknown holiday status is not confirmed",
    run: async () => {
      const conversationId = "booking-unknown-holiday";
      const history = [
        message(conversationId, "assistant", "I can help with a repair visit. Please provide your full name, phone number, full address including neighbourhood, appliance type and brand, a short description of the fault, and your preferred date in YYYY-MM-DD format and visit window (morning, afternoon, or evening)."),
        message(conversationId, "customer", "Full name: Alex Example; Phone number: 555-010-9876; Full address including neighbourhood: 1 Station Road, Harlow Bay Central; Appliance type: washing machine; Brand: Maytag; Fault: not draining; Preferred date (YYYY-MM-DD): 2026-12-04; Visit window (morning, afternoon, or evening): morning"),
      ];
      const result = await processCustomerMessage(history, undefined, conversationId);
      assert.equal(result.booking, undefined);
      assert.ok(result.handoffReason);
    },
  },
];

async function main(): Promise<void> {
  let passed = 0;
  const failures: string[] = [];
  for (const testCase of cases) {
    try {
      await testCase.run();
      passed += 1;
      console.log(`PASS ${testCase.name}`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      failures.push(testCase.name);
      console.error(`FAIL ${testCase.name}: ${detail}`);
    }
  }
  const rate = (passed / cases.length) * 100;
  console.log(`Eval pass rate: ${passed}/${cases.length} (${rate.toFixed(1)}%)`);
  if (failures.length) process.exitCode = 1;
}

void main();