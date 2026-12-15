import { parseBody, rawBody, serverRoute, stringField } from "@/lib/payments/http";
import { verifySignature } from "@/lib/payments/provider";
import { processWebhook } from "@/lib/payments/service";
import { CheckoutError } from "@/lib/payments/store";

export const POST = serverRoute(async (request) => {
  const raw = await rawBody(request);
  if (!verifySignature(raw, request.headers.get("x-razorpay-signature") ?? "", process.env.RAZORPAY_WEBHOOK_SECRET)) {
    throw new CheckoutError("verification_failed", "Webhook signature does not match.", 400);
  }
  const eventId = stringField(request.headers.get("x-razorpay-event-id"), "Webhook event ID is missing.");
  await processWebhook(eventId, parseBody(raw.toString("utf8")));
  return { received: true };
});
