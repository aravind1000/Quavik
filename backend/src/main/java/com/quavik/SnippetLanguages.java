package com.quavik;

import jakarta.validation.Constraint;
import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;
import jakarta.validation.Payload;
import java.lang.annotation.*;
import java.util.Set;

/** Saved-text language IDs from pinned Monaco 0.57.0; this does not grant execution support. */
public final class SnippetLanguages {
  private SnippetLanguages() {}

  private static final String NAMES =
      """
      ABAP AES APEX AZCLI BAT BICEP C CAMELIGO CLOJURE COFFEESCRIPT CPP CSHARP CSP CSS CYPHER DART
      DOCKERFILE ECL ELIXIR FLOW9 FREEMARKER2
      FREEMARKER2.TAG-ANGLE.INTERPOLATION-BRACKET FREEMARKER2.TAG-ANGLE.INTERPOLATION-DOLLAR
      FREEMARKER2.TAG-AUTO.INTERPOLATION-BRACKET FREEMARKER2.TAG-AUTO.INTERPOLATION-DOLLAR
      FREEMARKER2.TAG-BRACKET.INTERPOLATION-BRACKET FREEMARKER2.TAG-BRACKET.INTERPOLATION-DOLLAR
      FSHARP GO GRAPHQL HANDLEBARS HCL HTML INI JAVA JAVASCRIPT JSON JULIA KOTLIN LESS LEXON LIQUID
      LUA M3 MARKDOWN MDX MIPS MSDAX MYSQL OBJECTIVE-C PASCAL PASCALIGO PERL PGSQL PHP PLA PLAINTEXT
      POSTIATS POWERQUERY POWERSHELL PROTO PUG PYTHON QSHARP R RAZOR REDIS REDSHIFT RESTRUCTUREDTEXT
      RUBY RUST SB SCALA SCHEME SCSS SHELL SOL SPARQL SQL ST SWIFT SYSTEMVERILOG TCL TWIG TYPESCRIPT
      TYPESPEC VB VERILOG WGSL XML YAML
      """;

  public static final Set<String> IDS = Set.of(NAMES.strip().split("\\s+"));

  @Target({ElementType.FIELD, ElementType.PARAMETER, ElementType.RECORD_COMPONENT})
  @Retention(RetentionPolicy.RUNTIME)
  @Constraint(validatedBy = Validator.class)
  public @interface Supported {
    String message() default "Choose a supported editor language";

    Class<?>[] groups() default {};

    Class<? extends Payload>[] payload() default {};
  }

  public static final class Validator implements ConstraintValidator<Supported, String> {
    @Override
    public boolean isValid(String value, ConstraintValidatorContext context) {
      return value == null || IDS.contains(value);
    }
  }
}
