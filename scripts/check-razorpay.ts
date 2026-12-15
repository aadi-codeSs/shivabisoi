import { loadEnvConfig } from "@next/env";
import { checkTestConnection, paymentEnvironment, ProviderError } from "../lib/payments/provider";

loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");

async function main() {
  const remote = process.argv.includes("--remote");
  const mode = paymentEnvironment();
  if (mode === "simulator") {
    throw new Error("Simulator active. Set PAYMENT_MODE=razorpay and add Test Mode keys in .env.local.");
  }
  console.log(mode === "razorpay:test" ? "Razorpay Test Mode selected." : "Live mode selected. No payments initiated.");
  if (!process.env.RAZORPAY_WEBHOOK_SECRET?.trim()) {
    console.warn("No webhook secret. To receive updates, set RAZORPAY_WEBHOOK_SECRET and register the public HTTPS endpoint.");
  }
  if (!process.env.CRON_SECRET?.trim()) {
    console.warn("Set CRON_SECRET to authorize the scheduled payment and email retries.");
  }
  if (!process.env.RESEND_API_KEY || !process.env.BOOKING_EMAIL_FROM) {
    console.warn("Confirmation email is not configured. Check the booking confirmation on screen.");
  }
  if (mode === "razorpay:live" && !process.env.DATABASE_URL?.trim()) {
    throw new Error("Live checkout requires a production PostgreSQL connection.");
  }
  if (!remote) {
    console.log("Local configuration check only. Test keys can be checked with npm run payments:check -- --remote.");
    return;
  }
  await checkTestConnection();
  console.log("Razorpay accepted the test keys. No order was created. Test checkout and webhook delivery separately.");
}

main().catch((error: unknown) => {
  if (error instanceof ProviderError) {
    console.error("Razorpay returned HTTP " + error.status + ". Check Test Mode keys and account access.");
  } else {
    console.error(error instanceof Error ? error.message : "Razorpay check failed.");
  }
  process.exitCode = 1;
});
