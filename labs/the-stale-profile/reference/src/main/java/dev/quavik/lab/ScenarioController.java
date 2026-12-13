package dev.quavik.lab;
import org.springframework.web.bind.annotation.*;
import java.util.*;
@RestController
public class ScenarioController {private final ProfileService service;public ScenarioController(ProfileService service){this.service=service;}
@GetMapping("/api/profiles/{tenant}/{id}") public Object find(@PathVariable String tenant,@PathVariable long id){return service.find(tenant,id);}
 @PutMapping("/api/profiles/{tenant}/{id}") public Map<String,String> rename(@PathVariable String tenant,@PathVariable long id,@RequestBody Map<String,String> body){service.rename(tenant,id,body.get("name"));return Map.of("status","updated");}
}
