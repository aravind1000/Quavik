create table interview_workspace_versions (
 session_id varchar(36) not null references interview_sessions(id) on delete cascade,
 version int not null check(version between 0 and 200),notes text not null,created_at timestamp with time zone not null,
 primary key(session_id,version)
);
insert into interview_workspace_versions(session_id,version,notes,created_at)
 select id,0,'',created_at from interview_sessions;
create table interview_workspace_objects (
 session_id varchar(36) not null,workspace_version int not null,object_id varchar(64) not null,
 position int not null check(position between 0 and 99),object_type varchar(10) not null check(object_type in ('stroke','rect','arrow','text')),
 color varchar(8) not null check(color in ('ink','accent','blue','green')),
 x double precision,y double precision,width double precision,height double precision,x2 double precision,y2 double precision,
 stroke_width int,font_size int,object_text varchar(280),points text,
 primary key(session_id,workspace_version,object_id),unique(session_id,workspace_version,position),
 foreign key(session_id,workspace_version) references interview_workspace_versions(session_id,version) on delete cascade
);
create table interview_workspace_files (
 session_id varchar(36) not null,workspace_version int not null,file_id varchar(64) not null,
 position int not null check(position between 0 and 7),path varchar(160) not null,language varchar(16) not null,
 source_text text not null,
 primary key(session_id,workspace_version,file_id),unique(session_id,workspace_version,path),unique(session_id,workspace_version,position),
 foreign key(session_id,workspace_version) references interview_workspace_versions(session_id,version) on delete cascade
);
alter table interview_turns add column workspace_version int;
alter table interview_turns add constraint fk_interview_turn_workspace foreign key(session_id,workspace_version)
 references interview_workspace_versions(session_id,version) on delete cascade;
create table interview_clarifications (
 id varchar(36) primary key,session_id varchar(36) not null,position int not null,
 client_request_id varchar(36) not null,request_hash varchar(64) not null,
 kind varchar(8) not null check(kind in ('NUDGE','CLARIFY')),message varchar(2000) not null,
 answer_context text not null,code_context text not null,workspace_version int not null,
 status varchar(20) not null check(status in ('PENDING','REVIEWED','PROVIDER_ERROR','REFUSED','INTERRUPTED')),
 provenance varchar(20) not null check(provenance in ('GUIDED','AI_ADVISORY')),
 response text,provider_model varchar(100),failure_code varchar(32),
 lease_token varchar(36),lease_until timestamp with time zone,reserved_tokens int not null default 0 check(reserved_tokens>=0),
 created_at timestamp with time zone not null,finished_at timestamp with time zone,
 unique(session_id,client_request_id),
 foreign key(session_id,position) references interview_questions(session_id,position) on delete cascade,
 foreign key(session_id,workspace_version) references interview_workspace_versions(session_id,version) on delete cascade
);
create index ix_interview_clarifications_session on interview_clarifications(session_id,position,created_at);
create index ix_interview_clarifications_recovery on interview_clarifications(status,lease_until);
