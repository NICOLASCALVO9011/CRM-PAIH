-- Campos de las entidades que mueven la venta en salud (mejora «Entidades y contactos»):
--  1. Sistema de información (ERP/HIS) y su versión, con qué hacen hoy sus informes, cuándo vence ese
--     contrato y en qué mes aprueban el presupuesto.
--  2. Último contacto: se actualiza solo con cada actividad registrada en cualquier oportunidad de la entidad.
--  3. Revisión diaria: crea una tarea 60 días antes del mes de presupuesto y 90 días antes de que venza
--     el contrato de informes, para llegar a tiempo. Una sola vez por fecha.
-- Ejecutar una sola vez en el SQL Editor de Supabase, después de 20261225000000_mi_dia.sql.

-- ---------------------------------------------------------------------------
-- 1. Campos nuevos
-- ---------------------------------------------------------------------------
alter table public.entidades
  add column if not exists sistema_informacion text not null default '' check (length(sistema_informacion) <= 80),
  add column if not exists sistema_version text not null default '' check (length(sistema_version) <= 40),
  add column if not exists informes_actuales text not null default ''
    check (informes_actuales in ('', 'excel', 'power_bi_propio', 'otro_proveedor', 'modulo_erp', 'ninguno')),
  add column if not exists informes_vencen date,
  add column if not exists mes_presupuesto smallint check (mes_presupuesto between 1 and 12),
  add column if not exists ultimo_contacto timestamptz;

comment on column public.entidades.informes_actuales is
  'Con qué hacen hoy sus informes gerenciales: excel, power_bi_propio, otro_proveedor, modulo_erp, ninguno.';
comment on column public.entidades.informes_vencen is 'Cuándo vence su contrato actual de informes o licencias.';
comment on column public.entidades.mes_presupuesto is 'Mes (1 a 12) en que la entidad aprueba el presupuesto del año siguiente.';
comment on column public.entidades.ultimo_contacto is 'Última actividad registrada con la entidad. Se actualiza sola.';

create index if not exists entidades_presupuesto_idx on public.entidades (mes_presupuesto) where mes_presupuesto is not null;
create index if not exists entidades_informes_vencen_idx on public.entidades (informes_vencen) where informes_vencen is not null;

-- ---------------------------------------------------------------------------
-- 2. Último contacto automático
-- ---------------------------------------------------------------------------
create or replace function public.marcar_ultimo_contacto()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.tipo = 'actividad' then
    update public.entidades e
       set ultimo_contacto = greatest(coalesce(e.ultimo_contacto, new.creado_en), new.creado_en)
      from public.oportunidades o
     where o.id = new.oportunidad_id and e.id = o.entidad_id;
  end if;
  return null;
end $$;

drop trigger if exists evento_ultimo_contacto on public.eventos;
create trigger evento_ultimo_contacto after insert on public.eventos
  for each row execute function public.marcar_ultimo_contacto();

update public.entidades e
   set ultimo_contacto = x.ultimo
  from (select o.entidad_id, max(ev.creado_en) as ultimo
          from public.eventos ev join public.oportunidades o on o.id = ev.oportunidad_id
         where ev.tipo = 'actividad' group by o.entidad_id) x
 where x.entidad_id = e.id and e.ultimo_contacto is distinct from x.ultimo;

-- ---------------------------------------------------------------------------
-- 3. Momentos de compra: presupuesto y vencimiento del contrato actual
-- ---------------------------------------------------------------------------
create or replace function public.proximo_presupuesto(p_mes smallint, p_hoy date)
returns date language sql immutable as $$
  select case when p_mes is null then null
    when make_date(extract(year from p_hoy)::int, p_mes, 1) >= date_trunc('month', p_hoy)::date
      then make_date(extract(year from p_hoy)::int, p_mes, 1)
    else make_date(extract(year from p_hoy)::int + 1, p_mes, 1) end
$$;

