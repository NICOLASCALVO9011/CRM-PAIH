-- Revisión de seguridad y QA (2026-12-15).
--
-- Hallazgo: la regla de tareas dejaba que un vendedor sin «ver todo» creara por la API una tarea ligada a una
-- oportunidad (o propuesta) de otra persona, que él no puede ver. No podía leer la oportunidad, pero sí
-- meterle tareas. Ahora la base lo rechaza.
--
-- Cómo: un disparador revisa las escrituras que llegan directo desde la página (rol «authenticated»). Los
-- procesos del servidor (funciones de la base, avisos diarios, formulario, aceptación en línea) corren con
-- otro rol y ya tienen sus propias reglas, así que no se tocan. Las tareas viejas no cambian: solo se revisa
-- al crear la tarea o al cambiarle la oportunidad o la propuesta.

create or replace function public.tarea_oportunidad_visible()
returns trigger language plpgsql set search_path = public as $$
declare
  v_op uuid;
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  if new.oportunidad_id is not null
     and (tg_op = 'INSERT' or new.oportunidad_id is distinct from old.oportunidad_id)
     and not public.puede_ver_oportunidad(new.oportunidad_id) then
    raise exception 'No puede crear tareas en una oportunidad que no tiene a cargo.' using errcode = '42501';
  end if;
  if new.propuesta_id is not null
     and (tg_op = 'INSERT' or new.propuesta_id is distinct from old.propuesta_id) then
    select oportunidad_id into v_op from public.propuestas where id = new.propuesta_id;
    if v_op is null or not public.puede_ver_oportunidad(v_op) then
      raise exception 'No puede crear tareas en una propuesta que no tiene a cargo.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.tarea_oportunidad_visible() from public, anon;

drop trigger if exists tarea_oportunidad_visible on public.tareas;
create trigger tarea_oportunidad_visible
  before insert or update of oportunidad_id, propuesta_id on public.tareas
  for each row execute function public.tarea_oportunidad_visible();
