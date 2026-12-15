-- Pruebas de colores y logo del sistema. Correr con 20270318000000_marca_sistema.sql aplicada y los usuarios de flujo.sql
-- (01 administrador, 02 vendedor, 03 gerente comercial).
\set ON_ERROR_STOP on
reset role;
update configuracion set color_principal = null, color_acento = null, color_fondo = null, logo_ruta = null where id = 1;
set role authenticated;

-- 1. El gerente comercial no cambia colores ni logo (aunque sí edite otras reglas); el vendedor tampoco.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  begin
    update configuracion set color_principal = '#003366' where id = 1;
    raise exception 'FALLA: el gerente comercial cambió el color';
  exception when insufficient_privilege then null;
  end;
  begin
    update configuracion set logo_ruta = 'logo-1765000000000.png' where id = 1;
    raise exception 'FALLA: el gerente comercial cambió el logo';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK: el gerente comercial no cambia colores ni logo';
end $$;
update configuracion set dias_seguimiento = dias_seguimiento where id = 1;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  update configuracion set color_principal = '#003366' where id = 1;  -- RLS: no ve filas para editar
  if (select color_principal from configuracion where id = 1) is not null then raise exception 'FALLA: el vendedor cambió el color'; end if;
  raise notice 'OK: el vendedor no cambia colores';
end $$;

-- 2. El administrador cambia colores legibles; quedan en minúscula y en auditoría.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
update configuracion set color_principal = ' #0B3D2E ', color_acento = '#0a7c66', color_fondo = '#f2f7f4' where id = 1;
do $$ declare m jsonb := public.marca_sistema(); begin
  if m ->> 'principal' <> '#0b3d2e' or m ->> 'acento' <> '#0a7c66' or m ->> 'fondo' <> '#f2f7f4' then raise exception 'FALLA: %', m; end if;
  if not exists (select 1 from auditoria where tabla = 'configuracion' and actor_id = '00000000-0000-0000-0000-000000000001'
                 and cambios -> 'color_principal' ->> 1 = '#0b3d2e') then
    raise exception 'FALLA: el cambio de color no quedó en auditoría';
  end if;
  raise notice 'OK: el administrador cambia los colores, con auditoría';
end $$;

-- 3. Colores ilegibles o mal escritos se rechazan.
do $$
declare
  malos text[][] := array[
    array['#a0c4ff', null, null],   -- principal muy claro para letra blanca
    array[null, '#ffd166', null],   -- botones muy claros
    array[null, null, '#334455'],   -- fondo muy oscuro
    array['#0b3d2e', null, '#0b3d2f'],  -- principal igual al fondo
    array['rojo', null, null]];
  i int;
begin
  for i in 1..array_length(malos, 1) loop
    begin
      update configuracion set color_principal = coalesce(malos[i][1], color_principal),
        color_acento = coalesce(malos[i][2], color_acento), color_fondo = coalesce(malos[i][3], color_fondo) where id = 1;
      raise exception 'FALLA: aceptó %', malos[i:i];
    exception when check_violation then null;
    end;
  end loop;
  raise notice 'OK: rechaza colores ilegibles o mal escritos';
end $$;

-- 4. Volver a los colores PAIH (vacíos) y los PAIH pasan las reglas.
update configuracion set color_principal = '#1b3358', color_acento = '#1f9aa0', color_fondo = '#eef3f9' where id = 1;
update configuracion set color_principal = null, color_acento = null, color_fondo = null where id = 1;
do $$ begin
  if (public.marca_sistema() ->> 'principal') is not null then raise exception 'FALLA: no volvió a los colores PAIH'; end if;
  raise notice 'OK: vuelve a los colores PAIH';
end $$;

-- 5. Logo: solo nombres seguros; solo el administrador sube archivos al almacenamiento «marca».
do $$ begin
  begin
    update configuracion set logo_ruta = '../otro.svg' where id = 1;
    raise exception 'FALLA: aceptó una ruta de logo peligrosa';
  exception when check_violation then null;
  end;
  insert into storage.objects (bucket_id, name) values ('marca', 'logo-1765000000000.png');
  begin
    insert into storage.objects (bucket_id, name) values ('marca', 'logo.svg');
    raise exception 'FALLA: subió un SVG';
  exception when insufficient_privilege then null;
  end;
  update configuracion set logo_ruta = 'logo-1765000000000.png' where id = 1;
  if public.marca_sistema() ->> 'logo' <> 'logo-1765000000000.png' then raise exception 'FALLA: logo no guardado'; end if;
  raise notice 'OK: el administrador sube y pone el logo';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
do $$ begin
  begin
    insert into storage.objects (bucket_id, name) values ('marca', 'logo-1765000000001.png');
    raise exception 'FALLA: el gerente subió un logo';
  exception when insufficient_privilege then null;
  end;
  delete from storage.objects where bucket_id = 'marca';
  if not exists (select 1 from storage.objects where bucket_id = 'marca') then raise exception 'FALLA: el gerente borró el logo'; end if;
  raise notice 'OK: solo el administrador sube o borra el logo';
end $$;
set role anon;
do $$ begin
  begin
    perform public.marca_sistema();
    raise exception 'FALLA: anon leyó la marca';
  exception when insufficient_privilege then null;
  end;
  if not exists (select 1 from storage.buckets where id = 'marca' and public and file_size_limit = 524288 and not ('image/svg+xml' = any (allowed_mime_types))) then
    raise exception 'FALLA: almacenamiento sin límites';
  end if;
  raise notice 'OK: límites del almacenamiento y sin acceso anónimo a la función';
end $$;
reset role;
reset request.jwt.claim.sub;
update configuracion set logo_ruta = null where id = 1;
delete from storage.objects where bucket_id = 'marca';
do $$ begin raise notice 'MARCA SISTEMA OK'; end $$;
