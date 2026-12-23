-- Additive identity mapping for Supabase UUIDs to legacy SQLite numeric users.
-- This script is repeatable and does not alter existing record values.

alter table Users add column supabase_id varchar(255);

create unique index if not exists users_supabase_id_idx on Users(supabase_id);
