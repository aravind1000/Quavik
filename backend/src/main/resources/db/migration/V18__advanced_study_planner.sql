alter table planner_tasks alter column content_id drop not null;
alter table planner_tasks alter column scheduled_date drop not null;
alter table planner_tasks add column aptitude_set_id varchar(100) references aptitude_practice_sets(id);
alter table planner_tasks add column content_version int;
alter table planner_tasks add column aptitude_set_version int;
alter table planner_tasks add column custom_title varchar(180) not null default '';
alter table planner_tasks add column priority varchar(10) not null default 'NORMAL' check(priority in ('LOW','NORMAL','HIGH'));
alter table planner_tasks add column notes varchar(4000) not null default '';
alter table planner_tasks add column edit_version int not null default 1 check(edit_version>0);
alter table planner_tasks add column completed_at timestamp with time zone;
alter table planner_tasks add column updated_at timestamp with time zone;
update planner_tasks set updated_at=created_at;
alter table planner_tasks alter column updated_at set not null;
alter table planner_tasks alter column updated_at set default CURRENT_TIMESTAMP;
alter table planner_tasks add constraint ck_planner_source check(
 (content_id is not null and aptitude_set_id is null) or
 (content_id is null and aptitude_set_id is not null) or
 (content_id is null and aptitude_set_id is null and length(trim(custom_title))>0));
alter table planner_tasks add constraint fk_planner_aptitude_version foreign key(aptitude_set_id,aptitude_set_version) references aptitude_practice_set_versions(set_id,version);
alter table planner_tasks add constraint fk_planner_content_version foreign key(content_id,content_version) references content_versions(content_id,version);
create unique index ux_planner_owner_aptitude on planner_tasks(account_id,aptitude_set_id);
create index ix_planner_owner_status_date on planner_tasks(account_id,status,scheduled_date);
alter table planner_preferences add column edit_version int not null default 1;
alter table planner_preferences add column updated_at timestamp with time zone not null default CURRENT_TIMESTAMP;
create table planner_content_goals (
 account_id varchar(36) not null references accounts(id) on delete cascade,
 content_id varchar(100) not null references content_items(id), position int not null check(position>=0),
 primary key(account_id,content_id), unique(account_id,position)
);
create table planner_aptitude_goals (
 account_id varchar(36) not null references accounts(id) on delete cascade,
 set_id varchar(100) not null references aptitude_practice_sets(id), position int not null check(position>=0),
 primary key(account_id,set_id), unique(account_id,position)
);
create table planner_weekly_availability (
 account_id varchar(36) not null references accounts(id) on delete cascade,
 weekday int not null check(weekday between 1 and 7), minutes int not null check(minutes between 0 and 480),
 primary key(account_id,weekday)
);
create table planner_day_overrides (
 account_id varchar(36) not null references accounts(id) on delete cascade,
 study_date date not null, minutes int not null check(minutes between 0 and 480),
 updated_at timestamp with time zone not null, primary key(account_id,study_date)
);
insert into planner_weekly_availability(account_id,weekday,minutes)
 select account_id,1,case when position(',1,' in ','||days||',')>0 then minutes_per_day else 0 end from planner_preferences union all
 select account_id,2,case when position(',2,' in ','||days||',')>0 then minutes_per_day else 0 end from planner_preferences union all
 select account_id,3,case when position(',3,' in ','||days||',')>0 then minutes_per_day else 0 end from planner_preferences union all
 select account_id,4,case when position(',4,' in ','||days||',')>0 then minutes_per_day else 0 end from planner_preferences union all
 select account_id,5,case when position(',5,' in ','||days||',')>0 then minutes_per_day else 0 end from planner_preferences union all
 select account_id,6,case when position(',6,' in ','||days||',')>0 then minutes_per_day else 0 end from planner_preferences union all
 select account_id,7,case when position(',7,' in ','||days||',')>0 then minutes_per_day else 0 end from planner_preferences;
