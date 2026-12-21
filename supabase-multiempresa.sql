-- ============================================================================
-- AGROCHECK · MULTIEMPRESA (antoniofruits + jordifruits)
-- Executa aquest script a Supabase > SQL Editor.
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. Taula d'empreses
create table if not exists public.empreses (
  id bigint generated always as identity primary key,
  slug text not null unique,
  nom text not null,
  actiu boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.empreses (slug, nom, actiu)
values
  ('antoniofruits', 'Antonio Fruits', true),
  ('jordifruits', 'Jordi Fruits', true)
on conflict (slug) do nothing;

-- 2. Vincular administradors (Supabase Auth) a una empresa
create table if not exists public.administradors_empresa (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  empresa_id bigint not null references public.empreses(id) on delete restrict,
  es_admin_principal boolean not null default false,
  created_at timestamptz not null default now()
);

-- 3. Afegir empresa_id a empleats i fitxatges
alter table public.empleats
  add column if not exists empresa_id bigint references public.empreses(id) on delete restrict,
  add column if not exists dni_nie text;

update public.empleats
set empresa_id = (select id from public.empreses where slug = 'antoniofruits')
where empresa_id is null;

alter table public.empleats
  alter column empresa_id set not null;

-- Permetem que el mateix treballador tingui un codi a antoniofruits i un altre a jordifruits,
-- però no dos codis iguals dins la mateixa empresa.
alter table public.empleats drop constraint if exists empleats_codi_key;
drop index if exists public.empleats_codi_key;
create unique index if not exists empleats_empresa_codi_uidx
  on public.empleats (empresa_id, codi);

alter table public.fitxatges
  add column if not exists empresa_id bigint references public.empreses(id) on delete restrict;

update public.fitxatges f
set empresa_id = e.empresa_id
from public.empleats e
where f.empleat_id = e.id and f.empresa_id is null;

alter table public.fitxatges
  alter column empresa_id set not null;

create index if not exists fitxatges_empresa_data_idx
  on public.fitxatges (empresa_id, data_hora desc);

-- Auditoria i configuració automàtica per empresa
alter table public.auditoria_fitxatges
  add column if not exists empresa_id bigint references public.empreses(id) on delete cascade;

create table if not exists public.config_fitxatge_automatic_empresa (
  empresa_id bigint primary key references public.empreses(id) on delete cascade,
  actiu boolean not null default false,
  jornada_mode text not null default 'completa' check (jornada_mode in ('completa', 'mitja')),
  entrada_1 time not null default '08:00',
  sortida_1 time not null default '13:00',
  entrada_2 time default '15:00',
  sortida_2 time default '17:00',
  updated_at timestamptz not null default now()
);

insert into public.config_fitxatge_automatic_empresa (empresa_id, actiu, jornada_mode)
select id, false, 'completa' from public.empreses
on conflict (empresa_id) do nothing;

alter table public.cues_fitxatge_grup
  add column if not exists empresa_id bigint references public.empreses(id) on delete cascade;

-- 4. Helper per obtenir l'empresa de l'administrador autenticat
create or replace function public.mi_empresa_id()
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select empresa_id
  from public.administradors_empresa
  where user_id = auth.uid();
$$;

-- 5. RLS aïllat per empresa
alter table public.empreses enable row level security;
alter table public.administradors_empresa enable row level security;
alter table public.empleats enable row level security;
alter table public.fitxatges enable row level security;
alter table public.auditoria_fitxatges enable row level security;
alter table public.config_fitxatge_automatic_empresa enable row level security;
alter table public.cues_fitxatge_grup enable row level security;

drop policy if exists "Lectura publica empreses actives" on public.empreses;
create policy "Lectura publica empreses actives"
on public.empreses for select to anon, authenticated using (actiu = true);

drop policy if exists "Admin veu el seu perfil" on public.administradors_empresa;
create policy "Admin veu el seu perfil"
on public.administradors_empresa for select to authenticated using (user_id = auth.uid());

drop policy if exists "Lectura publica per verificar connexio" on public.empleats;
drop policy if exists "Administradors consulten empleats" on public.empleats;
create policy "Administradors consulten empleats"
on public.empleats for select to authenticated
using (empresa_id = public.mi_empresa_id());

drop policy if exists "Administradors creen empleats" on public.empleats;
create policy "Administradors creen empleats"
on public.empleats for insert to authenticated
with check (empresa_id = public.mi_empresa_id());

drop policy if exists "Administradors actualitzen empleats" on public.empleats;
create policy "Administradors actualitzen empleats"
on public.empleats for update to authenticated
using (empresa_id = public.mi_empresa_id())
with check (empresa_id = public.mi_empresa_id());

drop policy if exists "Administradors consulten fitxatges" on public.fitxatges;
drop policy if exists "Administradors gestionen fitxatges" on public.fitxatges;
create policy "Administradors gestionen fitxatges"
on public.fitxatges for all to authenticated
using (empresa_id = public.mi_empresa_id())
with check (empresa_id = public.mi_empresa_id());

-- 6. Vista de fitxatges amb slug i nom d'empresa
create or replace view public.vista_fitxatges
with (security_invoker = true)
as
select
  f.id,
  f.data_hora,
  f.tipus,
  f.empresa_id,
  emp.slug as empresa_slug,
  emp.nom as empresa_nom,
  e.nom,
  e.codi
from public.fitxatges f
join public.empleats e on e.id = f.empleat_id
join public.empreses emp on emp.id = f.empresa_id;

-- 7. Fitxatge segons codi + empresa (per defecte antoniofruits si no s'indica)
create or replace function public.registrar_fitxatge_empresa(
  p_codi text,
  p_tipus text,
  p_empresa_slug text default 'antoniofruits'
)
returns table (
  fitxatge_id bigint,
  nom text,
  tipus text,
  data_hora timestamptz,
  empresa_slug text,
  empresa_nom text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empresa public.empreses%rowtype;
  v_empleat public.empleats%rowtype;
  v_ultim_tipus text;
  v_fitxatge public.fitxatges%rowtype;
begin
  if p_tipus not in ('entrada', 'sortida') then
    raise exception 'TIPUS_INVALID';
  end if;

  select * into v_empresa
  from public.empreses
  where slug = lower(trim(coalesce(p_empresa_slug, 'antoniofruits')))
    and actiu = true;

  if not found then
    raise exception 'EMPRESA_INCORRECTA';
  end if;

  select * into v_empleat
  from public.empleats
  where codi = trim(p_codi)
    and empresa_id = v_empresa.id
    and actiu = true;

  if not found then
    raise exception 'CODI_INCORRECTE';
  end if;

  select f.tipus into v_ultim_tipus
  from public.fitxatges f
  where f.empleat_id = v_empleat.id
    and f.empresa_id = v_empresa.id
  order by f.data_hora desc
  limit 1;

  if v_ultim_tipus = p_tipus then
    raise exception 'FITXATGE_DUPLICAT';
  end if;

  insert into public.fitxatges (empleat_id, empresa_id, tipus)
  values (v_empleat.id, v_empresa.id, p_tipus)
  returning * into v_fitxatge;

  return query
  select v_fitxatge.id, v_empleat.nom, v_fitxatge.tipus, v_fitxatge.data_hora, v_empresa.slug, v_empresa.nom;
end;
$$;

-- 8. Portal del treballador filtrat per empresa
create or replace function public.portal_obtenir_registres_empresa(
  p_codi text,
  p_mes date,
  p_empresa_slug text default 'antoniofruits'
)
returns table (
  nom text,
  tipus text,
  data_hora timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empresa public.empreses%rowtype;
  v_empleat public.empleats%rowtype;
begin
  select * into v_empresa
  from public.empreses
  where slug = lower(trim(coalesce(p_empresa_slug, 'antoniofruits')))
    and actiu = true;

  if not found then
    raise exception 'EMPRESA_INCORRECTA';
  end if;

  select * into v_empleat
  from public.empleats
  where codi = trim(p_codi)
    and empresa_id = v_empresa.id
    and actiu = true;

  if not found then
    raise exception 'CODI_INCORRECTE';
  end if;

  return query
  select v_empleat.nom, f.tipus, f.data_hora
  from public.fitxatges f
  where f.empleat_id = v_empleat.id
    and f.empresa_id = v_empresa.id
    and date_trunc('month', f.data_hora at time zone 'Europe/Madrid') = date_trunc('month', p_mes::timestamp)
  order by f.data_hora asc;
end;
$$;

-- 9. Gestió d'empleats per a l'empresa de l'administrador autenticat
create or replace function public.admin_guardar_empleat(
  p_id bigint,
  p_nom text,
  p_codi text,
  p_dni_nie text,
  p_actiu boolean
)
returns setof public.empleats
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empresa_id bigint := public.mi_empresa_id();
begin
  if auth.role() <> 'authenticated' or v_empresa_id is null then
    raise exception 'NO_AUTORITZAT';
  end if;

  if p_id is null then
    return query
    insert into public.empleats (empresa_id, nom, codi, dni_nie, actiu)
    values (v_empresa_id, trim(p_nom), trim(p_codi), nullif(trim(p_dni_nie), ''), coalesce(p_actiu, true))
    returning *;
  else
    return query
    update public.empleats
    set nom = trim(p_nom),
        codi = trim(p_codi),
        dni_nie = nullif(trim(p_dni_nie), ''),
        actiu = coalesce(p_actiu, true)
    where id = p_id and empresa_id = v_empresa_id
    returning *;
  end if;
end;
$$;

create or replace function public.admin_canviar_estat_empleat(
  p_empleat_id bigint,
  p_actiu boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empresa_id bigint := public.mi_empresa_id();
begin
  if auth.role() <> 'authenticated' or v_empresa_id is null then
    raise exception 'NO_AUTORITZAT';
  end if;

  update public.empleats
  set actiu = p_actiu
  where id = p_empleat_id and empresa_id = v_empresa_id;
end;
$$;

-- 10. Editor de jornades aïllat per empresa
create or replace function public.admin_obtenir_jornada_doble(
  p_empleat_id bigint,
  p_data date
)
returns table (
  entrada_1 time,
  sortida_1 time,
  entrada_2 time,
  sortida_2 time
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empresa_id bigint := public.mi_empresa_id();
  v_hores time[];
begin
  if auth.role() <> 'authenticated' or v_empresa_id is null then
    raise exception 'NO_AUTORITZAT';
  end if;

  select array_agg((f.data_hora at time zone 'Europe/Madrid')::time order by f.data_hora asc)
  into v_hores
  from public.fitxatges f
  where f.empleat_id = p_empleat_id
    and f.empresa_id = v_empresa_id
    and (f.data_hora at time zone 'Europe/Madrid')::date = p_data;

  return query
  select v_hores[1], v_hores[2], v_hores[3], v_hores[4];
end;
$$;

create or replace function public.admin_guardar_jornada(
  p_empleat_id bigint,
  p_data date,
  p_hora_entrada time,
  p_hora_sortida time,
  p_motiu text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empresa_id bigint := public.mi_empresa_id();
begin
  if auth.role() <> 'authenticated' or v_empresa_id is null then
    raise exception 'NO_AUTORITZAT';
  end if;

  perform 1 from public.empleats where id = p_empleat_id and empresa_id = v_empresa_id;
  if not found then raise exception 'NO_AUTORITZAT'; end if;

  delete from public.fitxatges
  where empleat_id = p_empleat_id and empresa_id = v_empresa_id
    and (data_hora at time zone 'Europe/Madrid')::date = p_data;

  insert into public.fitxatges (empleat_id, empresa_id, tipus, data_hora) values
    (p_empleat_id, v_empresa_id, 'entrada', ((p_data + p_hora_entrada) at time zone 'Europe/Madrid')),
    (p_empleat_id, v_empresa_id, 'sortida', ((p_data + p_hora_sortida) at time zone 'Europe/Madrid'));

  insert into public.auditoria_fitxatges (empresa_id, empleat_id, data_jornada, accio, motiu, admin_email)
  values (v_empresa_id, p_empleat_id, p_data, 'mitja_jornada', p_motiu, auth.jwt() ->> 'email');
end;
$$;

create or replace function public.admin_guardar_jornada_doble(
  p_empleat_id bigint,
  p_data date,
  p_entrada_1 time,
  p_sortida_1 time,
  p_entrada_2 time,
  p_sortida_2 time,
  p_motiu text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empresa_id bigint := public.mi_empresa_id();
begin
  if auth.role() <> 'authenticated' or v_empresa_id is null then
    raise exception 'NO_AUTORITZAT';
  end if;

  perform 1 from public.empleats where id = p_empleat_id and empresa_id = v_empresa_id;
  if not found then raise exception 'NO_AUTORITZAT'; end if;

  delete from public.fitxatges
  where empleat_id = p_empleat_id and empresa_id = v_empresa_id
    and (data_hora at time zone 'Europe/Madrid')::date = p_data;

  insert into public.fitxatges (empleat_id, empresa_id, tipus, data_hora) values
    (p_empleat_id, v_empresa_id, 'entrada', ((p_data + p_entrada_1) at time zone 'Europe/Madrid')),
    (p_empleat_id, v_empresa_id, 'sortida', ((p_data + p_sortida_1) at time zone 'Europe/Madrid')),
    (p_empleat_id, v_empresa_id, 'entrada', ((p_data + p_entrada_2) at time zone 'Europe/Madrid')),
    (p_empleat_id, v_empresa_id, 'sortida', ((p_data + p_sortida_2) at time zone 'Europe/Madrid'));

  insert into public.auditoria_fitxatges (empresa_id, empleat_id, data_jornada, accio, motiu, admin_email)
  values (v_empresa_id, p_empleat_id, p_data, 'jornada_completa', p_motiu, auth.jwt() ->> 'email');
end;
$$;

create or replace function public.admin_esborrar_jornada(
  p_empleat_id bigint,
  p_data date,
  p_motiu text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empresa_id bigint := public.mi_empresa_id();
begin
  if auth.role() <> 'authenticated' or v_empresa_id is null then
    raise exception 'NO_AUTORITZAT';
  end if;

  delete from public.fitxatges
  where empleat_id = p_empleat_id and empresa_id = v_empresa_id
    and (data_hora at time zone 'Europe/Madrid')::date = p_data;

  insert into public.auditoria_fitxatges (empresa_id, empleat_id, data_jornada, accio, motiu, admin_email)
  values (v_empresa_id, p_empleat_id, p_data, 'esborrar_jornada', p_motiu, auth.jwt() ->> 'email');
end;
$$;

create or replace function public.admin_guardar_jornades_massives_dobles(
  p_empleat_id bigint,
  p_tots_actius boolean,
  p_data_inici date,
  p_data_fi date,
  p_dies_setmana int[],
  p_entrada_1 time,
  p_sortida_1 time,
  p_entrada_2 time,
  p_sortida_2 time,
  p_motiu text
)
returns table (
  jornades_creades int,
  empleats_processats int
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empresa_id bigint := public.mi_empresa_id();
  v_emp record;
  v_dia date;
  v_jornades int := 0;
  v_empleats int := 0;
begin
  if auth.role() <> 'authenticated' or v_empresa_id is null then
    raise exception 'NO_AUTORITZAT';
  end if;

  for v_emp in
    select id from public.empleats
    where empresa_id = v_empresa_id
      and ((p_tots_actius and actiu = true) or (not p_tots_actius and id = p_empleat_id))
  loop
    v_empleats := v_empleats + 1;
    v_dia := p_data_inici;
    while v_dia <= p_data_fi loop
      if extract(dow from v_dia)::int = any(p_dies_setmana) then
        perform public.admin_guardar_jornada_doble(
          v_emp.id, v_dia, p_entrada_1, p_sortida_1, p_entrada_2, p_sortida_2, p_motiu
        );
        v_jornades := v_jornades + 1;
      end if;
      v_dia := v_dia + interval '1 day';
    end loop;
  end loop;

  return query select v_jornades, v_empleats;
end;
$$;

-- 11. Fitxatge en grup per empresa
create or replace function public.iniciar_fitxatge_grup_servidor_empresa(
  p_codi_inici int,
  p_codi_fi int,
  p_tipus text,
  p_empresa_slug text default 'antoniofruits'
)
returns table (
  job_id uuid,
  total_actius int,
  omitits int
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empresa public.empreses%rowtype;
  v_job_id uuid;
  v_emp record;
  v_total_rang int := p_codi_fi - p_codi_inici + 1;
  v_actius int := 0;
  v_correctes int := 0;
  v_errors int := 0;
  v_ultim text;
begin
  select * into v_empresa
  from public.empreses
  where slug = lower(trim(coalesce(p_empresa_slug, 'antoniofruits')))
    and actiu = true;

  if not found then
    raise exception 'EMPRESA_INCORRECTA';
  end if;

  for v_emp in
    select * from public.empleats
    where empresa_id = v_empresa.id
      and codi ~ '^\d+$'
      and codi::int between p_codi_inici and p_codi_fi
      and actiu = true
    order by codi::int asc
  loop
    v_actius := v_actius + 1;
    select tipus into v_ultim
    from public.fitxatges
    where empleat_id = v_emp.id and empresa_id = v_empresa.id
    order by data_hora desc
    limit 1;

    if v_ultim is distinct from p_tipus then
      insert into public.fitxatges (empleat_id, empresa_id, tipus)
      values (v_emp.id, v_empresa.id, p_tipus);
      v_correctes := v_correctes + 1;
    else
      v_errors := v_errors + 1;
    end if;
  end loop;

  insert into public.cues_fitxatge_grup (empresa_id, tipus, estat, total, processats, correctes, errors, omesos)
  values (v_empresa.id, p_tipus, 'completat', v_total_rang, v_actius, v_correctes, v_errors, v_total_rang - v_actius)
  returning cues_fitxatge_grup.job_id into v_job_id;

  return query select v_job_id, v_actius, (v_total_rang - v_actius);
end;
$$;

-- 12. Configuració automàtica per empresa
create or replace function public.admin_obtenir_config_fitxatge_automatic_doble()
returns setof public.config_fitxatge_automatic_empresa
language sql
security definer
set search_path = public
as $$
  select * from public.config_fitxatge_automatic_empresa
  where empresa_id = public.mi_empresa_id();
$$;

create or replace function public.admin_guardar_config_fitxatge_automatic_doble(
  p_actiu boolean,
  p_jornada_mode text,
  p_entrada_1 time,
  p_sortida_1 time,
  p_entrada_2 time,
  p_sortida_2 time
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empresa_id bigint := public.mi_empresa_id();
begin
  if auth.role() <> 'authenticated' or v_empresa_id is null then
    raise exception 'NO_AUTORITZAT';
  end if;

  insert into public.config_fitxatge_automatic_empresa (
    empresa_id, actiu, jornada_mode, entrada_1, sortida_1, entrada_2, sortida_2, updated_at
  ) values (
    v_empresa_id, p_actiu, p_jornada_mode, p_entrada_1, p_sortida_1, p_entrada_2, p_sortida_2, now()
  )
  on conflict (empresa_id) do update set
    actiu = excluded.actiu,
    jornada_mode = excluded.jornada_mode,
    entrada_1 = excluded.entrada_1,
    sortida_1 = excluded.sortida_1,
    entrada_2 = excluded.entrada_2,
    sortida_2 = excluded.sortida_2,
    updated_at = now();
end;
$$;

-- 13. Permisos
grant usage on schema public to anon, authenticated;
grant select on table public.empreses to anon, authenticated;
grant select on table public.administradors_empresa to authenticated;
grant select, insert, update on table public.empleats to authenticated;
grant select, insert, update, delete on table public.fitxatges to authenticated;
grant select on table public.vista_fitxatges to authenticated;

grant execute on function public.registrar_fitxatge_empresa(text, text, text) to anon, authenticated;
grant execute on function public.portal_obtenir_registres_empresa(text, date, text) to anon, authenticated;
grant execute on function public.iniciar_fitxatge_grup_servidor_empresa(int, int, text, text) to anon, authenticated;
grant execute on function public.estat_fitxatge_grup_servidor(uuid) to anon, authenticated;
grant execute on function public.cancel_lar_fitxatge_grup_servidor(uuid) to anon, authenticated;

grant execute on function public.admin_guardar_empleat(bigint, text, text, text, boolean) to authenticated;
grant execute on function public.admin_canviar_estat_empleat(bigint, boolean) to authenticated;
grant execute on function public.admin_obtenir_jornada_doble(bigint, date) to authenticated;
grant execute on function public.admin_guardar_jornada(bigint, date, time, time, text) to authenticated;
grant execute on function public.admin_guardar_jornada_doble(bigint, date, time, time, time, time, text) to authenticated;
grant execute on function public.admin_esborrar_jornada(bigint, date, text) to authenticated;
grant execute on function public.admin_guardar_jornades_massives_dobles(bigint, boolean, date, date, int[], time, time, time, time, text) to authenticated;
grant execute on function public.admin_obtenir_config_fitxatge_automatic_doble() to authenticated;
grant execute on function public.admin_guardar_config_fitxatge_automatic_doble(boolean, text, time, time, time, time) to authenticated;

notify pgrst, 'reload schema';

-- ============================================================================
-- ASSIGNAR ADMINISTRADORS A CADA EMPRESA (DESCOMENTA I AJUSTA ELS CORREUS)
-- ============================================================================
-- insert into public.administradors_empresa (user_id, email, empresa_id, es_admin_principal)
-- select id, email, (select id from public.empreses where slug = 'antoniofruits'), true
-- from auth.users where email = 'admin@antoniofruits.com'
-- on conflict (user_id) do update set empresa_id = excluded.empresa_id;
--
-- insert into public.administradors_empresa (user_id, email, empresa_id, es_admin_principal)
-- select id, email, (select id from public.empreses where slug = 'jordifruits'), true
-- from auth.users where email = 'admin@jordifruits.com'
-- on conflict (user_id) do update set empresa_id = excluded.empresa_id;
