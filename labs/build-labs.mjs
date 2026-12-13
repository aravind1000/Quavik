import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {incidentDefinitions,INCIDENT_CONTENT_VERSION} from '../content/incidents.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));
const BOOT_VERSION='4.1.2',H2_VERSION='2.3.232',EVALUATOR_VERSION='lab-evaluator-3';
const evaluatorVersion=id=>['the-half-finished-order','the-stale-profile'].includes(id)?'lab-evaluator-4':EVALUATOR_VERSION;
const projects={};
projects['the-last-seat']={service:'BookingService',schema:'CREATE TABLE seat_stock(id BIGINT PRIMARY KEY,remaining INTEGER NOT NULL CHECK(remaining>=0));',seed:'INSERT INTO seat_stock VALUES(7,1);',
starter:`package dev.quavik.lab;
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
}`,
reference:`package dev.quavik.lab;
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
}`,
controller:`@PostMapping("/api/bookings/{id}") public Map<String,Boolean> reserve(@PathVariable long id){return Map.of("reserved",service.reserve(id));}`,
test:`package dev.quavik.lab;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import java.util.concurrent.*;
import static org.junit.jupiter.api.Assertions.*;
@SpringBootTest
class IncidentAcceptanceTest {
 @Autowired JdbcTemplate jdbc;
 @BeforeEach void reset(){jdbc.update("delete from seat_stock");jdbc.update("insert into seat_stock values(7,1)");}
 private void race(boolean separateInstances)throws Exception{
  BookingService one=new BookingService(jdbc),two=separateInstances?new BookingService(jdbc):one;
  CyclicBarrier barrier=new CyclicBarrier(2);
  Runnable gate=()->{try{barrier.await(5,TimeUnit.SECONDS);}catch(Exception e){throw new IllegalStateException("controlled checkpoint failed",e);}};
  one.checkpoint(gate);two.checkpoint(gate);
  ExecutorService pool=Executors.newFixedThreadPool(2);
  try{Future<Boolean> a=pool.submit(()->one.reserve(7));Future<Boolean> b=pool.submit(()->two.reserve(7));
   int winners=(a.get(10,TimeUnit.SECONDS)?1:0)+(b.get(10,TimeUnit.SECONDS)?1:0);
   assertEquals(1,winners,"one physical seat must have exactly one winner");
   assertEquals(0,jdbc.queryForObject("select remaining from seat_stock where id=7",Integer.class));
  }finally{pool.shutdownNow();assertTrue(pool.awaitTermination(5,TimeUnit.SECONDS));}
 }
 @Test void lastSeatHasOneWinner()throws Exception{race(false);}
 @Test void multiInstanceStillHasOneWinner()throws Exception{race(true);}
 @Test void soldOutNeverReportsSuccess(){jdbc.update("update seat_stock set remaining=0");assertFalse(new BookingService(jdbc).reserve(7));}
 private Process fork(String url,String identity)throws Exception{
  String javaExecutable=java.nio.file.Path.of(System.getProperty("java.home"),"bin",System.getProperty("os.name").startsWith("Windows")?"java.exe":"java").toString();
  String classpath=System.getProperty("surefire.test.class.path",System.getProperty("java.class.path"));
  ProcessBuilder command=new ProcessBuilder(javaExecutable,"-Xmx64m","-XX:ActiveProcessorCount=1","-cp",classpath,"dev.quavik.lab.BookingProcessProbe",url,identity);
  command.redirectErrorStream(true);
  command.environment().clear();
  if(System.getenv("SystemRoot")!=null)command.environment().put("SystemRoot",System.getenv("SystemRoot"));
  Process process=command.start();process.getOutputStream().close();return process;
 }
 private Future<String> boundedOutput(ExecutorService readers,Process process){return readers.submit(()->{
  byte[] bytes=process.getInputStream().readNBytes(4097);
  if(bytes.length>4096){process.destroyForcibly();throw new java.io.IOException("forked probe exceeded 4 KiB output limit");}
  return new String(bytes,java.nio.charset.StandardCharsets.UTF_8).trim();
 });}
 private void stop(Process process)throws Exception{if(process!=null){if(process.isAlive()){process.destroyForcibly();assertTrue(process.waitFor(5,TimeUnit.SECONDS),"forked probe cleanup timed out");}process.getInputStream().close();}}
 @Test void multiJvmStillHasOneWinner()throws Exception{
  // A genuinely separate JVM owns every service/static monitor. Only the database is shared.
  String database="forked_"+java.util.UUID.randomUUID().toString().replace("-","");
  org.h2.tools.Server server=null;Process first=null,second=null;
  ExecutorService readers=Executors.newFixedThreadPool(2);
  try(var owner=java.sql.DriverManager.getConnection("jdbc:h2:mem:"+database,"sa","")){
   owner.createStatement().execute("create table seat_stock(id bigint primary key,remaining integer not null check(remaining>=0))");
   owner.createStatement().execute("insert into seat_stock values(7,1)");
   owner.createStatement().execute("create table race_checkpoint(worker_label varchar(20) primary key)");
   // h2.bindAddress is fixed to127.0.0.1 in Surefire before H2 loads. No tcpAllowOthers/ifNotExists.
   server=org.h2.tools.Server.createTcpServer("-tcpPort","0","-tcpDaemon").start();
   String url="jdbc:h2:tcp://127.0.0.1:"+server.getPort()+"/mem:"+database;
   first=fork(url,"first");second=fork(url,"second");
   assertNotEquals(first.pid(),second.pid());assertNotEquals(ProcessHandle.current().pid(),first.pid());
   Future<String> firstOutput=boundedOutput(readers,first),secondOutput=boundedOutput(readers,second);
   assertTrue(first.waitFor(20,TimeUnit.SECONDS),"first JVM exceeded20s");assertTrue(second.waitFor(20,TimeUnit.SECONDS),"second JVM exceeded20s");
   String a=firstOutput.get(2,TimeUnit.SECONDS),b=secondOutput.get(2,TimeUnit.SECONDS);
   assertEquals(0,first.exitValue(),"first JVM failed: "+a);assertEquals(0,second.exitValue(),"second JVM failed: "+b);
   assertTrue(a.equals("RESULT:true")||a.equals("RESULT:false"),"unexpected bounded first JVM output: "+a);
   assertTrue(b.equals("RESULT:true")||b.equals("RESULT:false"),"unexpected bounded second JVM output: "+b);
   int winners=(a.equals("RESULT:true")?1:0)+(b.equals("RESULT:true")?1:0);
   assertEquals(1,winners,"one physical seat must have exactly one winner across independent JVMs");
   try(var result=owner.createStatement().executeQuery("select remaining from seat_stock where id=7")){assertTrue(result.next());assertEquals(0,result.getInt(1));}
  }finally{try{stop(first);}finally{try{stop(second);}finally{readers.shutdownNow();try{assertTrue(readers.awaitTermination(5,TimeUnit.SECONDS));}finally{if(server!=null)server.stop();}}}}
 }
}`};
projects['the-last-seat'].testExtra={'BookingProcessProbe.java':`package dev.quavik.lab;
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
}`};
projects['the-slow-catalogue']={service:'CatalogueService',schema:'CREATE TABLE categories(id BIGINT PRIMARY KEY,label VARCHAR(80)); CREATE TABLE products(id BIGINT PRIMARY KEY,title VARCHAR(80),category_id BIGINT REFERENCES categories(id));',seed:"INSERT INTO categories VALUES(1,'Tools'); INSERT INTO products VALUES(1,'Item 1',1),(2,'Item 2',1);",
starter:`package dev.quavik.lab;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import java.util.*;
@Service
public class CatalogueService {
 private final JdbcTemplate jdbc;
 public CatalogueService(JdbcTemplate jdbc){this.jdbc=jdbc;}
 public record ProductView(long id,String title,String category){}
 private record Product(long id,String title,Long categoryId){}
 public List<ProductView> list(){
  List<Product> rows=jdbc.query("select id,title,category_id from products order by id",(rs,n)->new Product(rs.getLong(1),rs.getString(2),rs.getObject(3,Long.class)));
  List<ProductView> out=new ArrayList<>();
  for(Product p:rows){String category=p.categoryId()==null?null:jdbc.queryForObject("select label from categories where id=?",String.class,p.categoryId());out.add(new ProductView(p.id(),p.title(),category));}
  return out;
 }
}`,
reference:`package dev.quavik.lab;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import java.util.*;
@Service
public class CatalogueService {
 private final JdbcTemplate jdbc;
 public CatalogueService(JdbcTemplate jdbc){this.jdbc=jdbc;}
 public record ProductView(long id,String title,String category){}
 public List<ProductView> list(){
  return jdbc.query("select p.id,p.title,c.label from products p left join categories c on c.id=p.category_id order by p.id",(rs,n)->new ProductView(rs.getLong(1),rs.getString(2),rs.getString(3)));
 }
}`,
controller:`@GetMapping("/api/catalogue") public Object list(){return service.list();}`,
test:`package dev.quavik.lab;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.*;
import javax.sql.DataSource;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
@SpringBootTest
class IncidentAcceptanceTest {
 @Autowired JdbcTemplate jdbc;@Autowired DataSource dataSource;
 static class CountingJdbc extends JdbcTemplate {
  int queries=0;CountingJdbc(DataSource ds){super(ds);}
  @Override public <T> List<T> query(String sql,RowMapper<T> mapper){queries++;return super.query(sql,mapper);}
  @Override public <T> T queryForObject(String sql,Class<T> type,Object... args){queries++;return super.queryForObject(sql,type,args);}
 }
 @BeforeEach void reset(){jdbc.update("delete from products");jdbc.update("delete from categories");jdbc.update("insert into categories values(1,'Tools')");for(int i=1;i<=20;i++)jdbc.update("insert into products values(?,?,1)",i,"Item "+i);}
 @Test void correctDataWithinQueryBudget(){CountingJdbc counted=new CountingJdbc(dataSource);var rows=new CatalogueService(counted).list();assertEquals(20,rows.size());for(int i=0;i<20;i++){assertEquals(i+1,rows.get(i).id());assertEquals("Item "+(i+1),rows.get(i).title());assertEquals("Tools",rows.get(i).category());}assertTrue(counted.queries<=2,"at most two SELECT calls expected; actual="+counted.queries);}
 @Test void leftJoinKeepsUncategorisedProduct(){jdbc.update("insert into products values(21,'Uncategorised',null)");CountingJdbc counted=new CountingJdbc(dataSource);var rows=new CatalogueService(counted).list();assertEquals(21,rows.size());assertNull(rows.get(20).category());assertEquals("Uncategorised",rows.get(20).title());assertTrue(counted.queries<=2,"follow-up preserves data and query budget; actual="+counted.queries);}
}`};
projects['the-half-finished-order']={service:'OrderService',schema:'CREATE TABLE orders(id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,sku BIGINT NOT NULL); CREATE TABLE reservations(id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,sku BIGINT NOT NULL);',seed:'',
starter:`package dev.quavik.lab;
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
}`,
reference:`package dev.quavik.lab;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
@Service
public class OrderService {
 private final JdbcTemplate jdbc;
 public OrderService(JdbcTemplate jdbc){this.jdbc=jdbc;}
 @Transactional
 public void checkout(long sku,boolean forceFailure){
  jdbc.update("insert into orders(sku) values(?)",sku);
  this.reserveAndCharge(sku,forceFailure);
 }
 public void reserveAndCharge(long sku,boolean forceFailure){
  jdbc.update("insert into reservations(sku) values(?)",sku);
  if(forceFailure)throw new OutOfStock("synthetic failure after reservation");
 }
 public static class OutOfStock extends RuntimeException {public OutOfStock(String message){super(message);}}
}`,
controller:`@PostMapping("/api/orders") public Map<String,String> checkout(@RequestParam(defaultValue="false") boolean forceFailure){service.checkout(42,forceFailure);return Map.of("status","created");}`,
test:`package dev.quavik.lab;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import static org.junit.jupiter.api.Assertions.*;
@SpringBootTest
class IncidentAcceptanceTest {
 @Autowired JdbcTemplate jdbc;@Autowired OrderService service;@Autowired PlatformTransactionManager transactions;
 @BeforeEach void reset(){assertFalse(TransactionSynchronizationManager.isActualTransactionActive(),"test must not supply an ambient transaction");assertNotNull(transactions,"real transaction manager must be available");jdbc.update("delete from reservations");jdbc.update("delete from orders");}
 private int count(String table){return jdbc.queryForObject("select count(*) from "+table,Integer.class);}
 @Test void forcedFailureRollsBackWholeCheckout(){assertThrows(OrderService.OutOfStock.class,()->service.checkout(42,true));assertEquals(0,count("orders"),"failed checkout left an order");assertEquals(0,count("reservations"),"failed checkout left a reservation");}
 @Test void successfulCheckoutCommitsBothRows(){service.checkout(42,false);assertEquals(1,count("orders"));assertEquals(1,count("reservations"));}
 @Test void laterFailureDoesNotUndoEarlierSuccess(){service.checkout(42,false);assertThrows(OrderService.OutOfStock.class,()->service.checkout(43,true));assertEquals(1,count("orders"));assertEquals(1,count("reservations"));assertEquals(42,jdbc.queryForObject("select sku from orders",Long.class));}
}`};
projects['the-stale-profile']={service:'ProfileService',schema:'CREATE TABLE profiles(tenant VARCHAR(40),id BIGINT,name VARCHAR(80),PRIMARY KEY(tenant,id));',seed:"INSERT INTO profiles VALUES('north',1,'Mira Fixture'),('south',1,'Ravi Fixture');",
starter:`package dev.quavik.lab;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.cache.annotation.*;
import java.util.concurrent.atomic.AtomicInteger;
@Service
public class ProfileService {
 private final JdbcTemplate jdbc;
 private final AtomicInteger reads=new AtomicInteger();
 public ProfileService(JdbcTemplate jdbc){this.jdbc=jdbc;}
 public record Profile(String tenant,long id,String name){}
 public int databaseReads(){return reads.get();}
 public void resetReadCounter(){reads.set(0);}
 @Cacheable(cacheNames="profiles",key="#id")
 public Profile find(String tenant,long id){reads.incrementAndGet();return jdbc.queryForObject("select tenant,id,name from profiles where tenant=? and id=?",(rs,n)->new Profile(rs.getString(1),rs.getLong(2),rs.getString(3)),tenant,id);}
 @CacheEvict(cacheNames="profiles",key="#name")
 public void rename(String tenant,long id,String name){jdbc.update("update profiles set name=? where tenant=? and id=?",name,tenant,id);}
}`,
reference:`package dev.quavik.lab;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.cache.annotation.*;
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
 @CacheEvict(cacheNames="profiles",key="new org.springframework.cache.interceptor.SimpleKey(#tenant,#id)")
 public void rename(String tenant,long id,String name){jdbc.update("update profiles set name=? where tenant=? and id=?",name,tenant,id);}
}`,
controller:`@GetMapping("/api/profiles/{tenant}/{id}") public Object find(@PathVariable String tenant,@PathVariable long id){return service.find(tenant,id);}\n @PutMapping("/api/profiles/{tenant}/{id}") public Map<String,String> rename(@PathVariable String tenant,@PathVariable long id,@RequestBody Map<String,String> body){service.rename(tenant,id,body.get("name"));return Map.of("status","updated");}`,
test:`package dev.quavik.lab;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.cache.CacheManager;
import static org.junit.jupiter.api.Assertions.*;
@SpringBootTest
class IncidentAcceptanceTest {
 @Autowired JdbcTemplate jdbc;@Autowired ProfileService service;@Autowired CacheManager caches;
 @BeforeEach void reset(){caches.getCache("profiles").clear();service.resetReadCounter();jdbc.update("delete from profiles");jdbc.update("insert into profiles values('north',1,'Mira Fixture'),('south',1,'Ravi Fixture')");}
 @Test void warmReadReallyHitsCache(){assertEquals("Mira Fixture",service.find("north",1).name());assertEquals("Mira Fixture",service.find("north",1).name());assertEquals(1,service.databaseReads(),"second read must use real cache");}
 @Test void renameKeepsWarmEntryFresh(){service.find("north",1);service.find("north",1);assertEquals(1,service.databaseReads(),"precondition: cache was warm");service.rename("north",1,"Nova Fixture");assertEquals("Nova Fixture",jdbc.queryForObject("select name from profiles where tenant='north' and id=1",String.class));assertEquals("Nova Fixture",service.find("north",1).name(),"API must reflect renamed row");int reads=service.databaseReads();assertTrue(reads>=1&&reads<=2,"correct eviction or write-through must use one or two total database reads");assertEquals("Nova Fixture",service.find("north",1).name(),"repeat read must remain fresh");assertEquals(reads,service.databaseReads(),"repeat fresh read must remain cached");}
 @Test void tenantIdentityIsPartOfTheCacheKey(){assertEquals("north",service.find("north",1).tenant());assertEquals("Ravi Fixture",service.find("south",1).name());assertEquals(2,service.databaseReads());}
}`};
projects['the-retry-spiral']={service:'PaymentService',schema:'CREATE TABLE scenario_marker(id INTEGER PRIMARY KEY);',seed:'',
extra:{'PartnerClient.java':`package dev.quavik.lab;
import org.springframework.stereotype.Component;
import java.util.*;
@Component
public class PartnerClient {
 private int temporaryFailures=Integer.MAX_VALUE;private boolean decline=false;private final List<String> calls=new ArrayList<>();
 public static class TemporaryUnavailable extends RuntimeException{}
 public static class Declined extends RuntimeException{}
 public synchronized void script(int failures,boolean decline){this.temporaryFailures=failures;this.decline=decline;calls.clear();}
 public synchronized int calls(){return calls.size();}
 public synchronized List<String> requestIds(){return List.copyOf(calls);}
 // Local scripted stub only. No network, credentials or payment provider.
 public synchronized String sendOnce(String requestId){calls.add(requestId);if(decline)throw new Declined();if(temporaryFailures>0){temporaryFailures--;throw new TemporaryUnavailable();}return "stub-receipt:"+requestId;}
 public String sendWithRetries(String requestId){for(int i=1;i<=3;i++){try{return sendOnce(requestId);}catch(RuntimeException ex){if(i==3)throw ex;}}throw new IllegalStateException();}
}`},
starter:`package dev.quavik.lab;
import org.springframework.stereotype.Service;
@Service
public class PaymentService {
 private final PartnerClient client;
 public PaymentService(PartnerClient client){this.client=client;}
 public String charge(String requestId){for(int attempt=1;attempt<=3;attempt++){try{return client.sendWithRetries(requestId);}catch(RuntimeException ex){if(attempt==3)throw ex;}}throw new IllegalStateException();}
}`,
reference:`package dev.quavik.lab;
import org.springframework.stereotype.Service;
@Service
public class PaymentService {
 private final PartnerClient client;
 public PaymentService(PartnerClient client){this.client=client;}
 public String charge(String requestId){for(int attempt=1;attempt<=3;attempt++){try{return client.sendOnce(requestId);}catch(PartnerClient.TemporaryUnavailable ex){if(attempt==3)throw ex;}}throw new IllegalStateException();}
}`,
controller:`@PostMapping("/api/charges/{requestId}") public Map<String,String> charge(@PathVariable String requestId){return Map.of("receipt",service.charge(requestId),"mode","LOCAL_STUB_NO_PAYMENT");}`,
test:`package dev.quavik.lab;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
@SpringBootTest
class IncidentAcceptanceTest {
 @Autowired PartnerClient client;@Autowired PaymentService service;
 @Test void temporaryOutageUsesAtMostThreeCalls(){client.script(Integer.MAX_VALUE,false);assertThrows(PartnerClient.TemporaryUnavailable.class,()->service.charge("op-A"));assertEquals(3,client.calls(),"total budget includes initial call");assertEquals(Set.of("op-A"),new HashSet<>(client.requestIds()));}
 @Test void declineIsNotRetried(){client.script(0,true);assertThrows(PartnerClient.Declined.class,()->service.charge("op-B"));assertEquals(1,client.calls(),"permanent decline is terminal");}
 @Test void transientFailureCanRecoverWithinBudget(){client.script(2,false);assertEquals("stub-receipt:op-C",service.charge("op-C"));assertEquals(3,client.calls());assertEquals(List.of("op-C","op-C","op-C"),client.requestIds());}
}`};

