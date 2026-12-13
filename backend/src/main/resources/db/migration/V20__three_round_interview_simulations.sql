create table interview_simulations (
 session_id varchar(36) primary key references interview_sessions(id) on delete cascade,
 content_version int not null check(content_version>0),edit_version int not null default 0 check(edit_version>=0),
 current_round int not null check(current_round between 1 and 3),
 phase varchar(16) not null check(phase in ('INTRO','ACTIVE','ROUND_REVIEW','COMPLETED')),
 final_outcome varchar(24) check(final_outcome in ('SIMULATED_OFFER','NOT_YET_READY')),
 final_provenance varchar(20) check(final_provenance in ('SELF_REPORTED','AI_ADVISORY','MIXED')),
 created_at timestamp with time zone not null,updated_at timestamp with time zone not null,finished_at timestamp with time zone
);
create table interview_rounds (
 session_id varchar(36) not null references interview_simulations(session_id) on delete cascade,
 round_number int not null check(round_number between 1 and 3),round_id varchar(40) not null,
 persona_id varchar(20) not null,interviewer_name varchar(80) not null,interviewer_role varchar(100) not null,
 title varchar(160) not null,introduction text not null,warmup_question text not null,warmup_answer varchar(2000),
 start_request_id varchar(36),start_hash varchar(64),
 status varchar(16) not null check(status in ('LOCKED','INTRO','ACTIVE','REVIEW_PENDING','REVIEWED')),
 first_question_position int not null check(first_question_position in (0,2,4)),question_count int not null check(question_count=2),
 started_at timestamp with time zone,finished_at timestamp with time zone,
 primary key(session_id,round_number),unique(session_id,round_id),unique(session_id,start_request_id)
);
create table interview_round_criteria (
 session_id varchar(36) not null,round_number int not null,criterion_id varchar(40) not null,
 position int not null check(position between 0 and 3),title varchar(120) not null,description varchar(600) not null,required boolean not null,
 primary key(session_id,round_number,criterion_id),unique(session_id,round_number,position),
 foreign key(session_id,round_number) references interview_rounds(session_id,round_number) on delete cascade
);
create table interview_question_tasks (
 session_id varchar(36) not null,position int not null,round_number int not null,
 task_kind varchar(12) not null check(task_kind in ('TEXT','CODE','WHITEBOARD')),
 title varchar(160) not null,starter_code text not null,examples_json text not null,response_expectations text not null,probing_questions text not null,
 reference_explanation text not null,reference_code text not null,checks_json text not null,
 primary key(session_id,position),
 foreign key(session_id,position) references interview_questions(session_id,position) on delete cascade,
 foreign key(session_id,round_number) references interview_rounds(session_id,round_number) on delete cascade
);
create table interview_round_reviews (
 id varchar(36) primary key,session_id varchar(36) not null,round_number int not null,
 client_request_id varchar(36) not null,request_hash varchar(64) not null,
 attempt_number int not null check(attempt_number between 1 and 3),
 status varchar(20) not null check(status in ('PENDING','REVIEWED','PROVIDER_ERROR','REFUSED','INTERRUPTED')),
 provenance varchar(20) not null check(provenance in ('AI_ADVISORY','SELF_REPORTED')),
 summary varchar(1800),decision varchar(16) check(decision in ('ADVANCE','NOT_YET_READY')),failure_code varchar(32),
 provider_model varchar(100),workspace_version int not null,
 lease_token varchar(36),lease_until timestamp with time zone,reserved_tokens int not null default 0 check(reserved_tokens>=0),
 fallback_hash varchar(64),created_at timestamp with time zone not null,finished_at timestamp with time zone,
 unique(session_id,client_request_id),unique(session_id,round_number,attempt_number),unique(id,session_id,round_number),
 foreign key(session_id,round_number) references interview_rounds(session_id,round_number) on delete cascade,
 foreign key(session_id,workspace_version) references interview_workspace_versions(session_id,version) on delete cascade
);
create index ix_interview_round_reviews_session on interview_round_reviews(session_id,round_number,created_at);
create index ix_interview_round_reviews_recovery on interview_round_reviews(status,lease_until);
create table interview_round_evidence (
 review_id varchar(36) not null,session_id varchar(36) not null,round_number int not null,criterion_id varchar(40) not null,
 rating varchar(16) not null check(rating in ('DEMONSTRATED','NEEDS_WORK','NOT_OBSERVED')),evidence varchar(1500) not null,
 primary key(review_id,criterion_id),
 foreign key(review_id,session_id,round_number) references interview_round_reviews(id,session_id,round_number) on delete cascade,
 foreign key(session_id,round_number,criterion_id) references interview_round_criteria(session_id,round_number,criterion_id) on delete cascade
);
create table interview_round_evidence_positions (
 review_id varchar(36) not null,criterion_id varchar(40) not null,session_id varchar(36) not null,round_number int not null,question_position int not null,
 primary key(review_id,criterion_id,question_position),
 foreign key(review_id,criterion_id) references interview_round_evidence(review_id,criterion_id) on delete cascade,
 foreign key(review_id,session_id,round_number) references interview_round_reviews(id,session_id,round_number) on delete cascade,
 foreign key(session_id,question_position) references interview_questions(session_id,position) on delete cascade
);
alter table interview_clarifications add column probe_index int check(probe_index between 0 and 2);
