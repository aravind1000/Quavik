package dev.quavik.lab;
import org.springframework.stereotype.Service;
@Service
public class PaymentService {
 private final PartnerClient client;
 public PaymentService(PartnerClient client){this.client=client;}
 public String charge(String requestId){for(int attempt=1;attempt<=3;attempt++){try{return client.sendOnce(requestId);}catch(PartnerClient.TemporaryUnavailable ex){if(attempt==3)throw ex;}}throw new IllegalStateException();}
}
