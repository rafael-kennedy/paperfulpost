ALTER TABLE "top_ups" DROP CONSTRAINT IF EXISTS "top_ups_close_refund";
ALTER TABLE "top_ups" DROP COLUMN IF EXISTS "close_fee_cents";
ALTER TABLE "top_ups" DROP COLUMN IF EXISTS "close_refund_cents";
DROP TABLE IF EXISTS "account_exports" CASCADE;
-- Close helpers take or return accounts, account_balances and top_ups
-- rows, so the older down files could not drop those tables; they are
-- definitions, recreated by the next apply.
DROP FUNCTION IF EXISTS app_close_account(text) CASCADE;
DROP FUNCTION IF EXISTS app_close_balance(text, text) CASCADE;
DROP FUNCTION IF EXISTS app_close_refundable(top_ups) CASCADE;
