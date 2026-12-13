alter table dsa_problem_versions add column source_premium boolean not null default false;
create table sql_problems (
 id varchar(100) primary key, live_version int,
 publication varchar(20) not null check(publication in ('DRAFT','PUBLISHED','ARCHIVED')),
 created_at timestamp with time zone not null
);
create table sql_problem_versions (
 problem_id varchar(100) not null references sql_problems(id) on delete cascade,
 version int not null check(version>0), title varchar(180) not null,
 source_premium boolean not null default false,
 source varchar(20) not null check(source in ('ORIGINAL','LEETCODE')),
 content_id varchar(100) references content_items(id), url varchar(300),
 topic varchar(80) not null, difficulty varchar(10) not null check(difficulty in ('Easy','Medium','Hard')),
 minutes int not null check(minutes between 1 and 240), created_at timestamp with time zone not null,
 primary key(problem_id,version),
 check((source='ORIGINAL' and content_id is not null and url is null) or (source='LEETCODE' and content_id is null and url is not null))
);
alter table sql_problems add constraint sql_problem_live_fk foreign key(id,live_version) references sql_problem_versions(problem_id,version);
create table sql_folders (
 slug varchar(100) primary key,live_version int,
 publication varchar(20) not null check(publication in ('DRAFT','PUBLISHED','ARCHIVED')),
 created_at timestamp with time zone not null
);
create table sql_folder_versions (
 folder_slug varchar(100) not null references sql_folders(slug) on delete cascade,
 version int not null check(version>0),title varchar(180) not null,summary varchar(1000) not null,
 company varchar(120),access varchar(20) not null check(access in ('FREE','COMPANY_PASS')),
 illustrative boolean not null,created_at timestamp with time zone not null,
 primary key(folder_slug,version)
);
alter table sql_folders add constraint sql_folder_live_fk foreign key(slug,live_version) references sql_folder_versions(folder_slug,version);
create table sql_folder_sections (
 folder_slug varchar(100) not null,folder_version int not null,id varchar(100) not null,
 title varchar(180) not null,position int not null check(position>=0),
 primary key(folder_slug,folder_version,id), unique(folder_slug,folder_version,position),
 foreign key(folder_slug,folder_version) references sql_folder_versions(folder_slug,version) on delete cascade
);
create table sql_folder_entries (
 folder_slug varchar(100) not null,folder_version int not null,section_id varchar(100) not null,
 problem_id varchar(100) not null references sql_problems(id),position int not null check(position>=0),
 primary key(folder_slug,folder_version,problem_id), unique(folder_slug,folder_version,section_id,position),
 foreign key(folder_slug,folder_version,section_id) references sql_folder_sections(folder_slug,folder_version,id) on delete cascade
);
create table sql_problem_progress (
 account_id varchar(36) not null references accounts(id) on delete cascade,
 problem_id varchar(100) not null references sql_problems(id),problem_version int not null,
 original_content_version int check(original_content_version is null or original_content_version>0),
 status varchar(20) not null check(status in ('NOT_STARTED','SELF_COMPLETED','REVIEW')),
 updated_at timestamp with time zone not null,primary key(account_id,problem_id),
 foreign key(problem_id,problem_version) references sql_problem_versions(problem_id,version)
);
create table sql_problem_bookmarks (
 account_id varchar(36) not null references accounts(id) on delete cascade,
 problem_id varchar(100) not null references sql_problems(id),created_at timestamp with time zone not null,
 primary key(account_id,problem_id)
);
create index sql_problem_publication on sql_problems(publication,id);
create index sql_folder_publication on sql_folders(publication,slug);
create index sql_problem_filters on sql_problem_versions(topic,difficulty,problem_id,version);
