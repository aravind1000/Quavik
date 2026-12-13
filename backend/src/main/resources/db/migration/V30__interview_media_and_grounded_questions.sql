alter table ai_interview_sessions add column media_policy varchar(32) not null default 'LEGACY_OPTIONAL';
alter table ai_interview_rounds add column media_confirmed_at timestamp with time zone;
create table ai_interview_questions (
 id varchar(36) primary key,
 round_id varchar(36) not null references ai_interview_rounds(id) on delete cascade,
 position int not null,kind varchar(16) not null,main_position int not null,
 question_text varchar(1600) not null,question_hash varchar(64) not null,
 evidence_kind varchar(16),evidence_quote varchar(160),answer_sequence bigint,
 created_sequence bigint not null,created_at timestamp with time zone not null,
 unique(round_id,position),unique(round_id,question_hash),
 check(kind in ('WARMUP','MAIN','FOLLOW_UP')),check(position between 1 and 17)
);
create index ai_interview_question_round on ai_interview_questions(round_id,main_position,kind);
create table ai_interview_usage (
 id varchar(36) primary key,round_id varchar(36) not null references ai_interview_rounds(id) on delete cascade,
 connection_key varchar(64) not null,sample_no int not null,
 prompt_tokens bigint not null,output_tokens bigint not null,total_tokens bigint not null,
 created_at timestamp with time zone not null,unique(round_id,connection_key,sample_no),
 check(prompt_tokens>=0),check(output_tokens>=0),check(total_tokens>=0)
);
-- Only untouched defaults change. Existing welcome grants and edited policies remain immutable.
update interview_credit_policy set welcome_credits=30 where id=1 and version=0 and welcome_credits=15
 and welcome_expiry_days=30 and monthly_plan_credits=10 and reward_credits=5
 and reward_min_active_seconds=300 and reward_expiry_days=30;
update interview_credit_packs set enabled=false where edit_version=0 and provider_mode='TEST' and (
 (id='practice-15-test' and credit_seconds=900 and product_id in (select id from products where price_minor=9900 and currency='INR')) or
 (id='practice-45-test' and credit_seconds=2700 and product_id in (select id from products where price_minor=24900 and currency='INR')) or
 (id='practice-120-test' and credit_seconds=7200 and product_id in (select id from products where price_minor=59900 and currency='INR')));
