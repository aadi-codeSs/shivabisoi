import { clientRoute, readBody, slugField, stringField } from "@/lib/payments/http";
import { requireSimulator, simulateBrowser } from "@/lib/payments/service";
import { CheckoutError } from "@/lib/payments/store";

export const POST = clientRoute(async (request, session) => {
  requireSimulator();
  const body = await readBody(request);
  const { outcome } = body;
  if (outcome !== "capture" && outcome !== "fail" && outcome !== "delay" && outcome !== "dismiss") {
    throw new CheckoutError("invalid_request", "Invalid simulator action.", 400);
  }
  return simulateBrowser(session, slugField(body.slug), stringField(body.orderId), outcome);
});
