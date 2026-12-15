import { isIP } from "node:net";
import { clientRoute, readBody } from "@/lib/payments/http";
import { startCheckout } from "@/lib/payments/service";
import { checkoutInput } from "@/lib/payments/store";

export const POST = clientRoute(async (request, session) => {
  const proxyHeader = process.env.CHECKOUT_TRUSTED_IP_HEADER;
  const header = proxyHeader && request.headers.get(proxyHeader);
  const ip = header && isIP(header.trim()) ? header.trim() : undefined;
  return startCheckout(checkoutInput(await readBody(request)), session, ip);
});
