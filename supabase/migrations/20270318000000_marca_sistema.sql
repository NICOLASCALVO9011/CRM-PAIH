-- Colores y logo del sistema, editables solo por el administrador (Configuración › Sistema).
--
-- 1. configuracion.color_principal / color_acento / color_fondo: colores del menú, títulos, botones y fondo.
--    Vacíos = colores PAIH de siempre. La base revisa el contraste (WCAG) para que todo se siga leyendo:
--      · principal: letra blanca sobre él ≥ 4.5 y él como letra sobre el fondo ≥ 4.5
--      · acento (botones y pestaña activa): letra blanca sobre él ≥ 3 (letra en negrilla, como hoy)
--      · fondo: la letra gris de las notas (#5a6a80) sobre él ≥ 4.5
--    La misma regla está en src/lib/marca.ts para avisar antes de guardar.
-- 2. configuracion.logo_ruta: nombre del archivo del logo en el almacenamiento «marca». Vacío = logo PAIH.
--    Solo PNG, JPG o WEBP hasta 512 KB (sin SVG, que puede llevar código). Lectura pública porque se ve en la
--    pantalla de ingreso; subir, cambiar o borrar archivos: solo el administrador.
-- Todo cambio queda en Seguridad › Auditoría (valor antes y después) porque configuracion ya está auditada.
-- Lo que ven los clientes (propuestas, cotizador, formulario) sigue con la identidad PAIH.
--
-- Portabilidad: la lógica de colores es SQL estándar más una función PL/pgSQL. El almacenamiento de archivos
-- es el de Supabase (storage.buckets / storage.objects); en otro ambiente basta cualquier almacenamiento con
-- lectura pública y escritura solo admin, cambiando src/lib/marca.ts (único archivo que lo usa).

-- ---------------------------------------------------------------------------
-- 1. Columnas
-- ---------------------------------------------------------------------------
alter table public.configuracion
  add column if not exists color_principal text,
  add column if not exists color_acento text,
  add column if not exists color_fondo text,
  add column if not exists logo_ruta text;

alter table public.configuracion drop constraint if exists configuracion_colores;
alter table public.configuracion add constraint configuracion_colores check (
  (color_principal is null or color_principal ~ '^#[0-9a-f]{6}$') and
  (color_acento is null or color_acento ~ '^#[0-9a-f]{6}$') and
  (color_fondo is null or color_fondo ~ '^#[0-9a-f]{6}$'));
alter table public.configuracion drop constraint if exists configuracion_logo_ruta;
alter table public.configuracion add constraint configuracion_logo_ruta check (
  logo_ruta is null or logo_ruta ~ '^logo-[0-9]{10,16}\.(png|jpg|webp)$');

-- ---------------------------------------------------------------------------
-- 2. Contraste (fórmula WCAG 2.1)
-- ---------------------------------------------------------------------------
create or replace function public.luminancia(p_hex text)
returns numeric language plpgsql immutable set search_path = public as $$
declare
  c numeric[] := array[
    ('x' || substr(p_hex, 2, 2))::bit(8)::int / 255.0,
    ('x' || substr(p_hex, 4, 2))::bit(8)::int / 255.0,
    ('x' || substr(p_hex, 6, 2))::bit(8)::int / 255.0];
  i int;
begin
  for i in 1..3 loop
    c[i] := case when c[i] <= 0.03928 then c[i] / 12.92 else power((c[i] + 0.055) / 1.055, 2.4) end;
  end loop;
  return 0.2126 * c[1] + 0.7152 * c[2] + 0.0722 * c[3];
end $$;

create or replace function public.contraste(p_a text, p_b text)
returns numeric language sql immutable set search_path = public as $$
  select (greatest(public.luminancia(p_a), public.luminancia(p_b)) + 0.05)
       / (least(public.luminancia(p_a), public.luminancia(p_b)) + 0.05)
$$;

-- ---------------------------------------------------------------------------
-- 3. Solo el administrador cambia colores y logo; la base revisa la legibilidad
-- ---------------------------------------------------------------------------
create or replace function public.proteger_marca_sistema()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_principal text;
  v_acento text;
  v_fondo text;
begin
  new.color_principal := nullif(lower(btrim(new.color_principal)), '');
  new.color_acento := nullif(lower(btrim(new.color_acento)), '');
  new.color_fondo := nullif(lower(btrim(new.color_fondo)), '');
  new.logo_ruta := nullif(btrim(new.logo_ruta), '');
  if (new.color_principal, new.color_acento, new.color_fondo, new.logo_ruta)
     is not distinct from (old.color_principal, old.color_acento, old.color_fondo, old.logo_ruta) then
    return new;
  end if;
  -- auth.uid() nulo = SQL Editor o proceso del servidor, que ya tienen acceso total.
  if auth.uid() is not null and public.mi_rol() is distinct from 'admin' then
    raise exception 'Solo el administrador cambia los colores y el logo del sistema' using errcode = '42501';
  end if;
  if new.color_principal !~ '^#[0-9a-f]{6}$' or new.color_acento !~ '^#[0-9a-f]{6}$' or new.color_fondo !~ '^#[0-9a-f]{6}$' then
    raise exception 'Use colores en formato #RRGGBB' using errcode = '23514';
  end if;
  v_principal := coalesce(new.color_principal, '#1b3358');
  v_acento := coalesce(new.color_acento, '#1f9aa0');
  v_fondo := coalesce(new.color_fondo, '#eef3f9');
  if public.contraste('#ffffff', v_principal) < 4.5 then
    raise exception 'El color principal es muy claro: la letra blanca del menú no se leería' using errcode = '23514';
  end if;
  if public.contraste(v_principal, v_fondo) < 4.5 then
    raise exception 'El color principal y el fondo se parecen mucho: los títulos no se leerían' using errcode = '23514';
  end if;
  if public.contraste('#ffffff', v_acento) < 3 then
    raise exception 'El color de los botones es muy claro: la letra blanca no se leería' using errcode = '23514';
  end if;
  if public.contraste('#5a6a80', v_fondo) < 4.5 then
    raise exception 'El fondo es muy oscuro: las notas en gris no se leerían' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists proteger_marca_sistema on public.configuracion;
create trigger proteger_marca_sistema before update on public.configuracion
  for each row execute function public.proteger_marca_sistema();

-- Para la interfaz: colores y logo actuales (usuarios con sesión; la pantalla de ingreso usa lo último guardado en el equipo).
create or replace function public.marca_sistema()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('principal', color_principal, 'acento', color_acento, 'fondo', color_fondo, 'logo', logo_ruta)
  from public.configuracion where id = 1
$$;

-- ---------------------------------------------------------------------------
-- 4. Almacenamiento del logo: lectura pública, escritura solo admin, tipos y tamaño limitados
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('marca', 'marca', true, 524288, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = 524288,
  allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp'];

drop policy if exists marca_subir on storage.objects;
drop policy if exists marca_cambiar on storage.objects;
drop policy if exists marca_borrar on storage.objects;
create policy marca_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'marca' and public.mi_rol() = 'admin' and name ~ '^logo-[0-9]{10,16}\.(png|jpg|webp)$');
create policy marca_cambiar on storage.objects for update to authenticated
  using (bucket_id = 'marca' and public.mi_rol() = 'admin')
  with check (bucket_id = 'marca' and public.mi_rol() = 'admin' and name ~ '^logo-[0-9]{10,16}\.(png|jpg|webp)$');
create policy marca_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'marca' and public.mi_rol() = 'admin');

-- Permisos: nadie de afuera (anon) ejecuta estas funciones; los disparadores no se llaman por la API.
revoke execute on function public.proteger_marca_sistema() from public, anon, authenticated;
revoke execute on function public.luminancia(text) from public, anon;
revoke execute on function public.contraste(text, text) from public, anon;
revoke execute on function public.marca_sistema() from public, anon;
grant execute on function public.luminancia(text) to authenticated;
grant execute on function public.contraste(text, text) to authenticated;
grant execute on function public.marca_sistema() to authenticated;
