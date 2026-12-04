-- Solo para pruebas locales: imita pg_net (net.http_post y sus respuestas) y el Vault de Supabase.
create schema if not exists net;
create table net._http_response (id bigint primary key, status_code integer, content text, error_msg text, created timestamptz default now());
create table net.enviados (id bigserial primary key, url text, body jsonb, headers jsonb);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000)
returns bigint language sql as $$ insert into net.enviados (url, body, headers) values (url, body, headers) returning id $$;
create schema if not exists vault;
create table vault.decrypted_secrets (name text, decrypted_secret text);
alter table vault.decrypted_secrets add column id uuid default gen_random_uuid();
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null)
returns uuid language sql as $$ insert into vault.decrypted_secrets (name, decrypted_secret) values (new_name, new_secret) returning id $$;
create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null, new_key_id uuid default null)
returns void language sql as $$ update vault.decrypted_secrets set decrypted_secret = coalesce(new_secret, decrypted_secret) where id = secret_id $$;
