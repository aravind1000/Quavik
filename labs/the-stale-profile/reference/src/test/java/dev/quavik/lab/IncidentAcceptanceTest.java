package dev.quavik.lab;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.cache.CacheManager;
import static org.junit.jupiter.api.Assertions.*;
@SpringBootTest
class IncidentAcceptanceTest {
 @Autowired JdbcTemplate jdbc;@Autowired ProfileService service;@Autowired CacheManager caches;
 @BeforeEach void reset(){caches.getCache("profiles").clear();service.resetReadCounter();jdbc.update("delete from profiles");jdbc.update("insert into profiles values('north',1,'Mira Fixture'),('south',1,'Ravi Fixture')");}
 @Test void warmReadReallyHitsCache(){assertEquals("Mira Fixture",service.find("north",1).name());assertEquals("Mira Fixture",service.find("north",1).name());assertEquals(1,service.databaseReads(),"second read must use real cache");}
 @Test void renameKeepsWarmEntryFresh(){service.find("north",1);service.find("north",1);assertEquals(1,service.databaseReads(),"precondition: cache was warm");service.rename("north",1,"Nova Fixture");assertEquals("Nova Fixture",jdbc.queryForObject("select name from profiles where tenant='north' and id=1",String.class));assertEquals("Nova Fixture",service.find("north",1).name(),"API must reflect renamed row");int reads=service.databaseReads();assertTrue(reads>=1&&reads<=2,"correct eviction or write-through must use one or two total database reads");assertEquals("Nova Fixture",service.find("north",1).name(),"repeat read must remain fresh");assertEquals(reads,service.databaseReads(),"repeat fresh read must remain cached");}
 @Test void tenantIdentityIsPartOfTheCacheKey(){assertEquals("north",service.find("north",1).tenant());assertEquals("Ravi Fixture",service.find("south",1).name());assertEquals(2,service.databaseReads());}
}
