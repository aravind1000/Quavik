package dev.quavik.lab;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import java.util.*;
@Service
public class CatalogueService {
 private final JdbcTemplate jdbc;
 public CatalogueService(JdbcTemplate jdbc){this.jdbc=jdbc;}
 public record ProductView(long id,String title,String category){}
 private record Product(long id,String title,Long categoryId){}
 public List<ProductView> list(){
  List<Product> rows=jdbc.query("select id,title,category_id from products order by id",(rs,n)->new Product(rs.getLong(1),rs.getString(2),rs.getObject(3,Long.class)));
  List<ProductView> out=new ArrayList<>();
  for(Product p:rows){String category=p.categoryId()==null?null:jdbc.queryForObject("select label from categories where id=?",String.class,p.categoryId());out.add(new ProductView(p.id(),p.title(),category));}
  return out;
 }
}
