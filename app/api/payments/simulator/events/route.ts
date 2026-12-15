import { readBody, requireCron, serverRoute, stringField } from "@/lib/payments/http";
import { requireSimulator, simulateEvent } from "@/lib/payments/service";
import { CheckoutError } from "@/lib/payments/store";

export const POST = serverRoute(async (request) => {
  requireSimulator();
  requireCron(request);
  const body = await readBody(request);
  const { status, amount, currency, refundedAmount } = body;
  if (status !== "created" && status !== "authorized" && status !== "captured" &&
      status !== "failed" && status !== "refunded") {
    throw new CheckoutError("invalid_request", "Invalid simulator status.", 400);
  }
  if (typeof amount !== "number" || !Number.isInteger(amount) ||
      typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency) ||
      (refundedAmount !== undefined && (typeof refundedAmount !== "number" || !Number.isInteger(refundedAmount)))) {
    throw new CheckoutError("invalid_request", "Invalid simulator amount or currency.", 400);
  }
  await simulateEvent({
    id: stringField(body.paymentId),
    order_id: stringField(body.orderId),
    status, amount, currency,
    amount_refunded: refundedAmount ?? (status === "refunded" ? amount : 0),
    captured: status === "captured",
  }, stringField(body.eventId));
  return { received: true };
});
