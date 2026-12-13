alter table payment_orders add column price_minor int;
alter table payment_orders add column currency varchar(3);
update payment_orders set price_minor=(select p.price_minor from products p where p.id=payment_orders.product_id),currency=(select p.currency from products p where p.id=payment_orders.product_id);
alter table payment_orders alter column price_minor set not null;
alter table payment_orders alter column currency set not null;
