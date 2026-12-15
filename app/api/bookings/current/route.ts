import { clientRoute, slugField } from "@/lib/payments/http";
import { getCurrent } from "@/lib/payments/service";

export const dynamic = "force-dynamic";

export const GET = clientRoute(async (request, session) =>
  getCurrent(session, slugField(request.nextUrl.searchParams.get("event"))),
);
