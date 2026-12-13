create table reward_ledger (
 id varchar(36) primary key,
 account_id varchar(36) not null references accounts(id) on delete cascade,
 rule_id varchar(40) not null check(rule_id='STUDY_DAY_V1'),
 reward_date date not null,
 amount int not null check(amount=5),
 source_activity_at timestamp with time zone not null,
 awarded_at timestamp with time zone not null,
 unique(account_id,rule_id,reward_date)
);
create index ix_reward_ledger_owner_date on reward_ledger(account_id,reward_date desc,id);
create table reward_sync_state (
 account_id varchar(36) primary key references accounts(id) on delete cascade,
 last_synced_at timestamp with time zone not null,
 last_has_more boolean not null default false
);
