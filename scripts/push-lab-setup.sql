create schema auth;
create table auth.users(id uuid primary key);
create role anon;
create role authenticated;
create function auth.uid() returns uuid language sql as $$ select current_setting('app.uid',true)::uuid $$;
create table public.kaizen_records (user_id uuid, collection text, id text, data jsonb, deleted_at timestamptz, primary key(user_id,collection,id));
