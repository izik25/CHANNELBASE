import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { PayPlusBillingProvider } from "../billing/payplus.js";

const SECRET = "test-secret";
const provider = new PayPlusBillingProvider({ environment: "staging", apiKey: "key", secretKey: SECRET, paymentPageUid: "page", terminalUid: "terminal" });

const sign = (payload: string, secret = SECRET) => crypto.createHmac("sha256", secret).update(payload).digest("base64");

function callback(transaction: Record<string, unknown>, transactionType = "Charge") {
  return JSON.stringify({
    transaction_type: transactionType,
    transaction: { uid: "txn-1", status_code: "000", amount: 35, currency: "USD", more_info: "user-1", more_info_2: "plan_starter", ...transaction },
  });
}

describe("PayPlusBillingProvider.parseWebhookEvent", () => {
  it("parses a signed successful charge", async () => {
    const payload = callback({ recurring_charge_information: { recurring_uid: "rec-1", charge_uid: "chg-1" } });
    await expect(provider.parseWebhookEvent({ payload, headers: { hash: sign(payload) } })).resolves.toEqual({
      type: "payment.succeeded",
      externalPaymentId: "txn-1",
      externalSubscriptionId: "rec-1",
      userId: "user-1",
      planId: "plan_starter",
      amount: 35,
      currency: "USD",
    });
  });

  it("accepts a hash of the re-serialized body, as PayPlus's own sample computes it", async () => {
    const payload = JSON.stringify(JSON.parse(callback({})), null, 2);
    const event = await provider.parseWebhookEvent({ payload, headers: { hash: sign(JSON.stringify(JSON.parse(payload))) } });
    expect(event?.type).toBe("payment.succeeded");
  });

  it("rejects a missing, forged or tampered signature", async () => {
    const payload = callback({});
    await expect(provider.parseWebhookEvent({ payload, headers: {} })).resolves.toBeNull();
    await expect(provider.parseWebhookEvent({ payload, headers: { hash: sign(payload, "wrong-secret") } })).resolves.toBeNull();
    const tampered = callback({ amount: 1 });
    await expect(provider.parseWebhookEvent({ payload: tampered, headers: { hash: sign(payload) } })).resolves.toBeNull();
  });

  it("ignores declined charges and non-charge transactions", async () => {
    const declined = callback({ status_code: "006" });
    await expect(provider.parseWebhookEvent({ payload: declined, headers: { hash: sign(declined) } })).resolves.toBeNull();
    const refund = callback({}, "Refund");
    await expect(provider.parseWebhookEvent({ payload: refund, headers: { hash: sign(refund) } })).resolves.toBeNull();
  });
});
