# Write through with CachePut

Replace only src/main/java/dev/quavik/lab/ProfileService.java with this complete source and run the unchanged tests. CachePut updates the same immutable (tenant,id) key after the committed JDBC rename. The returned Profile contains every field in this small schema, so the next read stays cached and needs one total database load. Eviction followed by one reload is equally valid and uses two total loads. Write-through avoids the next miss but must build an accurate committed snapshot; generated fields or a wider transaction need extra read/after-commit coordination. Both approaches here are single-process examples, not distributed cache freshness guarantees.

This is trusted original teaching source. Local results stay SELF_REPORTED. The immutable evaluator and permitted file boundary remain the same.
