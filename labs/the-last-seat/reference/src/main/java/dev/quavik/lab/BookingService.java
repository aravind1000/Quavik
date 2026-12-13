package dev.quavik.lab;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
@Service
public class BookingService {
 private final JdbcTemplate jdbc;
 private volatile Runnable checkpoint=()->{};
 public BookingService(JdbcTemplate jdbc){this.jdbc=jdbc;}
 public void checkpoint(Runnable checkpoint){this.checkpoint=checkpoint;}
 public boolean reserve(long seatId){
  checkpoint.run();
  return jdbc.update("update seat_stock set remaining=remaining-1 where id=? and remaining>0",seatId)==1;
 }
}
