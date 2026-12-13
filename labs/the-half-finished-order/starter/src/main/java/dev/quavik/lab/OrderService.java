package dev.quavik.lab;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
@Service
public class OrderService {
 private final JdbcTemplate jdbc;
 public OrderService(JdbcTemplate jdbc){this.jdbc=jdbc;}
 public void checkout(long sku,boolean forceFailure){
  jdbc.update("insert into orders(sku) values(?)",sku);
  this.reserveAndCharge(sku,forceFailure);
 }
 @Transactional
 public void reserveAndCharge(long sku,boolean forceFailure){
  jdbc.update("insert into reservations(sku) values(?)",sku);
  if(forceFailure)throw new OutOfStock("synthetic failure after reservation");
 }
 public static class OutOfStock extends RuntimeException {public OutOfStock(String message){super(message);}}
}
