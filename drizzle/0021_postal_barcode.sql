CREATE SEQUENCE "public"."imb_serial" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "imb_digits" text;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_imb" CHECK ("requests"."imb_digits" is null or ("requests"."mode" = 'live' and "requests"."imb_digits" ~ '^[0-9]{20,31}$'));