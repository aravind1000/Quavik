create table interview_credit_policy (
 id int primary key check(id=1),version int not null default 0,
 welcome_credits int not null check(welcome_credits between 0 and 240),welcome_expiry_days int not null check(welcome_expiry_days between 1 and 365),
 monthly_plan_credits int not null check(monthly_plan_credits between 0 and 240),
 reward_credits int not null check(reward_credits between 0 and 240),reward_min_active_seconds int not null check(reward_min_active_seconds between 60 and 7200),
 reward_expiry_days int not null check(reward_expiry_days between 1 and 365),updated_at timestamp with time zone not null
);
insert into interview_credit_policy values(1,0,15,30,10,5,300,30,current_timestamp);
create table interview_credit_packs (
 id varchar(45) primary key,product_id varchar(60) not null unique references products(id),description varchar(1000) not null,
 credit_seconds int not null check(credit_seconds between 60 and 600000),provider_mode varchar(10) not null check(provider_mode in('TEST','LIVE')),
 enabled boolean not null default false,edit_version int not null default 0 check(edit_version>=0),created_at timestamp with time zone not null,updated_at timestamp with time zone not null
);
create table interview_credit_lots (
 id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,
 source_kind varchar(20) not null check(source_kind in('WELCOME','MONTHLY','REWARD','PROMO','PURCHASE')),
 source_key varchar(120) not null,granted_seconds int not null check(granted_seconds>0),provider_mode varchar(10) not null check(provider_mode in('NONE','TEST','LIVE')),
 expires_at timestamp with time zone,revoked_at timestamp with time zone,created_at timestamp with time zone not null,
 unique(account_id,source_kind,source_key)
);
create index interview_credit_lot_owner on interview_credit_lots(account_id,expires_at);
create table interview_credit_holds (
 id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,
 round_id varchar(36) not null unique references ai_interview_rounds(id),client_request_id varchar(100) not null,
 request_hash varchar(64) not null,reserved_seconds int not null check(reserved_seconds between 1 and 7200),
 consumed_seconds int not null default 0 check(consumed_seconds>=0),state varchar(16) not null check(state in('HELD','SETTLED','RELEASED')),
 created_at timestamp with time zone not null,updated_at timestamp with time zone not null,finalized_at timestamp with time zone,
 unique(account_id,client_request_id),check(consumed_seconds<=reserved_seconds)
);
create index interview_credit_hold_owner on interview_credit_holds(account_id,state);
create table interview_credit_allocations (
 hold_id varchar(36) not null references interview_credit_holds(id) on delete cascade,
 lot_id varchar(36) not null references interview_credit_lots(id) on delete cascade,
 reserved_seconds int not null check(reserved_seconds>0),consumed_seconds int not null default 0 check(consumed_seconds>=0),
 primary key(hold_id,lot_id),check(consumed_seconds<=reserved_seconds)
);
create table interview_credit_ledger (
 id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,
 lot_id varchar(36) not null references interview_credit_lots(id) on delete cascade,
 kind varchar(16) not null check(kind in('GRANT','SPEND','REVERSE')),amount_seconds int not null,
 reference_kind varchar(40) not null,reference_id varchar(120) not null,created_at timestamp with time zone not null,
 unique(account_id,kind,reference_kind,reference_id,lot_id),
 check((kind='GRANT' and amount_seconds>0) or (kind in('SPEND','REVERSE') and amount_seconds<0))
);
create index interview_credit_ledger_owner on interview_credit_ledger(account_id,created_at);
create index interview_credit_ledger_lot on interview_credit_ledger(lot_id,created_at);
create index interview_credit_allocation_lot on interview_credit_allocations(lot_id);
create table interview_credit_order_packs (
 order_id varchar(36) primary key references payment_orders(id),pack_id varchar(45) not null references interview_credit_packs(id),
 pack_version int not null,credit_seconds int not null check(credit_seconds>0),granted_lot_id varchar(36) references interview_credit_lots(id),
 revoked_at timestamp with time zone,created_at timestamp with time zone not null
);
create table interview_credit_promos (
 id varchar(36) primary key,code_hash varchar(64) not null unique,label varchar(120) not null,
 credit_seconds int not null check(credit_seconds between 60 and 600000),expires_at timestamp with time zone,
 max_redemptions int not null check(max_redemptions between 1 and 10000),redemptions int not null default 0 check(redemptions>=0),
 enabled boolean not null default true,edit_version int not null default 0,created_at timestamp with time zone not null,updated_at timestamp with time zone not null,
 check(redemptions<=max_redemptions)
);
create table interview_credit_promo_claims (
 promo_id varchar(36) not null references interview_credit_promos(id),account_id varchar(36) not null references accounts(id) on delete cascade,
 lot_id varchar(36) not null references interview_credit_lots(id) on delete cascade,created_at timestamp with time zone not null,primary key(promo_id,account_id)
);
create table interview_credit_promo_attempts (
 account_id varchar(36) primary key references accounts(id) on delete cascade,window_started_at timestamp with time zone not null,attempts int not null check(attempts>=0)
);
create index interview_credit_promo_owner on interview_credit_promo_claims(account_id,created_at);
