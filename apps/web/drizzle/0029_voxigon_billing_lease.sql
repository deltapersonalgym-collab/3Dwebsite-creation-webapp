-- Whose turn it is to work on a contract at Stripe, and until when. Empty: nobody's.
ALTER TABLE "billing_accounts" ADD COLUMN "lease_token" uuid;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD COLUMN "lease_until" timestamp with time zone;