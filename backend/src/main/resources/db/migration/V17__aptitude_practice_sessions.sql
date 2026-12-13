create table aptitude_practice_topics (
 id varchar(100) primary key, section varchar(20) not null check(section in ('QUANTITATIVE','LOGICAL','VERBAL')),
 title varchar(160) not null, summary varchar(1000) not null, resource_markdown text not null,
 sort_order int not null check(sort_order>=0), source_kind varchar(20) not null check(source_kind in ('AUTHORED','ADDITIONAL'))
);
create table aptitude_practice_sets (
 id varchar(100) primary key, current_version int, topic_id varchar(100) not null references aptitude_practice_topics(id),
 sort_order int not null check(sort_order>=0), publication varchar(20) not null check(publication in ('PUBLISHED','ARCHIVED'))
);
create table aptitude_practice_set_versions (
 set_id varchar(100) not null references aptitude_practice_sets(id), version int not null check(version>0),
 title varchar(160) not null, description varchar(1000) not null, section varchar(20) not null,
 topic_id varchar(100) not null references aptitude_practice_topics(id),
 topic_title varchar(160) not null, mode varchar(10) not null check(mode in ('PRACTICE','MOCK')),
 duration_seconds int not null check(duration_seconds between 60 and 14400), reuses_question_pool boolean not null,
 created_at timestamp with time zone not null, primary key(set_id,version)
);
alter table aptitude_practice_sets add constraint fk_aptitude_set_live foreign key(id,current_version) references aptitude_practice_set_versions(set_id,version);
create table aptitude_practice_set_questions (
 set_id varchar(100) not null, set_version int not null, position int not null check(position>=0),
 question_id varchar(100) not null, question_version int not null,
 primary key(set_id,set_version,position), unique(set_id,set_version,question_id),
 foreign key(set_id,set_version) references aptitude_practice_set_versions(set_id,version),
 foreign key(question_id,question_version) references aptitude_question_versions(question_id,version)
);
create table aptitude_practice_sessions (
 id varchar(36) primary key, account_id varchar(36) not null references accounts(id) on delete cascade,
 set_id varchar(100) not null, set_version int not null, client_request_id varchar(80) not null,
 retake_of varchar(36) references aptitude_practice_sessions(id),
 status varchar(12) not null check(status in ('ACTIVE','PAUSED','COMPLETED')),
 elapsed_millis bigint not null default 0 check(elapsed_millis>=0), active_since timestamp with time zone,
 created_at timestamp with time zone not null, updated_at timestamp with time zone not null, completed_at timestamp with time zone,
 unique(account_id,client_request_id),
 foreign key(set_id,set_version) references aptitude_practice_set_versions(set_id,version),
 check((status='ACTIVE' and active_since is not null and completed_at is null) or
       (status='PAUSED' and active_since is null and completed_at is null) or
       (status='COMPLETED' and active_since is null and completed_at is not null))
);
create index ix_aptitude_session_owner on aptitude_practice_sessions(account_id,created_at);
create index ix_aptitude_session_set on aptitude_practice_sessions(account_id,set_id,status);
create table aptitude_practice_session_items (
 session_id varchar(36) not null references aptitude_practice_sessions(id) on delete cascade,
 position int not null check(position>=0), question_id varchar(100) not null, question_version int not null,
 selected_option int check(selected_option between 0 and 3), checked_at timestamp with time zone,
 correct boolean, attempt_id varchar(36) unique references aptitude_attempts(id),
 primary key(session_id,question_id), unique(session_id,position),
 foreign key(question_id,question_version) references aptitude_question_versions(question_id,version),
 check((checked_at is null and correct is null and attempt_id is null) or (checked_at is not null and correct is not null))
);