create or replace function public.revisar_momentos_compra()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_n integer := 0;
  r record;
  v_titulo text;
  v_meses text[] := array['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
begin
  for r in
    select e.id, e.nombre, e.mes_presupuesto, e.informes_vencen,
           public.proximo_presupuesto(e.mes_presupuesto, v_hoy) as presupuesto,
           op.id as oportunidad_id,
           coalesce(op.responsable_id, e.responsable_id) as responsable_id
    from public.entidades e
    left join lateral (
      select o.id, o.responsable_id from public.oportunidades o
      where o.entidad_id = e.id and o.etapa not in ('ganada', 'perdida')
      order by o.actualizado_en desc limit 1
    ) op on true
    where e.estado <> 'perdido'
      and (e.mes_presupuesto is not null or e.informes_vencen is not null)
  loop
    -- a. Presupuesto: 60 días antes del mes en que lo aprueban.
    if r.presupuesto is not null and r.presupuesto - v_hoy between 0 and 60 then
      v_titulo := 'Presupuesto ' || v_meses[r.mes_presupuesto] || ' ' || extract(year from r.presupuesto)
        || ': dejar la propuesta de PAIH incluida en el presupuesto de ' || r.nombre;
      if not exists (select 1 from public.tareas t where t.entidad_id = r.id and t.titulo = v_titulo) then
        insert into public.tareas (entidad_id, oportunidad_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
        values (r.id, r.oportunidad_id, v_titulo, 'llamada', v_hoy + 2, r.responsable_id, r.responsable_id, true);
        v_n := v_n + 1;
      end if;
    end if;
    -- b. Contrato actual de informes: 90 días antes de que venza.
    if r.informes_vencen is not null and r.informes_vencen - v_hoy between 0 and 90 then
      v_titulo := 'Su contrato actual de informes vence el ' || to_char(r.informes_vencen, 'DD/MM/YYYY')
        || ': ofrecer PAIH a ' || r.nombre;
      if not exists (select 1 from public.tareas t where t.entidad_id = r.id and t.titulo = v_titulo) then
        insert into public.tareas (entidad_id, oportunidad_id, titulo, tipo, vence, responsable_id, creado_por, automatica)
        values (r.id, r.oportunidad_id, v_titulo, 'llamada', v_hoy + 2, r.responsable_id, r.responsable_id, true);
        v_n := v_n + 1;
      end if;
    end if;
  end loop;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Revisión diaria: igual que en 20261224000000_postventa.sql, más los momentos de compra.
-- ---------------------------------------------------------------------------
create or replace function public.revision_diaria()
returns integer language plpgsql security definer set search_path = public as $$
declare
  c public.configuracion;
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_n integer := 0;
  r record;
  v_dir record;
  v_texto text;
  v_lineas text;
begin
  select * into c from public.configuracion where id = 1;
  perform public.crear_tareas_inactividad();
  v_n := v_n + public.revisar_vigencia_propuestas();
  v_n := v_n + public.revisar_renovaciones();
  v_n := v_n + public.revisar_momentos_compra();

  -- b. Oportunidades quietas: una vez por cada periodo sin movimiento (la clave lleva la fecha del último).
  if c.aviso_quieta then
    for r in
      select o.id, o.titulo, o.etapa, o.responsable_id, e.nombre as entidad, x.ultimo,
             (v_hoy - (x.ultimo at time zone 'America/Bogota')::date) as dias
      from public.oportunidades o
      join public.entidades e on e.id = o.entidad_id
      cross join lateral (
        select greatest(o.actualizado_en, o.etapa_desde,
          coalesce((select max(ev.creado_en) from public.eventos ev where ev.oportunidad_id = o.id), o.creado_en),
          coalesce((select max(t.hecha_en) from public.tareas t where t.oportunidad_id = o.id), o.creado_en)) as ultimo
      ) x
      where o.etapa not in ('ganada', 'perdida')
        and x.ultimo < now() - make_interval(days => c.dias_sin_actividad)
    loop
      v_texto := 'La oportunidad «' || r.titulo || '» de ' || r.entidad || ' (' || public.etiqueta_etapa(r.etapa)
        || ') lleva ' || r.dias || ' días sin movimiento: ni actividades, ni tareas cumplidas, ni cambio de etapa.'
        || E'\n\nRegistre la última conversación o llame al gerente para reactivarla.';
      if r.responsable_id is not null and public.encolar_aviso_unico(r.responsable_id, 'oportunidad_quieta',
           'quieta:' || r.id || ':' || to_char(r.ultimo, 'YYYYMMDDHH24MISS'),
           'Oportunidad quieta ' || r.dias || ' días · ' || r.entidad, v_texto) then
        v_n := v_n + 1;
      end if;
      for v_dir in select id from public.perfiles where activo and rol in ('director', 'admin') and id is distinct from r.responsable_id loop
        if public.encolar_aviso_unico(v_dir.id, 'oportunidad_quieta',
             'quieta:' || r.id || ':' || to_char(r.ultimo, 'YYYYMMDDHH24MISS'),
             'Oportunidad quieta ' || r.dias || ' días · ' || r.entidad,
             v_texto || E'\nResponsable: ' || coalesce((select coalesce(nullif(nombre, ''), correo) from public.perfiles where id = r.responsable_id), 'sin asignar') || '.') then
          v_n := v_n + 1;
        end if;
      end loop;
    end loop;
  end if;

  -- c. Propuestas enviadas al cliente sin respuesta.
  if c.aviso_sin_respuesta then
    for r in
      select p.id, p.numero, p.enviada_cliente_en, o.id as op_id, o.responsable_id, e.nombre as entidad,
             (v_hoy - (p.enviada_cliente_en at time zone 'America/Bogota')::date) as dias,
             (select ct.nombre from public.contactos ct where ct.entidad_id = e.id and ct.es_gerente limit 1) as gerente
      from public.propuestas p
      join public.oportunidades o on o.id = p.oportunidad_id
      join public.entidades e on e.id = o.entidad_id
      where p.estado = 'aprobada' and p.estado_cliente = 'enviada'
        and o.etapa not in ('ganada', 'perdida')
        and p.enviada_cliente_en < now() - make_interval(days => c.dias_sin_respuesta)
    loop
      if public.encolar_aviso_unico(coalesce(r.responsable_id, (select id from public.perfiles where activo and rol = 'admin' order by creado_en limit 1)),
           'propuesta_sin_respuesta', 'sin_respuesta:' || r.id || ':' || to_char(r.enviada_cliente_en, 'YYYYMMDDHH24MISS'),
           'Propuesta sin respuesta ' || r.dias || ' días · ' || r.numero || ' · ' || r.entidad,
           'La propuesta ' || r.numero || ' se envió a ' || r.entidad || ' hace ' || r.dias
             || ' días y el cliente aún no responde.'
             || case when r.gerente is not null then E'\nGerente: ' || r.gerente || '.' else '' end
             || E'\n\nLlame para resolver dudas y, cuando responda, márquela como aceptada o no aceptada en el CRM.') then
        v_n := v_n + 1;
      end if;
    end loop;
  end if;

  -- d. Resumen del día por persona (solo si tiene algo pendiente).
  if c.aviso_resumen then
    for r in select id from public.perfiles where activo and correo like '%@%' loop
      select string_agg(l, E'\n' order by orden, vence, l) into v_lineas from (
        select 1 as orden, t.vence,
               '• VENCIDA (' || to_char(t.vence, 'DD/MM') || ') ' || t.titulo
                 || coalesce(' — ' || e.nombre, '') as l
        from public.tareas t left join public.entidades e on e.id = t.entidad_id
        where t.responsable_id = r.id and not t.hecha and t.vence < v_hoy
        union all
        select 2, t.vence, '• Hoy: ' || t.titulo || coalesce(' — ' || e.nombre, '')
        from public.tareas t left join public.entidades e on e.id = t.entidad_id
        where t.responsable_id = r.id and not t.hecha and t.vence = v_hoy
        union all
        select 3, null::date, '• Sin próximo paso: ' || e.nombre || ' — ' || o.titulo
        from public.oportunidades o join public.entidades e on e.id = o.entidad_id
        where o.responsable_id = r.id and o.etapa not in ('ganada', 'perdida')
          and not exists (select 1 from public.tareas t where t.oportunidad_id = o.id and not t.hecha)
        limit 60
      ) x;
      if v_lineas is not null then
        if public.encolar_aviso_unico(r.id, 'resumen_diario', 'resumen:' || v_hoy,
             'Su día en el CRM PAIH · ' || to_char(v_hoy, 'DD/MM/YYYY'),
             'Buenos días. Esto es lo que tiene para hoy:' || E'\n\n' || v_lineas) then
          v_n := v_n + 1;
        end if;
      end if;
    end loop;
  end if;
  return v_n;
end $$;

revoke execute on function public.revision_diaria() from public, anon, authenticated;
revoke execute on function public.revisar_momentos_compra() from public, anon, authenticated;
revoke execute on function public.marcar_ultimo_contacto() from public, anon, authenticated;
