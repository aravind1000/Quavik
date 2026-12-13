package dev.quavik.lab;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import static org.junit.jupiter.api.Assertions.*;
@SpringBootTest
class IncidentAcceptanceTest {
 @Autowired JdbcTemplate jdbc;@Autowired OrderService service;@Autowired PlatformTransactionManager transactions;
 @BeforeEach void reset(){assertFalse(TransactionSynchronizationManager.isActualTransactionActive(),"test must not supply an ambient transaction");assertNotNull(transactions,"real transaction manager must be available");jdbc.update("delete from reservations");jdbc.update("delete from orders");}
 private int count(String table){return jdbc.queryForObject("select count(*) from "+table,Integer.class);}
 @Test void forcedFailureRollsBackWholeCheckout(){assertThrows(OrderService.OutOfStock.class,()->service.checkout(42,true));assertEquals(0,count("orders"),"failed checkout left an order");assertEquals(0,count("reservations"),"failed checkout left a reservation");}
 @Test void successfulCheckoutCommitsBothRows(){service.checkout(42,false);assertEquals(1,count("orders"));assertEquals(1,count("reservations"));}
 @Test void laterFailureDoesNotUndoEarlierSuccess(){service.checkout(42,false);assertThrows(OrderService.OutOfStock.class,()->service.checkout(43,true));assertEquals(1,count("orders"));assertEquals(1,count("reservations"));assertEquals(42,jdbc.queryForObject("select sku from orders",Long.class));}
}
