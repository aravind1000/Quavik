package dev.quavik.lab;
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
}
