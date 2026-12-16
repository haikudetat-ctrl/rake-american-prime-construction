-- Proposal builder (Dec 16): proposals written by hand, for work the roofing
-- price list can't price (windows, capping, siding, repairs, power washing).
--
-- A custom proposal has no measurements and no catalog. Its `options` are the
-- sections of the estimate, each a list of line items the office typed (or
-- picked from the saved items below) with its own description, quantity and
-- price. The homeowner either takes every section or picks one, signs, and an
-- optional co-signer signs with them. PDFs (the contract, a measurement
-- report) can be attached and travel with the proposal.
--
-- Sending is unchanged (send_proposal): the app fingerprints what it will
-- show, attachments included. Signing a custom proposal has its own function
-- because the total is the sections' sum, not one option's price.

alter table public.proposals
  add column kind text not null default 'roofing' check (kind in ('roofing', 'custom')),
  add column title text,
  -- custom only: {choose: 'all' | 'one', showLinePrices, cosigner: {name, email} | null,
  --               attachments: [{id, name, path, bytes, pages, sha256}]}
  add column doc jsonb not null default '{}',
  alter column catalog_version_id drop not null;
alter table public.proposals
  add constraint proposals_roofing_has_catalog check (kind = 'custom' or catalog_version_id is not null);

alter table public.proposal_signatures
  add column cosigner_name text,
  add column cosigner_signature_path text,
  add column customer_notes text;

-- Line items the office reuses: name, the description the homeowner reads, a
-- usual price. Picking one copies it onto the proposal; later edits to the
-- saved item never change a proposal already written.
create table public.proposal_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  name text not null check (length(trim(name)) between 1 and 120),
  description text not null default '' check (length(description) <= 2000),
  unit text not null default 'each' check (length(unit) <= 20),
  unit_cents int not null default 0 check (unit_cents >= 0),
  archived_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index proposal_items_name on public.proposal_items(company_id, lower(name)) where archived_at is null;
create trigger proposal_items_touch before update on public.proposal_items for each row execute function app.touch_updated_at();

-- A starting point for a kind of job: the title and sections of a proposal,
-- saved under a name.
create table public.proposal_templates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  name text not null check (length(trim(name)) between 1 and 120),
  title text,
  sections jsonb not null,
  choose text not null default 'all' check (choose in ('all', 'one')),
  archived_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index proposal_templates_company on public.proposal_templates(company_id, created_at desc) where archived_at is null;

alter table public.proposal_items enable row level security;
alter table public.proposal_templates enable row level security;
revoke all on public.proposal_items, public.proposal_templates from anon, authenticated;
grant select on public.proposal_items, public.proposal_templates to authenticated;
grant all on public.proposal_items, public.proposal_templates to service_role;
create policy proposal_items_staff_read on public.proposal_items for select to authenticated
  using (app.is_staff() and company_id = app.current_company_id());
create policy proposal_templates_staff_read on public.proposal_templates for select to authenticated
  using (app.is_staff() and company_id = app.current_company_id());

-- Attached PDFs, private. Read through the app, by staff or by the link token.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('proposal-files', 'proposal-files', false, 20971520, array['application/pdf'])
    on conflict (id) do nothing;
  end if;
end;
$$;

-- Saved items and templates ------------------------------------------------------------

-- Saves a line item under its name; the same name again updates it.
create function public.save_proposal_item(p_name text, p_description text, p_unit text, p_unit_cents int) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := app.require_staff();
  v_name text := trim(coalesce(p_name, ''));
  v_id uuid;
begin
  if v_name = '' then raise exception 'name the item'; end if;
  if coalesce(p_unit_cents, 0) < 0 then raise exception 'the price cannot be negative'; end if;
  update public.proposal_items set
    name = v_name, description = left(coalesce(p_description, ''), 2000),
    unit = coalesce(nullif(trim(coalesce(p_unit, '')), ''), 'each'), unit_cents = coalesce(p_unit_cents, 0)
  where company_id = v_company and lower(name) = lower(v_name) and archived_at is null
  returning id into v_id;
  if v_id is null then
    insert into public.proposal_items (company_id, name, description, unit, unit_cents, created_by)
    values (v_company, v_name, left(coalesce(p_description, ''), 2000),
            coalesce(nullif(trim(coalesce(p_unit, '')), ''), 'each'), coalesce(p_unit_cents, 0), auth.uid())
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

