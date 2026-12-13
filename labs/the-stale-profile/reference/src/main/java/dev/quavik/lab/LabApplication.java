package dev.quavik.lab;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.cache.annotation.EnableCaching;
@EnableCaching
@SpringBootApplication
public class LabApplication {public static void main(String[] args){SpringApplication.run(LabApplication.class,args);}}
