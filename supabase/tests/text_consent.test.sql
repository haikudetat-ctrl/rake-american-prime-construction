-- Texting consent (Dec 28): who may get a customer text.
begin;
\ir support/fixtures.sql
select plan(12);

select id as company from public.companies where slug = 'american-prime' \gset
select id as brand from public.brands where company_id = :'company' and kind = 'roofing' \gset

-- Roofing: the texting box on the lead --------------------------------------------------
insert into public.leads (company_id, brand_id, source, name, phone, contact_consent_at, contact_consent_text)
values (:'company', :'brand', 'link', 'Ticked', '+16095550201', now(), 'Text me about my request.'),
       (:'company', :'brand', 'link', 'Left empty', '+16095550202', null, null);
select ok(app.may_text(:'company', '+16095550201'), 'a ticked box allows texts');
select ok(not app.may_text(:'company', '+16095550202'), 'an empty box means no texts');
select ok(not app.may_text(:'company', '+16095550202', true), 'not even an inbox reply');

-- Texting us first allows a reply, not automated texts.
insert into public.messages (company_id, direction, phone, body, status) values (:'company', 'in', '+16095550202', 'Can you call me?', 'received');
select ok(app.may_text(:'company', '+16095550202', true), 'they texted first: the office may reply');
select ok(not app.may_text(:'company', '+16095550202'), 'still no automated texts');

-- STOP beats a ticked box.
insert into public.sms_opt_outs (company_id, phone) values (:'company', '+16095550201');
select ok(not app.may_text(:'company', '+16095550201'), 'STOP overrides the box');

-- Staff screens ask the same question, for their own company only.
select tests.act_as('00000000-0000-0000-0000-000000000002');
select ok(not public.can_text('+16095550202'), 'office sees no texting for the empty box');
reset role;
select tests.act_as('00000000-0000-0000-0000-000000000009');
select ok(not public.can_text('+16095550202', true), 'another company gets no answer about this number');
reset role;

-- Dumpster: the texting box on the request ----------------------------------------------
select tests.act_as_service();
select public.submit_rental_request(
  'dumpster', 'No Box', null, '+15551110077', 'nobox@example.com', '1 Bay Ave, Ventnor City, NJ', 'Ventnor City',
  39.34, -74.48, null, (now() at time zone 'America/New_York')::date + 1, 20, null, 'hash-nobox'
) as no_box \gset
select public.submit_rental_request(
  'dumpster', 'Box', null, '+15551110078', null, '2 Bay Ave, Ventnor City, NJ', 'Ventnor City',
  39.34, -74.48, null, (now() at time zone 'America/New_York')::date + 1, 20, null, 'hash-box', 'Text me about this rental.'
) as box \gset
reset role;
select is((select text_consent_text from public.rental_requests where id = :'box'), 'Text me about this rental.',
  'the exact texting wording is stored with the request');

select tests.act_as('00000000-0000-0000-0000-000000000002');
select public.approve_request(:'no_box', null, null);
select public.approve_request(:'box', null, null);
reset role;
select is((select count(*)::int from public.outbox_messages where kind = 'request_approved' and channel = 'sms' and payload ->> 'to' = '+15551110077'), 0,
  'no booking text without the box');
select is((select count(*)::int from public.outbox_messages where kind = 'request_approved' and channel = 'email' and payload ->> 'to' = 'nobox@example.com'), 1,
  'the booking still goes by email');
select is((select count(*)::int from public.outbox_messages where kind = 'request_approved' and channel = 'sms' and payload ->> 'to' = '+15551110078'), 1,
  'the booking text goes to the ticked box');

select * from finish();
rollback;