create function public.archive_proposal_item(p_item_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := app.require_staff();
begin
  update public.proposal_items set archived_at = now() where id = p_item_id and company_id = v_company and archived_at is null;
  if not found then raise exception 'item not found' using errcode = 'P0002'; end if;
end;
$$;

-- Saves a custom proposal's title and sections as a template.
create function public.save_proposal_template(p_proposal_id uuid, p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := app.require_staff();
  v_proposal public.proposals;
  v_id uuid;
begin
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'name the template'; end if;
  select * into v_proposal from public.proposals where id = p_proposal_id and company_id = v_company;
  if v_proposal.id is null then raise exception 'proposal not found' using errcode = 'P0002'; end if;
  if v_proposal.kind <> 'custom' then raise exception 'only a proposal built by hand can be a template'; end if;
  insert into public.proposal_templates (company_id, name, title, sections, choose, created_by)
  values (v_company, trim(p_name), v_proposal.title, v_proposal.options,
          case when v_proposal.doc ->> 'choose' = 'one' then 'one' else 'all' end, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create function public.archive_proposal_template(p_template_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := app.require_staff();
begin
  update public.proposal_templates set archived_at = now() where id = p_template_id and company_id = v_company and archived_at is null;
  if not found then raise exception 'template not found' using errcode = 'P0002'; end if;
end;
$$;

-- Drafts ---------------------------------------------------------------------------------

-- Server only: store a custom proposal (new, or a change to a draft). The app
-- has validated the sections and added up every price; the caller has checked
-- the actor is staff of this company.
create function public.save_custom_proposal(
  p_company_id uuid,
  p_actor uuid,
  p_lead_id uuid,
  p_proposal_id uuid,
  p_title text,
  p_sections jsonb,
  p_doc jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_proposal_id;
begin
  if not exists (select 1 from public.leads where id = p_lead_id and company_id = p_company_id) then
    raise exception 'lead not found' using errcode = 'P0002';
  end if;
  if jsonb_typeof(p_sections) <> 'array' or jsonb_typeof(p_doc) <> 'object' then raise exception 'that is not a proposal'; end if;
  if exists (select 1 from jsonb_array_elements(p_sections) s
             where coalesce(s ->> 'systemId', '') = '' or (s ->> 'priceCents') is null or (s ->> 'priceCents')::int < 0) then
    raise exception 'every section needs an id and a price';
  end if;

  if v_id is null then
    insert into public.proposals (
      company_id, lead_id, number, kind, title, catalog_version_id, needs_confirmation,
      measurement, inputs, options, addons, warnings, doc, created_by
    ) values (
      p_company_id, p_lead_id, app.next_number(p_company_id, 'proposal'), 'custom', nullif(trim(coalesce(p_title, '')), ''), null, false,
      '{}', '{}', p_sections, '[]', '[]', p_doc, p_actor
    ) returning id into v_id;
    insert into public.lead_events (company_id, lead_id, kind, body, actor_id)
    values (p_company_id, p_lead_id, 'note', 'Proposal drafted', p_actor);
  else
    update public.proposals set title = nullif(trim(coalesce(p_title, '')), ''), options = p_sections, doc = p_doc
    where id = v_id and company_id = p_company_id and lead_id = p_lead_id and kind = 'custom' and status = 'draft';
    if not found then raise exception 'only a draft can be changed; make a new version instead'; end if;
  end if;
  return v_id;
end;
$$;

-- Copying a sent proposal into a new draft now carries the custom fields too.
create or replace function public.revise_proposal(p_proposal_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := app.require_staff();
  v_old public.proposals;
  v_id uuid;
begin
  select * into v_old from public.proposals where id = p_proposal_id and company_id = v_company;
  if v_old.id is null then raise exception 'proposal not found' using errcode = 'P0002'; end if;
  if v_old.status = 'draft' then raise exception 'this proposal is still a draft: change it directly'; end if;
  if v_old.status = 'signed' then raise exception 'a signed proposal cannot be changed'; end if;
  insert into public.proposals (
    company_id, lead_id, number, kind, title, doc, catalog_version_id, needs_confirmation, measurement_id,
    measurement, inputs, options, addons, warnings, created_by, replaces_id
  ) values (
    v_company, v_old.lead_id, app.next_number(v_company, 'proposal'), v_old.kind, v_old.title, v_old.doc,
    v_old.catalog_version_id, v_old.needs_confirmation,
    v_old.measurement_id, v_old.measurement, v_old.inputs, v_old.options, v_old.addons, v_old.warnings, auth.uid(), v_old.id
  ) returning id into v_id;
  insert into public.proposal_costs (proposal_id, company_id, breakdown)
  select v_id, company_id, breakdown from public.proposal_costs where proposal_id = v_old.id;
  return v_id;
end;
$$;

-- Signing --------------------------------------------------------------------------------

-- Homeowner (server only, by token) signs a custom proposal. The total comes
-- from the stored sections: all of them, or the one chosen when the proposal
-- offers alternatives. A proposal with a co-signer needs both signatures.
create function public.sign_custom_proposal(
  p_token text,
  p_section_id text,
  p_signer_name text,
  p_signature_path text,
  p_cosigner_name text,
  p_cosigner_signature_path text,
  p_customer_notes text,
  p_ip text,
  p_user_agent text,
  p_content_hash text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_proposal public.proposals;
  v_lead public.leads;
  v_sections jsonb;
  v_total int;
  v_name text;
  v_option jsonb;
  v_job uuid;
  v_has_cosigner boolean;
begin
  select * into v_proposal from public.proposals where public_token = p_token for update;
  if v_proposal.id is null then raise exception 'proposal not found' using errcode = 'P0002'; end if;
  if v_proposal.kind <> 'custom' then raise exception 'proposal not found' using errcode = 'P0002'; end if;
  if v_proposal.status = 'signed' then raise exception 'this proposal is already signed'; end if;
  if v_proposal.status <> 'sent' then raise exception 'this proposal is no longer open; ask us for the current one'; end if;
  if v_proposal.expires_at < now() then raise exception 'this proposal has expired; ask us for an updated one'; end if;
  if p_content_hash is distinct from v_proposal.content_hash then
    raise exception 'this proposal changed since the page was opened; reload it';
  end if;
  if length(trim(coalesce(p_signer_name, ''))) < 2 then raise exception 'type your full name'; end if;

  v_has_cosigner := length(trim(coalesce(v_proposal.doc -> 'cosigner' ->> 'name', ''))) > 0;
  if v_has_cosigner and (length(trim(coalesce(p_cosigner_name, ''))) < 2 or p_cosigner_signature_path is null) then
    raise exception 'this proposal needs both signatures';
  end if;

  if v_proposal.doc ->> 'choose' = 'one' and jsonb_array_length(v_proposal.options) > 1 then
    select jsonb_agg(s) into v_sections from jsonb_array_elements(v_proposal.options) s where s ->> 'systemId' = p_section_id;
    if v_sections is null then raise exception 'choose one of the options'; end if;
  else
    v_sections := v_proposal.options;
  end if;
  select coalesce(sum((s ->> 'priceCents')::int), 0) into v_total from jsonb_array_elements(v_sections) s;
  if v_total <= 0 then raise exception 'this proposal has no price yet; ask us for an updated one'; end if;

  v_name := coalesce(
    case when jsonb_array_length(v_sections) = 1 then v_sections -> 0 ->> 'name' end,
    v_proposal.title,
    (select string_agg(s ->> 'name', ', ') from jsonb_array_elements(v_sections) s));
  v_option := jsonb_build_object('systemId', case when jsonb_array_length(v_sections) = 1 then v_sections -> 0 ->> 'systemId' else 'all' end,
    'name', v_name, 'brand', '', 'tierLabel', '', 'warranty', '', 'priceCents', v_total, 'sections', v_sections);

  insert into public.proposal_signatures (
    company_id, proposal_id, system_id, option, addons, total_cents, signer_name, signature_path,
    cosigner_name, cosigner_signature_path, customer_notes, ip, user_agent, content_hash
  ) values (
    v_proposal.company_id, v_proposal.id, v_option ->> 'systemId', v_option, '[]', v_total, trim(p_signer_name), p_signature_path,
    case when v_has_cosigner then trim(p_cosigner_name) end, case when v_has_cosigner then p_cosigner_signature_path end,
    nullif(left(trim(coalesce(p_customer_notes, '')), 2000), ''), left(p_ip, 100), left(p_user_agent, 500), v_proposal.content_hash
  );
  update public.proposals set status = 'signed', signed_at = now() where id = v_proposal.id;

  select * into v_lead from public.leads where id = v_proposal.lead_id for update;
  if v_lead.stage <> 'won' then
    update public.leads set stage = 'won', stage_changed_at = now(), lost_reason = null where id = v_lead.id;
    insert into public.lead_events (company_id, lead_id, kind, from_stage, to_stage, body)
    values (v_lead.company_id, v_lead.id, 'stage', v_lead.stage, 'won', 'Signed online');
  end if;
  insert into public.lead_events (company_id, lead_id, kind, body)
  values (v_lead.company_id, v_lead.id, 'note',
          format('Proposal #%s signed by %s: %s, $%s', v_proposal.number,
                 concat_ws(' and ', trim(p_signer_name), case when v_has_cosigner then trim(p_cosigner_name) end),
                 v_name, to_char(v_total / 100.0, 'FM999,999,990.00')));

  -- The crew's copy: what is being done, never what it costs.
  insert into public.roofing_jobs (
    company_id, lead_id, proposal_id, customer_name, customer_phone, address, lat, lng,
    system_name, scope, total_cents
  ) values (
    v_lead.company_id, v_lead.id, v_proposal.id, v_lead.name, v_lead.phone, v_lead.address, v_lead.lat, v_lead.lng,
    left(v_name, 200),
    jsonb_build_object('measurement', '{}'::jsonb, 'addons', '[]'::jsonb,
      'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i ->> 'name', 'qty', i -> 'qty', 'unit', i ->> 'unit')), '[]')
                from jsonb_array_elements(v_sections) s, jsonb_array_elements(s -> 'items') i
                where i ->> 'kind' = 'item')),
    v_total
  ) returning id into v_job;

  perform app.notify_staff(v_lead.company_id, 'proposal_signed',
    jsonb_build_object('proposal_id', v_proposal.id, 'lead_id', v_lead.id, 'name', v_lead.name,
                       'option', v_name, 'total_cents', v_total),
    'signed:' || v_proposal.id);
  if v_lead.email is not null then
    perform app.enqueue(v_lead.company_id, 'email', 'proposal_signed',
      jsonb_build_object('to', v_lead.email, 'proposal_id', v_proposal.id), 'signed:' || v_proposal.id || ':homeowner');
  end if;
  return v_job;
end;
$$;

-- The roofing signer refuses a custom proposal: its total is not one option's price.
create or replace function app.refuse_custom_on_roofing_sign() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.proposals p where p.id = new.proposal_id and p.kind = 'custom')
     and new.option -> 'sections' is null then
    raise exception 'this proposal is signed on its own page; reload it';
  end if;
  return new;
end;
$$;
create trigger proposal_signatures_kind before insert on public.proposal_signatures
  for each row execute function app.refuse_custom_on_roofing_sign();

-- Grants -----------------------------------------------------------------------------------

revoke execute on function
  public.save_proposal_item(text, text, text, int),
  public.archive_proposal_item(uuid),
  public.save_proposal_template(uuid, text),
  public.archive_proposal_template(uuid),
  public.save_custom_proposal(uuid, uuid, uuid, uuid, text, jsonb, jsonb),
  public.sign_custom_proposal(text, text, text, text, text, text, text, text, text, text)
from public, anon;
revoke execute on function
  public.save_custom_proposal(uuid, uuid, uuid, uuid, text, jsonb, jsonb),
  public.sign_custom_proposal(text, text, text, text, text, text, text, text, text, text)
from authenticated;
grant execute on function
  public.save_proposal_item(text, text, text, int),
  public.archive_proposal_item(uuid),
  public.save_proposal_template(uuid, text),
  public.archive_proposal_template(uuid)
to authenticated;
grant execute on function
  public.save_proposal_item(text, text, text, int),
  public.archive_proposal_item(uuid),
  public.save_proposal_template(uuid, text),
  public.archive_proposal_template(uuid),
  public.save_custom_proposal(uuid, uuid, uuid, uuid, text, jsonb, jsonb),
  public.sign_custom_proposal(text, text, text, text, text, text, text, text, text, text)
to service_role;
