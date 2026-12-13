create table ai_interview_sessions (
 id varchar(36) primary key,account_id varchar(36) not null references accounts(id),
 title varchar(160) not null,status varchar(32) not null,version int not null default 0,
 setup_json text not null,blueprint_json text not null,profile_id varchar(36),
 current_round int not null default 0,next_sequence bigint not null default 1,
 ai_consent boolean not null default false,retention_days int not null default 90,
 failure_code varchar(40),last_heartbeat timestamp with time zone,
 created_at timestamp with time zone not null,updated_at timestamp with time zone not null,
 ended_at timestamp with time zone,deleted_at timestamp with time zone,
 create_key varchar(100) not null,create_hash varchar(64) not null,
 unique(account_id,create_key),check(version>=0),check(current_round>=0)
);
create index ai_interview_owner_history on ai_interview_sessions(account_id,created_at);
create table ai_interview_rounds (
 id varchar(36) primary key,session_id varchar(36) not null references ai_interview_sessions(id) on delete cascade,
 position int not null,title varchar(160) not null,status varchar(32) not null,
 active_seconds int not null default 0,max_seconds int not null,
 task_kind varchar(32) not null default 'INTRO',current_question text not null,
 rubric_json text not null,task_json text not null,followup_count int not null default 0,
 question_count int not null default 0,practice_override boolean not null default false,
 outcome varchar(40),evaluation_json text,provider_handle text,
 meter_started_at timestamp with time zone,last_meter_at timestamp with time zone,
 last_heartbeat timestamp with time zone,lease_token varchar(64),lease_until timestamp with time zone,
 evaluation_key varchar(100),started_at timestamp with time zone,ended_at timestamp with time zone,
 unique(session_id,position),check(active_seconds>=0),check(max_seconds between 60 and 7200)
);
create index ai_interview_round_state on ai_interview_rounds(status,last_heartbeat);
create table ai_interview_events (
 id varchar(36) primary key,session_id varchar(36) not null references ai_interview_sessions(id) on delete cascade,
 round_id varchar(36) references ai_interview_rounds(id) on delete cascade,
 sequence_no bigint not null,kind varchar(40) not null,role varchar(20) not null,
 text_content text not null,payload text not null,provider_event_id varchar(160),
 created_at timestamp with time zone not null,unique(session_id,sequence_no),unique(session_id,provider_event_id)
);
create table ai_interview_actions (
 session_id varchar(36) not null references ai_interview_sessions(id) on delete cascade,
 request_id varchar(100) not null,request_hash varchar(64) not null,result_version int not null,
 created_at timestamp with time zone not null,primary key(session_id,request_id)
);
create table ai_interview_artifacts (
 id varchar(36) primary key,session_id varchar(36) not null references ai_interview_sessions(id) on delete cascade,
 round_id varchar(36) not null references ai_interview_rounds(id) on delete cascade,
 kind varchar(32) not null,content text not null,version int not null default 0,
 created_at timestamp with time zone not null,updated_at timestamp with time zone not null,
 unique(round_id,kind),check(version>=0)
);
create table ai_interview_live_tickets (
 token_hash varchar(64) primary key,account_id varchar(36) not null references accounts(id),
 session_id varchar(36) not null references ai_interview_sessions(id) on delete cascade,
 round_id varchar(36) not null references ai_interview_rounds(id) on delete cascade,
 expires_at timestamp with time zone not null,consumed_at timestamp with time zone
);
