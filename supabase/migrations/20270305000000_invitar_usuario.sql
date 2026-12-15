-- Invitar usuarios desde el CRM (Seguridad › Usuarios, solo administrador).
-- La invitación la envía /api/invitar (Cloudflare) con la clave de servicio de Supabase, que vive solo como
-- secreto en Cloudflare. Antes de enviarla, esa función llama aquí con la sesión de quien invita: si no es
-- administrador activo, se rechaza; si lo es, queda en Seguridad › Bitácora.
create or replace function public.autorizar_invitacion(p_correo text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_correo text := lower(btrim(coalesce(p_correo, '')));
begin
  if public.mi_rol() is distinct from 'admin' or not public.es_miembro() then
    raise exception 'Solo el administrador invita usuarios.' using errcode = '42501';
  end if;
  if v_correo !~ '^[^@\s<>"]+@[^@\s<>"]+\.[a-z]{2,}$' or length(v_correo) > 254 then
    raise exception 'Escriba un correo válido.' using errcode = '22023';
  end if;
  if exists (select 1 from public.perfiles where lower(correo) = v_correo) then
    raise exception 'Ese correo ya tiene una cuenta en el CRM.' using errcode = '22023';
  end if;
  perform public.registrar_bitacora('usuario_invitado', v_correo, '{}'::jsonb);
  return v_correo;
end $$;
revoke execute on function public.autorizar_invitacion(text) from public, anon;
grant execute on function public.autorizar_invitacion(text) to authenticated;
