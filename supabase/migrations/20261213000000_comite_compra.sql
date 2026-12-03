-- Comité de compra: quiénes de la entidad participan en cada oportunidad.
-- Ejecutar después de 20261212000000_guia_etapas.sql.
--
-- En clínicas y hospitales decide un grupo (gerente, financiero, sistemas, calidad…). Cada oportunidad
-- guarda sus participantes con su papel y su postura. El CRM:
--  * agrega solo al gerente de la entidad al crear la oportunidad (y a las abiertas que ya existen);
--  * agrega solo a quien se registra en una actividad;
--  * muestra la fecha del último contacto con cada participante y alerta si hay uno solo o falta quien decide.

create table if not exists public.oportunidad_contactos (
  oportunidad_id uuid not null references public.oportunidades (id) on delete cascade,
  contacto_id uuid not null references public.contactos (id) on delete cascade,
  papel text not null default 'influye' check (papel in ('decide', 'firma', 'influye', 'tecnico', 'usuario')),
  postura text not null default 'sin_conocer' check (postura in ('a_favor', 'neutral', 'en_contra', 'sin_conocer')),
  nota text not null default '' check (length(nota) <= 500),
  creado_en timestamptz not null default now(),
  primary key (oportunidad_id, contacto_id)
);
create index if not exists oportunidad_contactos_contacto_idx on public.oportunidad_contactos (contacto_id);

alter table public.oportunidad_contactos enable row level security;
drop policy if exists comite_todo on public.oportunidad_contactos;
create policy comite_todo on public.oportunidad_contactos for all to authenticated
  using ((select public.es_miembro())) with check ((select public.es_miembro()));

-- El contacto debe ser de la misma entidad que la oportunidad.
create or replace function public.validar_participante()
returns trigger language plpgsql set search_path = public as $$
begin
  if not exists (
    select 1 from public.oportunidades o join public.contactos c on c.entidad_id = o.entidad_id
    where o.id = new.oportunidad_id and c.id = new.contacto_id
  ) then
    raise exception 'El contacto no pertenece a la entidad de esta oportunidad' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists participante_validar on public.oportunidad_contactos;
create trigger participante_validar before insert or update on public.oportunidad_contactos
  for each row execute function public.validar_participante();

-- Papel sugerido según el rol de compra del contacto.
create or replace function public.papel_sugerido(p_rol text, p_gerente boolean)
returns text language sql immutable as $$
  select case when p_gerente or p_rol = 'gerente' then 'firma'
              when p_rol = 'decisor' then 'decide'
              when p_rol = 'tecnico' then 'tecnico'
              else 'influye' end
$$;

-- Al crear la oportunidad, entra el gerente.
create or replace function public.agregar_gerente_oportunidad()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.oportunidad_contactos (oportunidad_id, contacto_id, papel)
  select new.id, c.id, 'firma' from public.contactos c where c.entidad_id = new.entidad_id and c.es_gerente
  on conflict do nothing;
  return null;
end $$;
drop trigger if exists oportunidad_gerente on public.oportunidades;
create trigger oportunidad_gerente after insert on public.oportunidades
  for each row execute function public.agregar_gerente_oportunidad();

-- Quien aparece en una actividad entra al comité.
create or replace function public.agregar_participante_actividad()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.contacto_id is null then return null; end if;
  insert into public.oportunidad_contactos (oportunidad_id, contacto_id, papel)
  select new.oportunidad_id, c.id, public.papel_sugerido(c.rol_compra, c.es_gerente)
  from public.contactos c where c.id = new.contacto_id
  on conflict do nothing;
  return null;
end $$;
drop trigger if exists evento_participante on public.eventos;
create trigger evento_participante after insert on public.eventos
  for each row execute function public.agregar_participante_actividad();

revoke execute on function public.agregar_gerente_oportunidad() from public, anon, authenticated;
revoke execute on function public.agregar_participante_actividad() from public, anon, authenticated;

-- Oportunidades abiertas que ya existen: entra el gerente y quienes ya aparecen en sus actividades.
insert into public.oportunidad_contactos (oportunidad_id, contacto_id, papel)
select o.id, c.id, 'firma'
from public.oportunidades o join public.contactos c on c.entidad_id = o.entidad_id and c.es_gerente
where o.etapa not in ('ganada', 'perdida')
on conflict do nothing;
insert into public.oportunidad_contactos (oportunidad_id, contacto_id, papel)
select distinct e.oportunidad_id, c.id, public.papel_sugerido(c.rol_compra, c.es_gerente)
from public.eventos e join public.contactos c on c.id = e.contacto_id
join public.oportunidades o on o.id = e.oportunidad_id and o.entidad_id = c.entidad_id
on conflict do nothing;

-- Participantes con la fecha de su último contacto registrado en esta oportunidad.
create or replace view public.comite_compra
with (security_invoker = true) as
select oc.oportunidad_id, oc.contacto_id, oc.papel, oc.postura, oc.nota, oc.creado_en,
       c.nombre, c.cargo, c.correo, c.telefono, c.es_gerente,
       (select max(e.creado_en) from public.eventos e
         where e.oportunidad_id = oc.oportunidad_id and e.contacto_id = oc.contacto_id) as ultimo_contacto
from public.oportunidad_contactos oc
join public.contactos c on c.id = oc.contacto_id;

grant select on public.comite_compra to authenticated;
