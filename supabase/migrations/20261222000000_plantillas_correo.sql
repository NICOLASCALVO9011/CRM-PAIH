-- Plantillas de correo con los datos del cliente.
-- El comercial elige una plantilla en la oportunidad, el CRM llena gerente, entidad, propuesta y firma,
-- y la abre en su propio correo (Gmail, Outlook) para que salga desde su cuenta. Después registra la
-- actividad «Correo» en el historial con el próximo paso.
-- Variables: {{gerente}}, {{gerente_cargo}}, {{entidad}}, {{ciudad}}, {{comercial}}, {{comercial_cargo}},
--            {{propuesta}}, {{valor_mensual}}, {{vigencia}}.
-- El director o el administrador edita las plantillas en Configuración.
-- Ejecutar una sola vez en el SQL Editor de Supabase, después de las migraciones anteriores.

create table if not exists public.plantillas_correo (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (length(trim(nombre)) between 1 and 80),
  etapa text check (etapa in ('prospecto', 'contacto', 'demo', 'propuesta', 'negociacion', 'ganada', 'perdida')),
  asunto text not null check (length(trim(asunto)) between 1 and 200),
  cuerpo text not null check (length(trim(cuerpo)) between 1 and 5000),
  activa boolean not null default true,
  orden integer not null default 0 check (orden between 0 and 999),
  actualizado_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  actualizado_en timestamptz not null default now()
);

alter table public.plantillas_correo enable row level security;
drop policy if exists plantillas_leer on public.plantillas_correo;
create policy plantillas_leer on public.plantillas_correo for select to authenticated using ((select public.es_miembro()));
drop policy if exists plantillas_crear on public.plantillas_correo;
create policy plantillas_crear on public.plantillas_correo for insert to authenticated with check ((select public.puede_aprobar()));
drop policy if exists plantillas_editar on public.plantillas_correo;
create policy plantillas_editar on public.plantillas_correo for update to authenticated
  using ((select public.puede_aprobar())) with check ((select public.puede_aprobar()));
drop policy if exists plantillas_eliminar on public.plantillas_correo;
create policy plantillas_eliminar on public.plantillas_correo for delete to authenticated using ((select public.puede_aprobar()));
revoke all on public.plantillas_correo from anon;

create or replace function public.sellar_plantilla()
returns trigger language plpgsql set search_path = public as $$
begin
  new.actualizado_por := coalesce(auth.uid(), new.actualizado_por);
  new.actualizado_en := now();
  new.nombre := trim(new.nombre);
  new.asunto := trim(new.asunto);
  return new;
end $$;
revoke execute on function public.sellar_plantilla() from public, anon, authenticated;

drop trigger if exists plantilla_sello on public.plantillas_correo;
create trigger plantilla_sello before insert or update on public.plantillas_correo
  for each row execute function public.sellar_plantilla();

-- Plantillas iniciales (solo si la tabla está vacía).
insert into public.plantillas_correo (nombre, etapa, orden, asunto, cuerpo)
select * from (values
  ('Presentación al gerente', 'prospecto', 10,
   'Tableros de gestión para {{entidad}}',
   E'Buenos días, {{gerente}}:\n\nMi nombre es {{comercial}} y le escribo de PAIH. Ayudamos a clínicas y hospitales a ver en un solo tablero de Power BI la facturación, la cartera, la ocupación y los indicadores que hoy se arman a mano cada mes.\n\nMe gustaría mostrarle en 30 minutos cómo se verían los tableros con la información de {{entidad}}. ¿Tiene un espacio esta semana o la próxima?\n\nCordialmente,\n{{comercial}}\n{{comercial_cargo}}'),
  ('Solicitud de demo', 'contacto', 20,
   'Demo de los tableros PAIH para {{entidad}}',
   E'Hola, {{gerente}}:\n\nGracias por su tiempo en nuestra conversación. Como acordamos, le propongo una demo de los tableros con casos parecidos a los de {{entidad}}.\n\n¿Le sirve alguno de estos horarios? Si prefiere, puede invitar a las personas de facturación, cartera o sistemas que quiera que vean la demo.\n\nCordialmente,\n{{comercial}}\n{{comercial_cargo}}'),
  ('Gracias por la demo', 'demo', 30,
   'Resumen de la demo y siguiente paso',
   E'Hola, {{gerente}}:\n\nGracias a usted y a su equipo por el espacio para la demo. En resumen, vimos cómo los tableros PAIH muestran en tiempo real la información de {{entidad}} y cómo se reduce el tiempo de los informes mensuales.\n\nEl siguiente paso es enviarle la propuesta con el paquete y el número de usuarios que conversamos. ¿Hay algo más que quiera que incluyamos?\n\nCordialmente,\n{{comercial}}\n{{comercial_cargo}}'),
  ('Envío de propuesta', 'propuesta', 40,
   'Propuesta {{propuesta}} para {{entidad}}',
   E'Hola, {{gerente}}:\n\nAdjunto la propuesta {{propuesta}} para {{entidad}}. La suscripción es de {{valor_mensual}} al mes y la propuesta está vigente hasta el {{vigencia}}.\n\nQuedo atento a sus comentarios. Con gusto la revisamos juntos en una llamada corta.\n\nCordialmente,\n{{comercial}}\n{{comercial_cargo}}'),
  ('Seguimiento a la propuesta', 'propuesta', 50,
   'Seguimiento a la propuesta {{propuesta}}',
   E'Hola, {{gerente}}:\n\nLe escribo para saber si tuvo oportunidad de revisar la propuesta {{propuesta}}. Si tiene dudas sobre el alcance, los usuarios o la forma de pago, con gusto las resolvemos.\n\nLe recuerdo que la propuesta está vigente hasta el {{vigencia}}.\n\nCordialmente,\n{{comercial}}\n{{comercial_cargo}}'),
  ('Retomar el contacto', 'perdida', 60,
   '¿Retomamos la conversación, {{gerente}}?',
   E'Hola, {{gerente}}:\n\nHace un tiempo conversamos sobre los tableros de gestión para {{entidad}}. Quería saber si el momento ya es mejor para retomar el tema; tenemos novedades que pueden ser útiles para su equipo.\n\n¿Le parece si agendamos una llamada corta?\n\nCordialmente,\n{{comercial}}\n{{comercial_cargo}}')
) as v(nombre, etapa, orden, asunto, cuerpo)
where not exists (select 1 from public.plantillas_correo);
