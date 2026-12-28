-- @adminigloo/signups 0.1.0: the two tables, under the default (empty) prefix,
-- for a host that doesn't run drizzle-kit. A project made with create-app
-- doesn't need this: its migrations come from the schema.
--
-- Under another prefix, replace "subscribers" / "email_suppressions"
-- throughout with "<prefix>subscribers" / "<prefix>email_suppressions".

create table if not exists "subscribers" (
  "id" text primary key,
  "email" text not null,
  "source" text not null,
  "source_path" text,
  "created_at" timestamptz not null default now(),
  "last_signed_up_at" timestamptz not null default now(),
  "unsubscribed_at" timestamptz
);

create unique index if not exists "subscribers_email_idx" on "subscribers" ("email");
create index if not exists "subscribers_created_idx" on "subscribers" ("created_at");
create index if not exists "subscribers_source_idx" on "subscribers" ("source");

create table if not exists "email_suppressions" (
  "email" text primary key,
  "reason" text not null,
  "method" text,
  "created_at" timestamptz not null default now()
);
