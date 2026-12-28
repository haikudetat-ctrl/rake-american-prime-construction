-- Texting consent (Dec 28).
--
-- Twilio rejected the Customer Care texting registration: the forms asked for
-- consent to "calls and texts ... and follow-ups such as feedback requests and
-- referral offers", which is wider than a customer care campaign, and the
-- dumpster form had no texting box at all. Now:
--
--   1. A customer text needs a ticked texting box. Roofing leads keep it in
--      leads.contact_consent_at/_text (that column now means texts only; the
--      form asks about calls separately and stores nothing for them). Dumpster
--      requests get rental_requests.text_consent_at/_text. Nobody is backfilled:
--      no box was ticked before, so no one counts as agreeing.
--   2. An inbox reply also goes to a number that texted us first: they started
--      the conversation.
--   3. The referral program moves to email: the invite (with an unsubscribe
--      link), the reward earned and the reward paid. No referral texts at all.
--   4. When the homeowner can't be texted, the feedback request goes by email.
--
-- app.may_text decides, and every place that queues a customer text asks it.
-- The outbox drain asks again before sending (public.may_text_customer).

alter table public.rental_requests
  add column text_consent_at timestamptz,
  add column text_consent_text text;

comment on column public.leads.contact_consent_at is
  'When the homeowner ticked the texting box (texts only since Dec 28; calls are not a checkbox).';
comment on column public.rental_requests.text_consent_at is
  'When the customer ticked the texting box on the dumpster request form.';

-- Who may get a customer text ----------------------------------------------------------

create function app.may_text(p_company uuid, p_phone text, p_reply boolean default false) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_phone is not null
    and not exists (
      select 1 from public.sms_opt_outs o
      where o.company_id = p_company and o.phone = p_phone and o.opted_in_at is null)
    and (
      exists (select 1 from public.leads l
              where l.company_id = p_company and l.phone = p_phone and l.contact_consent_at is not null)
      or exists (select 1 from public.rental_requests r
                 where r.company_id = p_company and r.phone = p_phone and r.text_consent_at is not null)
      or (p_reply and exists (select 1 from public.messages m
                              where m.company_id = p_company and m.phone = p_phone and m.direction = 'in'))
    )
$$;

