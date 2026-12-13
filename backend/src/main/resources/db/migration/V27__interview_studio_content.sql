create table interview_studio_profiles (
 id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,
 version int not null default 0,approved boolean not null default false,summary text not null,
 target_role varchar(120) not null,years_experience decimal(4,1),source_resume_id varchar(36),
 created_at timestamp with time zone not null,updated_at timestamp with time zone not null,
 check(version>=0),check(years_experience is null or years_experience between 0 and 80)
);
create index studio_profile_owner on interview_studio_profiles(account_id,updated_at);
create table interview_studio_profile_entries (
 profile_id varchar(36) not null references interview_studio_profiles(id) on delete cascade,
 kind varchar(20) not null,position int not null,label varchar(200) not null,
 organization varchar(200) not null,description text not null,technologies text not null,
 primary key(profile_id,kind,position),check(kind in ('SKILL','EXPERIENCE','PROJECT','EDUCATION'))
);
create table interview_studio_resumes (
 id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,
 storage_key varchar(36) not null unique,original_name varchar(160) not null,media_type varchar(100) not null,
 size_bytes int not null,sha256 varchar(64) not null,state varchar(30) not null,progress int not null default 0,
 attempts int not null default 0,lease_until timestamp with time zone,lease_token varchar(36),profile_id varchar(36) references interview_studio_profiles(id) on delete set null,
 extracted_text text,error_code varchar(40),created_at timestamp with time zone not null,updated_at timestamp with time zone not null,
 unique(account_id,sha256),check(size_bytes between 1 and 2097152),check(progress between 0 and 100),check(attempts between 0 and 3)
);
create index studio_resume_owner on interview_studio_resumes(account_id,created_at);
create index studio_resume_claim on interview_studio_resumes(state,lease_until,created_at);
create table interview_studio_blueprints (
 id varchar(80) primary key,latest_version int not null,live_version int,publication varchar(20) not null,
 sort_order int not null default 0,updated_at timestamp with time zone not null,
 check(publication in ('DRAFT','PUBLISHED','ARCHIVED')),check(latest_version>=1)
);
create table interview_studio_blueprint_versions (
 blueprint_id varchar(80) not null references interview_studio_blueprints(id) on delete cascade,
 version int not null,title varchar(160) not null,category varchar(20) not null,level varchar(20) not null,
 summary text not null,source_label varchar(300) not null,source_url varchar(2000),source_checked_at varchar(10),
 generic boolean not null,created_at timestamp with time zone not null,primary key(blueprint_id,version),
 check(category in ('TECH','MANAGEMENT','GENERAL')),check(level in ('BEGINNER','INTERMEDIATE','ADVANCED'))
);
create table interview_studio_blueprint_rounds (
 blueprint_id varchar(80) not null,version int not null,position int not null,title varchar(160) not null,
 task_kind varchar(30) not null,minutes int not null,threshold decimal(3,1) not null,
 prompt text not null,primary key(blueprint_id,version,position),
 foreign key(blueprint_id,version) references interview_studio_blueprint_versions(blueprint_id,version) on delete cascade,
 check(task_kind in ('CODE','WHITEBOARD','TEXT')),check(minutes between 3 and 120),check(threshold between 0 and 10)
);
create table interview_studio_rubric_criteria (
 blueprint_id varchar(80) not null,version int not null,round_position int not null,criterion_id varchar(80) not null,
 title varchar(160) not null,description text not null,weight int not null,required boolean not null,
 evidence_types varchar(100) not null,sort_order int not null,
 primary key(blueprint_id,version,round_position,criterion_id),
 foreign key(blueprint_id,version,round_position) references interview_studio_blueprint_rounds(blueprint_id,version,position) on delete cascade,
 check(weight between 1 and 10)
);
create table interview_studio_report_jobs (
 id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,
 session_id varchar(36) not null references ai_interview_sessions(id) on delete cascade,
 client_request_id varchar(36) not null,snapshot_hash varchar(64) not null,snapshot_json text not null,
 state varchar(30) not null,progress int not null default 0,attempts int not null default 0,
 lease_until timestamp with time zone,lease_token varchar(36),error_code varchar(40),created_at timestamp with time zone not null,updated_at timestamp with time zone not null,
 unique(account_id,client_request_id),unique(session_id,snapshot_hash),check(progress between 0 and 100)
);
create index studio_report_claim on interview_studio_report_jobs(state,lease_until,created_at);
create table interview_studio_reports (
 id varchar(36) primary key,job_id varchar(36) not null unique references interview_studio_report_jobs(id) on delete cascade,
 account_id varchar(36) not null references accounts(id) on delete cascade,session_id varchar(36) not null references ai_interview_sessions(id) on delete cascade,
 summary text not null,overall_score decimal(4,2),outcome varchar(40) not null,provenance varchar(40) not null,
 limitations text not null,created_at timestamp with time zone not null,check(overall_score is null or overall_score between 0 and 10)
);
create index studio_report_history on interview_studio_reports(account_id,created_at);
create table interview_studio_report_rounds (
 report_id varchar(36) not null references interview_studio_reports(id) on delete cascade,
 round_id varchar(36) not null,position int not null,title varchar(160) not null,score decimal(4,2),
 outcome varchar(40) not null,evidence_status varchar(20) not null,summary text not null,
 primary key(report_id,round_id),check(score is null or score between 0 and 10)
);
create table interview_studio_report_criteria (
 report_id varchar(36) not null,round_id varchar(36) not null,criterion_id varchar(80) not null,title varchar(160) not null,
 score decimal(4,2),evidence_status varchar(20) not null,evidence_ids text not null,notes text not null,sort_order int not null,
 primary key(report_id,round_id,criterion_id),foreign key(report_id,round_id) references interview_studio_report_rounds(report_id,round_id) on delete cascade,
 check(score is null or score between 0 and 10),check(evidence_status in ('TESTED','REVIEWED','UNASSESSED'))
);
