create table workspace_lists (
 id varchar(36) primary key, account_id varchar(36) not null references accounts(id) on delete cascade,
 title varchar(100) not null, description text not null,
 created_at timestamp with time zone not null, updated_at timestamp with time zone not null
);
create index ix_workspace_lists_owner on workspace_lists(account_id,updated_at);
create table workspace_list_items (
 list_id varchar(36) not null references workspace_lists(id) on delete cascade,
 content_id varchar(100) not null references content_items(id), position int not null check(position>=0 and position<200),
 created_at timestamp with time zone not null, primary key(list_id,content_id),unique(list_id,position)
);
create table workspace_snippets (
 id varchar(36) primary key, account_id varchar(36) not null references accounts(id) on delete cascade,
 title varchar(100) not null, language varchar(8) not null check(language in ('JAVA','SQL')),
 code text not null, description text not null, content_id varchar(100) references content_items(id) on delete set null,
 content_version int, created_at timestamp with time zone not null,updated_at timestamp with time zone not null
);
create index ix_workspace_snippets_owner on workspace_snippets(account_id,language,updated_at);
create table workspace_snippet_tags (
 snippet_id varchar(36) not null references workspace_snippets(id) on delete cascade,
 tag varchar(24) not null,search_key varchar(24) not null,position int not null check(position>=0 and position<8),
 primary key(snippet_id,search_key),unique(snippet_id,position)
);
create table workspace_bugs (
 id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,
 title varchar(120) not null,description text not null,status varchar(20) not null check(status in ('OPEN','INVESTIGATING','RESOLVED')),
 content_id varchar(100) references content_items(id) on delete set null,root_cause text not null,resolution text not null,
 created_at timestamp with time zone not null,updated_at timestamp with time zone not null
);
create index ix_workspace_bugs_owner on workspace_bugs(account_id,status,updated_at);
create table workspace_pins (
 account_id varchar(36) not null references accounts(id) on delete cascade,
 subject varchar(16) not null check(subject in ('DSA','SQL','LESSON','DESIGN','INCIDENT')),
 position int not null check(position>=0 and position<5),updated_at timestamp with time zone not null,
 primary key(account_id,subject),unique(account_id,position)
);
create table focus_sessions (
 id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,
 active_account_id varchar(36) unique references accounts(id) on delete cascade,
 label varchar(120) not null,content_id varchar(100) references content_items(id) on delete set null,
 planned_minutes int not null check(planned_minutes between 5 and 120),
 status varchar(16) not null check(status in ('RUNNING','PAUSED','COMPLETED','CANCELLED')),
 measured_seconds int not null default 0 check(measured_seconds between 0 and 21600),
 credited_seconds int not null default 0 check(credited_seconds>=0 and credited_seconds<=planned_minutes*60),
 timezone varchar(80) not null,study_date date not null,
 started_at timestamp with time zone not null,running_since timestamp with time zone,paused_at timestamp with time zone,
 finished_at timestamp with time zone,updated_at timestamp with time zone not null,
 check((status in ('RUNNING','PAUSED') and active_account_id is not null and active_account_id=account_id and finished_at is null)
    or(status in ('COMPLETED','CANCELLED') and active_account_id is null and finished_at is not null)),
 check((status='RUNNING' and running_since is not null) or(status<>'RUNNING' and running_since is null)),
 check(status='COMPLETED' or credited_seconds=0)
);
create index ix_focus_sessions_owner_date on focus_sessions(account_id,study_date,started_at);