-- For the outbox drain (service role only).
create function public.may_text_customer(p_company uuid, p_phone text, p_reply boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.may_text(p_company, p_phone, p_reply)
$$;

-- For the office screens: may this number get a text from us?
create function public.can_text(p_phone text, p_reply boolean default false) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_staff() and app.may_text(app.current_company_id(), p_phone, p_reply)
$$;

-- Email opt-outs (referral emails are marketing) ---------------------------------------

create table public.email_opt_outs (
  company_id uuid not null references public.companies(id),
  email text not null check (email = lower(email)),
  opted_out_at timestamptz not null default now(),
  primary key (company_id, email)
);
alter table public.email_opt_outs enable row level security;
revoke all on public.email_opt_outs from anon, authenticated;
grant select on public.email_opt_outs to authenticated;
grant all on public.email_opt_outs to service_role;
create policy email_opt_outs_staff_read on public.email_opt_outs for select to authenticated
  using (app.is_staff() and company_id = app.current_company_id());

-- From the unsubscribe link in a referral email (server only, by the feedback token).
create function public.unsubscribe_referral_emails(p_token text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_care public.aftercare;
  v_email text;
begin
  select * into v_care from public.aftercare where token = p_token;
  if v_care.job_id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  select lower(trim(email)) into v_email from public.leads where id = v_care.lead_id;
  if nullif(v_email, '') is null then return false; end if;
  insert into public.email_opt_outs (company_id, email) values (v_care.company_id, v_email)
  on conflict do nothing;
  insert into public.lead_events (company_id, lead_id, kind, body)
  values (v_care.company_id, v_care.lead_id, 'note', 'Unsubscribed from referral emails');
  return true;
end;
$$;

-- Dumpster request: the texting box --------------------------------------------------
-- As 20261123153000_request_emails left it, plus p_text_consent.

drop function public.submit_rental_request(text, text, text, text, text, text, text, double precision, double precision, text, date, int, text, text);

create function public.submit_rental_request(
  p_slug text,
  p_contact_name text,
  p_company_name text,
  p_phone text,
  p_email text,
  p_address text,
  p_area text,
  p_lat double precision,
  p_lng double precision,
  p_place_id text,
  p_requested_date date,
  p_size_yards int,
  p_notes text,
  p_submitter_hash text,
  p_text_consent text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_link public.request_links;
  v_id uuid;
  v_recent int;
  v_staff record;
  v_email record;
begin
  select l.* into v_link from public.request_links l
  join public.brands b on b.id = l.brand_id
  where l.slug = p_slug and l.is_active and b.kind = 'dumpster';
  if v_link.id is null then
    raise exception 'unknown request link' using errcode = 'P0002';
  end if;

  if p_requested_date < app.company_today(v_link.company_id) then
    raise exception 'requested date is in the past' using errcode = '22023';
  end if;

  select count(*) into v_recent from public.rental_requests
  where submitter_hash = p_submitter_hash and created_at > now() - interval '1 hour';
  if v_recent >= 5 then
    raise exception 'rate limited' using errcode = 'P0001', hint = 'rate_limited';
  end if;

  insert into public.rental_requests (
    company_id, request_link_id, contact_name, company_name, phone, email, address, area,
    lat, lng, place_id, requested_date, size_yards, notes, submitter_hash,
    text_consent_at, text_consent_text
  ) values (
    v_link.company_id, v_link.id, p_contact_name, nullif(p_company_name, ''), p_phone,
    nullif(p_email, ''), p_address, nullif(p_area, ''), p_lat, p_lng, nullif(p_place_id, ''),
    p_requested_date, p_size_yards, nullif(p_notes, ''), p_submitter_hash,
    case when nullif(p_text_consent, '') is not null then now() end, nullif(p_text_consent, '')
  ) returning id into v_id;

  perform app.emit(v_link.company_id, 'rental_request', v_id, 'request_submitted');

  for v_staff in
    select p.phone, p.locale from public.memberships m
    join public.profiles p on p.user_id = m.user_id
    where m.company_id = v_link.company_id and m.is_active
      and m.role in ('owner', 'office') and p.phone is not null
  loop
    perform app.enqueue(
      v_link.company_id, 'sms', 'request_received',
      jsonb_build_object(
        'to', v_staff.phone, 'locale', v_staff.locale, 'request_id', v_id,
        'name', coalesce(nullif(p_company_name, ''), p_contact_name),
        'date', p_requested_date, 'address', p_address
      ),
      'request:' || v_id || ':notify:' || v_staff.phone
    );
  end loop;

  for v_email in
    select u.email, p.locale from public.memberships m
    join auth.users u on u.id = m.user_id
    left join public.profiles p on p.user_id = m.user_id
    where m.company_id = v_link.company_id and m.is_active
      and m.role in ('owner', 'office') and nullif(trim(u.email), '') is not null
  loop
    perform app.enqueue(
      v_link.company_id, 'email', 'request_received',
      jsonb_build_object(
        'to', v_email.email, 'locale', coalesce(v_email.locale, 'en'), 'request_id', v_id,
        'name', coalesce(nullif(p_company_name, ''), p_contact_name),
        'contact', p_contact_name, 'phone', p_phone, 'email', nullif(p_email, ''),
        'date', p_requested_date, 'address', p_address, 'notes', nullif(p_notes, '')
      ),
      'request:' || v_id || ':notify:' || lower(v_email.email)
    );
  end loop;

  return v_id;
end;
$$;

-- Dumpster booking: text only with consent ---------------------------------------------
-- As 20261123153000_request_emails left it, with the text behind app.may_text.

create or replace function public.approve_request(
  p_request_id uuid,
  p_customer_id uuid,
  p_drop_date date,
  p_driver_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := app.require_staff();
  v_req public.rental_requests;
  v_customer uuid := p_customer_id;
  v_site uuid;
  v_rental uuid;
begin
  select * into v_req from public.rental_requests
  where id = p_request_id and company_id = v_company for update;
  if v_req.id is null then raise exception 'request not found'; end if;
  if v_req.status <> 'pending' then raise exception 'request already %', v_req.status; end if;

  if v_customer is null then
    insert into public.customers (company_id, name, billing_email, phone)
    values (v_company, coalesce(v_req.company_name, v_req.contact_name), v_req.email, v_req.phone)
    returning id into v_customer;
  elsif not exists (select 1 from public.customers where id = v_customer and company_id = v_company) then
    raise exception 'customer not found';
  end if;

  if not exists (
    select 1 from public.customer_contacts where customer_id = v_customer and phone = v_req.phone
  ) then
    insert into public.customer_contacts (company_id, customer_id, name, phone, email)
    values (v_company, v_customer, v_req.contact_name, v_req.phone, v_req.email);
  end if;

  insert into public.sites (company_id, customer_id, address, area, lat, lng, place_id)
  values (v_company, v_customer, v_req.address, v_req.area, v_req.lat, v_req.lng, v_req.place_id)
  returning id into v_site;

  v_rental := app.create_rental_internal(
    v_company, v_customer, v_site, coalesce(p_drop_date, v_req.requested_date),
    p_driver_id, v_req.size_yards, v_req.id, v_req.notes
  );

  update public.rental_requests
  set status = 'approved', customer_id = v_customer, rental_id = v_rental,
      decided_by = auth.uid(), decided_at = now()
  where id = v_req.id;

  if app.may_text(v_company, v_req.phone) then
    perform app.enqueue(
      v_company, 'sms', 'request_approved',
      jsonb_build_object('to', v_req.phone, 'date', coalesce(p_drop_date, v_req.requested_date),
                         'address', v_req.address, 'rental_id', v_rental),
      'request:' || v_req.id || ':approved'
    );
  end if;
  if nullif(trim(coalesce(v_req.email, '')), '') is not null then
    perform app.enqueue(
      v_company, 'email', 'request_approved',
      jsonb_build_object('to', trim(v_req.email), 'name', v_req.contact_name,
                         'date', coalesce(p_drop_date, v_req.requested_date),
                         'address', v_req.address, 'size_yards', v_req.size_yards, 'rental_id', v_rental),
      'request:' || v_req.id || ':approved:email'
    );
  end if;
  return v_rental;
end;
$$;

-- Inbox texts: only to a number that agreed or texted us first.
-- As 20261020020627_business_phone left it, plus the consent check.

create or replace function public.send_text(p_phone text, p_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := app.require_staff();
  v_id uuid;
  v_lead uuid;
  v_customer uuid;
begin
  if nullif(trim(coalesce(p_body, '')), '') is null then raise exception 'write a message first'; end if;
  if length(p_body) > 1600 then raise exception 'that message is too long for a text'; end if;
  if p_phone !~ '^\+1[2-9][0-9]{9}$' then raise exception 'not a US mobile number'; end if;
  if exists (select 1 from public.sms_opt_outs where company_id = v_company and phone = p_phone and opted_in_at is null) then
    raise exception 'this number replied STOP; they have to text START before we can text them';
  end if;
  if not app.may_text(v_company, p_phone, true) then
    raise exception 'this number hasn''t agreed to texts: call or email them, or wait for them to text us';
  end if;

  select l.id into v_lead from public.leads l where l.company_id = v_company and l.phone = p_phone
  order by (l.stage in ('won', 'lost')), l.created_at desc limit 1;
  if v_lead is null then
    select c.id into v_customer from public.customers c
    where c.company_id = v_company and c.phone = p_phone and c.is_active order by c.created_at limit 1;
  end if;

  insert into public.messages (company_id, direction, phone, body, status, lead_id, customer_id, sent_by)
  values (v_company, 'out', p_phone, trim(p_body), 'queued', v_lead, v_customer, auth.uid())
  returning id into v_id;
  perform app.enqueue(v_company, 'sms', 'reply',
    jsonb_build_object('to', p_phone, 'body', trim(p_body), 'message_id', v_id), 'reply:' || v_id);
  return v_id;
end;
$$;

-- Proposal by text: only with consent.
-- As 20261020025634_proposal_signing left it, plus the consent check.

create or replace function public.send_proposal(
  p_company_id uuid,
  p_actor uuid,
  p_proposal_id uuid,
  p_token text,
  p_content_hash text,
  p_terms text,
  p_valid_days int,
  p_by_text boolean,
  p_by_email boolean
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_proposal public.proposals;
  v_lead public.leads;
  v_link text;
begin
  select * into v_proposal from public.proposals where id = p_proposal_id and company_id = p_company_id for update;
  if v_proposal.id is null then raise exception 'proposal not found' using errcode = 'P0002'; end if;
  if v_proposal.status <> 'draft' then raise exception 'this proposal was already sent'; end if;
  if v_proposal.needs_confirmation then
    raise exception 'priced from placeholder numbers: confirm the roofing price list, then re-price before sending';
  end if;
  if length(p_token) < 32 then raise exception 'bad token'; end if;
  select * into v_lead from public.leads where id = v_proposal.lead_id;
  if not p_by_text and not p_by_email then raise exception 'choose text, email or both'; end if;
  if p_by_text and v_lead.phone is null then raise exception 'this lead has no phone number'; end if;
  if p_by_email and v_lead.email is null then raise exception 'this lead has no email address'; end if;
  if p_by_text and exists (select 1 from public.sms_opt_outs where company_id = p_company_id
                           and phone = v_lead.phone and opted_in_at is null) then
    raise exception 'this homeowner replied STOP to texts; send by email';
  end if;
  if p_by_text and not app.may_text(p_company_id, v_lead.phone) then
    raise exception 'this homeowner didn''t tick the texting box; send by email';
  end if;

  update public.proposals set
    status = 'sent', public_token = p_token, content_hash = p_content_hash, terms = p_terms,
    sent_at = now(), sent_by = p_actor, expires_at = now() + make_interval(days => p_valid_days)
  where id = v_proposal.id;
  -- A new version replaces the one it was made from.
  update public.proposals set status = 'void', void_reason = format('replaced by #%s', v_proposal.number)
  where id = v_proposal.replaces_id and status = 'sent';

  if v_lead.stage in ('new', 'contacted', 'appointment') then
    update public.leads set stage = 'proposal_sent', stage_changed_at = now() where id = v_lead.id;
    insert into public.lead_events (company_id, lead_id, kind, from_stage, to_stage, actor_id)
    values (p_company_id, v_lead.id, 'stage', v_lead.stage, 'proposal_sent', p_actor);
  end if;
  insert into public.lead_events (company_id, lead_id, kind, body, actor_id)
  values (p_company_id, v_lead.id, 'note',
          format('Proposal #%s sent by %s', v_proposal.number,
                 concat_ws(' and ', case when p_by_text then 'text' end, case when p_by_email then 'email' end)),
          p_actor);

  if p_by_text then
    perform app.enqueue(p_company_id, 'sms', 'proposal_link',
      jsonb_build_object('to', v_lead.phone, 'proposal_id', v_proposal.id, 'token', p_token, 'name', v_lead.name),
      'proposal:' || v_proposal.id || ':text');
  end if;
  if p_by_email then
    perform app.enqueue(p_company_id, 'email', 'proposal_link',
      jsonb_build_object('to', v_lead.email, 'proposal_id', v_proposal.id, 'token', p_token, 'name', v_lead.name),
      'proposal:' || v_proposal.id || ':email');
  end if;
end;
$$;

-- Aftercare: warranty and feedback by text only with consent ---------------------------
-- As 20261020123600_reviews_referrals left it. The texts now ask app.may_text, and
-- when there is no text, the feedback request goes by email instead.

create or replace function public.mark_job_final(p_job_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := app.require_owner();
  v_job public.roofing_jobs;
  v_lead public.leads;
  v_settings public.review_settings;
  v_token text := app.random_token();
  v_proposal public.proposals;
  v_texting boolean;
begin
  select * into v_job from public.roofing_jobs where id = p_job_id and company_id = v_company for update;
  if v_job.id is null then raise exception 'job not found' using errcode = 'P0002'; end if;
  if v_job.status <> 'done' then raise exception 'the crew has to mark the job done first'; end if;
  if exists (select 1 from public.aftercare where job_id = v_job.id) then raise exception 'this job is already final'; end if;
  select * into v_lead from public.leads where id = v_job.lead_id;
  select * into v_proposal from public.proposals where id = v_job.proposal_id;
  v_settings := app.review_setting(v_company);

  insert into public.aftercare (job_id, company_id, lead_id, customer_name, customer_phone, token, referral_code, final_by)
  values (v_job.id, v_company, v_lead.id, v_job.customer_name, v_job.customer_phone, v_token, app.new_referral_code(), auth.uid());
  insert into public.lead_events (company_id, lead_id, kind, body, actor_id)
  values (v_company, v_lead.id, 'note', 'Job marked final: warranty sent, feedback request scheduled', auth.uid());

  v_texting := app.may_text(v_company, v_job.customer_phone);
  if v_texting then
    perform app.enqueue(v_company, 'sms', 'aftercare_warranty',
      jsonb_build_object('to', v_job.customer_phone, 'job_id', v_job.id, 'name', v_job.customer_name,
                         'system', v_job.system_name, 'proposal_token', v_proposal.public_token),
      'aftercare:' || v_job.id || ':warranty:sms');
    perform app.enqueue(v_company, 'sms', 'feedback_request',
      jsonb_build_object('to', v_job.customer_phone, 'job_id', v_job.id, 'name', v_job.customer_name, 'token', v_token),
      'aftercare:' || v_job.id || ':feedback', now() + make_interval(hours => v_settings.feedback_delay_hours));
  end if;
  if v_lead.email is not null then
    perform app.enqueue(v_company, 'email', 'aftercare_warranty',
      jsonb_build_object('to', v_lead.email, 'job_id', v_job.id, 'proposal_id', v_proposal.id, 'token', v_token),
      'aftercare:' || v_job.id || ':warranty:email');
    if not v_texting then
      perform app.enqueue(v_company, 'email', 'feedback_request',
        jsonb_build_object('to', v_lead.email, 'job_id', v_job.id, 'name', v_job.customer_name, 'token', v_token),
        'aftercare:' || v_job.id || ':feedback:email', now() + make_interval(hours => v_settings.feedback_delay_hours));
    end if;
  end if;
end;
$$;

-- Referrals by email -------------------------------------------------------------------
-- As 20261020123600_reviews_referrals left them; the referral texts become emails to the
-- homeowner's email on their lead. No email on file means no message (the office still
-- sees the reward on Referrals).

create or replace function public.submit_feedback(p_token text, p_rating text, p_comment text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_care public.aftercare;
  v_settings public.review_settings;
  v_email text;
begin
  select * into v_care from public.aftercare where token = p_token for update;
  if v_care.job_id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  if p_rating not in ('great', 'okay', 'poor') then raise exception 'choose an answer'; end if;
  if v_care.responded_at is not null then return v_care.rating; end if;
  v_settings := app.review_setting(v_care.company_id);

  update public.aftercare set rating = p_rating, comment = nullif(trim(coalesce(p_comment, '')), ''),
    responded_at = now(), follow_up = case when p_rating = 'great' then 'none' else 'open' end
  where job_id = v_care.job_id;
  insert into public.lead_events (company_id, lead_id, kind, body)
  values (v_care.company_id, v_care.lead_id, 'note',
          format('Homeowner feedback: %s%s', p_rating, coalesce(' — ' || nullif(trim(coalesce(p_comment, '')), ''), '')));

  if p_rating = 'great' then
    select nullif(trim(email), '') into v_email from public.leads where id = v_care.lead_id;
    if v_email is not null then
      perform app.enqueue(v_care.company_id, 'email', 'referral_invite',
        jsonb_build_object('to', v_email, 'job_id', v_care.job_id, 'name', v_care.customer_name,
                           'code', v_care.referral_code, 'token', v_care.token, 'reward_cents', v_settings.reward_cents),
        'aftercare:' || v_care.job_id || ':referral', now() + make_interval(days => v_settings.referral_delay_days));
    end if;
  else
    perform app.notify_staff(v_care.company_id, 'feedback_followup',
      jsonb_build_object('job_id', v_care.job_id, 'lead_id', v_care.lead_id, 'name', v_care.customer_name,
                         'rating', p_rating, 'comment', left(coalesce(p_comment, ''), 140)),
      'followup:' || v_care.job_id);
  end if;
  return p_rating;
end;
$$;

create or replace function app.referral_on_payment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_job public.roofing_jobs;
  v_paid int;
  v_ref public.referrals;
  v_care public.aftercare;
  v_email text;
begin
  select * into v_job from public.roofing_jobs where id = new.job_id;
  select coalesce(sum(amount_cents), 0) into v_paid from public.job_payments where job_id = v_job.id and voided_at is null;
  if v_paid < v_job.total_cents then return null; end if;
  update public.referrals set status = 'earned', earned_at = now()
  where lead_id = v_job.lead_id and status = 'pending'
  returning * into v_ref;
  if v_ref.id is null then return null; end if;
  select * into v_care from public.aftercare where job_id = v_ref.referrer_job_id;
  insert into public.lead_events (company_id, lead_id, kind, body)
  values (v_care.company_id, v_care.lead_id, 'note',
          format('Referral reward earned: %s (%s paid in full)', to_char(v_ref.reward_cents / 100.0, 'FM$999,990.00'), v_job.customer_name));
  perform app.notify_staff(v_care.company_id, 'reward_owed',
    jsonb_build_object('referral_id', v_ref.id, 'referrer', v_care.customer_name, 'friend', v_job.customer_name,
                       'reward_cents', v_ref.reward_cents),
    'reward:' || v_ref.id);
  select nullif(trim(email), '') into v_email from public.leads where id = v_care.lead_id;
  if v_email is not null then
    perform app.enqueue(v_care.company_id, 'email', 'referral_earned',
      jsonb_build_object('to', v_email, 'name', v_care.customer_name, 'friend', v_job.customer_name,
                         'reward_cents', v_ref.reward_cents),
      'reward:' || v_ref.id || ':earned');
  end if;
  return null;
end;
$$;

create or replace function public.mark_reward_paid(p_referral_id uuid, p_method text, p_reference text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := app.require_owner();
  v_ref public.referrals;
  v_care public.aftercare;
  v_friend text;
  v_email text;
begin
  update public.referrals set status = 'paid', paid_at = now(), paid_method = p_method,
    paid_reference = nullif(trim(coalesce(p_reference, '')), '')
  where id = p_referral_id and company_id = v_company and status = 'earned'
  returning * into v_ref;
  if v_ref.id is null then raise exception 'only an earned reward can be marked paid'; end if;
  select * into v_care from public.aftercare where job_id = v_ref.referrer_job_id;
  select name into v_friend from public.leads where id = v_ref.lead_id;
  select nullif(trim(email), '') into v_email from public.leads where id = v_care.lead_id;
  if v_email is not null then
    perform app.enqueue(v_company, 'email', 'referral_paid',
      jsonb_build_object('to', v_email, 'name', v_care.customer_name, 'friend', v_friend,
                         'reward_cents', v_ref.reward_cents, 'method', p_method),
      'reward:' || v_ref.id || ':paid');
  end if;
end;
$$;

-- Grants -------------------------------------------------------------------------------

revoke execute on function app.may_text(uuid, text, boolean) from public, anon, authenticated;
revoke execute on function public.may_text_customer(uuid, text, boolean) from public, anon, authenticated;
revoke execute on function public.unsubscribe_referral_emails(text) from public, anon, authenticated;
revoke execute on function public.submit_rental_request(text, text, text, text, text, text, text, double precision, double precision, text, date, int, text, text, text) from public, anon, authenticated;
revoke execute on function public.can_text(text, boolean) from public, anon;
grant execute on function public.can_text(text, boolean) to authenticated;
grant execute on function app.may_text(uuid, text, boolean), public.may_text_customer(uuid, text, boolean),
  public.unsubscribe_referral_emails(text),
  public.submit_rental_request(text, text, text, text, text, text, text, double precision, double precision, text, date, int, text, text, text),
  public.can_text(text, boolean)
  to service_role;
