package dev.quavik.lab;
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
}
