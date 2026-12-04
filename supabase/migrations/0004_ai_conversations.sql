-- ============================================================================
-- Mixer — AI conversations, messages, and usage isolation
-- Additive and idempotent. Never delete or reclassify existing rows.
-- ============================================================================

create table if not exists public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text,
  mode text not null default 'chat'
    check (mode in ('chat', 'caption', 'rewrite', 'summarize')),
  model text not null default 'deepseek-chat',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('system', 'user', 'assistant')),
  content text not null
    check (length(content) > 0 and length(content) <= 32000),
  token_count integer
    check (token_count is null or (token_count >= 0 and token_count <= 1000000)),
  created_at timestamptz not null default now()
);

create table if not exists public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid references public.ai_conversations(id) on delete set null,
  provider text not null,
  model text not null,
  operation text not null,
  input_tokens integer not null default 0
    check (input_tokens >= 0),
  output_tokens integer not null default 0
    check (output_tokens >= 0),
  total_tokens integer not null default 0
    check (total_tokens >= 0),
  estimated_cost_usd numeric(12, 8) not null default 0
    check (estimated_cost_usd >= 0),
  created_at timestamptz not null default now()
);

alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
alter table public.ai_usage enable row level security;

create index if not exists ai_conversations_user_created_idx
  on public.ai_conversations (user_id, created_at desc);
create index if not exists ai_messages_conversation_created_idx
  on public.ai_messages (conversation_id, created_at asc);
create index if not exists ai_usage_user_created_idx
  on public.ai_usage (user_id, created_at desc);

create or replace function public.is_ai_conversation_owner(target_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
set row_security = off
as $$
  select exists (
    select 1
    from public.ai_conversations conversation
    where conversation.id = target_conversation_id
      and conversation.user_id = auth.uid()
  );
$$;

revoke all on function public.is_ai_conversation_owner(uuid) from public, anon;
grant execute on function public.is_ai_conversation_owner(uuid) to authenticated;

create or replace function public.set_ai_conversation_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists ai_conversations_set_updated_at on public.ai_conversations;
create trigger ai_conversations_set_updated_at
  before update on public.ai_conversations
  for each row execute function public.set_ai_conversation_updated_at();

drop policy if exists "ai_conversations_select_own" on public.ai_conversations;
create policy "ai_conversations_select_own"
  on public.ai_conversations for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "ai_conversations_insert_own" on public.ai_conversations;
create policy "ai_conversations_insert_own"
  on public.ai_conversations for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "ai_conversations_update_own" on public.ai_conversations;
create policy "ai_conversations_update_own"
  on public.ai_conversations for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "ai_conversations_delete_own" on public.ai_conversations;
create policy "ai_conversations_delete_own"
  on public.ai_conversations for delete
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "ai_messages_select_own" on public.ai_messages;
create policy "ai_messages_select_own"
  on public.ai_messages for select
  to authenticated
  using (
    user_id = auth.uid()
    and public.is_ai_conversation_owner(conversation_id)
  );

drop policy if exists "ai_messages_insert_own" on public.ai_messages;
create policy "ai_messages_insert_own"
  on public.ai_messages for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and public.is_ai_conversation_owner(conversation_id)
  );

drop policy if exists "ai_messages_update_own" on public.ai_messages;
create policy "ai_messages_update_own"
  on public.ai_messages for update
  to authenticated
  using (
    user_id = auth.uid()
    and public.is_ai_conversation_owner(conversation_id)
  )
  with check (
    user_id = auth.uid()
    and public.is_ai_conversation_owner(conversation_id)
  );

drop policy if exists "ai_messages_delete_own" on public.ai_messages;
create policy "ai_messages_delete_own"
  on public.ai_messages for delete
  to authenticated
  using (
    user_id = auth.uid()
    and public.is_ai_conversation_owner(conversation_id)
  );

drop policy if exists "ai_usage_select_own" on public.ai_usage;
create policy "ai_usage_select_own"
  on public.ai_usage for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "ai_usage_insert_own" on public.ai_usage;
create policy "ai_usage_insert_own"
  on public.ai_usage for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and (
      conversation_id is null
      or public.is_ai_conversation_owner(conversation_id)
    )
  );

revoke all on public.ai_conversations, public.ai_messages, public.ai_usage
  from public, anon, authenticated;
grant select, insert, update, delete
  on public.ai_conversations to authenticated;
grant select, insert, update, delete
  on public.ai_messages to authenticated;
grant select, insert
  on public.ai_usage to authenticated;
