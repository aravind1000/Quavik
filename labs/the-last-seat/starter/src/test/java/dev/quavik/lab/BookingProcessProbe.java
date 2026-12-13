package dev.quavik.lab;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.LockSupport;
/** Immutable authored local test helper, never an endpoint or learner-controlled command. */
public final class BookingProcessProbe {
 public static void main(String[] args){
  if(args.length!=2||!args[0].startsWith("jdbc:h2:tcp://127.0.0.1:")||!java.util.Set.of("first","second").contains(args[1]))throw new IllegalArgumentException("fixed local probe arguments required");
  JdbcTemplate jdbc=new JdbcTemplate(new DriverManagerDataSource(args[0],"sa",""));
  BookingService service=new BookingService(jdbc);
  service.checkpoint(()->{
   jdbc.update("insert into race_checkpoint(worker_label) values(?)",args[1]);
   long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(10);
   while(jdbc.queryForObject("select count(*) from race_checkpoint",Integer.class)<2){
    if(System.nanoTime()>deadline)throw new IllegalStateException("database-backed checkpoint timed out");
    LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(10));
   }
  });
  System.out.println("RESULT:"+service.reserve(7));
 }
}
