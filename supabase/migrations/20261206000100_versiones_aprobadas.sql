-- Una versión aprobada de una propuesta no se puede modificar.
-- El comercial sí puede enviar una versión nueva (mismo consecutivo, versión + 1), que vuelve a
-- aprobación; la versión aprobada queda guardada tal cual. Esto aplica a cualquier acceso a la base,
-- no solo al CRM. Los cambios desde el SQL Editor de Supabase (sin usuario) no se bloquean.

-- 1. Las filas de versiones aprobadas son de solo lectura y no se borran.
create or replace function public.proteger_version_aprobada()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is null then
    return coalesce(new, old);
  end if;
  if old.estado = 'aprobada' then
    raise exception 'La versión % de esta propuesta ya está aprobada y no se puede modificar. Envíe una versión nueva.', old.version
      using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists version_aprobada_inmutable on public.propuesta_versiones;
create trigger version_aprobada_inmutable
  before update or delete on public.propuesta_versiones
  for each row execute function public.proteger_version_aprobada();

-- 2. En la propuesta, el contenido aprobado solo cambia con una versión nueva.
create or replace function public.proteger_propuesta_aprobada()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is null or old.estado <> 'aprobada' or new.version > old.version then
    return new;
  end if;
  if (new.cotizacion, new.paquete, new.usuarios, new.valor_implementacion, new.valor_mensual,
      new.valor_primer_anio, new.con_iva, new.estado, new.revisada_por, new.revisada_en, new.vigente_hasta)
     is distinct from
     (old.cotizacion, old.paquete, old.usuarios, old.valor_implementacion, old.valor_mensual,
      old.valor_primer_anio, old.con_iva, old.estado, old.revisada_por, old.revisada_en, old.vigente_hasta) then
    raise exception 'La propuesta % ya está aprobada y no se puede modificar. Envíe una versión nueva.', old.numero
      using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists propuesta_aprobada_inmutable on public.propuestas;
create trigger propuesta_aprobada_inmutable
  before update on public.propuestas
  for each row execute function public.proteger_propuesta_aprobada();

create or replace function public.no_borrar_propuesta_aprobada()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null and old.estado = 'aprobada' then
    raise exception 'La propuesta % está aprobada y no se puede eliminar.', old.numero using errcode = '42501';
  end if;
  return old;
end $$;

drop trigger if exists propuesta_aprobada_sin_borrar on public.propuestas;
create trigger propuesta_aprobada_sin_borrar
  before delete on public.propuestas
  for each row execute function public.no_borrar_propuesta_aprobada();
