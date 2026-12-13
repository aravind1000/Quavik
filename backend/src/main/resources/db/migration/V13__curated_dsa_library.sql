create table dsa_problems (
 id varchar(100) primary key, live_version int,
 publication varchar(20) not null check(publication in ('DRAFT','PUBLISHED','ARCHIVED')),
 created_at timestamp with time zone not null
);
create table dsa_problem_versions (
 problem_id varchar(100) not null references dsa_problems(id) on delete cascade,
 version int not null check(version>0), title varchar(180) not null,
 source varchar(20) not null check(source in ('ORIGINAL','LEETCODE')),
 content_id varchar(100) references content_items(id), url varchar(300),
 topic varchar(80) not null, difficulty varchar(10) not null check(difficulty in ('Easy','Medium','Hard')),
 minutes int not null check(minutes between 1 and 240), created_at timestamp with time zone not null,
 primary key(problem_id,version),
 check((source='ORIGINAL' and content_id is not null and url is null) or (source='LEETCODE' and content_id is null and url is not null))
);
alter table dsa_problems add constraint dsa_problem_live_fk foreign key(id,live_version) references dsa_problem_versions(problem_id,version);
create table dsa_folders (
 slug varchar(100) primary key,live_version int,
 publication varchar(20) not null check(publication in ('DRAFT','PUBLISHED','ARCHIVED')),
 created_at timestamp with time zone not null
);
create table dsa_folder_versions (
 folder_slug varchar(100) not null references dsa_folders(slug) on delete cascade,
 version int not null check(version>0),title varchar(180) not null,summary varchar(1000) not null,
 company varchar(120),access varchar(20) not null check(access in ('FREE','COMPANY_PASS')),
 illustrative boolean not null,created_at timestamp with time zone not null,
 primary key(folder_slug,version)
);
alter table dsa_folders add constraint dsa_folder_live_fk foreign key(slug,live_version) references dsa_folder_versions(folder_slug,version);
create table dsa_folder_sections (
 folder_slug varchar(100) not null,folder_version int not null,id varchar(100) not null,
 title varchar(180) not null,position int not null check(position>=0),
 primary key(folder_slug,folder_version,id), unique(folder_slug,folder_version,position),
 foreign key(folder_slug,folder_version) references dsa_folder_versions(folder_slug,version) on delete cascade
);
create table dsa_folder_entries (
 folder_slug varchar(100) not null,folder_version int not null,section_id varchar(100) not null,
 problem_id varchar(100) not null references dsa_problems(id),position int not null check(position>=0),
 primary key(folder_slug,folder_version,problem_id), unique(folder_slug,folder_version,section_id,position),
 foreign key(folder_slug,folder_version,section_id) references dsa_folder_sections(folder_slug,folder_version,id) on delete cascade
);
create table dsa_problem_progress (
 account_id varchar(36) not null references accounts(id) on delete cascade,
 problem_id varchar(100) not null references dsa_problems(id),problem_version int not null,
 original_content_version int check(original_content_version is null or original_content_version>0),
 status varchar(20) not null check(status in ('NOT_STARTED','SELF_COMPLETED','REVIEW')),
 updated_at timestamp with time zone not null,primary key(account_id,problem_id),
 foreign key(problem_id,problem_version) references dsa_problem_versions(problem_id,version)
);
create table dsa_problem_bookmarks (
 account_id varchar(36) not null references accounts(id) on delete cascade,
 problem_id varchar(100) not null references dsa_problems(id),created_at timestamp with time zone not null,
 primary key(account_id,problem_id)
);
create index dsa_problem_publication on dsa_problems(publication,id);
create index dsa_folder_publication on dsa_folders(publication,slug);
create index dsa_problem_filters on dsa_problem_versions(topic,difficulty,problem_id,version);
insert into products(id,title,price_minor,currency,edit_version) values('company-pass','Company practice pass',1900,'USD',1);
