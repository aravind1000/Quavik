create table goodie_artifacts (
 id varchar(80) primary key,title varchar(160) not null,filename varchar(100) not null,
 content_type varchar(80) not null,content text not null,sha256 varchar(64) not null,
 created_at timestamp with time zone not null
);
create table goodie_products (
 id varchar(80) primary key,latest_version int not null check(latest_version>0),live_version int,
 publication varchar(16) not null check(publication in ('DRAFT','PUBLISHED','COMING_SOON','ARCHIVED')),
 sort_order int not null check(sort_order between 0 and 10000),
 stock_remaining int not null default 0 check(stock_remaining>=0),
 stock_version int not null default 0 check(stock_version>=0),
 created_at timestamp with time zone not null,updated_at timestamp with time zone not null
);
create table goodie_product_versions (
 product_id varchar(80) not null references goodie_products(id),version int not null check(version>0),
 title varchar(160) not null,summary varchar(300) not null,description text not null,
 category varchar(16) not null check(category in ('DIGITAL','MERCHANDISE','ACCESS','COUPON','EXPERIENCE')),
 price_coins int check(price_coins between 1 and 1000000),
 fulfilment varchar(8) not null check(fulfilment in ('DIGITAL','MANUAL')),
 illustration_id varchar(16) not null check(illustration_id in ('CARDS','SQL','CANVAS','MUG','BOTTLE','HOODIE','CAP','TSHIRT','ACCESS','COUPON','EXPERIENCE')),
 sort_order int not null check(sort_order between 0 and 10000),
 featured boolean not null,requires_shipping boolean not null,
 artifact_id varchar(80) references goodie_artifacts(id),manual_ready boolean not null,
 fulfilment_sla_days int check(fulfilment_sla_days between 1 and 90),fulfilment_instructions text not null,
 created_at timestamp with time zone not null,primary key(product_id,version)
);
alter table goodie_products add constraint fk_goodie_live_version foreign key(id,live_version) references goodie_product_versions(product_id,version);
create index ix_goodie_catalogue on goodie_products(publication,sort_order,id);
create table goodie_orders (
 id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,
 product_id varchar(80) not null,product_version int not null,
 client_request_id varchar(36) not null,request_hash varchar(64) not null,
 version int not null default 1 check(version>0),title varchar(160) not null,
 price_coins int not null check(price_coins between 1 and 1000000),category varchar(16) not null,
 fulfilment varchar(8) not null check(fulfilment in ('DIGITAL','MANUAL')),illustration_id varchar(16) not null,
 status varchar(12) not null check(status in ('PLACED','PROCESSING','FULFILLED','CANCELLED','REFUNDED')),
 requires_shipping boolean not null,stock_reserved boolean not null,
 artifact_id varchar(80) references goodie_artifacts(id),fulfilment_sla_days int,
 fulfilment_instructions text not null,fulfilment_note text not null,refund_reason varchar(500) not null,
 created_at timestamp with time zone not null,updated_at timestamp with time zone not null,
 processed_at timestamp with time zone,fulfilled_at timestamp with time zone,refunded_at timestamp with time zone,downloaded_at timestamp with time zone,
 unique(account_id,client_request_id),unique(id,account_id),
 foreign key(product_id,product_version) references goodie_product_versions(product_id,version),
 check(fulfilment<>'DIGITAL' or (artifact_id is not null and requires_shipping=false and stock_reserved=false))
);
create index ix_goodie_orders_owner on goodie_orders(account_id,created_at desc,id);
create index ix_goodie_orders_queue on goodie_orders(status,created_at,id);
create table goodie_shipping (
 order_id varchar(36) primary key references goodie_orders(id) on delete cascade,
 recipient_name varchar(80) not null,address_line1 varchar(160) not null,address_line2 varchar(160) not null,
 city varchar(80) not null,region varchar(80) not null,postal_code varchar(24) not null,country_code varchar(2) not null,
 contact_email varchar(254) not null,phone varchar(40) not null,
 check(contact_email<>'' or phone<>'')
);
create table coin_spending_ledger (
 id varchar(36) primary key,account_id varchar(36) not null references accounts(id) on delete cascade,
 order_id varchar(36) not null,entry_type varchar(8) not null check(entry_type in ('DEBIT','REFUND')),
 amount int not null check(amount between 1 and 1000000),created_at timestamp with time zone not null,
 unique(order_id,entry_type),foreign key(order_id,account_id) references goodie_orders(id,account_id) on delete cascade
);
create index ix_coin_spending_owner on coin_spending_ledger(account_id,created_at,id);
create table goodie_order_events (
 id varchar(36) primary key,order_id varchar(36) not null references goodie_orders(id) on delete cascade,
 actor_id varchar(36) references accounts(id) on delete set null,
 actor_role varchar(8) not null check(actor_role in ('SYSTEM','LEARNER','ADMIN')),
 from_status varchar(12),to_status varchar(12) not null,note text not null,reason varchar(500) not null,
 created_at timestamp with time zone not null
);
create index ix_goodie_events_order on goodie_order_events(order_id,created_at,id);
