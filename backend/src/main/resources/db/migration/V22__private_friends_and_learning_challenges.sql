create table gamification_preferences (
 account_id varchar(36) primary key references accounts(id) on delete cascade,
 public_id varchar(36) not null unique,
 alias varchar(24) unique,
 opted_in boolean not null default false,
 equipped_title varchar(32),
 version int not null default 0 check(version>=0),
 created_at timestamp with time zone not null,
 updated_at timestamp with time zone not null,
 check(not opted_in or alias is not null),
 check(equipped_title is null or equipped_title in ('STEADY_STARTER','PRACTICE_BUILDER','CONSISTENT_LEARNER','STUDY_ANCHOR'))
);
create index ix_gamification_public on gamification_preferences(opted_in,alias,public_id);
create table friend_invites (
 id varchar(36) primary key,
 account_id varchar(36) not null references accounts(id) on delete cascade,
 token_hash varchar(64) not null unique,
 status varchar(12) not null check(status in ('PENDING','ACCEPTED','REVOKED')),
 created_at timestamp with time zone not null,
 expires_at timestamp with time zone not null,
 accepted_at timestamp with time zone,
 accepted_by varchar(36) references accounts(id) on delete set null,
 check(expires_at>created_at)
);
create index ix_friend_invites_owner on friend_invites(account_id,created_at desc,id);
create table friendships (
 id varchar(36) primary key,
 account_low varchar(36) not null references accounts(id) on delete cascade,
 account_high varchar(36) not null references accounts(id) on delete cascade,
 status varchar(12) not null check(status in ('ACCEPTED','REMOVED')),
 created_at timestamp with time zone not null,
 updated_at timestamp with time zone not null,
 unique(account_low,account_high),
 check(account_low<account_high)
);
create index ix_friendships_low on friendships(account_low,status);
create index ix_friendships_high on friendships(account_high,status);
create table study_challenges (
 id varchar(36) primary key,
 friendship_id varchar(36) not null references friendships(id) on delete cascade,
 creator_id varchar(36) not null references accounts(id) on delete cascade,
 recipient_id varchar(36) not null references accounts(id) on delete cascade,
 client_request_id varchar(36) not null,
 request_hash varchar(64) not null,
 title varchar(100) not null,
 mode varchar(16) not null check(mode in ('DUEL','COOPERATIVE')),
 duration_days int not null check(duration_days between 1 and 14),
 goal_days int not null check(goal_days between 1 and duration_days),
 rule_id varchar(40) not null check(rule_id='CHALLENGE_STUDY_DAYS_V1'),
 status varchar(12) not null check(status in ('PENDING','ACTIVE','DECLINED','CANCELLED','COMPLETED','DRAW','EXPIRED')),
 created_at timestamp with time zone not null,
 invitation_expires_at timestamp with time zone not null,
 started_at timestamp with time zone,
 deadline_at timestamp with time zone,
 completed_at timestamp with time zone,
 progress_updated_at timestamp with time zone,
 winner_id varchar(36) references accounts(id) on delete set null,
 reason varchar(80),
 unique(creator_id,client_request_id),
 check(creator_id<>recipient_id),
 check((started_at is null and deadline_at is null) or (started_at is not null and deadline_at>started_at))
);
create index ix_challenges_creator on study_challenges(creator_id,created_at desc,id);
create index ix_challenges_recipient on study_challenges(recipient_id,created_at desc,id);
create table challenge_study_days (
 challenge_id varchar(36) not null references study_challenges(id) on delete cascade,
 account_id varchar(36) not null references accounts(id) on delete cascade,
 study_date date not null,
 source_activity_at timestamp with time zone not null,
 captured_at timestamp with time zone not null,
 primary key(challenge_id,account_id,study_date)
);
