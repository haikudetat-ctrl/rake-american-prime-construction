-- The office books a dumpster job straight into Rake (Nov 30).
begin;
\ir support/fixtures.sql
select plan(30);

select id as company from public.companies where slug = 'american-prime' \gset
select (now() at time zone 'America/New_York')::date as today \gset
insert into public.google_calendar_connections (company_id, google_email, calendar_id, refresh_token_enc)
values (:'company', 'owner@example.com', 'cal-1', 'sealed');
insert into public.customers (id, company_id, name, phone, billing_email)
values ('00000000-0000-0000-0000-0000000000c1', :'company', 'Shore Roofing', '+16095550101', 'ap@shore.example');
insert into public.sites (id, company_id, customer_id, address)
values ('00000000-0000-0000-0000-0000000000a1', :'company', '00000000-0000-0000-0000-0000000000c1', '12 Ocean Ave');

-- A new customer on the phone, booked for tomorrow, nothing sent ------------------------------
select tests.act_as('00000000-0000-0000-0000-000000000002');
select public.book_rental(jsonb_build_object(
  'new_customer', jsonb_build_object('name', 'Dana Ruiz', 'phone', '+16095550199', 'email', 'Dana@Example.com '),
  'address', '40 Pine St, Haddonfield', 'area', 'Haddonfield', 'lat', 39.89, 'lng', -75.03,
  'drop_date', :'today'::date + 1, 'size_yards', 20, 'driver_id', '00000000-0000-0000-0000-000000000003',
  'notes', 'Driveway, left side'
)) as booked \gset
reset role;
select :'booked'::jsonb ->> 'rental_id' as rental, :'booked'::jsonb ->> 'customer_id' as dana \gset

select is((select name from public.customers where id = :'dana'), 'Dana Ruiz', 'the new customer is set up');
select is((select billing_email from public.customers where id = :'dana'), 'dana@example.com', 'with the email tidied');
select is((select count(*)::int from public.customer_contacts where customer_id = :'dana' and phone = '+16095550199'), 1,
  'and a contact the driver can call');
select is((select address from public.sites s join public.rentals r on r.site_id = s.id where r.id = :'rental'), '40 Pine St, Haddonfield',
  'the address is theirs');
select is((select area from public.sites s join public.rentals r on r.site_id = s.id where r.id = :'rental'), 'Haddonfield',
  'with its town for the run');
select is((select status from public.rentals where id = :'rental'), 'scheduled', 'the rental is booked');
select is((select size_yards from public.rentals where id = :'rental'), 20, 'at the size asked for');
select is((select notes from public.rentals where id = :'rental'), 'Driveway, left side', 'with the note for the driver');
select is((select request_id from public.rentals where id = :'rental'), null, 'and no request behind it');
select is((select scheduled_date from public.stops where rental_id = :'rental' and kind = 'drop'), :'today'::date + 1,
  'its drop is on the run for the day');
select is((select driver_id from public.stops where rental_id = :'rental' and kind = 'drop'), '00000000-0000-0000-0000-000000000003'::uuid,
  'assigned to the driver picked');
select is((select count(*)::int from public.outbox_messages where channel = 'calendar' and payload ->> 'kind' = 'stop'
           and payload ->> 'id' = (select id::text from public.stops where rental_id = :'rental')), 1,
  'the drop goes on the Google calendar');
select is((select count(*)::int from public.outbox_messages where channel in ('sms', 'email')
           and (payload ->> 'rental_id' = :'rental' or payload ->> 'to' in ('+16095550199', 'dana@example.com'))), 0,
  'the customer is sent nothing unless the office asks');
select is(:'booked'::jsonb ->> 'emailed_to', null, 'and the answer says no one was emailed');

-- A known customer, at an address they have, with the confirmation -----------------------------
select tests.act_as('00000000-0000-0000-0000-000000000001');
select public.book_rental(jsonb_build_object(
  'customer_id', '00000000-0000-0000-0000-0000000000c1', 'address', '12 ocean ave.',
  'drop_date', :'today', 'confirm_email', true
)) as again \gset
reset role;
select :'again'::jsonb ->> 'rental_id' as rental_2 \gset
select is((select site_id from public.rentals where id = :'rental_2'), '00000000-0000-0000-0000-0000000000a1'::uuid,
  'an address they already have is reused, however it is typed');
