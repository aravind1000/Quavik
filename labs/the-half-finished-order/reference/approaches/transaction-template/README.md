# Explicit TransactionTemplate boundary

Replace only src/main/java/dev/quavik/lab/OrderService.java with this complete source and run the unchanged tests. TransactionTemplate wraps both writes in one transaction without an AOP proxy. The same rollback, commit and earlier-success contracts apply. The tradeoff is explicit coupling to Spring transaction APIs and more boundary code; declarative @Transactional is shorter but requires entry through its proxy. Neither approach makes a remote side effect part of a local database transaction.

This is trusted original teaching source. Local results stay SELF_REPORTED. The immutable evaluator and permitted file boundary remain the same.
