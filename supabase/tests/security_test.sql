\set ON_ERROR_STOP 1
insert into auth.users(id,email,is_anonymous) values
 ('00000000-0000-0000-0000-00000000000a',null,true),
 ('00000000-0000-0000-0000-00000000000b',null,true),
 ('00000000-0000-0000-0000-00000000000c',null,true),
 ('00000000-0000-0000-0000-00000000000d','admin@example.com',false);
insert into public.admin_accounts values ('00000000-0000-0000-0000-00000000000d');

create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); end $$;
create or replace function pg_temp.expect_error(sql text, pattern text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then
    if sqlerrm !~* pattern then raise exception 'Expected error ~ "%", got "%"', pattern, sqlerrm; end if;
    raise notice 'OK (denied): %', left(sqlerrm, 90); return; end;
  raise exception 'Expected error ~ "%" but statement succeeded: %', pattern, sql;
end $$;
grant execute on all functions in schema pg_temp to authenticated;
create temp table ctx(k text primary key, v text);
grant all on ctx to authenticated;

set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into ctx select 'trip', (r->>'trip_id') from (select public.create_trip('Miami Weekend','Miami, FL','2027-01-10','2027-01-13','Alex', array['Sarah','John','sarah',''], 'USD', 100000, null, true)::jsonb r) x;
insert into ctx select 'code', invite_code from trips where id = (select v::uuid from ctx where k='trip');
select 'members after create' as t, count(*) from trip_members where trip_id=(select v::uuid from ctx where k='trip');  -- expect 3

-- outsider sees nothing
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select 'outsider sees trips' t, count(*) from trips; -- 0
select 'outsider sees members' t, count(*) from trip_members; -- 0

-- B looks up the code and requests to join as Sarah
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select 'lookup' t, public.lookup_trip_by_code(lower((select v from ctx where k='code')))::jsonb - 'trip_id' - 'start_date' - 'end_date';
insert into ctx select 'sarah', id from (select (s->>'id') id from jsonb_array_elements((public.lookup_trip_by_code((select v from ctx where k='code'))::jsonb)->'open_spots') s where s->>'display_name'='Sarah') x;
select 'join' t, public.request_to_join((select v from ctx where k='code'), 'Bea', (select v::uuid from ctx where k='sarah'))->>'status';
select 'B sees trip before approval' t, count(*) from trips; -- 0
select pg_temp.expect_error($$select public.decide_join_request((select id from join_requests limit 1), true)$$, 'organizer');

select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select public.decide_join_request((select id from join_requests where status='pending' limit 1), true);
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select 'B sees trip after approval' t, count(*) from trips; -- 1
select 'B member name' t, display_name from trip_members where user_id = '00000000-0000-0000-0000-00000000000b'; -- Sarah

-- expenses
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into ctx select 'alex', id from trip_members where user_id='00000000-0000-0000-0000-00000000000a';
insert into ctx select 'john', id from trip_members where display_name='John';
create temp view ids as select (select v::uuid from ctx where k='trip') trip, (select v::uuid from ctx where k='alex') alex,
  (select v::uuid from ctx where k='sarah') sarah, (select v::uuid from ctx where k='john') john;
grant select on ids to authenticated;

select pg_temp.expect_error($$select public.save_expense(trip,null,'Hotel',15000,'lodging','2027-01-10',null,'equal',
  jsonb_build_array(jsonb_build_object('member_id',alex,'amount_cents',14000)),
  jsonb_build_array(jsonb_build_object('member_id',alex,'share_cents',5000),jsonb_build_object('member_id',sarah,'share_cents',5000),jsonb_build_object('member_id',john,'share_cents',5000)),null) from ids$$, 'must add up');
select pg_temp.expect_error($$select public.save_expense(trip,null,'Hotel',15000,'lodging','2027-01-10',null,'equal',
  jsonb_build_array(jsonb_build_object('member_id',alex,'amount_cents',15000)),
  jsonb_build_array(jsonb_build_object('member_id',alex,'share_cents',7000),jsonb_build_object('member_id',sarah,'share_cents',4000),jsonb_build_object('member_id',john,'share_cents',4000)),null) from ids$$, 'differ by at most');
select pg_temp.expect_error($$select public.save_expense(trip,null,'Hotel',15000,'lodging','2027-01-10',null,'equal',
  jsonb_build_array(jsonb_build_object('member_id',alex,'amount_cents',15000)),
  jsonb_build_array(jsonb_build_object('member_id',gen_random_uuid(),'share_cents',15000)),null) from ids$$, 'member of this trip');
insert into ctx select 'exp', public.save_expense(trip,null,'Hotel',15000,'lodging','2027-01-10',null,'equal',
  jsonb_build_array(jsonb_build_object('member_id',alex,'amount_cents',15000)),
  jsonb_build_array(jsonb_build_object('member_id',alex,'share_cents',5000),jsonb_build_object('member_id',sarah,'share_cents',5000),jsonb_build_object('member_id',john,'share_cents',5000)),
  '11111111-1111-1111-1111-111111111111') from ids;
-- duplicate submission returns the same id and does not create a second expense
select 'duplicate returns same id' t, public.save_expense(trip,null,'Hotel',15000,'lodging','2027-01-10',null,'equal',
  jsonb_build_array(jsonb_build_object('member_id',alex,'amount_cents',15000)),
  jsonb_build_array(jsonb_build_object('member_id',alex,'share_cents',15000)),'11111111-1111-1111-1111-111111111111')::text = (select v from ctx where k='exp') from ids;
select 'expense count' t, count(*) from expenses; -- 1
-- percent split with multiple payers
select 'percent ok' t, public.save_expense(trip,null,'Dinner',10001,'food','2027-01-11','tip incl','percent',
  jsonb_build_array(jsonb_build_object('member_id',alex,'amount_cents',6001),jsonb_build_object('member_id',sarah,'amount_cents',4000)),
  jsonb_build_array(jsonb_build_object('member_id',alex,'share_cents',5001,'percent',50),jsonb_build_object('member_id',john,'share_cents',5000,'percent',50)),null) is not null from ids;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect_error($$select public.save_expense(trip,(select v::uuid from ctx where k='exp'),'Hotel!!',15000,'lodging','2027-01-10',null,'equal',
  jsonb_build_array(jsonb_build_object('member_id',sarah,'amount_cents',15000)),
  jsonb_build_array(jsonb_build_object('member_id',alex,'share_cents',15000)),null) from ids$$, 'Only the person');
select pg_temp.expect_error($$select public.delete_expense((select v::uuid from ctx where k='exp'))$$, 'Only the person');
select pg_temp.expect_error($$insert into expenses(trip_id,description,amount_cents,currency,expense_date,split_type,created_by) select trip,'x',1,'USD','2027-01-01','equal',auth.uid() from ids$$, 'permission denied');
select pg_temp.expect_error($$update expense_participants set share_cents = 0$$, 'permission denied');
select pg_temp.expect_error($$update profiles set suspended_at = null where id = auth.uid()$$, 'permission denied');
update profiles set display_name = 'Bea' where id = auth.uid();

-- payments: B (Sarah) says she paid Alex $50; must be verified by Alex
insert into ctx select 'pay', public.record_offline_payment(trip, alex, 5000, null, 'venmo', null) from ids;
select 'payment status' t, status from payments; -- awaiting_confirmation
select pg_temp.expect_error($$select public.confirm_offline_payment((select v::uuid from ctx where k='pay'), true)$$, 'Only the person who received');
select pg_temp.expect_error($$update payments set status='succeeded'$$, 'permission denied');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select public.confirm_offline_payment((select v::uuid from ctx where k='pay'), true);
select 'payment status after confirm' t, status, verified_by is not null from payments;
-- requests & reminders
insert into ctx select 'req', public.create_payment_request(trip, john, 5000, null, 'hotel share') from ids;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select public.send_payment_reminder((select v::uuid from ctx where k='req'));
select pg_temp.expect_error($$select public.send_payment_reminder((select v::uuid from ctx where k='req'))$$, '12 hours');

select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select 'B notifications' t, type, title from notifications order by created_at;

-- outsider can't call member RPCs and gets rate limited on codes
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.expect_error($$select public.save_expense(trip,null,'x',100,'food','2027-01-10',null,'exact',
  jsonb_build_array(jsonb_build_object('member_id',alex,'amount_cents',100)), jsonb_build_array(jsonb_build_object('member_id',alex,'share_cents',100)),null) from ids$$, 'not a member');
select count(public.lookup_trip_by_code('ZZZ' || chr(65+g))) from generate_series(0,9) g;
select pg_temp.expect_error($$select public.lookup_trip_by_code('QQQQ')$$, 'Too many');
select pg_temp.expect_error($$select public.admin_stats()$$, 'Administrator');

-- admin
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
select 'admin stats' t, (public.admin_stats()::jsonb) - 'expense_volume_by_currency' ;
select public.admin_set_setting('require_trip_approval', 'true');
select 'admin users' t, count(*) from public.admin_list_users(null, 50, 0);
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select 'pending trip status' t, public.create_trip('NYC','New York','2027-02-01','2027-02-03','Cam')::jsonb->>'status';
select pg_temp.expect_error($$select public.save_expense((select id from trips where name='NYC'),null,'x',100,'food','2027-01-10',null,'exact','[]','[]',null)$$, 'waiting for approval');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
select public.admin_decide_trip((select id from trips where name='NYC'), true);
select 'after approve' t, status from trips where name='NYC';
-- invitation link flow
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into ctx select 'tok', public.create_invitation(trip) from ids;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select 'preview' t, public.preview_invitation((select v from ctx where k='tok'))->>'name';
select 'accept' t, public.accept_invitation((select v from ctx where k='tok'), null, (select john from ids)) = (select trip from ids);
select 'C is John' t, display_name from trip_members where user_id = auth.uid() and trip_id=(select trip from ids);
select 'C plan' t, plan_id from public.my_plan();
reset role;
select 'activity rows' t, count(*) from activity_logs;

-- stay ideas
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
insert into ctx select 'stay', public.share_stay((select trip from ids), 'Hotel Victor', 'hotel', '1144 Ocean Drive', 25.78, -80.13,
  'https://example.com', 'https://www.booking.com/searchresults.html?ss=Hotel+Victor', 'way/301712972', 24900, 'night', 'Booking.com', 'Pool!');
select pg_temp.expect_error($$select public.share_stay((select trip from ids), 'X', 'hotel', null, null, null, null, null, null, 100, null, null, null)$$, 'per night');
select pg_temp.expect_error($$select public.share_stay((select trip from ids), 'X', 'hotel', null, null, null, 'javascript:alert(1)', null, null, null, null, null, null)$$, 'check');
-- sharing the same place again updates it instead of duplicating
select public.share_stay((select trip from ids), 'Hotel Victor', 'hotel', null, null, null, null, null, 'way/301712972', 89900, 'total', 'Google', null) = (select v::uuid from ctx where k='stay') as same_stay;
select 'stay price' t, price_cents, price_basis, price_source from stay_ideas where id = (select v::uuid from ctx where k='stay');
select 'votes after share' t, count(*) from stay_votes; -- 1 (sharer)
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select 'C votes' t, public.toggle_stay_vote((select v::uuid from ctx where k='stay'));
select 'C unvotes' t, public.toggle_stay_vote((select v::uuid from ctx where k='stay'));
select pg_temp.expect_error($$select public.set_stay_status((select v::uuid from ctx where k='stay'), 'booked')$$, 'organizers');
select pg_temp.expect_error($$select public.set_stay_status((select v::uuid from ctx where k='stay'), 'removed')$$, 'shared it');
select pg_temp.expect_error($$insert into stay_ideas(trip_id, added_by_member, name) values ((select trip from ids), (select john from ids), 'direct')$$, 'permission');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select public.set_stay_status((select v::uuid from ctx where k='stay'), 'booked');
select 'A notified' t, count(*) from notifications where type='stay_shared' and user_id = auth.uid();
-- outsider (a fresh user) can't see or vote
reset role;
insert into auth.users(id,email,is_anonymous) values ('00000000-0000-0000-0000-00000000000e',null,true);
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000e');
select 'outsider sees stays' t, count(*) from stay_ideas; -- 0
select pg_temp.expect_error($$select public.toggle_stay_vote((select v::uuid from ctx where k='stay'))$$, 'not allowed');
reset role;

-- itinerary / packing / polls / receipts
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
insert into ctx select 'iti', public.save_itinerary_item((select trip from ids), null, '2027-01-11', '19:30', 'Dinner at Joe''s', 'South Beach', null);
select pg_temp.expect_error($$select public.save_itinerary_item((select trip from ids), null, '2027-03-01', null, 'Too late', null, null)$$, 'during the trip');
insert into ctx select 'pack', public.add_packing_item((select trip from ids), 'Sunscreen', 'toiletries', true);
insert into ctx select 'pack2', public.add_packing_item((select trip from ids), 'Speaker', 'tech', false);
insert into ctx select 'poll', public.create_poll((select trip from ids), 'Dinner Friday?', array['Sushi','Tacos','tacos',' '], false);
select 'poll options (dedupe)' t, count(*) from poll_options where poll_id = (select v::uuid from ctx where k='poll'); -- 2
select pg_temp.expect_error($$select public.create_poll((select trip from ids), 'Q', array['Only one'])$$, 'two different');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.expect_error($$select public.save_itinerary_item((select trip from ids), (select v::uuid from ctx where k='iti'), '2027-01-11', null, 'Hijack', null, null)$$, 'person who added');
select pg_temp.expect_error($$select public.claim_packing_item((select v::uuid from ctx where k='pack'), true)$$, 'already bringing');
select pg_temp.expect_error($$select public.set_packing_packed((select v::uuid from ctx where k='pack'), true)$$, 'person bringing');
select public.set_packing_packed((select v::uuid from ctx where k='pack2'), true);
select 'C claimed speaker by packing' t, claimed_by_member = (select john from ids) and packed from packing_items where id = (select v::uuid from ctx where k='pack2');
select pg_temp.expect_error($$select public.delete_packing_item((select v::uuid from ctx where k='pack'))$$, 'person who added');
select pg_temp.expect_error($$select public.vote_poll((select v::uuid from ctx where k='poll'), (select array_agg(id) from poll_options where poll_id=(select v::uuid from ctx where k='poll')))$$, 'just one');
select public.vote_poll((select v::uuid from ctx where k='poll'), array[(select id from poll_options where poll_id=(select v::uuid from ctx where k='poll') order by sort_order limit 1)]);
select public.vote_poll((select v::uuid from ctx where k='poll'), array[(select id from poll_options where poll_id=(select v::uuid from ctx where k='poll') order by sort_order desc limit 1)]);
select 'C votes after change' t, count(*) from poll_votes where member_id = (select john from ids); -- 1
select pg_temp.expect_error($$select public.set_poll_status((select v::uuid from ctx where k='poll'), 'closed')$$, 'made the poll');
select pg_temp.expect_error($$insert into polls(trip_id, question, created_by_member) values ((select trip from ids), 'x', (select john from ids))$$, 'permission');
-- receipts: only the expense creator or an organizer, and only inside the expense folder
insert into ctx select 'rexp', public.save_expense((select trip from ids), null, 'Taxi', 3000, 'transport', '2027-01-11', null, 'equal',
  jsonb_build_array(jsonb_build_object('member_id', (select john from ids), 'amount_cents', 3000)),
  jsonb_build_array(jsonb_build_object('member_id', (select john from ids), 'share_cents', 1500), jsonb_build_object('member_id', (select sarah from ids), 'share_cents', 1500)), null);
select pg_temp.expect_error($$select public.set_expense_receipt((select v::uuid from ctx where k='rexp'), 'elsewhere/x.jpg')$$, 'invalid receipt');
select public.set_expense_receipt((select v::uuid from ctx where k='rexp'), (select trip from ids)::text || '/' || (select v from ctx where k='rexp') || '/r.jpg');
select 'receipt saved' t, receipt_path is not null from expenses where id = (select v::uuid from ctx where k='rexp');
select 'C can open receipt folder' t, public.can_access_receipt_folder((select trip from ids)::text);
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect_error($$select public.set_expense_receipt((select v::uuid from ctx where k='rexp'), null)$$, 'person who added the expense');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select public.set_poll_status((select v::uuid from ctx where k='poll'), 'closed');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.expect_error($$select public.vote_poll((select v::uuid from ctx where k='poll'), '{}')$$, 'closed');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000e');
select 'outsider sees tools' t, (select count(*) from itinerary_items) + (select count(*) from packing_items) + (select count(*) from polls) + (select count(*) from poll_votes);
select 'outsider receipt folder' t, public.can_access_receipt_folder((select trip from ids)::text), public.can_access_receipt_folder('../etc');
reset role;

-- currency / handles / budgets / photos / pins
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
-- John's taxi (3000 trip cents) was really 27.64 EUR at 1.0855
select public.set_expense_fx((select v::uuid from ctx where k='rexp'), 'EUR', 2764, 1.0855, 'ECB via Frankfurter, 2027-01-11');
select 'fx saved' t, original_currency, original_amount_cents, fx_rate from expenses where id = (select v::uuid from ctx where k='rexp');
select pg_temp.expect_error($$select public.set_expense_fx((select v::uuid from ctx where k='rexp'), 'EUR', 1000, 1.0855, null)$$, 'does not match');
select public.set_payment_handles((select trip from ids), '@john-v', '$JohnCash', 'https://paypal.me/johnpp');
select 'handles' t, venmo, cashapp, paypal from trip_members where id = (select john from ids);
select pg_temp.expect_error($$select public.set_payment_handles((select trip from ids), 'bad handle!', null, null)$$, 'check');
select pg_temp.expect_error($$select public.set_trip_budget((select trip from ids), 50000)$$, 'organizers');
insert into ctx select 'photo', public.add_trip_photo((select trip from ids), (select trip from ids)::text || '/a.jpg', 'Sunset');
select public.add_trip_photo((select trip from ids), (select trip from ids)::text || '/b.jpg', null);
select 'photo notifications (1 per hour)' t, count(*) from (select 1) x, lateral (select count(*) c from notifications) n;
select pg_temp.expect_error($$select public.add_trip_photo((select trip from ids), 'other/../x.jpg', null)$$, 'invalid photo');
insert into ctx select 'pin', public.add_trip_pin((select trip from ids), 'Joe''s Stone Crab', 'food', 25.77, -80.135, '11 Washington Ave', null);
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect_error($$select public.delete_trip_photo((select v::uuid from ctx where k='photo'))$$, 'person who added');
select pg_temp.expect_error($$select public.delete_trip_pin((select v::uuid from ctx where k='pin'))$$, 'person who added');
select pg_temp.expect_error($$select public.set_expense_fx((select v::uuid from ctx where k='rexp'), null, null, null, null)$$, 'person who added the expense');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select public.set_trip_budget((select trip from ids), 150000);
select public.set_category_budget((select trip from ids), 'food', 40000);
select public.set_category_budget((select trip from ids), 'food', 45000);
select 'cat budget' t, amount_cents from trip_category_budgets where trip_id = (select trip from ids);
select 'organizer deletes photo' t, public.delete_trip_photo((select v::uuid from ctx where k='photo')) like '%/a.jpg';
select public.delete_trip_pin((select v::uuid from ctx where k='pin'));
select pg_temp.as_user('00000000-0000-0000-0000-00000000000e');
select 'outsider sees' t, (select count(*) from trip_photos) + (select count(*) from trip_pins) + (select count(*) from trip_category_budgets);
select 'outsider folder' t, public.can_access_trip_folder((select trip from ids)::text);
-- Trip notes and expense comments
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
insert into ctx select 'note', public.save_trip_note((select trip from ids), null, 'Airbnb door code', '4821#', true);
select public.save_trip_note((select trip from ids), (select v::uuid from ctx where k='note'), 'Airbnb door code', '4822#', true);
select 'note edited' t, body from trip_notes where id = (select v::uuid from ctx where k='note');
select pg_temp.expect_error($$select public.save_trip_note((select trip from ids), null, '  ', 'x', false)$$, 'title');
insert into ctx select 'cmt', public.add_expense_comment((select v::uuid from ctx where k='rexp'), 'Was this with tip?');
select pg_temp.expect_error($$select public.add_expense_comment((select v::uuid from ctx where k='rexp'), '')$$, 'write a comment');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000e');
select 'outsider sees notes/comments' t, (select count(*) from trip_notes) + (select count(*) from expense_comments);
select pg_temp.expect_error($$select public.add_expense_comment((select v::uuid from ctx where k='rexp'), 'hi')$$, 'not allowed');
select pg_temp.expect_error($$select public.delete_trip_note((select v::uuid from ctx where k='note'))$$, 'not allowed');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select 'comment notified expense creator' t, count(*) > 0 from notifications where type = 'expense_comment';
select pg_temp.expect_error($$select public.delete_expense_comment((select v::uuid from ctx where k='cmt'))$$, 'person who wrote');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select public.delete_expense_comment((select v::uuid from ctx where k='cmt'));
select public.delete_trip_note((select v::uuid from ctx where k='note'));
select 'cleaned up' t, (select count(*) from trip_notes) + (select count(*) from expense_comments);
reset role;
