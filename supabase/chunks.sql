-- Chunks personales. Ejecutar una vez en Supabase SQL Editor.
-- No borra ni migra datos existentes.

create table if not exists public.user_chunks (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,

    chunk text not null,
    spanish text not null,
    example_en text not null default '',
    example_es text not null default '',
    notes text not null default '',
    source text not null default '',
    tags jsonb not null default '[]'::jsonb,

    memory_state text not null default 'new',
    interval_days numeric not null default 0,
    ease_factor numeric not null default 2.5,
    repetitions integer not null default 0,
    lapses integer not null default 0,
    learning_step integer not null default 0,
    last_grade text,
    next_review_at timestamptz not null default now(),
    total_attempts integer not null default 0,
    total_failures integer not null default 0,
    consecutive_successes integer not null default 0,
    last_reviewed_at timestamptz,

    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index if not exists user_chunks_user_id_created_at_idx
    on public.user_chunks (user_id, created_at desc);

create index if not exists user_chunks_user_id_next_review_idx
    on public.user_chunks (user_id, next_review_at asc);

alter table public.user_chunks enable row level security;

drop policy if exists "user_chunks_select_own" on public.user_chunks;
drop policy if exists "user_chunks_insert_own" on public.user_chunks;
drop policy if exists "user_chunks_update_own" on public.user_chunks;
drop policy if exists "user_chunks_delete_own" on public.user_chunks;

create policy "user_chunks_select_own" on public.user_chunks
    for select to authenticated using (user_id = auth.uid());

create policy "user_chunks_insert_own" on public.user_chunks
    for insert to authenticated with check (user_id = auth.uid());

create policy "user_chunks_update_own" on public.user_chunks
    for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "user_chunks_delete_own" on public.user_chunks
    for delete to authenticated using (user_id = auth.uid());
