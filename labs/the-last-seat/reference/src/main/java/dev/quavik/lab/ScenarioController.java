package dev.quavik.lab;
import org.springframework.web.bind.annotation.*;
import java.util.*;
@RestController
public class ScenarioController {private final BookingService service;public ScenarioController(BookingService service){this.service=service;}
@PostMapping("/api/bookings/{id}") public Map<String,Boolean> reserve(@PathVariable long id){return Map.of("reserved",service.reserve(id));}
}
