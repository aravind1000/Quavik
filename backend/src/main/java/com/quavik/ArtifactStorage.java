package com.quavik;

import java.nio.file.Path;

/** Content-addressed artifact lookup. Learner-supplied paths and archives are never accepted. */
public interface ArtifactStorage {
  Path labBundle(String contentId, String variant, int contentVersion);
}
