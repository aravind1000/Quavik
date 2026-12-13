package dev.quavik.lab;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.*;
import javax.sql.DataSource;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
@SpringBootTest
class IncidentAcceptanceTest {
 @Autowired JdbcTemplate jdbc;@Autowired DataSource dataSource;
 static class CountingJdbc extends JdbcTemplate {
  int queries=0;CountingJdbc(DataSource ds){super(ds);}
  @Override public <T> List<T> query(String sql,RowMapper<T> mapper){queries++;return super.query(sql,mapper);}
  @Override public <T> T queryForObject(String sql,Class<T> type,Object... args){queries++;return super.queryForObject(sql,type,args);}
 }
 @BeforeEach void reset(){jdbc.update("delete from products");jdbc.update("delete from categories");jdbc.update("insert into categories values(1,'Tools')");for(int i=1;i<=20;i++)jdbc.update("insert into products values(?,?,1)",i,"Item "+i);}
 @Test void correctDataWithinQueryBudget(){CountingJdbc counted=new CountingJdbc(dataSource);var rows=new CatalogueService(counted).list();assertEquals(20,rows.size());for(int i=0;i<20;i++){assertEquals(i+1,rows.get(i).id());assertEquals("Item "+(i+1),rows.get(i).title());assertEquals("Tools",rows.get(i).category());}assertTrue(counted.queries<=2,"at most two SELECT calls expected; actual="+counted.queries);}
 @Test void leftJoinKeepsUncategorisedProduct(){jdbc.update("insert into products values(21,'Uncategorised',null)");CountingJdbc counted=new CountingJdbc(dataSource);var rows=new CatalogueService(counted).list();assertEquals(21,rows.size());assertNull(rows.get(20).category());assertEquals("Uncategorised",rows.get(20).title());assertTrue(counted.queries<=2,"follow-up preserves data and query budget; actual="+counted.queries);}
}
