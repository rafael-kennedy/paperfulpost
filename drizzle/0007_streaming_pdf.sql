-- Plan 0002, Revision: streaming upload and incremental stamping. A file
-- that can be stamped incrementally keeps its sealed skeleton bundle; a
-- request records whether its stamped object is the whole PDF or the tail
-- appended to its file's original.
ALTER TABLE "files" ADD COLUMN "skeleton_object_key" text;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "stamped_layout" text DEFAULT 'whole' NOT NULL;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_stamped_layout" CHECK ("requests"."stamped_layout" = 'whole' or ("requests"."stamped_layout" = 'incremental' and "requests"."file_id" is not null));