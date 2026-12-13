create table aptitude_attempts (
  id varchar(36) primary key,
  account_id varchar(36) not null references accounts(id),
  question_id varchar(100) not null,
  question_version integer not null check(question_version > 0),
  selected_option integer not null check(selected_option >= 0 and selected_option < 4),
  correct boolean not null,
  attempted_at timestamp with time zone not null
);
create index ix_aptitude_owner_time on aptitude_attempts(account_id, attempted_at);
create table community_posts (
  id varchar(36) primary key,
  account_id varchar(36) not null references accounts(id),
  category varchar(30) not null check(category in ('DISCUSSION','QUESTION','EXPERIENCE')),
  title varchar(160) not null,
  body text not null,
  company varchar(100) not null default '',
  status varchar(20) not null check(status in ('PENDING','PUBLISHED','REJECTED','ARCHIVED')),
  moderation_note varchar(500) not null default '',
  created_at timestamp with time zone not null,
  updated_at timestamp with time zone not null
);
create index ix_community_public on community_posts(status, category, created_at);
create index ix_community_owner on community_posts(account_id, updated_at);
create table community_comments (
  id varchar(36) primary key,
  post_id varchar(36) not null references community_posts(id) on delete cascade,
  account_id varchar(36) not null references accounts(id),
  body varchar(4000) not null,
  status varchar(20) not null check(status in ('PENDING','PUBLISHED','REJECTED')),
  created_at timestamp with time zone not null
);
create index ix_community_comments on community_comments(post_id,status,created_at);
create table community_reports (
  id varchar(36) primary key,
  post_id varchar(36) not null references community_posts(id) on delete cascade,
  account_id varchar(36) not null references accounts(id),
  reason varchar(1000) not null,
  created_at timestamp with time zone not null,
  unique(post_id,account_id)
);
create table support_tickets (
  id varchar(36) primary key,
  account_id varchar(36) not null references accounts(id),
  subject varchar(160) not null,
  message varchar(5000) not null,
  status varchar(20) not null check(status in ('OPEN','IN_PROGRESS','RESOLVED')),
  reply varchar(5000) not null default '',
  created_at timestamp with time zone not null,
  updated_at timestamp with time zone not null
);
create index ix_support_owner on support_tickets(account_id,updated_at);
create index ix_support_status on support_tickets(status,updated_at);
