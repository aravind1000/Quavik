CREATE TABLE seat_stock(id BIGINT PRIMARY KEY,remaining INTEGER NOT NULL CHECK(remaining>=0));