projects['the-half-finished-order'].approaches=[{
 id:'transaction-template',file:'OrderService.java',title:'Explicit TransactionTemplate boundary',
 explanation:'Replace only src/main/java/dev/quavik/lab/OrderService.java with this complete source and run the unchanged tests. TransactionTemplate wraps both writes in one transaction without an AOP proxy. The same rollback, commit and earlier-success contracts apply. The tradeoff is explicit coupling to Spring transaction APIs and more boundary code; declarative @Transactional is shorter but requires entry through its proxy. Neither approach makes a remote side effect part of a local database transaction.',
 source:`package dev.quavik.lab;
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
}`
}];
projects['the-stale-profile'].approaches=[{
 id:'cache-put',file:'ProfileService.java',title:'Write through with CachePut',
 explanation:'Replace only src/main/java/dev/quavik/lab/ProfileService.java with this complete source and run the unchanged tests. CachePut updates the same immutable (tenant,id) key after the committed JDBC rename. The returned Profile contains every field in this small schema, so the next read stays cached and needs one total database load. Eviction followed by one reload is equally valid and uses two total loads. Write-through avoids the next miss but must build an accurate committed snapshot; generated fields or a wider transaction need extra read/after-commit coordination. Both approaches here are single-process examples, not distributed cache freshness guarantees.',
 source:`package dev.quavik.lab;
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
}`
}];

