package dev.quavik.lab;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
@Service
public class OrderService {
 private final JdbcTemplate jdbc;
 private final TransactionTemplate transactions;
 public OrderService(JdbcTemplate jdbc,PlatformTransactionManager transactionManager){this.jdbc=jdbc;this.transactions=new TransactionTemplate(transactionManager);this.transactions.setTimeout(5);}
 public void checkout(long sku,boolean forceFailure){
  transactions.executeWithoutResult(status->{
   jdbc.update("insert into orders(sku) values(?)",sku);
   reserveAndCharge(sku,forceFailure);
  });
 }
 public void reserveAndCharge(long sku,boolean forceFailure){
  jdbc.update("insert into reservations(sku) values(?)",sku);
  if(forceFailure)throw new OutOfStock("synthetic failure after reservation");
 }
 public static class OutOfStock extends RuntimeException {public OutOfStock(String message){super(message);}}
}
