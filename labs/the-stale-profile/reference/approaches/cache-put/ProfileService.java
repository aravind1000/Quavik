package dev.quavik.lab;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.cache.annotation.*;
import org.springframework.dao.EmptyResultDataAccessException;
import java.util.concurrent.atomic.AtomicInteger;
@Service
public class ProfileService {
 private final JdbcTemplate jdbc;
 private final AtomicInteger reads=new AtomicInteger();
 public ProfileService(JdbcTemplate jdbc){this.jdbc=jdbc;}
 public record Profile(String tenant,long id,String name){}
 public int databaseReads(){return reads.get();}
 public void resetReadCounter(){reads.set(0);}
 @Cacheable(cacheNames="profiles",key="new org.springframework.cache.interceptor.SimpleKey(#tenant,#id)")
 public Profile find(String tenant,long id){reads.incrementAndGet();return jdbc.queryForObject("select tenant,id,name from profiles where tenant=? and id=?",(rs,n)->new Profile(rs.getString(1),rs.getLong(2),rs.getString(3)),tenant,id);}
 @CachePut(cacheNames="profiles",key="new org.springframework.cache.interceptor.SimpleKey(#tenant,#id)")
 public Profile rename(String tenant,long id,String name){
  if(jdbc.update("update profiles set name=? where tenant=? and id=?",name,tenant,id)!=1)throw new EmptyResultDataAccessException(1);
  return new Profile(tenant,id,name);
 }
}
