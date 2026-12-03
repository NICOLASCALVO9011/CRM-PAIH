-- Solo para pruebas locales: imita pg_net (net.http_post y sus respuestas) y el Vault de Supabase.
create schema if not exists net;
create table net._http_response (id bigint primary key, status_code integer, content text, error_msg text, created timestamptz default now());
create table net.enviados (id bigserial primary key, url text, body jsonb, headers jsonb);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000)
returns bigint language sql as $$ insert into net.enviados (url, body, headers) values (url, body, headers) returning id $$;
create schema if not exists vault;
create table vault.decrypted_secrets (name text, decrypted_secret text);
