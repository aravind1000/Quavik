package dev.quavik.lab;
import org.springframework.web.bind.annotation.*;
import java.util.*;
@RestController
public class ScenarioController {private final PaymentService service;public ScenarioController(PaymentService service){this.service=service;}
@PostMapping("/api/charges/{requestId}") public Map<String,String> charge(@PathVariable String requestId){return Map.of("receipt",service.charge(requestId),"mode","LOCAL_STUB_NO_PAYMENT");}
}
