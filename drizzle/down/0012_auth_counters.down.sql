-- Removes the auth Worker's hourly counter kinds; their rows go first.
DELETE FROM "spend_counters" WHERE "counter" in ('password_failure', 'second_factor_failure', 'reset_email');
ALTER TABLE "spend_counters" DROP CONSTRAINT "spend_counters_counter";
ALTER TABLE "spend_counters" ADD CONSTRAINT "spend_counters_counter" CHECK ("spend_counters"."counter" in ('letter', 'verification', 'auth_email', 'signer_email', 'signer_email_live', 'signer_email_test'));
