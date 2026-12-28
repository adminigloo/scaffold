-- @adminigloo/reviews 0.1.0: the review table,
-- for a host that doesn't run drizzle-kit. A project made with create-app
-- doesn't need this: its migrations come from the schema.
--
-- Every row carries its business in tenant_id (a single-business site
-- writes one constant id; a multi-tenant one writes the company).


create table if not exists "reviews" (
  "id" text primary key,
  "tenant_id" text not null,
  "rating" integer not null,
  "title" text,
  "body" text,
  "status" text not null default 'pending',
  "is_test" boolean not null default false,
  "featured" boolean not null default false,
  "featured_at" timestamptz,
  "order_id" text,
  "user_id" text,
  "reviewer_name" text not null,
  "moderated_by" text,
  "moderated_at" timestamptz,
  "rejection_reason" text,
  "created_at" timestamptz not null default now(),
  "updated_at" timestamptz not null default now()
);

create index if not exists "reviews_tenant_status_idx" on "reviews" ("tenant_id", "status", "created_at");

create index if not exists "reviews_quote_idx" on "reviews" ("tenant_id", "status", "is_test", "featured", "rating", "created_at");

do $$ begin
  alter table "reviews" add constraint "reviews_rating_range" check ("rating" between 1 and 5);
exception when duplicate_object then null;
end $$;

do $$ begin
  alter table "reviews" add constraint "reviews_status_known" check ("status" in ('pending', 'approved', 'rejected', 'hidden'));
exception when duplicate_object then null;
end $$;
