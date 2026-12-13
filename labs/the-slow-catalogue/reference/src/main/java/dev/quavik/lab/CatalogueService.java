package dev.quavik.lab;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import java.util.*;
@Service
public class CatalogueService {
 private final JdbcTemplate jdbc;
 public CatalogueService(JdbcTemplate jdbc){this.jdbc=jdbc;}
 public record ProductView(long id,String title,String category){}
 public List<ProductView> list(){
  return jdbc.query("select p.id,p.title,c.label from products p left join categories c on c.id=p.category_id order by p.id",(rs,n)->new ProductView(rs.getLong(1),rs.getString(2),rs.getString(3)));
 }
}
