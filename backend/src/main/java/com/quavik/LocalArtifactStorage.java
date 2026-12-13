package com.quavik;

import static com.quavik.Db.error;

import java.nio.file.*;
import org.springframework.stereotype.Component;

@Component
public class LocalArtifactStorage implements ArtifactStorage {
  private final Path root;
  private final Db db;

  public LocalArtifactStorage(AppProperties props, Db db) {
    root = Path.of(props.labsPath()).toAbsolutePath().normalize();
    this.db = db;
  }

  @Override
  public Path labBundle(String id, String variant, int version) {
    if (!id.matches("[a-z0-9][a-z0-9-]{1,99}")
        || !java.util.Set.of("starter", "reference").contains(variant)
        || version < 1) throw error(400, "Unsupported artifact");
    Path versioned = root.resolve(id).resolve("versions").resolve(Integer.toString(version));
    Path directory =
        Files.exists(versioned, LinkOption.NOFOLLOW_LINKS) ? versioned : root.resolve(id);
    Path path = directory.resolve(variant + ".zip").normalize(),
        manifest = path.resolveSibling("manifest.json");
    if (!safeFile(path) || !safeFile(manifest))
      throw error(
          503,
          "The versioned local project archive is unavailable. See the repository labs directory.");
    try {
      if (Files.size(manifest) > 65536) throw new java.io.IOException("Manifest too large");
      Object declared = db.parse(Files.readString(manifest)).get("contentVersion");
      if (!(declared instanceof Number n) || n.doubleValue() != version)
        throw error(
            503,
            "The available local archive does not match this content version. Ask the author to"
                + " publish its matching bundle.");
    } catch (java.io.IOException e) {
      throw error(503, "The versioned lab manifest is unavailable");
    }
    return path;
  }

  private boolean safeFile(Path path) {
    if (!path.startsWith(root) || Files.isSymbolicLink(root)) return false;
    Path current = root;
    for (Path component : root.relativize(path)) {
      current = current.resolve(component);
      if (Files.isSymbolicLink(current)) return false;
    }
    return Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS);
  }
}
