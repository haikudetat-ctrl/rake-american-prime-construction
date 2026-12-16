-- Proposals built by hand: drafts, saved items, templates, signing with a co-signer.
begin;
\ir support/fixtures.sql
select plan(26);

select id as company from public.companies where slug = 'american-prime' \gset
select tests.act_as('00000000-0000-0000-0000-000000000002');
select public.create_lead('Pat', '+16095550100', 'pat@example.com', '1801 Chambers St', 'other', null, 'office') as lead \gset
reset role;

\set sections '[{"systemId":"s_capping","name":"Window capping","summary":"","warranty":"2 years labor","priceCents":200000,"items":[{"id":"i_1","kind":"item","name":"Windows Metal Capping","description":"- All windows","qty":1,"unit":"each","unitCents":200000,"totalCents":200000}]},{"systemId":"s_wash","name":"Power washing","summary":"","warranty":"","priceCents":375600,"items":[{"id":"i_2","kind":"heading","name":"Exterior","description":"","qty":0,"unit":"","unitCents":0,"totalCents":0},{"id":"i_3","kind":"item","name":"Power washing service","description":"","qty":2,"unit":"side","unitCents":187800,"totalCents":375600}]}]'

-- Only the server stores a draft; the office can't post its own numbers.
select tests.act_as('00000000-0000-0000-0000-000000000002');
select throws_ok(format($$ select public.save_custom_proposal(%L, %L, %L, null, 'T', %L, '{}') $$,
  :'company', '00000000-0000-0000-0000-000000000002', :'lead', :'sections'), '42501', null, 'office cannot call the draft writer');
reset role;

select tests.act_as_service();
select public.save_custom_proposal(:'company', '00000000-0000-0000-0000-000000000002', :'lead', null, 'Capping and wash', :'sections',
  '{"choose":"all","showLinePrices":false,"cosigner":{"name":"Sam Upstairs","email":null},"attachments":[]}') as p1 \gset
select throws_ok(format($$ select public.save_custom_proposal(%L, %L, %L, null, 'T', '[{"name":"no id"}]', '{}') $$,
  :'company', '00000000-0000-0000-0000-000000000002', :'lead'), 'P0001', 'every section needs an id and a price', 'a section needs an id and a price');
reset role;

select is((select kind from public.proposals where id = :'p1'), 'custom', 'stored as a custom proposal');
select is((select needs_confirmation from public.proposals where id = :'p1'), false, 'no price list, so nothing to confirm');
select is((select catalog_version_id from public.proposals where id = :'p1'), null, 'no catalog version');
select is((select count(*)::int from public.lead_events where lead_id = :'lead' and body = 'Proposal drafted'), 1, 'drafting is on the lead timeline');

select tests.act_as_service();
select lives_ok(format($$ select public.save_custom_proposal(%L, %L, %L, %L, 'Capping and washing', %L,
  '{"choose":"all","showLinePrices":false,"cosigner":{"name":"Sam Upstairs","email":null},"attachments":[]}') $$,
  :'company', '00000000-0000-0000-0000-000000000002', :'lead', :'p1', :'sections'), 'a draft is changed in place');
reset role;
select is((select title from public.proposals where id = :'p1'), 'Capping and washing', 'title updated');

-- Saved items and templates, by staff, per company.
select tests.act_as('00000000-0000-0000-0000-000000000002');
select public.save_proposal_item('Windows Metal Capping', 'All windows', 'each', 200000) as item \gset
select is(public.save_proposal_item('windows metal capping', 'Every window', 'each', 210000), :'item'::uuid, 'the same name updates the saved item');
select is((select unit_cents from public.proposal_items where id = :'item'), 210000, 'with its new price');
select lives_ok(format($$ select public.save_proposal_template(%L, 'Capping and wash') $$, :'p1'), 'a custom proposal becomes a template');
select is((select jsonb_array_length(sections) from public.proposal_templates), 2, 'the template keeps the sections');
reset role;
select tests.act_as('00000000-0000-0000-0000-000000000009');
select is((select count(*)::int from public.proposal_items), 0, 'another company sees no saved items');
select is((select count(*)::int from public.proposal_templates), 0, 'or templates');
reset role;
select tests.act_as('00000000-0000-0000-0000-000000000003');
select throws_ok($$ select public.save_proposal_item('X', '', 'each', 1) $$, '42501', null, 'drivers cannot save items');
reset role;

