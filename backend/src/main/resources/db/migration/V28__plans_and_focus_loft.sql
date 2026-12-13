insert into products(id,title,price_minor,currency) select 'quavik-plus','Quavik Plus',149900,'INR' where not exists(select 1 from products where id='quavik-plus');
insert into products(id,title,price_minor,currency) select 'quavik-max','Quavik Max',249900,'INR' where not exists(select 1 from products where id='quavik-max');
insert into products(id,title,price_minor,currency) select 'quavik-max-upgrade','Quavik Plus to Max upgrade',100000,'INR' where not exists(select 1 from products where id='quavik-max-upgrade');
create table plan_pricing(id integer primary key check(id=1),version integer not null default 0,updated_at timestamp with time zone not null);
insert into plan_pricing values(1,0,current_timestamp);
create table plan_tiers(
 id varchar(30) primary key,product_id varchar(60) unique references products(id),name varchar(80) not null,description varchar(500) not null,
 max_starts_per_day integer not null check(max_starts_per_day between 1 and 24),max_minutes integer not null check(max_minutes between 5 and 120),
 history_days integer not null check(history_days in(7,30,90)),export_allowed boolean not null,routines_allowed boolean not null,
 max_routines integer not null check(max_routines between 0 and 6),featured boolean not null
);
insert into plan_tiers values('free',null,'Free','Core practice and a focused daily rhythm.',3,50,7,false,false,0,false);
insert into plan_tiers values('quavik-plus','quavik-plus','Quavik Plus','One-time Plus access, Incident Labs and expanded focus tools.',12,90,30,true,false,0,true);
insert into plan_tiers values('quavik-max','quavik-max','Quavik Max','One-time Max access, Incident Labs, company collections and focus routines.',24,120,90,true,true,6,false);
alter table focus_sessions add column limit_plan_id varchar(30) not null default 'free' references plan_tiers(id);
alter table focus_sessions add column max_minutes_at_start integer not null default 120 check(max_minutes_at_start between 5 and 120);
alter table focus_sessions add column starts_per_day_at_start integer not null default 24 check(starts_per_day_at_start between 1 and 24);
alter table focus_sessions add column edit_version integer not null default 0;
alter table focus_sessions add column outcome varchar(20) not null default 'NOT_RECORDED' check(outcome in('ACHIEVED','PARTIAL','BLOCKED','NOT_RECORDED'));
alter table focus_sessions add column reflection text not null default '';
alter table focus_sessions add column client_request_id varchar(36);
alter table focus_sessions add column request_hash varchar(64);
alter table focus_sessions add column break_minutes integer not null default 5 check(break_minutes between 1 and 30);
alter table focus_sessions add column routine_name varchar(80) not null default '';
create unique index ix_focus_request_owner on focus_sessions(account_id,client_request_id);
create index ix_focus_owner_started on focus_sessions(account_id,started_at);
create table focus_preferences(
 account_id varchar(36) primary key references accounts(id) on delete cascade,version integer not null default 0,
 daily_goal_minutes integer not null check(daily_goal_minutes between 5 and 480),default_minutes integer not null check(default_minutes between 5 and 120),
 break_minutes integer not null check(break_minutes between 1 and 30),updated_at timestamp with time zone not null
);
create table focus_routines(
 id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,name varchar(80) not null,
 planned_minutes integer not null check(planned_minutes between 5 and 120),break_minutes integer not null check(break_minutes between 1 and 30),
 notes varchar(1000) not null,edit_version integer not null default 0,created_at timestamp with time zone not null,updated_at timestamp with time zone not null
);
create index ix_focus_routine_owner on focus_routines(account_id,created_at);
alter table focus_sessions add column routine_id varchar(36) references focus_routines(id) on delete set null;
