-- dsh-lab-scholar-collab / Supabase 云端协作 schema
-- 在 Supabase SQL Editor 中执行；可重复执行，不会清空或重建已有表。
-- 如果数据库中已存在列类型不同的旧版同名表，本脚本不会隐式迁移该表；
-- 请先备份并在新项目中执行，或由专业管理员单独编写迁移，避免破坏线上数据。
--
-- 受信任小组的轻量权限模型：
--   1. 插件每个 REST 请求都携带 apikey、Authorization 和 x-lab-space-id。
--   2. RLS 要求行内 lab_space_id 等于请求头 x-lab-space-id。
--   3. 同组使用相同 anon key + lab_space_id 即可读写，不需要 service_role key。
--
-- 安全说明：anon key 与自定义请求头都不是成员身份认证，理论上可被仿冒。
-- 以下策略仅适用于彼此信任的小组。公网不可信多租户环境必须改用
-- Supabase Auth + 签名 JWT 中的 lab_space_id/member_id，并进一步约束写入成员。
-- 绝不能把 service_role / service-role key 写入插件、浏览器或配置口令。

create table if not exists public.lab_members (
  id text primary key,
  lab_space_id text not null,
  display_name text not null,
  avatar_char text not null default '',
  avatar_color text not null default '#2563EB',
  research_focus text not null default '',
  updated_at timestamptz not null default now(),
  constraint lab_members_space_safe check (lab_space_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  constraint lab_members_display_length check (char_length(display_name) between 1 and 80),
  constraint lab_members_focus_length check (char_length(research_focus) <= 4000),
  constraint lab_members_color_format check (avatar_color ~ '^#[0-9A-Fa-f]{6}$')
);

create table if not exists public.team_topic_clusters (
  id uuid primary key default gen_random_uuid(),
  lab_space_id text not null,
  cluster_key text not null,
  title text not null,
  subtitle text not null default '',
  accent_color text not null default '#818CF8',
  sort_order integer not null default 0,
  updated_at timestamptz not null default now(),
  constraint team_topic_clusters_space_key_unique unique (lab_space_id, cluster_key),
  constraint team_topic_clusters_space_safe check (lab_space_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  constraint team_topic_clusters_key_safe check (cluster_key ~ '^[A-Za-z0-9_-]{1,64}$'),
  constraint team_topic_clusters_color_format check (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  constraint team_topic_clusters_sort_nonnegative check (sort_order >= 0)
);

create table if not exists public.shared_papers (
  id uuid primary key default gen_random_uuid(),
  lab_space_id text not null,
  paper_uid text not null,
  title text not null,
  authors text not null default '',
  corresponding_author text not null default '',
  journal text not null default '',
  published_at text not null default '',
  paper_type text not null default 'Research',
  score integer not null default 0,
  original_url text not null default '',
  doi text not null default '',
  ai_summary text not null default '',
  core_background text not null default '',
  core_method text not null default '',
  core_findings text not null default '',
  keywords jsonb not null default '[]'::jsonb,
  shared_by_member_id text not null,
  shared_by_name text not null,
  share_note text not null default '',
  cluster_key text not null default 'unassigned',
  claimed_by_member_id text,
  claimed_by_name text,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint shared_papers_space_uid_unique unique (lab_space_id, paper_uid),
  constraint shared_papers_space_id_unique unique (lab_space_id, id),
  constraint shared_papers_space_safe check (lab_space_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  constraint shared_papers_authors_length check (char_length(authors) between 1 and 3000),
  constraint shared_papers_uid_format check (
    (paper_uid ~ '^doi:.+$' and char_length(paper_uid) <= 1200)
    or paper_uid ~ '^title:sha256:[0-9a-f]{64}$'
  ),
  constraint shared_papers_type_valid check (paper_type in ('Research', 'Review')),
  constraint shared_papers_score_range check (score between 0 and 100),
  constraint shared_papers_keywords_array check (jsonb_typeof(keywords) = 'array'),
  constraint shared_papers_share_note_length check (char_length(share_note) <= 2000),
  constraint shared_papers_claim_consistent check (
    (claimed_by_member_id is null and claimed_by_name is null and claimed_at is null)
    or (claimed_by_member_id is not null and claimed_at is not null)
  )
);

create table if not exists public.paper_annotations (
  id uuid primary key default gen_random_uuid(),
  lab_space_id text not null,
  paper_id uuid not null references public.shared_papers (id) on delete cascade,
  member_id text not null,
  member_name text not null,
  content text not null,
  created_at timestamptz not null default now(),
  constraint paper_annotations_space_safe check (lab_space_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  constraint paper_annotations_content_length check (char_length(content) between 1 and 4000),
  constraint paper_annotations_member_name_length check (char_length(member_name) between 1 and 80),
  constraint paper_annotations_space_paper_fkey foreign key (lab_space_id, paper_id)
    references public.shared_papers (lab_space_id, id) on update cascade on delete cascade
);

create index if not exists lab_members_space_name_idx
  on public.lab_members (lab_space_id, display_name);
create index if not exists team_topic_clusters_space_order_idx
  on public.team_topic_clusters (lab_space_id, sort_order, updated_at desc);
create index if not exists shared_papers_space_created_idx
  on public.shared_papers (lab_space_id, created_at desc);
create index if not exists shared_papers_space_cluster_idx
  on public.shared_papers (lab_space_id, cluster_key);
create index if not exists shared_papers_space_claim_idx
  on public.shared_papers (lab_space_id, claimed_by_member_id)
  where claimed_by_member_id is not null;
create index if not exists paper_annotations_space_paper_created_idx
  on public.paper_annotations (lab_space_id, paper_id, created_at);
create index if not exists paper_annotations_space_member_idx
  on public.paper_annotations (lab_space_id, member_id, created_at desc);

create or replace function public.lab_collab_touch_updated_at()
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

drop trigger if exists lab_members_touch_updated_at on public.lab_members;
create trigger lab_members_touch_updated_at
before update on public.lab_members
for each row execute function public.lab_collab_touch_updated_at();

drop trigger if exists team_topic_clusters_touch_updated_at on public.team_topic_clusters;
create trigger team_topic_clusters_touch_updated_at
before update on public.team_topic_clusters
for each row execute function public.lab_collab_touch_updated_at();

-- 请求头只在受信任小组模式中作为空间选择器；签名 JWT claim 优先。
create or replace function public.lab_collab_requested_lab_space()
returns text
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  signed_space text;
  request_headers jsonb;
begin
  signed_space := auth.jwt() ->> 'lab_space_id';
  if signed_space is not null and signed_space <> '' then
    return signed_space;
  end if;

  begin
    request_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    return null;
  end;
  return nullif(request_headers ->> 'x-lab-space-id', '');
end;
$$;

comment on function public.lab_collab_requested_lab_space() is
'Trusted-group x-lab-space-id fallback; production must use Supabase Auth and signed lab_space_id/member_id JWT claims.';

alter table public.lab_members enable row level security;
alter table public.team_topic_clusters enable row level security;
alter table public.shared_papers enable row level security;
alter table public.paper_annotations enable row level security;

grant select, insert, update, delete on public.lab_members to anon, authenticated;
grant select, insert, update, delete on public.team_topic_clusters to anon, authenticated;
grant select, insert, update, delete on public.shared_papers to anon, authenticated;
grant select, insert, update, delete on public.paper_annotations to anon, authenticated;

-- 每张表都显式提供 SELECT / INSERT / UPDATE / DELETE 策略。
-- USING 与 WITH CHECK 同时限制 lab_space_id，避免“请求成功但静默返回 0 行”。
drop policy if exists lab_members_trusted_select on public.lab_members;
create policy lab_members_trusted_select on public.lab_members for select to anon, authenticated
using (lab_space_id = public.lab_collab_requested_lab_space());
drop policy if exists lab_members_trusted_insert on public.lab_members;
create policy lab_members_trusted_insert on public.lab_members for insert to anon, authenticated
with check (lab_space_id = public.lab_collab_requested_lab_space());
drop policy if exists lab_members_trusted_update on public.lab_members;
create policy lab_members_trusted_update on public.lab_members for update to anon, authenticated
using (lab_space_id = public.lab_collab_requested_lab_space())
with check (lab_space_id = public.lab_collab_requested_lab_space());
drop policy if exists lab_members_trusted_delete on public.lab_members;
create policy lab_members_trusted_delete on public.lab_members for delete to anon, authenticated
using (lab_space_id = public.lab_collab_requested_lab_space());

drop policy if exists team_topic_clusters_trusted_select on public.team_topic_clusters;
create policy team_topic_clusters_trusted_select on public.team_topic_clusters for select to anon, authenticated
using (lab_space_id = public.lab_collab_requested_lab_space());
drop policy if exists team_topic_clusters_trusted_insert on public.team_topic_clusters;
create policy team_topic_clusters_trusted_insert on public.team_topic_clusters for insert to anon, authenticated
with check (lab_space_id = public.lab_collab_requested_lab_space());
drop policy if exists team_topic_clusters_trusted_update on public.team_topic_clusters;
create policy team_topic_clusters_trusted_update on public.team_topic_clusters for update to anon, authenticated
using (lab_space_id = public.lab_collab_requested_lab_space())
with check (lab_space_id = public.lab_collab_requested_lab_space());
drop policy if exists team_topic_clusters_trusted_delete on public.team_topic_clusters;
create policy team_topic_clusters_trusted_delete on public.team_topic_clusters for delete to anon, authenticated
using (lab_space_id = public.lab_collab_requested_lab_space());

drop policy if exists shared_papers_trusted_select on public.shared_papers;
create policy shared_papers_trusted_select on public.shared_papers for select to anon, authenticated
using (lab_space_id = public.lab_collab_requested_lab_space());
drop policy if exists shared_papers_trusted_insert on public.shared_papers;
create policy shared_papers_trusted_insert on public.shared_papers for insert to anon, authenticated
with check (lab_space_id = public.lab_collab_requested_lab_space());
drop policy if exists shared_papers_trusted_update on public.shared_papers;
create policy shared_papers_trusted_update on public.shared_papers for update to anon, authenticated
using (lab_space_id = public.lab_collab_requested_lab_space())
with check (lab_space_id = public.lab_collab_requested_lab_space());
drop policy if exists shared_papers_trusted_delete on public.shared_papers;
create policy shared_papers_trusted_delete on public.shared_papers for delete to anon, authenticated
using (lab_space_id = public.lab_collab_requested_lab_space());

drop policy if exists paper_annotations_trusted_select on public.paper_annotations;
create policy paper_annotations_trusted_select on public.paper_annotations for select to anon, authenticated
using (lab_space_id = public.lab_collab_requested_lab_space());
drop policy if exists paper_annotations_trusted_insert on public.paper_annotations;
create policy paper_annotations_trusted_insert on public.paper_annotations for insert to anon, authenticated
with check (lab_space_id = public.lab_collab_requested_lab_space());
drop policy if exists paper_annotations_trusted_update on public.paper_annotations;
create policy paper_annotations_trusted_update on public.paper_annotations for update to anon, authenticated
using (lab_space_id = public.lab_collab_requested_lab_space())
with check (lab_space_id = public.lab_collab_requested_lab_space());
drop policy if exists paper_annotations_trusted_delete on public.paper_annotations;
create policy paper_annotations_trusted_delete on public.paper_annotations for delete to anon, authenticated
using (lab_space_id = public.lab_collab_requested_lab_space());
