import { requireCron, serverRoute } from "@/lib/payments/http";
import { maintenance } from "@/lib/payments/service";

export const POST = serverRoute(async (request) => {
  requireCron(request);
  return maintenance();
});
