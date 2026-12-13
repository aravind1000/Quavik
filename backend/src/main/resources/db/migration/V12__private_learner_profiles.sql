create table learner_profiles (
 account_id varchar(36) primary key references accounts(id) on delete cascade,
 version int not null default 0 check(version>=0), handle varchar(30) unique,
 headline varchar(120) not null default '', bio varchar(600) not null default '',
 location varchar(100) not null default '', github_url varchar(2000) not null default '',
 linkedin_url varchar(2000) not null default '', website_url varchar(2000) not null default '',
 avatar_color varchar(12) not null default 'BLUE' check(avatar_color in ('BLUE','VIOLET','TEAL','AMBER','CORAL','SLATE')),
 is_public boolean not null default false, show_activity boolean not null default false,
 show_stats boolean not null default false, updated_at timestamp with time zone not null,
 check(not is_public or handle is not null)
);
create index ix_learner_profiles_visibility on learner_profiles(is_public,handle);
