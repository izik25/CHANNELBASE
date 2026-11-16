import crypto from "node:crypto";
import { createLogger } from "@channelbase/logger";
import type { BillingPlanDescriptor, BillingProvider, BillingWebhookEvent, CreateCheckoutSessionParams } from "../interfaces.js";

const log = createLogger("provider:billing:payplus");

const API_BASE_URLS = {
  production: "https://restapi.payplus.co.il/api/v1.0",
  staging: "https://restapidev.payplus.co.il/api/v1.0",
} as const;

const SUCCESS_STATUS_CODE = "000";

export interface PayPlusConfig {
  environment: keyof typeof API_BASE_URLS;
  apiKey: string;
  secretKey: string;
  /** The payment page (PayPlus dashboard → Payment Pages) the checkout links are generated from. */
  paymentPageUid: string;
  /** Needed to cancel recurring payments. */
  terminalUid: string;
}

interface PayPlusCallbackBody {
  transaction_type?: string;
  transaction?: {
    uid?: string;
    status_code?: string;
    amount?: number;
    currency?: string;
    more_info?: string;
    more_info_2?: string;
    recurring_charge_information?: { recurring_uid?: string; charge_uid?: string };
  };
}

/**
 * Real billing adapter backed by PayPlus payment pages with recurring (monthly) charges.
 *
 * Activation steps:
 *   1. Enable the recurring payments module on the PayPlus account and create a payment
 *      page that allows USD.
 *   2. Set BILLING_PROVIDER=payplus and the PAYPLUS_* variables (see .env.example).
 *   3. In the PayPlus dashboard, set the account callback URL to POST {API_URL}/billing/webhook
 *      as well. Each checkout passes it as refURL_callback, but the docs only promise that
 *      for the page's own charge, not for the monthly renewals that follow.
 *
 * PayPlus has no product catalog: the price comes from our Plan row on every checkout, and
 * the userId / planId ride along in more_info / more_info_2, which callbacks echo back.
 */
export class PayPlusBillingProvider implements BillingProvider {
  readonly name = "payplus";
  readonly isMock = false;
  private readonly baseUrl: string;

  constructor(private readonly config: PayPlusConfig) {
    this.baseUrl = API_BASE_URLS[config.environment];
  }

  async listPlans(): Promise<BillingPlanDescriptor[]> {
    // Plans live in our database; PayPlus only ever sees the amount of each checkout.
    return [];
  }

  async createCheckoutSession(params: CreateCheckoutSessionParams): Promise<{ checkoutUrl: string; sessionId: string }> {
    const response = await this.request<{ data?: { page_request_uid?: string; payment_page_link?: string } }>("/PaymentPages/generateLink", {
      payment_page_uid: this.config.paymentPageUid,
      charge_method: 3, // recurring payments
      amount: params.priceUsd,
      currency_code: "USD",
      sendEmailApproval: true,
      sendEmailFailure: false,
      refURL_success: params.successUrl,
      refURL_failure: params.cancelUrl,
      refURL_cancel: params.cancelUrl,
      refURL_callback: params.webhookUrl,
      customer: { customer_name: params.userName || params.userEmail, email: params.userEmail },
      items: [{ name: `CHANNELBASE ${params.planName} (monthly)`, quantity: 1, price: params.priceUsd, vat_type: 0 }],
      more_info: params.userId,
      more_info_2: params.planId,
      recurring_settings: {
        instant_first_payment: true,
        recurring_type: 2, // monthly
        recurring_range: 1,
        number_of_charges: 0, // until cancelled
        start_date_on_payment_date: true,
        start_date: Math.min(new Date().getUTCDate(), 28),
        jump_payments: 0,
        successful_invoice: true,
        customer_failure_email: true,
        send_customer_success_email: true,
      },
    });
    const link = response.data?.payment_page_link;
    const pageRequestUid = response.data?.page_request_uid;
    if (!link || !pageRequestUid) throw new Error("PayPlus did not return a payment page link.");
    return { checkoutUrl: link, sessionId: pageRequestUid };
  }

  async cancelSubscription(params: { externalSubscriptionId: string }): Promise<void> {
    await this.request(`/RecurringPayments/DeleteRecurring/${encodeURIComponent(params.externalSubscriptionId)}`, {
      terminal_uid: this.config.terminalUid,
    });
  }

  async parseWebhookEvent(params: { payload: string; headers: Record<string, string | string[] | undefined> }): Promise<BillingWebhookEvent | null> {
    const signature = params.headers["hash"];
    if (typeof signature !== "string" || !this.isValidSignature(params.payload, signature)) {
      log.warn("received PayPlus callback with a missing or invalid hash — ignoring");
      return null;
    }

    const body = JSON.parse(params.payload) as PayPlusCallbackBody;
    const transaction = body.transaction;
    if (!transaction?.uid || transaction.status_code !== SUCCESS_STATUS_CODE) {
      log.info({ transactionUid: transaction?.uid, statusCode: transaction?.status_code }, "PayPlus callback is not a successful charge — ignoring");
      return null;
    }
    if (body.transaction_type && body.transaction_type !== "Charge") {
      log.info({ transactionUid: transaction.uid, transactionType: body.transaction_type }, "PayPlus callback is not a charge — ignoring");
      return null;
    }

    return {
      type: "payment.succeeded",
      externalPaymentId: transaction.uid,
      externalSubscriptionId: transaction.recurring_charge_information?.recurring_uid || undefined,
      userId: transaction.more_info || undefined,
      planId: transaction.more_info_2 || undefined,
      amount: Number(transaction.amount ?? 0),
      currency: transaction.currency ?? "",
    };
  }

  /**
   * PayPlus signs callbacks with base64(HMAC-SHA256(secret key, body)) in the `hash` header.
   * Its docs hash JSON.stringify of the parsed body, other integrations hash the raw bytes;
   * the two are identical for compact JSON, and accepting either covers both.
   */
  private isValidSignature(payload: string, signature: string): boolean {
    const candidates = [payload];
    try {
      candidates.push(JSON.stringify(JSON.parse(payload)));
    } catch {
      return false;
    }
    const expected = Buffer.from(signature);
    return candidates.some((message) => {
      const actual = Buffer.from(crypto.createHmac("sha256", this.config.secretKey).update(message).digest("base64"));
      return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
    });
  }

  private async request<T>(path: string, body: unknown): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-key": this.config.apiKey, "secret-key": this.config.secretKey },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    let parsed: { results?: { status?: string; description?: string }; result?: { status?: string; description?: string } } | undefined;
    try {
      parsed = JSON.parse(text);
    } catch {
      // Error responses are sometimes a bare string (e.g. "can-not-find-payment-page").
    }
    const status = parsed?.results ?? parsed?.result;
    if (!response.ok || (status?.status && status.status !== "success")) {
      log.error({ path, httpStatus: response.status, body: text.slice(0, 500) }, "PayPlus request failed");
      throw new Error(`PayPlus request failed: ${status?.description || text.slice(0, 200) || response.statusText}`);
    }
    return parsed as T;
  }
}
