-- Rows shredded without a witness meanwhile break the old status check, so
-- it comes back NOT VALID: it binds new writes only.
ALTER TABLE "originals" DROP CONSTRAINT "originals_status";
ALTER TABLE "originals" ADD COLUMN "witness_id" text;
ALTER TABLE "originals" ADD CONSTRAINT "originals_witness_id_staff_id_fk" FOREIGN KEY ("witness_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "originals" ADD CONSTRAINT "originals_witness" CHECK ("originals"."witness_id" is null or "originals"."witness_id" <> "originals"."destroyed_by");
ALTER TABLE "originals" ADD CONSTRAINT "originals_status" CHECK (("originals"."status" = 'held' and "originals"."sleeve" is not null and "originals"."destroyed_at" is null and "originals"."released_at" is null)
    or ("originals"."status" = 'destroyed' and "originals"."destroyed_at" is not null and "originals"."destroyed_by" is not null and "originals"."witness_id" is not null and "originals"."released_at" is null)
    or ("originals"."status" = 'released' and "originals"."released_at" is not null and "originals"."released_by" is not null and "originals"."tracking_number" is not null
      and "originals"."release_status" = 'mailed' and "originals"."destroyed_at" is null)) NOT VALID;
