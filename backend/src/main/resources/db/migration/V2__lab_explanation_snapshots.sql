create table lab_explanations (id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,
 content_id varchar(100) not null references content_items(id),content_version int not null,phase varchar(16) not null,
 root_cause text not null,chosen_fix text not null,rejected_alternative text not null,monitoring text not null,created_at timestamp with time zone not null);
create index ix_lab_explanations_owner on lab_explanations(account_id,content_id,created_at);
