package dev.quavik.lab;
import org.springframework.web.bind.annotation.*;
import java.util.*;
@RestController
public class ScenarioController {private final OrderService service;public ScenarioController(OrderService service){this.service=service;}
@PostMapping("/api/orders") public Map<String,String> checkout(@RequestParam(defaultValue="false") boolean forceFailure){service.checkout(42,forceFailure);return Map.of("status","created");}
}
