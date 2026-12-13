create table studio_campaigns (
 id varchar(36) primary key, version int not null default 1 check(version>0),
 kind varchar(20) not null check(kind in ('ANNOUNCEMENT','EVENT','OFFER')),
 title varchar(180) not null, summary varchar(500) not null, body text not null,
 placement varchar(20) not null check(placement in ('ANNOUNCEMENT','BANNER','HOME','DASHBOARD','PRICING')),
 cta_label varchar(80) not null, cta_url varchar(2000) not null,
 starts_at timestamp with time zone, ends_at timestamp with time zone, event_at timestamp with time zone,
 offer_code varchar(80) not null, offer_label varchar(180) not null,
 priority int not null check(priority between -1000 and 1000),
 publication varchar(16) not null check(publication in ('DRAFT','PUBLISHED','ARCHIVED')),
 created_at timestamp with time zone not null, updated_at timestamp with time zone not null,
 check(starts_at is null or ends_at is null or ends_at>starts_at)
);
create index ix_studio_campaign_public on studio_campaigns(publication,placement,starts_at,ends_at);
create table studio_site_settings (
 id varchar(20) primary key check(id='main'), version int not null default 0,
 brand_name varchar(80) not null default '', tagline varchar(180) not null default '',
 hero_eyebrow varchar(120) not null default '', hero_headline varchar(180) not null default '',
 hero_description varchar(2000) not null default '', hero_cta_label varchar(80) not null default '',
 hero_cta_url varchar(2000) not null default '', secondary_cta_label varchar(80) not null default '',
 secondary_cta_url varchar(2000) not null default '', contact_email varchar(254) not null default '',
 contact_url varchar(2000) not null default '', footer_text varchar(500) not null default '',
 updated_at timestamp with time zone not null
);
insert into studio_site_settings(id,updated_at) values('main',CURRENT_TIMESTAMP);
create table studio_site_faqs (
 site_id varchar(20) not null references studio_site_settings(id) on delete cascade,
 position int not null check(position>=0), question varchar(200) not null, answer text not null,
 primary key(site_id,position)
);
create table studio_footer_links (
 site_id varchar(20) not null references studio_site_settings(id) on delete cascade,
 position int not null check(position>=0), label varchar(80) not null, url varchar(2000) not null,
 primary key(site_id,position)
);
alter table tracks add column edit_version int not null default 1;
alter table tracks add column admin_managed boolean not null default false;
alter table track_sections add column description text not null default '';
alter table products add column edit_version int not null default 1;
alter table payment_orders add column product_title varchar(180) not null default 'Incident pack';
update payment_orders set product_title=(select p.title from products p where p.id=payment_orders.product_id);
create table studio_daily_challenges (
 challenge_date date primary key, content_id varchar(100) not null references content_items(id),
 version int not null default 1 check(version>0), updated_at timestamp with time zone not null
);
create index ix_studio_daily_content on studio_daily_challenges(content_id);
create table aptitude_questions (
 id varchar(100) primary key, live_version int,
 publication varchar(20) not null default 'DRAFT' check(publication in ('DRAFT','PUBLISHED','ARCHIVED')),
 sort_order int not null default 0 check(sort_order>=0), created_at timestamp with time zone not null
);
create table aptitude_question_versions (
 question_id varchar(100) not null references aptitude_questions(id) on delete cascade,
 version int not null check(version>0), title varchar(160) not null,
 section varchar(20) not null check(section in ('QUANTITATIVE','LOGICAL','VERBAL')),
 topic varchar(80) not null, difficulty varchar(10) not null check(difficulty in ('Easy','Medium','Hard')),
 minutes int not null check(minutes between 1 and 60), prompt text not null,
 answer_index int not null check(answer_index between 0 and 3), explanation text not null,
 reviewed boolean not null default false, created_at timestamp with time zone not null,
 primary key(question_id,version)
);
create table aptitude_question_options (
 question_id varchar(100) not null, version int not null, position int not null check(position between 0 and 3),
 option_text varchar(300) not null, primary key(question_id,version,position),
 foreign key(question_id,version) references aptitude_question_versions(question_id,version) on delete cascade
);
create index ix_aptitude_publication on aptitude_questions(publication,sort_order);
