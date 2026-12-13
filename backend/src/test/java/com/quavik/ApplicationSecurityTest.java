package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import org.junit.jupiter.api.Test;

class ApplicationSecurityTest {
  @Test
  void retainedDevelopmentAccountsOrReservedBootstrapCannotStartProduction() {
    assertThrows(
        IllegalStateException.class,
        () -> Bootstrap.validateProductionData(false, 1, "owner@example.test"));
    assertThrows(
        IllegalStateException.class,
        () -> Bootstrap.validateProductionData(false, 0, "admin@quavik.local"));
    assertDoesNotThrow(() -> Bootstrap.validateProductionData(false, 0, "owner@example.test"));
    assertDoesNotThrow(() -> Bootstrap.validateProductionData(true, 2, ""));
  }

  @Test
  void unsupportedCurrencyAndInvalidPricesFailConfiguration() {
    assertThrows(IllegalStateException.class, () -> Bootstrap.validatePricing(19, "JPY"));
    assertThrows(IllegalStateException.class, () -> Bootstrap.validatePricing(0, "USD"));
    assertThrows(IllegalStateException.class, () -> Bootstrap.validatePricing(100001, "USD"));
    assertDoesNotThrow(() -> Bootstrap.validatePricing(19, "INR"));
  }

  AppProperties props(boolean dev) {
    return new AppProperties(
        "Quavik",
        "Practise code. Think like an engineer.",
        19,
        "USD",
        "../content/catalogue.json",
        "../labs",
        "http://localhost:5173",
        "learning@localhost",
        dev,
        "",
        "");
  }

  @Test
  void developmentProfilesCannotBeCombinedWithProductionOrImplicitlyEnabled() {
    var db = mock(Db.class);
    var environment = new org.springframework.mock.env.MockEnvironment();
    environment.setActiveProfiles("production", "native-dev");
    var bootstrap =
        new Bootstrap(
            db,
            mock(ContentService.class),
            props(true),
            mock(org.springframework.security.crypto.password.PasswordEncoder.class),
            environment);
    assertThrows(IllegalStateException.class, bootstrap::run);
    verifyNoInteractions(db);
    environment.setActiveProfiles();
    assertThrows(IllegalStateException.class, bootstrap::run);
    verifyNoInteractions(db);
  }
}
