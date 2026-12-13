package dev.quavik.lab;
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
}
