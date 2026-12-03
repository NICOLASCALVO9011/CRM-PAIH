-- Nombre completo y cargo de cada usuario.
-- Antes, al crear un usuario el nombre quedaba como el principio del correo (por ejemplo «nico.calvo9011»)
-- y así salía en las aprobaciones y en la firma de la propuesta. Ahora queda vacío y el CRM
-- le pide al usuario su nombre completo y su cargo la primera vez que entra.

create or replace function public.crear_perfil()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.perfiles (id, nombre, correo, rol)
  values (
    new.id,
    coalesce(trim(new.raw_user_meta_data ->> 'nombre'), ''),
    coalesce(new.email, ''),
    case when exists (select 1 from public.perfiles) then 'comercial'::public.rol_usuario else 'admin'::public.rol_usuario end
  );
  return new;
end $$;

-- Los nombres que quedaron como el principio del correo se vacían para que el CRM los pida.
update public.perfiles
set nombre = ''
where nombre <> '' and lower(nombre) = lower(split_part(correo, '@', 1));

-- El usuario guarda su propio nombre (nombre y apellido) y su cargo.
create or replace function public.actualizar_mi_perfil(p_nombre text, p_cargo text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if array_length(regexp_split_to_array(trim(coalesce(p_nombre, '')), '\s+'), 1) < 2 or trim(coalesce(p_nombre, '')) = '' then
    raise exception 'Escriba su nombre completo (nombre y apellido).' using errcode = '23514';
  end if;
  if trim(coalesce(p_cargo, '')) = '' then
    raise exception 'Escriba su cargo.' using errcode = '23514';
  end if;
  update public.perfiles
  set nombre = regexp_replace(trim(p_nombre), '\s+', ' ', 'g'), cargo = regexp_replace(trim(p_cargo), '\s+', ' ', 'g')
  where id = auth.uid();
end $$;
