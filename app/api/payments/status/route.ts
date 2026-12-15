import { clientRoute, readBody, slugField, stringField } from "@/lib/payments/http";
import { recordDismissal } from "@/lib/payments/service";
import { CheckoutError } from "@/lib/payments/store";

export const POST = clientRoute(async (request, session) => {
  const body = await readBody(request);
  if (body.action !== "dismiss" && body.action !== "fail") {
    throw new CheckoutError("invalid_request", "Invalid checkout action.", 400);
  }
  return recordDismissal(session, slugField(body.slug), stringField(body.orderId), body.action);
});
