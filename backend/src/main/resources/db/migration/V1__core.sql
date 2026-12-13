create table accounts (
 id varchar(36) primary key, email varchar(254) not null unique, password_hash varchar(100) not null,
 display_name varchar(80) not null, timezone varchar(80) not null, role varchar(16) not null check(role in ('LEARNER','ADMIN')),
 email_verified boolean not null default false, planner_paused boolean not null default false,
 created_at timestamp with time zone not null
);
create table auth_tokens (
 token_hash varchar(64) primary key, account_id varchar(36) not null references accounts(id) on delete cascade,
 purpose varchar(16) not null, expires_at timestamp with time zone not null, consumed_at timestamp with time zone
);
create index ix_token_account on auth_tokens(account_id,purpose);
create table mail_messages (id varchar(36) primary key, account_id varchar(36) not null references accounts(id) on delete cascade,
 subject varchar(160) not null, body text not null, created_at timestamp with time zone not null);
create table spring_session (
 primary_id char(36) not null primary key, session_id char(36) not null, creation_time bigint not null,
 last_access_time bigint not null, max_inactive_interval int not null, expiry_time bigint not null, principal_name varchar(100)
);
create unique index spring_session_ix1 on spring_session(session_id);
create index spring_session_ix2 on spring_session(expiry_time);
create index spring_session_ix3 on spring_session(principal_name);
create table spring_session_attributes (session_primary_id char(36) not null references spring_session(primary_id) on delete cascade,
 attribute_name varchar(200) not null, attribute_bytes bytea not null, primary key(session_primary_id,attribute_name));
create table content_items (id varchar(100) primary key, current_version int not null, publication varchar(16) not null,
 sort_order int not null default 0, created_at timestamp with time zone not null);
create table content_versions (content_id varchar(100) not null references content_items(id), version int not null,
 kind varchar(16) not null, title varchar(180) not null, topic varchar(80) not null, difficulty varchar(16) not null,
 minutes int not null check(minutes > 0), access varchar(16) not null check(access in ('FREE','PACK')),
 summary text not null, body text not null, payload text not null, created_at timestamp with time zone not null,
 primary key(content_id,version));
create index ix_content_listing on content_versions(kind,topic,difficulty,access);
create table tracks (id varchar(100) primary key,title varchar(180) not null,description text not null);
create table track_sections (id varchar(100) primary key,track_id varchar(100) not null references tracks(id),title varchar(180) not null,sort_order int not null);
create table track_entries (section_id varchar(100) not null references track_sections(id),content_id varchar(100) not null references content_items(id),sort_order int not null,primary key(section_id,content_id));
create table content_prerequisites (content_id varchar(100) not null references content_items(id), prerequisite_id varchar(100) not null references content_items(id),primary key(content_id,prerequisite_id));
create table progress (account_id varchar(36) not null references accounts(id) on delete cascade,content_id varchar(100) not null references content_items(id),
 content_version int not null,status varchar(32) not null,updated_at timestamp with time zone not null,primary key(account_id,content_id));
create table code_drafts (account_id varchar(36) not null references accounts(id) on delete cascade,content_id varchar(100) not null references content_items(id),content_version int not null,
 code text not null,updated_at timestamp with time zone not null,primary key(account_id,content_id));
create table notes (id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,
 content_id varchar(100) not null references content_items(id),text text not null,updated_at timestamp with time zone not null);
create index ix_notes_owner on notes(account_id,updated_at);
create table bookmarks (account_id varchar(36) not null references accounts(id) on delete cascade,content_id varchar(100) not null references content_items(id),created_at timestamp with time zone not null,primary key(account_id,content_id));
create table attempts (id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,content_id varchar(100) not null references content_items(id),
 content_version int not null,mode varchar(20) not null,status varchar(32) not null,provenance varchar(24) not null,
 source text not null,report text not null,runner_version varchar(60),created_at timestamp with time zone not null,finished_at timestamp with time zone);
create index ix_attempts_owner on attempts(account_id,created_at);
create table execution_jobs (id varchar(36) primary key,attempt_id varchar(36) not null unique references attempts(id),state varchar(32) not null,
 payload text not null,result text,tries int not null default 0,available_at timestamp with time zone not null,lease_until timestamp with time zone,worker_id varchar(100),
 created_at timestamp with time zone not null,updated_at timestamp with time zone not null);
create index ix_execution_claim on execution_jobs(state,available_at,lease_until);
create table planner_tasks (id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,
 content_id varchar(100) not null references content_items(id),scheduled_date date not null,minutes int not null,status varchar(16) not null,manual boolean not null,
 created_at timestamp with time zone not null,unique(account_id,content_id));
create index ix_tasks_owner_date on planner_tasks(account_id,scheduled_date);
create table planner_preferences (account_id varchar(36) primary key references accounts(id) on delete cascade,days varchar(30) not null,
 minutes_per_day int not null,target_date date not null,capacity_minutes int not null,required_minutes int not null,shortfall_minutes int not null);
create table revision_items (id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,content_id varchar(100) not null references content_items(id),
 reason varchar(80) not null,interval_days int not null default 1,due_at timestamp with time zone not null,last_rating varchar(16),updated_at timestamp with time zone not null,unique(account_id,content_id));
create table revision_feedback (id varchar(36) primary key,revision_id varchar(36) not null references revision_items(id) on delete cascade,rating varchar(16) not null,
 previous_interval int not null,next_interval int not null,created_at timestamp with time zone not null);
create table lab_progress (account_id varchar(36) not null references accounts(id) on delete cascade,content_id varchar(100) not null references content_items(id),content_version int not null,
 step int not null default 0,hypothesis text not null,root_cause text not null,chosen_fix text not null,rejected_alternative text not null,monitoring text not null,
 reflection text not null,follow_up text not null,updated_at timestamp with time zone not null,primary key(account_id,content_id));
create table lab_hints (account_id varchar(36) not null references accounts(id) on delete cascade,content_id varchar(100) not null references content_items(id),hint_index int not null,opened_at timestamp with time zone not null,primary key(account_id,content_id,hint_index));
create table portfolio (id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,content_id varchar(100) not null references content_items(id),
 content_version int not null,title varchar(180) not null,explanation text not null,patch_summary text not null,limitations text not null,provenance varchar(24) not null,
 published boolean not null default false,share_hash varchar(64) unique,share_token varchar(100),created_at timestamp with time zone not null,updated_at timestamp with time zone not null);
create index ix_portfolio_owner on portfolio(account_id);
create table products (id varchar(60) primary key,title varchar(180) not null,price_minor int not null,currency varchar(3) not null);
create table payment_orders (id varchar(36) primary key,account_id varchar(36) not null references accounts(id),product_id varchar(60) not null references products(id),
 provider_session varchar(200) unique,provider_payment varchar(200),state varchar(32) not null,created_at timestamp with time zone not null);
create table entitlements (account_id varchar(36) not null references accounts(id) on delete cascade,product_id varchar(60) not null references products(id),
 source_order varchar(36) references payment_orders(id),active boolean not null,updated_at timestamp with time zone not null,primary key(account_id,product_id));
create table payment_events (id varchar(200) primary key,event_type varchar(100) not null,created_at timestamp with time zone not null);
create table audit_events (id varchar(36) primary key,actor_id varchar(36) not null references accounts(id),action varchar(80) not null,content_id varchar(100),details varchar(500) not null,created_at timestamp with time zone not null);
create table product_events (id varchar(36) primary key,account_id varchar(36) references accounts(id) on delete set null,event_type varchar(60) not null,content_id varchar(100),created_at timestamp with time zone not null);
