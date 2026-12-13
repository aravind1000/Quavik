create table alfa_sync_runs (
 id varchar(36) primary key,
 state varchar(16) not null check(state in ('QUEUED','RUNNING','WAITING','FAILED','COMPLETE','CANCELLED')),
 requested_by varchar(36) references accounts(id) on delete set null,
 cursor_position int not null default 0 check(cursor_position>=0),
 expected_total int check(expected_total between 0 and 30000),
 fetched int not null default 0 check(fetched>=0),
 page_size int not null check(page_size between 1 and 100),
 attempts int not null default 0 check(attempts>=0),
 lease_token varchar(36),lease_until timestamp with time zone,
 next_attempt_at timestamp with time zone,
 message varchar(400) not null,
 started_at timestamp with time zone not null,updated_at timestamp with time zone not null,
 completed_at timestamp with time zone
);
create table alfa_source_state (
 id varchar(12) primary key check(id='ALFA'),
 current_run_id varchar(36) references alfa_sync_runs(id),
 last_completed_at timestamp with time zone,next_sync_at timestamp with time zone
);
insert into alfa_source_state(id) values('ALFA');
create table alfa_catalogue_problems (
 slug varchar(240) primary key,external_id varchar(60) not null,title varchar(300) not null,
 difficulty varchar(10) not null check(difficulty in ('Easy','Medium','Hard')),
 subject varchar(3) not null check(subject in ('DSA','SQL')),
 topic varchar(100) not null,source_premium boolean not null,
 available boolean not null default true,seen_run_id varchar(36) not null references alfa_sync_runs(id),
 synced_at timestamp with time zone not null
);
create table alfa_catalogue_tags (
 problem_slug varchar(240) not null references alfa_catalogue_problems(slug) on delete cascade,
 tag_slug varchar(100) not null,tag_name varchar(100) not null,
 primary key(problem_slug,tag_slug)
);
create index ix_alfa_catalogue_browse on alfa_catalogue_problems(available,subject,difficulty,title,slug);
create index ix_alfa_catalogue_run on alfa_catalogue_problems(seen_run_id);
create index ix_alfa_runs_due on alfa_sync_runs(state,next_attempt_at,lease_until);
