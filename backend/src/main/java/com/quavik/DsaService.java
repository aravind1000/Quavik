package com.quavik;

import java.util.*;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;

/** Subject-specific facade; transactional work is performed by the named shared library bean. */
@Service
public class DsaService {
  private final PracticeLibraryService library;

  public DsaService(@Qualifier("dsaPracticeLibrary") PracticeLibraryService library) {
    this.library = library;
  }

  public boolean companyAccess(Authentication auth) {
    return library.companyAccess(auth);
  }

  public Map<String, Object> source() {
    return library.source();
  }

  public Map<String, Object> product() {
    return library.product();
  }

  public Map<String, Object> saveProduct(String actor, Map<String, Object> body) {
    return library.saveProduct(actor, body);
  }

  public List<Map<String, Object>> adminProblems() {
    return library.adminProblems();
  }

  public Map<String, Object> adminProblem(String id) {
    return library.adminProblem(id);
  }

  public Map<String, Object> saveProblem(
      String actor, String id, Map<String, Object> body, boolean create) {
    return library.saveProblem(actor, id, body, create);
  }

  public Map<String, Object> problemState(
      String actor, String id, Map<String, Object> body, boolean publish) {
    return library.problemState(actor, id, body, publish);
  }

  public List<Map<String, Object>> adminFolders() {
    return library.adminFolders();
  }

  public Map<String, Object> adminFolder(String slug) {
    return library.adminFolder(slug);
  }

  public Map<String, Object> saveFolder(
      String actor, String slug, Map<String, Object> body, boolean create) {
    return library.saveFolder(actor, slug, body, create);
  }

  public Map<String, Object> folderState(
      String actor, String slug, Map<String, Object> body, boolean publish) {
    return library.folderState(actor, slug, body, publish);
  }

  public Map<String, Object> overview(Authentication auth) {
    return library.overview(auth);
  }

  public Map<String, Object> problems(
      Authentication auth,
      String folder,
      String company,
      String q,
      String topic,
      String difficulty,
      String status,
      int page,
      int size) {
    return library.problems(auth, folder, company, q, topic, difficulty, status, page, size);
  }

  public Map<String, Object> folder(String slug, Authentication auth, boolean preview) {
    return library.folder(slug, auth, preview);
  }

  public Map<String, Object> progress(String owner, String id, Map<String, Object> body) {
    return library.progress(owner, id, body);
  }

  public Map<String, Object> bookmark(String owner, String id, Map<String, Object> body) {
    return library.bookmark(owner, id, body);
  }

  public Map<String, Object> safeProblem(String id, Authentication auth) {
    return library.safeProblem(id, auth);
  }

  public Map<String, Object> importMetadata(String actor, Map<String, Object> body) {
    return library.importMetadata(actor, body);
  }

  public void seed() {
    library.seed();
  }
}
