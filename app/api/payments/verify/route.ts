import { clientRoute, readBody, slugField, stringField } from "@/lib/payments/http";
import { verifyCheckout } from "@/lib/payments/service";

export const POST = clientRoute(async (request, session) => {
  const body = await readBody(request);
  return verifyCheckout(
    session,
    slugField(body.slug),
    stringField(body.orderId),
    stringField(body.paymentId),
    typeof body.signature === "string" ? body.signature : "",
  );
});
