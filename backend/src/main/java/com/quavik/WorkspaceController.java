package com.quavik;

import static com.quavik.WorkspaceRequests.*;

import jakarta.validation.Valid;
import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/workspace")
public class WorkspaceController {
  private final WorkspaceService workspace;
  private final FocusSessionService focus;

  public WorkspaceController(WorkspaceService workspace, FocusSessionService focus) {
    this.workspace = workspace;
    this.focus = focus;
  }

  @GetMapping("/lists")
  List<Map<String, Object>> lists(Authentication auth, @RequestParam(required = false) String q) {
    return workspace.lists(auth, q);
  }

  @GetMapping("/lists/{id}")
  Map<String, Object> list(Authentication auth, @PathVariable String id) {
    return workspace.list(auth, id);
  }

  @PostMapping("/lists")
  Map<String, Object> createList(Authentication auth, @Valid @RequestBody ListWrite body) {
    return workspace.saveList(auth, null, body);
  }

  @PutMapping("/lists/{id}")
  Map<String, Object> updateList(
      Authentication auth, @PathVariable String id, @Valid @RequestBody ListWrite body) {
    return workspace.saveList(auth, id, body);
  }

  @DeleteMapping("/lists/{id}")
  Map<String, Object> deleteList(Authentication auth, @PathVariable String id) {
    workspace.deleteList(auth, id);
    return Map.of("deleted", true);
  }

  @PostMapping("/lists/{id}/items")
  Map<String, Object> addItem(
      Authentication auth, @PathVariable String id, @Valid @RequestBody AddItem body) {
    return workspace.addItem(auth, id, body);
  }

  @PutMapping("/lists/{id}/items")
  Map<String, Object> replaceItems(
      Authentication auth, @PathVariable String id, @Valid @RequestBody ListItems body) {
    return workspace.replaceItems(auth, id, body.contentIds());
  }

  @DeleteMapping("/lists/{id}/items/{contentId}")
  Map<String, Object> deleteItem(
      Authentication auth, @PathVariable String id, @PathVariable String contentId) {
    return workspace.deleteItem(auth, id, contentId);
  }

  @GetMapping("/snippets")
  List<Map<String, Object>> snippets(
      Authentication auth,
      @RequestParam(required = false) String q,
      @RequestParam(required = false) String language) {
    return workspace.snippets(auth, q, language);
  }

  @GetMapping("/snippets/{id}")
  Map<String, Object> snippet(Authentication auth, @PathVariable String id) {
    return workspace.snippet(auth, id);
  }

  @PostMapping("/snippets")
  Map<String, Object> createSnippet(Authentication auth, @Valid @RequestBody SnippetWrite body) {
    return workspace.saveSnippet(auth, null, body);
  }

  @PutMapping("/snippets/{id}")
  Map<String, Object> updateSnippet(
      Authentication auth, @PathVariable String id, @Valid @RequestBody SnippetWrite body) {
    return workspace.saveSnippet(auth, id, body);
  }

  @DeleteMapping("/snippets/{id}")
  Map<String, Object> deleteSnippet(Authentication auth, @PathVariable String id) {
    workspace.deleteSnippet(auth, id);
    return Map.of("deleted", true);
  }

  @GetMapping("/bugs")
  List<Map<String, Object>> bugs(
      Authentication auth,
      @RequestParam(required = false) String q,
      @RequestParam(required = false) String status) {
    return workspace.bugs(auth, q, status);
  }

  @GetMapping("/bugs/{id}")
  Map<String, Object> bug(Authentication auth, @PathVariable String id) {
    return workspace.bug(auth, id);
  }

  @PostMapping("/bugs")
  Map<String, Object> createBug(Authentication auth, @Valid @RequestBody BugWrite body) {
    return workspace.saveBug(auth, null, body);
  }

  @PutMapping("/bugs/{id}")
  Map<String, Object> updateBug(
      Authentication auth, @PathVariable String id, @Valid @RequestBody BugWrite body) {
    return workspace.saveBug(auth, id, body);
  }

  @DeleteMapping("/bugs/{id}")
  Map<String, Object> deleteBug(Authentication auth, @PathVariable String id) {
    workspace.deleteBug(auth, id);
    return Map.of("deleted", true);
  }

  @GetMapping("/pins")
  Map<String, Object> pins(Authentication auth) {
    return workspace.pins(auth);
  }

  @PutMapping("/pins")
  Map<String, Object> pins(Authentication auth, @Valid @RequestBody Pins body) {
    return workspace.savePins(auth, body.subjects());
  }

  @GetMapping("/focus-sessions")
  Map<String, Object> sessions(
      Authentication auth,
      @RequestParam(required = false) String from,
      @RequestParam(required = false) String to,
      @RequestParam(defaultValue = "ALL") String status,
      @RequestParam(defaultValue = "") String q,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "20") int size) {
    return focus.sessions(auth, from, to, status, q, page, size);
  }

  @GetMapping("/focus-sessions/{id}")
  Map<String, Object> session(Authentication auth, @PathVariable String id) {
    return focus.get(auth, id);
  }

  @PostMapping("/focus-sessions")
  Map<String, Object> start(Authentication auth, @Valid @RequestBody FocusStart body) {
    return focus.start(auth, body);
  }

  @PostMapping("/focus-sessions/{id}/pause")
  Map<String, Object> pauseFocus(Authentication auth, @PathVariable String id) {
    return focus.action(auth, id, "pause");
  }

  @PostMapping("/focus-sessions/{id}/resume")
  Map<String, Object> resumeFocus(Authentication auth, @PathVariable String id) {
    return focus.action(auth, id, "resume");
  }

  @PostMapping("/focus-sessions/{id}/complete")
  Map<String, Object> completeFocus(
      Authentication auth,
      @PathVariable String id,
      @RequestBody(required = false) Map<String, Object> body) {
    return focus.action(auth, id, "complete", body);
  }

  @PostMapping("/focus-sessions/{id}/cancel")
  Map<String, Object> cancelFocus(Authentication auth, @PathVariable String id) {
    return focus.action(auth, id, "cancel");
  }
}
