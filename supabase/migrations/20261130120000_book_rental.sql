-- Dumpsters: the office books a job straight into Rake (Nov 30).
--
-- Until now a phone or walk-in order either went through the public request
-- form and its approval, or needed the customer set up first (Customers →
-- the customer → Book a rental, or Add rentals on Dispatch). book_rental does
-- what approving a request does, from the office, in one transaction:
--   the customer: one already in Rake, or a new one typed in (name, phone,
--     email), refused if an active customer already has that phone, so the
--     same person isn't set up twice;
--   the address: one of the customer's, or a new one (reused if they already
--     have it, compared the way add_rentals compares);
--   the rental and its drop stop, through app.create_rental_internal, so it
--     lands on Dispatch, Today and the Google calendar exactly like an
--     approved request (the stops trigger queues the calendar event);
--   the confirmation email, only when the office ticks it. Approving a request
--     always tells the customer; a booking typed in by the office tells them
--     nothing unless asked, since the office is often on the phone with them.
--     It is the same "your dumpster is booked" email an approval sends. No
--     text: customer texts wait on American Prime's texting registration.
-- Pricing is the price book's, as for every booking: the delivery line goes
-- on when the driver drops the can.

create function public.book_rental(p_booking jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := app.require_staff();
  v_today date := app.company_today(v_company);
  v_customer uuid := nullif(p_booking ->> 'customer_id', '')::uuid;
  v_new jsonb := p_booking -> 'new_customer';
  v_name text;
  v_phone text;
  v_email text;
  v_taken text;
  v_site uuid := nullif(p_booking ->> 'site_id', '')::uuid;
  v_address text;
  v_drop date := nullif(p_booking ->> 'drop_date', '')::date;
  v_size int := nullif(p_booking ->> 'size_yards', '')::int;
  v_notes text := nullif(trim(coalesce(p_booking ->> 'notes', '')), '');
  v_confirm boolean := coalesce((p_booking ->> 'confirm_email')::boolean, false);
  v_to text;
  v_rental uuid;
begin
  if p_booking is null or jsonb_typeof(p_booking) <> 'object' then raise exception 'fill in the booking'; end if;
  if v_drop is null then raise exception 'pick the drop day'; end if;
  if v_drop < v_today then
    raise exception 'that drop day has passed: to record a rental that already happened, use Add rentals on Dispatch';
  end if;
  if v_size is not null and (v_size <= 0 or v_size > 60) then raise exception 'pick the dumpster size'; end if;
  if v_notes is not null and length(v_notes) > 500 then raise exception 'keep the note under 500 characters'; end if;

  -- The customer --------------------------------------------------------------------
  if v_customer is not null then
    if v_new is not null and jsonb_typeof(v_new) <> 'null' then
      raise exception 'pick a customer or type a new one, not both';
    end if;
    if not exists (select 1 from public.customers where id = v_customer and company_id = v_company and is_active) then
      raise exception 'pick the customer' using errcode = 'P0002';
    end if;
  else
    if v_new is null or jsonb_typeof(v_new) <> 'object' then raise exception 'pick the customer or add a new one'; end if;
    v_name := nullif(trim(coalesce(v_new ->> 'name', '')), '');
    v_phone := nullif(trim(coalesce(v_new ->> 'phone', '')), '');
    v_email := nullif(lower(trim(coalesce(v_new ->> 'email', ''))), '');
    if v_name is null then raise exception 'enter the customer''s name'; end if;
    if length(v_name) > 120 then raise exception 'keep the name under 120 characters'; end if;
    if v_phone is null and v_email is null then raise exception 'enter a phone or an email so the driver and office can reach them'; end if;
    if v_phone is not null and v_phone !~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$' then raise exception 'enter a 10-digit phone number'; end if;
    if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'check the email address'; end if;
    if v_phone is not null then
      select c.name into v_taken from public.customers c
      where c.company_id = v_company and c.is_active
        and (c.phone = v_phone or exists (select 1 from public.customer_contacts k where k.customer_id = c.id and k.phone = v_phone))
      order by c.created_at limit 1;
      if v_taken is not null then
        raise exception '% already has that phone number: pick them from the list', v_taken using hint = 'existing_customer';
      end if;
    end if;
    insert into public.customers (company_id, name, billing_email, phone)
    values (v_company, v_name, v_email, v_phone)
    returning id into v_customer;
    insert into public.customer_contacts (company_id, customer_id, name, phone, email)
    values (v_company, v_customer, v_name, v_phone, v_email);
  end if;

  -- The address -----------------------------------------------------------------------
  if v_site is not null then
    select address into v_address from public.sites where id = v_site and customer_id = v_customer and company_id = v_company;
    if v_address is null then raise exception 'that address isn''t one of this customer''s' using errcode = 'P0002'; end if;
  else
    v_address := trim(coalesce(p_booking ->> 'address', ''));
    if v_address = '' then raise exception 'enter the address'; end if;
    if length(v_address) > 300 then raise exception 'check the address'; end if;
    select id into v_site from public.sites
    where customer_id = v_customer and company_id = v_company and app.address_key(address) = app.address_key(v_address)
    order by created_at limit 1;
  end if;

  if exists (
    select 1 from public.rentals r join public.sites s on s.id = r.site_id
    where r.company_id = v_company and r.customer_id = v_customer and r.requested_drop_date = v_drop
      and r.status <> 'cancelled' and app.address_key(s.address) = app.address_key(v_address)
  ) then
    raise exception '% on % is already booked for this customer', v_address, to_char(v_drop, 'Mon FMDD');
  end if;

  if v_site is null then
    insert into public.sites (company_id, customer_id, address, area, lat, lng, place_id)
    values (v_company, v_customer, v_address, nullif(trim(coalesce(p_booking ->> 'area', '')), ''),
            (p_booking ->> 'lat')::double precision, (p_booking ->> 'lng')::double precision,
            nullif(p_booking ->> 'place_id', ''))
    returning id into v_site;
  end if;

  -- Who to email, worked out before anything is booked so a missing address refuses the whole thing.
  if v_confirm then
    select coalesce(nullif(trim(c.billing_email), ''),
                    (select nullif(trim(k.email), '') from public.customer_contacts k
                     where k.customer_id = c.id and nullif(trim(k.email), '') is not null order by k.created_at limit 1))
      into v_to
    from public.customers c where c.id = v_customer;
    if v_to is null then raise exception 'add an email for the customer to send the confirmation, or untick it'; end if;
  end if;

  -- The rental, booked the way an approved request is --------------------------------------
  v_rental := app.create_rental_internal(
    v_company, v_customer, v_site, v_drop, nullif(p_booking ->> 'driver_id', '')::uuid, v_size, null, v_notes
  );

  if v_confirm then
    perform app.enqueue(
      v_company, 'email', 'request_approved',
      jsonb_build_object('to', v_to,
                         'name', coalesce((select k.name from public.customer_contacts k where k.customer_id = v_customer order by k.created_at limit 1),
                                          (select name from public.customers where id = v_customer)),
                         'date', v_drop, 'address', v_address, 'size_yards', v_size, 'rental_id', v_rental),
      'rental:' || v_rental || ':booked:email'
    );
  end if;

  return jsonb_build_object('rental_id', v_rental, 'customer_id', v_customer, 'emailed_to', v_to);
end;
$$;

revoke execute on function public.book_rental(jsonb) from public, anon;
grant execute on function public.book_rental(jsonb) to authenticated, service_role;
