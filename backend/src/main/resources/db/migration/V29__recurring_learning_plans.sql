create table subscription_offers(
 id varchar(30) primary key,plan_id varchar(30) not null references plan_tiers(id),term_months integer not null check(term_months in(1,6,12)),
 current_version integer not null default 1 check(current_version>0),enabled boolean not null default true,unique(plan_id,term_months)
);
create table subscription_offer_versions(
 offer_id varchar(30) not null references subscription_offers(id),version integer not null check(version>0),
 price_minor integer not null check(price_minor between 100 and 100000000),currency varchar(3) not null check(currency='INR'),created_at timestamp with time zone not null,
 primary key(offer_id,version)
);
insert into subscription_offers(id,plan_id,term_months) values('plus-1m','quavik-plus',1),('plus-6m','quavik-plus',6),('plus-12m','quavik-plus',12),('max-1m','quavik-max',1),('max-6m','quavik-max',6),('max-12m','quavik-max',12);
insert into subscription_offer_versions values('plus-1m',1,29900,'INR',current_timestamp),('plus-6m',1,149900,'INR',current_timestamp),('plus-12m',1,239900,'INR',current_timestamp),('max-1m',1,49900,'INR',current_timestamp),('max-6m',1,249900,'INR',current_timestamp),('max-12m',1,399900,'INR',current_timestamp);
create table subscription_provider_plans(
 id varchar(36) primary key,offer_id varchar(30) not null,offer_version integer not null,provider_mode varchar(4) not null check(provider_mode in('TEST','LIVE')),
 provider_plan_id varchar(100) unique,state varchar(20) not null check(state in('CREATING','CREATE_UNKNOWN','REJECTED','READY')),
 operation_token varchar(36),operation_until timestamp with time zone,created_at timestamp with time zone not null,updated_at timestamp with time zone not null,
 foreign key(offer_id,offer_version) references subscription_offer_versions(offer_id,version),unique(offer_id,offer_version,provider_mode)
);
create table plan_subscriptions(
 id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,active_account_id varchar(36) references accounts(id) on delete cascade,
 offer_id varchar(30) not null,offer_version integer not null,plan_id varchar(30) not null references plan_tiers(id),plan_name varchar(80) not null,
 term_months integer not null check(term_months in(1,6,12)),price_minor integer not null check(price_minor>0),currency varchar(3) not null check(currency='INR'),
 provider_mode varchar(4) not null check(provider_mode in('TEST','LIVE')),provider_plan_row_id varchar(36) references subscription_provider_plans(id),provider_subscription_id varchar(100) unique,
 client_request_id varchar(36) not null,request_hash varchar(64) not null,state varchar(20) not null check(state in('CREATING','CREATE_UNKNOWN','FAILED','CREATED','AUTHENTICATED','ACTIVE','PENDING','HALTED','PAUSED','CANCELLED','COMPLETED','EXPIRED')),
 provider_status varchar(20),checkout_url varchar(300),cancel_at_end boolean not null default false,cancel_requested boolean not null default false,cancel_confirmed_at timestamp with time zone,
 total_cycles integer not null check(total_cycles between 1 and 1200),billed_cycles integer not null default 0 check(billed_cycles>=0),create_sent boolean not null default false,operation_token varchar(36),operation_until timestamp with time zone,reconciled_at timestamp with time zone,failure_code varchar(40),
 created_at timestamp with time zone not null,updated_at timestamp with time zone not null,
 foreign key(offer_id,offer_version) references subscription_offer_versions(offer_id,version),unique(account_id,client_request_id),unique(active_account_id,provider_mode),check(active_account_id is null or active_account_id=account_id)
);
create index subscription_owner_created on plan_subscriptions(account_id,created_at);
create table subscription_invoices(
 provider_invoice_id varchar(100) primary key,subscription_id varchar(36) not null references plan_subscriptions(id) on delete cascade,
 provider_order_id varchar(100) not null,provider_payment_id varchar(100) not null unique,price_minor integer not null check(price_minor>0),currency varchar(3) not null check(currency='INR'),
 period_start timestamp with time zone not null,period_end timestamp with time zone not null,paid_at timestamp with time zone not null,verified_at timestamp with time zone not null,
 state varchar(12) not null check(state in('PAID','REFUNDED','DISPUTED')),check(period_end>period_start)
);
create index subscription_invoice_access on subscription_invoices(subscription_id,state,period_end);
create table subscription_payments(
 provider_payment_id varchar(100) primary key,provider_invoice_id varchar(100) not null unique references subscription_invoices(provider_invoice_id) on delete cascade,
 amount_minor integer not null check(amount_minor>0),currency varchar(3) not null check(currency='INR'),captured_at timestamp with time zone not null,
 refunded_minor integer not null default 0 check(refunded_minor>=0),state varchar(12) not null check(state in('CAPTURED','REFUNDED','DISPUTED')),check(refunded_minor<=amount_minor)
);
create table subscription_adjustments(
 provider_id varchar(100) primary key,provider_payment_id varchar(100) not null references subscription_payments(provider_payment_id) on delete cascade,
 kind varchar(12) not null check(kind in('REFUND','DISPUTE')),amount_minor integer not null check(amount_minor>0),currency varchar(3) not null check(currency='INR'),verified_at timestamp with time zone not null
);
create table subscription_events(
 id varchar(150) primary key,event_type varchar(60) not null,payload_hash varchar(64) not null,subscription_id varchar(36) not null references plan_subscriptions(id) on delete cascade,created_at timestamp with time zone not null
);
update plan_tiers set description='Incident Labs and expanded focus tools, renewed at your selected billing interval.' where id='quavik-plus';
update plan_tiers set description='Incident Labs, company collections and focus routines, renewed at your selected billing interval.' where id='quavik-max';
