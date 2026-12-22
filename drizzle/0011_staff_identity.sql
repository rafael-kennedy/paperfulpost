CREATE TABLE "staff_roles" (
	"staff_id" text NOT NULL,
	"role" text NOT NULL,
	"granted_by" text,
	"granted_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "staff_roles_staff_id_role_granted_at_pk" PRIMARY KEY("staff_id","role","granted_at"),
	CONSTRAINT "staff_roles_role" CHECK ("staff_roles"."role" in ('receiver', 'verifier', 'attester', 'custodian', 'admin')),
	CONSTRAINT "staff_roles_revoked_after_grant" CHECK ("staff_roles"."revoked_at" is null or "staff_roles"."revoked_at" >= "staff_roles"."granted_at")
);
--> statement-breakpoint
CREATE TABLE "staff" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text,
	"access_subject" text,
	"last_sign_in_iat" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"disabled_at" timestamp with time zone,
	CONSTRAINT "staff_id_prefix" CHECK ("staff"."id" like 'stf\_%'),
	CONSTRAINT "staff_email_lower" CHECK ("staff"."email" is null or ("staff"."email" = lower("staff"."email") and "staff"."email" like '%_@_%')),
	CONSTRAINT "staff_email_until_disabled" CHECK ("staff"."email" is not null or "staff"."disabled_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "staff_roles" ADD CONSTRAINT "staff_roles_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_roles" ADD CONSTRAINT "staff_roles_granted_by_staff_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "staff_roles_active_unique" ON "staff_roles" USING btree ("staff_id","role") WHERE "staff_roles"."revoked_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "staff_access_subject_unique" ON "staff" USING btree ("access_subject");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_email_active_unique" ON "staff" USING btree ("email") WHERE "staff"."disabled_at" is null;