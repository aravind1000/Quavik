package dev.quavik.lab;
import org.springframework.web.bind.annotation.*;
import java.util.*;
@RestController
public class ScenarioController {private final CatalogueService service;public ScenarioController(CatalogueService service){this.service=service;}
@GetMapping("/api/catalogue") public Object list(){return service.list();}
}