select is((select count(*)::int from public.sites where customer_id = '00000000-0000-0000-0000-0000000000c1'), 1, 'no second copy of it');
select is((select driver_id from public.stops where rental_id = :'rental_2'), null, 'no driver picked: it needs one on Dispatch');
select is((select payload ->> 'to' from public.outbox_messages where channel = 'email' and kind = 'request_approved'),
  'ap@shore.example', 'the confirmation goes to the customer''s email');
select is((select (payload ->> 'rental_id')::uuid from public.outbox_messages where channel = 'email' and kind = 'request_approved'),
  :'rental_2'::uuid, 'about this rental');
select is((select count(*)::int from public.outbox_messages where channel = 'sms' and payload ->> 'rental_id' = :'rental_2'), 0, 'and no text');

-- Refusals: nothing is half-booked ---------------------------------------------------------------
select tests.act_as('00000000-0000-0000-0000-000000000002');
select throws_ok(format($$ select public.book_rental(jsonb_build_object('customer_id', %L, 'address', '12 Ocean Ave', 'drop_date', %L)) $$,
  '00000000-0000-0000-0000-0000000000c1', :'today'),
  'P0001', '12 Ocean Ave on ' || to_char(:'today'::date, 'Mon FMDD') || ' is already booked for this customer', 'the same job twice is refused');
select throws_ok(format($$ select public.book_rental(jsonb_build_object('new_customer', jsonb_build_object('name', 'Shore again', 'phone', '+16095550101'),
  'address', '1 Main St', 'drop_date', %L)) $$, :'today'),
  'P0001', 'Shore Roofing already has that phone number: pick them from the list', 'a phone already in Rake points to that customer');
select is((select count(*)::int from public.customers where name = 'Shore again'), 0, 'and no customer is left behind');
select throws_ok(format($$ select public.book_rental(jsonb_build_object('customer_id', %L, 'address', '9 Elm St', 'drop_date', %L)) $$,
  '00000000-0000-0000-0000-0000000000c1', :'today'::date - 1),
  'P0001', 'that drop day has passed: to record a rental that already happened, use Add rentals on Dispatch', 'a past drop day is refused');
select throws_ok(format($$ select public.book_rental(jsonb_build_object('new_customer', jsonb_build_object('name', 'No Email'),
  'address', '3 Oak St', 'drop_date', %L)) $$, :'today'),
  'P0001', 'enter a phone or an email so the driver and office can reach them', 'a new customer needs a way to reach them');
select throws_ok(format($$ select public.book_rental(jsonb_build_object('new_customer', jsonb_build_object('name', 'Phone Only', 'phone', '+16095550177'),
  'address', '3 Oak St', 'drop_date', %L, 'confirm_email', true)) $$, :'today'),
  'P0001', 'add an email for the customer to send the confirmation, or untick it', 'a confirmation needs an email');
select is((select count(*)::int from public.customers where name = 'Phone Only'), 0, 'and refusing it books nothing');
select throws_ok(format($$ select public.book_rental(jsonb_build_object('customer_id', %L, 'site_id', '00000000-0000-0000-0000-0000000000a1', 'drop_date', %L)) $$,
  :'dana', :'today'::date + 3),
  'P0002', 'that address isn''t one of this customer''s', 'another customer''s address can''t be used');
reset role;

-- Who can book ----------------------------------------------------------------------------------------
select tests.act_as('00000000-0000-0000-0000-000000000003');
select throws_ok(format($$ select public.book_rental(jsonb_build_object('customer_id', %L, 'address', '5 Bay Rd', 'drop_date', %L)) $$,
  '00000000-0000-0000-0000-0000000000c1', :'today'::date + 2),
  null, null, 'drivers can''t book jobs');
reset role;
select tests.act_as_anon();
select throws_ok(format($$ select public.book_rental(jsonb_build_object('customer_id', %L, 'address', '5 Bay Rd', 'drop_date', %L)) $$,
  '00000000-0000-0000-0000-0000000000c1', :'today'::date + 2),
  '42501', null, 'the public can''t call it');
reset role;

select * from finish();
rollback;