const pom=id=>`<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">
 <modelVersion>4.0.0</modelVersion>
 <parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>${BOOT_VERSION}</version><relativePath/></parent>
 <groupId>dev.quavik.labs</groupId><artifactId>${id}</artifactId><version>${INCIDENT_CONTENT_VERSION}.0.0</version>
 <properties><java.version>21</java.version><h2.version>${H2_VERSION}</h2.version><project.build.sourceEncoding>UTF-8</project.build.sourceEncoding></properties>
 <dependencies>
  <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-webmvc</artifactId></dependency>
  <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-jdbc</artifactId></dependency>
  <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-cache</artifactId></dependency>
  <dependency><groupId>com.h2database</groupId><artifactId>h2</artifactId><scope>runtime</scope></dependency>
  <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-webmvc-test</artifactId><scope>test</scope></dependency>
 </dependencies>
 <build><plugins><plugin><groupId>org.springframework.boot</groupId><artifactId>spring-boot-maven-plugin</artifactId></plugin>${id==='the-last-seat'?'<plugin><groupId>org.apache.maven.plugins</groupId><artifactId>maven-surefire-plugin</artifactId><configuration><systemPropertyVariables><h2.bindAddress>127.0.0.1</h2.bindAddress></systemPropertyVariables></configuration></plugin>':''}</plugins></build>
</project>
`;
const app=`package dev.quavik.lab;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.cache.annotation.EnableCaching;
@EnableCaching
@SpringBootApplication
public class LabApplication {public static void main(String[] args){SpringApplication.run(LabApplication.class,args);}}
`;
function write(file,text){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text.trim()+'\n');}
for(const [id,p] of Object.entries(projects)){
 const meta=incidentDefinitions.find(x=>x.id===id);const base=path.join(root,id);
 write(path.join(base,'evaluator','IncidentAcceptanceTest.java'),p.test);
 for(const [file,code] of Object.entries(p.testExtra||{}))write(path.join(base,'evaluator',file),code);
 write(path.join(base,'manifest.json'),JSON.stringify({id,contentVersion:INCIDENT_CONTENT_VERSION,runnerVersion:evaluatorVersion(id),springBootVersion:BOOT_VERSION,h2Version:H2_VERSION,language:'JAVA_21',allowedFiles:meta.allowedFiles,learnerBuildCommands:false,baselineFailure:meta.baselineFailure,referenceGuarantee:meta.referenceGuarantee,followUp:meta.followUp,approaches:(p.approaches||[]).map(approach=>({id:approach.id,title:approach.title,file:`approaches/${approach.id}/${approach.file}`,permittedSource:meta.allowedFiles[0]}))},null,2));
 for(const variant of ['starter','reference']){
  const dir=path.join(base,variant),src=path.join(dir,'src','main','java','dev','quavik','lab');
  write(path.join(dir,'pom.xml'),pom(id));write(path.join(src,'LabApplication.java'),app);write(path.join(src,`${p.service}.java`),p[variant]);
  for(const [file,code] of Object.entries(p.extra||{}))write(path.join(src,file),code);
  write(path.join(src,'ScenarioController.java'),`package dev.quavik.lab;\nimport org.springframework.web.bind.annotation.*;\nimport java.util.*;\n@RestController\npublic class ScenarioController {private final ${p.service} service;public ScenarioController(${p.service} service){this.service=service;}\n${p.controller}\n}`);
  write(path.join(dir,'src','main','resources','application.properties'),`spring.application.name=${id}-local-scenario\nserver.address=127.0.0.1\nserver.port=8091\nspring.datasource.url=jdbc:h2:mem:lab;DB_CLOSE_DELAY=-1;LOCK_TIMEOUT=5000\nspring.datasource.username=sa\nspring.datasource.password=\nspring.sql.init.mode=always\nspring.cache.type=simple\nspring.cache.cache-names=profiles\nlogging.level.root=WARN`);
  write(path.join(dir,'src','main','resources','schema.sql'),p.schema);if(p.seed)write(path.join(dir,'src','main','resources','data.sql'),p.seed);
  write(path.join(dir,'src','test','java','dev','quavik','lab','IncidentAcceptanceTest.java'),p.test);
  for(const [file,code] of Object.entries(p.testExtra||{}))write(path.join(dir,'src','test','java','dev','quavik','lab',file),code);
  if(variant==='reference'&&p.approaches){
   for(const approach of p.approaches){write(path.join(dir,'approaches',approach.id,approach.file),approach.source);write(path.join(dir,'approaches',approach.id,'README.md'),`# ${approach.title}\n\n${approach.explanation}\n\nThis is trusted original teaching source. Local results stay SELF_REPORTED. The immutable evaluator and permitted file boundary remain the same.`);}
   write(path.join(dir,'approaches','README.md'),`# Additional valid reference approaches\n\nThese complete alternatives are outside Maven src and are not compiled unless you deliberately copy one into its permitted service path in a separate practice copy. Do not change tests, build files or fixtures.\n\n${p.approaches.map(approach=>`- [${approach.title}](${approach.id}/README.md)`).join('\n')}\n\nThe main reference remains unchanged. These examples are not the only correct designs.`);
  }
  write(path.join(dir,'README.md'),`# ${meta.title} — ${variant}, version ${INCIDENT_CONTENT_VERSION}\n\nThis is an original fictional Quavik scenario. All records, logs and API examples are synthetic. No real payment service, customer system or employer material is used.\n\nRequires Java 21 and Maven 3.9+. Pinned runtime: Spring Boot ${BOOT_VERSION}, H2 ${H2_VERSION}; evaluator ${evaluatorVersion(id)}. Run \`mvn test\`. ${variant==='starter'?`The baseline is intended to compile, run and fail these domain assertions: ${meta.baselineFailure}`:`The maintained reference should pass: ${meta.referenceGuarantee}`}\n\nRun the local API with \`mvn spring-boot:run\` at http://127.0.0.1:8091. It binds loopback only, has synthetic volatile H2 data, and is a teaching app, not a public deployment.\n\nPermitted submission change: \`${meta.allowedFiles[0]}\`. Explore tests locally, but editing tests cannot establish a verified result. Hosted evaluation, when configured, replaces tests/fixtures with immutable evaluator material and never accepts learner build commands.\n\nLocal results are SELF_REPORTED. No local report creates a verified badge. This project is trusted authored teaching material; do not run arbitrary downloaded learner code on your host.\n\n## Investigation\n${meta.ticket}\n\n${meta.overview}\n\n## Progressive hints\n${meta.hints.map((h,i)=>`${i+1}. ${h}`).join('\n')}\n\n## Follow-up\n${meta.followUp}\n\n## Explanation checklist\nRoot cause; chosen fix; rejected alternative; monitoring; reflection. Preserve the first fix before the follow-up.\n\n${variant==='reference'?`## Reference explanation\n${meta.solution}\n`:''}`);
  if(variant==='reference'&&p.approaches)fs.appendFileSync(path.join(dir,'README.md'),'\n## Other valid approaches\nSee [complete reviewed alternatives](approaches/README.md). They use the same immutable acceptance tests.\n');
 }
}
console.log('Generated five versioned Spring Boot starter/reference projects, manifests and external evaluator sources.');
