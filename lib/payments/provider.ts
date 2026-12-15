import { createHmac, timingSafeEqual } from "node:crypto";

export type Environment = "simulator" | "razorpay:test" | "razorpay:live";
export type PaymentStatus = "created" | "authorized" | "captured" | "failed" | "refunded";

export interface ProviderPayment {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: PaymentStatus;
  amount_refunded: number;
  captured?: boolean;
  created_at?: number;
}

interface ProviderOrder {
  id: string;
  amount: number;
  currency: string;
  receipt: string;
}

interface ProviderList<T> {
  count: number;
  items: T[];
}

export class ProviderError extends Error {
  constructor(public readonly status: number) {
    super("Payment provider request failed");
  }
}

export function paymentEnvironment(): Environment {
  const mode = process.env.PAYMENT_MODE ??
    (process.env.NODE_ENV === "production" ? "razorpay" : "simulator");
  if (mode === "simulator" && process.env.NODE_ENV !== "production") return mode;
  if (mode !== "razorpay") throw new Error("Payment mode is unavailable");

  const key = process.env.RAZORPAY_KEY_ID ?? "";
  if (!process.env.RAZORPAY_KEY_SECRET) throw new Error("Razorpay is not configured");
  if (key.startsWith("rzp_test_")) return "razorpay:test";
  if (key.startsWith("rzp_live_") && process.env.NODE_ENV === "production" &&
      process.env.ALLOW_LIVE_PAYMENTS === "true") return "razorpay:live";
  throw new Error("Razorpay key is not permitted in this environment");
}

export function secureEqual(value: string, expected: string) {
  const actual = Buffer.from(value);
  const comparison = Buffer.from(expected);
  return actual.length === comparison.length && timingSafeEqual(actual, comparison);
}

export function verifySignature(message: string | Buffer, signature: string, secret?: string) {
  if (!secret || !/^[a-f\d]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(message).digest("hex");
  return secureEqual(signature.toLowerCase(), expected);
}

async function providerRequest<T>(path: string, body?: unknown): Promise<T> {
  if (paymentEnvironment() === "simulator") throw new Error("Real payment request in simulation");
  const authorization = Buffer.from(
    `${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`,
  ).toString("base64");
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Basic ${authorization}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new ProviderError(response.status);
  return response.json() as Promise<T>;
}

export const createOrder = (receipt: string, amount: number, currency: string) =>
  providerRequest<ProviderOrder>("/orders", { receipt, amount, currency });

export const fetchOrder = (orderId: string) =>
  providerRequest<ProviderOrder>(`/orders/${encodeURIComponent(orderId)}`);

export async function findOrder(receipt: string) {
  const { items } = await providerRequest<ProviderList<ProviderOrder>>(
    `/orders?receipt=${encodeURIComponent(receipt)}&count=100`,
  );
  const matches = items.filter((order) => order.receipt === receipt);
  if (matches.length > 1) throw new Error("Multiple provider orders share the booking receipt");
  return matches[0];
}

export const fetchPayment = (paymentId: string) =>
  providerRequest<ProviderPayment>(`/payments/${encodeURIComponent(paymentId)}`);

export async function fetchOrderPayments(orderId: string) {
  const { items } = await providerRequest<ProviderList<ProviderPayment>>(
    `/orders/${encodeURIComponent(orderId)}/payments`,
  );
  return items;
}
