create table interview_sessions (
 id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,
 title varchar(100) not null,mode varchar(8) not null check(mode in ('GUIDED','AI')),
 track varchar(16) not null check(track in ('JAVA','BACKEND','DESIGN','BEHAVIORAL','MIXED')),
 status varchar(12) not null check(status in ('ACTIVE','PAUSED','COMPLETED')),
 max_turns int not null check(max_turns between 1 and 8),turn_count int not null default 0 check(turn_count between 0 and 8),
 ai_consent boolean not null,camera_telemetry_consent boolean not null,
 created_at timestamp with time zone not null,updated_at timestamp with time zone not null,completed_at timestamp with time zone,
 check(mode<>'AI' or ai_consent=true),check(turn_count<=max_turns)
);
create index ix_interview_sessions_owner on interview_sessions(account_id,updated_at);
create table interview_questions (
 session_id varchar(36) not null references interview_sessions(id) on delete cascade,
 position int not null check(position between 0 and 7),question_id varchar(100) not null,
 topic varchar(100) not null,prompt text not null,rubric text not null,model_answer text not null,
 origin varchar(20) not null check(origin in ('AUTHORED','AI_ADVISORY')),
 primary key(session_id,position)
);
create table interview_drafts (
 session_id varchar(36) primary key references interview_sessions(id) on delete cascade,
 answer text not null,code text not null,updated_at timestamp with time zone not null
);
create table interview_turns (
 id varchar(36) primary key,session_id varchar(36) not null references interview_sessions(id) on delete cascade,
 position int not null,client_request_id varchar(36) not null,request_hash varchar(64) not null,
 answer text not null,code text not null,
 status varchar(20) not null check(status in ('PENDING','REVIEWED','PROVIDER_ERROR','REFUSED','INTERRUPTED')),
 provenance varchar(20) not null check(provenance in ('GUIDED_SELF_REVIEW','AI_ADVISORY','GUIDED_FALLBACK')),
 feedback text,provider_model varchar(100),failure_code varchar(32),
 lease_token varchar(36),lease_until timestamp with time zone,
 reserved_tokens int not null default 0 check(reserved_tokens>=0),
 created_at timestamp with time zone not null,finished_at timestamp with time zone,
 unique(session_id,client_request_id),unique(session_id,position),
 foreign key(session_id,position) references interview_questions(session_id,position) on delete cascade
);
create index ix_interview_turns_recovery on interview_turns(status,lease_until);
create table interview_camera_summaries (
 session_id varchar(36) primary key references interview_sessions(id) on delete cascade,
 samples int not null check(samples between 0 and 10000),face_present_samples int not null check(face_present_samples>=0 and face_present_samples<=samples),
 multiple_faces_samples int not null check(multiple_faces_samples>=0 and multiple_faces_samples<=face_present_samples),
 away_samples int not null check(away_samples>=0 and away_samples<=samples),
 movement_events int not null check(movement_events between 0 and 10000),
 duration_seconds int not null check(duration_seconds between 0 and 14400),updated_at timestamp with time zone not null
);
create table interview_ai_guard (id int primary key check(id=1));
insert into interview_ai_guard(id) values(1);
create table interview_ai_daily_usage (
 account_id varchar(36) not null references accounts(id) on delete cascade,usage_day date not null,
 requests int not null check(requests>=0),reserved_tokens int not null check(reserved_tokens>=0),primary key(account_id,usage_day)
);
create table interview_ai_global_usage (
 usage_day date primary key,requests int not null check(requests>=0),reserved_tokens int not null check(reserved_tokens>=0)
);
create table interview_ai_slots (
 id int primary key check(id between 1 and 2),lease_token varchar(36),lease_until timestamp with time zone
);
insert into interview_ai_slots(id) values(1);
insert into interview_ai_slots(id) values(2);
