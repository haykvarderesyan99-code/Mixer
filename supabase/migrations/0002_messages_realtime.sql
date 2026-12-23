-- ============================================================================
-- Mixer — Phase 2: Messages, chat members, and notifications tables
-- Idempotent: safe to re-run.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Extend profiles table (safe to run even if columns already exist)
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists bio text,
  add column if not exists updated_at timestamptz not null default now();

-- ---------------------------------------------------------------------------
-- 2. chats table
-- ---------------------------------------------------------------------------
create table if not exists public.chats (
  id uuid primary key default gen_random_uuid(),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.chats enable row level security;

do $$
begin
  if to_regprocedure('public.is_chat_member(uuid)') is null then
    execute $policy$
      drop policy if exists "chats_insert_authenticated" on public.chats;
      create policy "chats_insert_authenticated"
        on public.chats for insert
        to authenticated
        with check (created_by = auth.uid());
    $policy$;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. chat_members table
-- ---------------------------------------------------------------------------
create table if not exists public.chat_members (
  chat_id uuid references public.chats(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  last_read_at timestamptz,
  primary key (chat_id, user_id)
);

do $$
begin
  if to_regprocedure('public.is_chat_member(uuid)') is null then
    execute $policy$
      drop policy if exists "chats_select_member" on public.chats;
      create policy "chats_select_member"
        on public.chats for select
        to authenticated
        using (
          exists (
            select 1 from public.chat_members
            where chat_id = id and user_id = auth.uid()
          )
        );
    $policy$;
  end if;
end;
$$;

alter table public.chat_members enable row level security;

do $$
begin
  if to_regprocedure('public.is_chat_member(uuid)') is null then
    execute $policy$
      drop policy if exists "chat_members_select_own" on public.chat_members;
      drop policy if exists "chat_members_insert_own" on public.chat_members;
      drop policy if exists "chat_members_update_own" on public.chat_members;
    $policy$;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. messages table
-- ---------------------------------------------------------------------------
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.chats(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  content text not null check (length(content) > 0 and length(content) <= 4096),
  reply_to_id uuid references public.messages(id) on delete set null,
  attachment_url text,
  attachment_type text check (attachment_type in ('image', 'video', 'audio', 'file', 'gif')),
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  deleted_at timestamptz
);

alter table public.messages enable row level security;

-- Index for fast chat message queries
create index if not exists messages_chat_id_created_at_idx
  on public.messages (chat_id, created_at desc)
  where deleted_at is null;

do $$
begin
  if to_regprocedure('public.is_chat_member(uuid)') is null then
    execute $policy$
      drop policy if exists "messages_select_member" on public.messages;
      create policy "messages_select_member"
        on public.messages for select
        to authenticated
        using (
          exists (
            select 1 from public.chat_members
            where chat_id = messages.chat_id and user_id = auth.uid()
          )
        );

      drop policy if exists "messages_insert_member" on public.messages;
      create policy "messages_insert_member"
        on public.messages for insert
        to authenticated
        with check (
          sender_id = auth.uid() and
          exists (
            select 1 from public.chat_members
            where chat_id = messages.chat_id and user_id = auth.uid()
          )
        );

      drop policy if exists "messages_update_own" on public.messages;
      create policy "messages_update_own"
        on public.messages for update
        to authenticated
        using (
          sender_id = auth.uid()
          and exists (
            select 1 from public.chat_members
            where chat_id = messages.chat_id and user_id = auth.uid()
          )
        );

      drop policy if exists "messages_delete_own" on public.messages;
      create policy "messages_delete_own"
        on public.messages for delete
        to authenticated
        using (
          sender_id = auth.uid()
          and exists (
            select 1 from public.chat_members
            where chat_id = messages.chat_id and user_id = auth.uid()
          )
        );
    $policy$;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Enable Supabase Realtime for messages
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'chat_members'
  ) then
    alter publication supabase_realtime add table public.chat_members;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Storage: media bucket for chat attachments
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('media', 'media', false)
on conflict (id) do nothing;

do $$
begin
  if to_regprocedure('public.is_chat_member(uuid)') is null then
    execute $policy$
      drop policy if exists "media_select_authenticated" on storage.objects;
      create policy "media_select_authenticated"
        on storage.objects for select
        to authenticated
        using (
          bucket_id = 'media'
          and (storage.foldername(name))[1] = auth.uid()::text
        );

      drop policy if exists "media_insert_authenticated" on storage.objects;
      create policy "media_insert_authenticated"
        on storage.objects for insert
        to authenticated
        with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

      drop policy if exists "media_delete_own" on storage.objects;
      create policy "media_delete_own"
        on storage.objects for delete
        to authenticated
        using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
    $policy$;
  end if;
end;
$$;

