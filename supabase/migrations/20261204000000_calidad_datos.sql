-- Calidad de datos de las entidades:
--  * municipio_codigo: código DIVIPOLA del DANE (5 dígitos) del municipio elegido en la lista.
--  * NIT con formato 900123456-8 (lo calcula el CRM) y sin repetirse entre entidades.
-- Los NIT que ya existen se pasan al formato nuevo antes de crear las reglas.

alter table public.entidades
  add column if not exists municipio_codigo text;

-- Dígito de verificación de la DIAN (igual que src/lib/nit.ts).
create or replace function public.dv_nit(base text)
returns integer
language sql
immutable
as $$
  select case when r > 1 then 11 - r else r end
  from (
    select (sum(substr(lpad(base, 15, '0'), 16 - i, 1)::int
                * (array[3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71])[i]) % 11)::int as r
    from generate_series(1, 15) as i
  ) t
$$;

-- NIT existentes: «900.123.456», «900123456-7» o «900 123 456» quedan como 900123456-8.
-- Lo que no se puede leer como NIT se deja en las notas y el NIT queda vacío.
update public.entidades
set nit = regexp_replace(split_part(nit, '-', 1), '[^0-9]', '', 'g') || '-' ||
          public.dv_nit(regexp_replace(split_part(nit, '-', 1), '[^0-9]', '', 'g'))
where nit <> ''
  and regexp_replace(split_part(nit, '-', 1), '[^0-9]', '', 'g') ~ '^[0-9]{5,15}$'
  and split_part(nit, '-', 1) ~ '^[0-9 .,]+$';

update public.entidades
set notas = trim(both from notas || E'\nNIT anterior (revisar): ' || nit), nit = ''
where nit <> '' and nit !~ '^[0-9]{5,15}-[0-9]$';

alter table public.entidades
  add constraint entidades_municipio_codigo_formato
  check (municipio_codigo is null or municipio_codigo ~ '^[0-9]{5}$');

alter table public.entidades
  add constraint entidades_nit_formato
  check (nit = '' or nit ~ '^[0-9]{5,15}-[0-9]$');

create index if not exists entidades_nit_idx on public.entidades (split_part(nit, '-', 1)) where nit <> '';
create index if not exists entidades_municipio_idx on public.entidades (municipio_codigo);

-- Un mismo NIT no puede quedar en dos entidades. Se revisa con un trigger (y no con un
-- índice único) para no fallar si ya había duplicados cargados antes de esta regla.
create or replace function public.validar_nit_unico()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  otra text;
begin
  if new.nit <> '' and (tg_op = 'INSERT' or new.nit is distinct from old.nit) then
    select nombre into otra
    from public.entidades
    where nit <> '' and split_part(nit, '-', 1) = split_part(new.nit, '-', 1) and id <> new.id
    limit 1;
    if otra is not null then
      raise exception 'El NIT % ya está registrado en la entidad «%».', new.nit, otra
        using errcode = '23505';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists entidades_nit_unico on public.entidades;
create trigger entidades_nit_unico
  before insert or update of nit on public.entidades
  for each row execute function public.validar_nit_unico();
