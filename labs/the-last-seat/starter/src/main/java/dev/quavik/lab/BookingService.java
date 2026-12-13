package dev.quavik.lab;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
@Service
public class BookingService {
 private final JdbcTemplate jdbc;
 private volatile Runnable checkpoint=()->{};
 public BookingService(JdbcTemplate jdbc){this.jdbc=jdbc;}
 // A deterministic local test hook. Production has the same read/write race without this hook.
 public void checkpoint(Runnable checkpoint){this.checkpoint=checkpoint;}
 public boolean reserve(long seatId){
  Integer remaining=jdbc.queryForObject("select remaining from seat_stock where id=?",Integer.class,seatId);
  checkpoint.run();
  if(remaining==null||remaining<=0)return false;
  jdbc.update("update seat_stock set remaining=? where id=?",remaining-1,seatId);
  return true;
 }
}
