package com.quavik;

import jakarta.persistence.*;
import java.time.OffsetDateTime;

@Entity
@Table(name = "accounts")
public class Account {
  @Id public String id;

  @Column(nullable = false, unique = true, length = 254)
  public String email;

  @Column(name = "password_hash", nullable = false, length = 100)
  public String passwordHash;

  @Column(name = "display_name", nullable = false, length = 80)
  public String displayName;

  @Column(nullable = false, length = 80)
  public String timezone;

  @Column(nullable = false, length = 16)
  public String role;

  @Column(name = "email_verified", nullable = false)
  public boolean emailVerified;

  @Column(name = "planner_paused", nullable = false)
  public boolean plannerPaused;

  @Column(name = "created_at", nullable = false)
  public OffsetDateTime createdAt;
}
