-- Responsable de las oportunidades:
--  * Al crear una oportunidad, el responsable es quien inició sesión (ya era el valor por defecto).
--  * El comercial no puede poner a otra persona como responsable ni reasignar una oportunidad:
--    si lo intenta al crear, queda él mismo; al editar, la base lo rechaza.
--  * El director o el administrador puede asignar y reasignar a cualquiera.
--  * Los cambios desde el SQL Editor de Supabase (sin usuario) no se bloquean.

create or replace function public.validar_responsable_oportunidad()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is null or public.puede_aprobar() then
    if tg_op = 'INSERT' and new.responsable_id is null then
      new.responsable_id := auth.uid();
    end if;
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.responsable_id := auth.uid();
  elsif new.responsable_id is distinct from old.responsable_id then
    raise exception 'Solo el director comercial puede reasignar el responsable de una oportunidad.' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists oportunidad_responsable on public.oportunidades;
create trigger oportunidad_responsable
  before insert or update of responsable_id on public.oportunidades
  for each row execute function public.validar_responsable_oportunidad();
