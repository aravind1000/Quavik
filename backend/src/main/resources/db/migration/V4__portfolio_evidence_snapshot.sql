alter table portfolio add column evidence_attempt_id varchar(36) references attempts(id);
alter table portfolio add column hints_used int not null default 0;