-- Sent like any proposal, then signed on its own function.
select tests.act_as_service();
select lives_ok(format($$ select public.send_proposal(%L, %L, %L, repeat('c', 43), 'hash-c', 'Terms', 30, false, true) $$,
  :'company', '00000000-0000-0000-0000-000000000002', :'p1'), 'a custom draft is sent');
select throws_ok(format($$ select public.save_custom_proposal(%L, %L, %L, %L, 'Late edit', %L, '{}') $$,
  :'company', '00000000-0000-0000-0000-000000000002', :'lead', :'p1', :'sections'),
  'P0001', 'only a draft can be changed; make a new version instead', 'a sent proposal is locked');
select throws_ok($$ select public.sign_proposal(repeat('c', 43), 's_capping', '{}', 'Pat Homeowner', 'sig.png', '1.2.3.4', 'UA', 'hash-c') $$,
  'P0001', 'this proposal is signed on its own page; reload it', 'the roofing signer cannot sign it for one section''s price');
select throws_ok($$ select public.sign_custom_proposal(repeat('c', 43), '', 'Pat Homeowner', 'sig.png', null, null, null, '1.2.3.4', 'UA', 'stale') $$,
  'P0001', 'this proposal changed since the page was opened; reload it', 'a stale page cannot sign');
select throws_ok($$ select public.sign_custom_proposal(repeat('c', 43), '', 'Pat Homeowner', 'sig.png', null, null, null, '1.2.3.4', 'UA', 'hash-c') $$,
  'P0001', 'this proposal needs both signatures', 'the co-signer must sign too');
select public.sign_custom_proposal(repeat('c', 43), '', 'Pat Homeowner', 'sig.png', 'Sam Upstairs', 'co.png', 'Gate code 1234', '1.2.3.4', 'UA', 'hash-c') as job \gset
reset role;

select is((select total_cents from public.proposal_signatures where proposal_id = :'p1'), 575600, 'the total is every section, added up in the database');
select is((select cosigner_name from public.proposal_signatures where proposal_id = :'p1'), 'Sam Upstairs', 'co-signer recorded');
select is((select stage from public.leads where id = :'lead'), 'won', 'lead won');
select is((select jsonb_array_length(scope -> 'items') from public.roofing_jobs where id = :'job'), 2, 'the job lists the lines, not the heading, and no prices');

-- "Pick one": the chosen section alone sets the total.
select tests.act_as('00000000-0000-0000-0000-000000000002');
select public.create_lead('Lee', '+16095550101', 'lee@example.com', '9 Bay Ave', 'other', null, 'office') as lead2 \gset
reset role;
select tests.act_as_service();
select public.save_custom_proposal(:'company', '00000000-0000-0000-0000-000000000002', :'lead2', null, 'Siding', :'sections',
  '{"choose":"one","showLinePrices":true,"cosigner":null,"attachments":[]}') as p2 \gset
select public.send_proposal(:'company', '00000000-0000-0000-0000-000000000002', :'p2', repeat('d', 43), 'hash-d', 'Terms', 30, false, true);
select throws_ok($$ select public.sign_custom_proposal(repeat('d', 43), '', 'Lee Owner', 'sig.png', null, null, null, null, null, 'hash-d') $$,
  'P0001', 'choose one of the options', 'an option must be chosen');
select public.sign_custom_proposal(repeat('d', 43), 's_wash', 'Lee Owner', 'sig.png', null, null, null, null, null, 'hash-d');
reset role;
select is((select total_cents from public.proposal_signatures where proposal_id = :'p2'), 375600, 'only the chosen option is charged');

select * from finish();
rollback;
