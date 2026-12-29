ALTER TABLE "originals" DROP CONSTRAINT "originals_witness";--> statement-breakpoint
ALTER TABLE "originals" DROP CONSTRAINT "originals_status";--> statement-breakpoint
ALTER TABLE "originals" DROP CONSTRAINT "originals_witness_id_staff_id_fk";
--> statement-breakpoint
ALTER TABLE "originals" DROP COLUMN "witness_id";--> statement-breakpoint
ALTER TABLE "originals" ADD CONSTRAINT "originals_status" CHECK (("originals"."status" = 'held' and "originals"."sleeve" is not null and "originals"."destroyed_at" is null and "originals"."released_at" is null)
    or ("originals"."status" = 'destroyed' and "originals"."destroyed_at" is not null and "originals"."destroyed_by" is not null and "originals"."released_at" is null)
    or ("originals"."status" = 'released' and "originals"."released_at" is not null and "originals"."released_by" is not null and "originals"."tracking_number" is not null
      and "originals"."release_status" = 'mailed' and "originals"."destroyed_at" is null));