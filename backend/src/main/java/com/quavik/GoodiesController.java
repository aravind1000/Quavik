package com.quavik;

import static com.quavik.AuthController.user;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.springframework.http.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
public class GoodiesController {
  private final GoodiesService goods;
  private final GoodieOrdersService orders;

  public GoodiesController(GoodiesService goods, GoodieOrdersService orders) {
    this.goods = goods;
    this.orders = orders;
  }

  @GetMapping("/goodies")
  Map<String, Object> catalogue(
      @RequestParam(defaultValue = "ALL") String category,
      @RequestParam(defaultValue = "") String q,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "20") int size) {
    return goods.catalogue(category, q, page, size);
  }

  @GetMapping("/goodies/{id}")
  Map<String, Object> product(@PathVariable String id) {
    return goods.get(id);
  }

  @GetMapping("/goodies/wallet")
  Map<String, Object> wallet(Authentication auth) {
    return orders.wallet(user(auth));
  }

  @PostMapping("/goodies/orders")
  Map<String, Object> redeem(Authentication auth, @RequestBody Map<String, Object> body) {
    return orders.redeem(user(auth), body);
  }

  @GetMapping("/goodies/orders")
  Map<String, Object> ownOrders(
      Authentication auth,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "20") int size) {
    return orders.list(user(auth), false, "ALL", page, size);
  }

  @GetMapping("/goodies/orders/{id}")
  Map<String, Object> ownOrder(Authentication auth, @PathVariable String id) {
    return orders.get(user(auth), id, false);
  }

  @PostMapping("/goodies/orders/{id}/cancel")
  Map<String, Object> cancel(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    return orders.cancel(user(auth), id, body);
  }

  @GetMapping("/goodies/orders/{id}/download")
  ResponseEntity<byte[]> download(Authentication auth, @PathVariable String id) {
    return attachment(orders.download(user(auth), id));
  }

  @GetMapping("/admin/goodies/products")
  Map<String, Object> adminProducts(
      @RequestParam(defaultValue = "") String q,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "20") int size) {
    return goods.adminList(q, page, size);
  }

  @PostMapping("/admin/goodies/products")
  Map<String, Object> create(Authentication auth, @RequestBody Map<String, Object> body) {
    return goods.save(user(auth), null, body, true);
  }

  @GetMapping("/admin/goodies/products/{id}")
  Map<String, Object> edit(@PathVariable String id) {
    return goods.adminGet(id);
  }

  @PutMapping("/admin/goodies/products/{id}")
  Map<String, Object> save(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    return goods.save(user(auth), id, body, false);
  }

  @GetMapping("/admin/goodies/products/{id}/preview")
  Map<String, Object> preview(@PathVariable String id) {
    return goods.validation(id, true);
  }

  @GetMapping("/admin/goodies/products/{id}/validate")
  Map<String, Object> validate(@PathVariable String id) {
    return goods.validation(id, false);
  }

  @PostMapping("/admin/goodies/products/{id}/publish")
  Map<String, Object> publish(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    return goods.publish(user(auth), id, body, false);
  }

  @PostMapping("/admin/goodies/products/{id}/archive")
  Map<String, Object> archive(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    return goods.publish(user(auth), id, body, true);
  }

  @PutMapping("/admin/goodies/products/{id}/stock")
  Map<String, Object> stock(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    return goods.stock(user(auth), id, body);
  }

  @GetMapping("/admin/goodies/artifacts/{id}/download")
  ResponseEntity<byte[]> reviewArtifact(@PathVariable String id) {
    return attachment(goods.artifact(id));
  }

  @GetMapping("/admin/goodies/orders")
  Map<String, Object> queue(
      Authentication auth,
      @RequestParam(defaultValue = "ALL") String status,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "20") int size) {
    return orders.list(user(auth), true, status, page, size);
  }

  @GetMapping("/admin/goodies/orders/{id}")
  Map<String, Object> order(Authentication auth, @PathVariable String id) {
    return orders.get(user(auth), id, true);
  }

  @PostMapping("/admin/goodies/orders/{id}/transition")
  Map<String, Object> transition(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    return orders.transition(user(auth), id, body);
  }

  private ResponseEntity<byte[]> attachment(Map<String, Object> artifact) {
    return ResponseEntity.ok()
        .contentType(MediaType.parseMediaType(artifact.get("contentType").toString()))
        .header(
            HttpHeaders.CONTENT_DISPOSITION,
            ContentDisposition.attachment()
                .filename(artifact.get("filename").toString(), StandardCharsets.UTF_8)
                .build()
                .toString())
        .header("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'")
        .cacheControl(CacheControl.noStore())
        .body(artifact.get("content").toString().getBytes(StandardCharsets.UTF_8));
  }
}
