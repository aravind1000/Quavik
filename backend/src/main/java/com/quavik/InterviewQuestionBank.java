package com.quavik;

import java.util.*;
import org.springframework.stereotype.Component;

/**
 * Original practice questions. Reference discussions are examples, not exclusive correct answers.
 */
@Component
public class InterviewQuestionBank {
  public record Question(
      String id,
      String track,
      String topic,
      String prompt,
      List<String> rubric,
      String modelAnswer) {}

  private final List<Question> questions =
      List.of(
          q(
              "mutable-keys",
              "JAVA",
              "Collections",
              "A service stores a mutable RequestKey in a HashMap, changes its tenant field, then"
                  + " cannot find the entry. Explain the mechanism and redesign the key without"
                  + " losing tenant separation.",
              "Explain the hash/equals contract and which fields participate",
              "Keep key identity stable while stored",
              "Discuss migration and a boundary test",
              "HashMap chooses a bucket using the key hash at insertion. Mutating a field used by"
                  + " equals or hashCode can make later lookups search another bucket. An immutable"
                  + " record containing tenant and request ID is a suitable key; avoid mutating"
                  + " keys already in the map. Test equal independent keys, two tenants with the"
                  + " same request ID, and the old mutation scenario."),
          q(
              "snapshot-list",
              "JAVA",
              "Collection ownership",
              "An API returns an unmodifiable view of an internal ArrayList, but callers see"
                  + " entries change later. Distinguish an unmodifiable view from a snapshot and"
                  + " choose a safe return strategy.",
              "Identify aliasing and shallow versus deep copies",
              "Choose a snapshot with explicit null policy",
              "Explain concurrent access and element mutability",
              "An unmodifiable view blocks writes through that view but still reflects mutations of"
                  + " its backing list. List.copyOf creates a shallow unmodifiable snapshot and"
                  + " rejects null elements. Mutable elements need immutable DTOs or another"
                  + " copying policy. Concurrent writers still require a coherent snapshot taken"
                  + " under suitable synchronization."),
          q(
              "executor-overload",
              "JAVA",
              "Concurrency",
              "A backend submits every request to an executor with an unbounded queue. Downstream"
                  + " work takes seconds. Describe the failure mode and a bounded overload policy.",
              "Connect arrival rate and queue growth",
              "Specify bounded concurrency and rejection behavior",
              "Mention deadlines, cancellation and observable queue pressure",
              "When work arrives faster than it completes, the queue grows, retaining request state"
                  + " and increasing latency before memory is exhausted. Bound both workers and"
                  + " queued tasks, reject or shed excess work with a documented retryable"
                  + " response, and propagate deadlines. Monitor active workers, queue depth,"
                  + " rejection counts and task age. Caller-runs can create backpressure but may"
                  + " block critical request threads."),
          q(
              "interrupted-worker",
              "JAVA",
              "Cancellation",
              "A worker catches InterruptedException, logs it, and continues a retry loop. How"
                  + " should cancellation behave, and what would you test?",
              "Explain interrupt status and cooperative cancellation",
              "Stop work or restore interrupt when propagation is impossible",
              "Bound retries and verify no post-cancel call",
              "Interrupts are a cooperative cancellation signal. Usually propagate"
                  + " InterruptedException or stop the operation; if a boundary cannot propagate"
                  + " it, restore the status with Thread.currentThread().interrupt() and return. Do"
                  + " not resume the retry loop. A controlled test interrupts a blocked worker and"
                  + " checks termination and the absence of later downstream calls."),
          q(
              "idempotent-create",
              "BACKEND",
              "REST and idempotency",
              "A client times out creating an order and retries. The first request may already have"
                  + " committed. Design idempotency for this endpoint and explain conflicting reuse"
                  + " of a key.",
              "Scope and uniquely constrain the idempotency key",
              "Atomically record a request fingerprint and durable result",
              "Distinguish retries, conflicting payloads and incomplete work",
              "Scope a client-supplied key to the account and operation, and enforce uniqueness in"
                  + " the database. Atomically store a canonical request fingerprint and the"
                  + " durable result with the order. A repeated matching request receives the"
                  + " original result; a different payload with that key is a conflict. Define"
                  + " bounded recovery for in-progress work rather than creating another order."),
          q(
              "transaction-message",
              "BACKEND",
              "Transactions",
              "An order transaction commits, then publishing its event fails. A retry sometimes"
                  + " sends two events. Propose a reliable design and state what it does not"
                  + " guarantee.",
              "Identify the database/message dual-write boundary",
              "Describe a transactional outbox and retryable dispatcher",
              "Require consumer deduplication and explain ordering",
              "Insert the order and an outbox event in one database transaction. A dispatcher"
                  + " claims pending outbox rows and retries delivery with stable event IDs. It may"
                  + " send the same event more than once if delivery succeeds before"
                  + " acknowledgement is recorded, so consumers must deduplicate transactionally."
                  + " Per-order ordering needs an explicit sequence and dispatcher/consumer policy;"
                  + " the outbox alone does not provide universal exactly-once effects."),
          q(
              "pagination-drift",
              "BACKEND",
              "Database access",
              "An audit feed uses OFFSET pagination while new rows arrive. Learners report repeated"
                  + " or missing entries. Design a stable next-page contract without pretending the"
                  + " whole feed is frozen.",
              "Use a deterministic unique sort order",
              "Explain keyset cursor predicates and filtering scope",
              "State consistency and deletion limitations",
              "Order by created_at and a unique ID, and encode the last pair into an opaque"
                  + " validated cursor. The next page uses a strict tuple predicate in the same"
                  + " direction with the same tenant/filter scope. This avoids offset shifts caused"
                  + " by earlier inserts. It does not freeze the dataset: deletions and edits to"
                  + " sort keys still matter, and a true historical snapshot requires a separate"
                  + " snapshot or immutable event model."),
          q(
              "cache-race",
              "BACKEND",
              "Cache consistency",
              "An old cache loader finishes after a newer profile update invalidates the cache,"
                  + " then writes the old value back. Explain a deterministic test and two"
                  + " remedies.",
              "Control the loader/update interleaving",
              "Explain version fencing or write-through ordering",
              "State multi-instance and staleness tradeoffs",
              "Use latches so the old loader reads, then the update commits and invalidates, and"
                  + " finally the loader attempts its cache write. Version-tagged entries with an"
                  + " atomic newer-version check can reject stale loads. Another approach"
                  + " coordinates update/load ownership and refreshes after commit, but"
                  + " process-local locks do not cover other instances. A short TTL limits duration"
                  + " rather than proving freshness."),
          q(
              "reservation-design",
              "DESIGN",
              "Reservation design",
              "Design a small meeting-room reservation component. Intervals may overlap at their"
                  + " endpoints only when one ends exactly as the other begins. Cover data, API"
                  + " behavior and concurrent booking.",
              "Define half-open interval and cancellation rules",
              "State a database-enforced conflict strategy",
              "Discuss idempotency and contention tradeoffs",
              "Represent bookings as half-open [start,end) intervals with end after start and an"
                  + " explicit status. Validate room/account scope and use a database exclusion"
                  + " constraint where available, or serialize booking changes by locking a room"
                  + " row before checking overlaps and inserting. A client idempotency key avoids"
                  + " duplicate retries. Locks reduce same-room concurrency; database-specific"
                  + " interval constraints require a documented portability decision."),
          q(
              "notification-design",
              "DESIGN",
              "Notification delivery",
              "Design a notification component with email and in-app channels. Users can opt out of"
                  + " email. Providers may time out after accepting a message. What belongs in the"
                  + " domain and adapter boundaries?",
              "Separate intent, consent and delivery attempts",
              "Use durable work, stable IDs and bounded retries",
              "State ambiguous provider acceptance and privacy limits",
              "Store a notification intent separately from per-channel delivery attempts. Resolve"
                  + " current consent at a documented point, keep provider credentials in adapters,"
                  + " and use a durable queue/outbox with bounded retries and stable delivery keys."
                  + " A timeout may mean the provider accepted the message; use provider"
                  + " idempotency or reconcile before retrying where supported. Avoid copying"
                  + " message bodies or addresses into routine logs."),
          q(
              "rate-limit-design",
              "DESIGN",
              "Rate limiting",
              "Design per-account API limits for a modest service running on two instances. Explain"
                  + " what is atomic, what happens when the limit store fails, and which"
                  + " measurements are exposed.",
              "Choose explicit window/token-bucket semantics",
              "Make cross-instance reservation atomic",
              "Define fail-open/closed behavior and bounded identities",
              "A shared atomic token bucket or counter reservation enforces a documented rate and"
                  + " burst across instances. A PostgreSQL row lock can be adequate at modest"
                  + " scale, though a hot global row limits throughput. Define which operations"
                  + " fail closed during store outages and return a retry-after value when known."
                  + " Bound idle key retention and report aggregate rejects/latency without"
                  + " exposing account identifiers publicly."),
          q(
              "review-workflow",
              "DESIGN",
              "State and versioning",
              "Design a draft-review-publish workflow for technical articles. Readers must keep"
                  + " seeing the last published revision while an author edits a draft. Explain"
                  + " concurrent edits and audit history.",
              "Separate published pointer from latest draft",
              "Use optimistic concurrency and immutable revisions",
              "Authorize transitions and keep an audit trail",
              "Store immutable revisions and separate the public published-version pointer from"
                  + " authoring state. Saving a new draft must not move the public pointer. Require"
                  + " the editor's expected version on updates to reject lost writes, and authorize"
                  + " preview/publish/archive separately. Audit who changed each transition and"
                  + " retain referenced historical revisions rather than rewriting their bodies."),
          q(
              "uncertain-incident",
              "BEHAVIORAL",
              "Evidence and communication",
              "A fictional API has three reported timeouts and no confirmed root cause. Walk"
                  + " through your first update to colleagues and your next investigation steps"
                  + " without inventing certainty.",
              "Separate observations, hypotheses and unknowns",
              "Choose bounded evidence collection and a reproducible check",
              "Communicate ownership and a next update checkpoint",
              "I would report the three observed timeouts, their known scope, and that cause and"
                  + " broader impact are not established. I would collect correlated synthetic"
                  + " request traces and relevant dependency/error counters, form one testable"
                  + " hypothesis at a time, and name the next check and owner. The next update"
                  + " should state what changed in the evidence, including if a hypothesis was"
                  + " rejected, rather than claiming a fix prematurely."),
          q(
              "review-disagreement",
              "BEHAVIORAL",
              "Technical disagreement",
              "In a fictional review, a teammate prefers an in-memory lock while you expect"
                  + " multiple instances. Explain how you would resolve the design disagreement"
                  + " constructively.",
              "Clarify the invariant and deployment assumption",
              "Use a small controlled counterexample or test",
              "Compare alternatives and record the decision",
              "First align on the invariant and whether two instances can process the same"
                  + " resource. A controlled two-process test can show the limit of a JVM-local"
                  + " lock without making the disagreement personal. Compare database"
                  + " constraints/locking and their failure modes against expected contention and"
                  + " operational cost. Record the selected tradeoff and revisit trigger, and"
                  + " accept a simpler approach if the deployment assumption is explicitly"
                  + " constrained."),
          q(
              "missed-estimate",
              "BEHAVIORAL",
              "Planning under uncertainty",
              "A fictional integration task is taking longer because a provider capability is"
                  + " unavailable. Describe how you would revise the plan and communicate a useful"
                  + " partial delivery.",
              "Disclose the specific blocker and evidence",
              "Separate independently useful work from blocked acceptance",
              "Offer a scoped choice without relabeling unfinished work",
              "I would explain which capability is missing, which verification it blocks, and what"
                  + " was actually tested. I would finish independent adapters, validation and an"
                  + " honest unavailable state, then propose a smaller supported release or a"
                  + " revised date tied to the provider requirement. A demonstration adapter should"
                  + " stay visibly separate from live integration, and the acceptance checklist"
                  + " should carry the blocked journey forward."),
          q(
              "learning-reflection",
              "BEHAVIORAL",
              "Reflection",
              "After fixing a synthetic retry storm, how would you explain what you learned, a"
                  + " rejected alternative, and one check that would prevent recurrence? Use a"
                  + " hypothetical answer rather than personal employer information.",
              "Connect mechanism, chosen fix and evidence",
              "Explain a rejected alternative with its limitation",
              "Propose a measurable regression or monitoring signal",
              "Nested retries multiplied downstream attempts, so I would keep one bounded retry"
                  + " policy at the boundary with the clearest deadline and idempotency context."
                  + " Increasing timeouts alone would retain amplification and delay failure. A"
                  + " local-stub regression should assert maximum downstream call counts for each"
                  + " error sequence, while monitoring attempt-to-request ratio and exhausted retry"
                  + " counts in the fictional service."));

  private static Question q(
      String id,
      String track,
      String topic,
      String prompt,
      String a,
      String b,
      String c,
      String answer) {
    return new Question("interview-" + id + "-v1", track, topic, prompt, List.of(a, b, c), answer);
  }

  List<Question> select(String track, int count) {
    List<Question> ordered = new ArrayList<>(questions);
    if (!track.equals("MIXED")) {
      String adjacent =
          track.equals("JAVA") ? "BACKEND" : track.equals("BACKEND") ? "JAVA" : "BACKEND";
      ordered.sort(
          Comparator.comparingInt(
              q -> q.track.equals(track) ? 0 : q.track.equals(adjacent) ? 1 : 2));
    }
    return ordered.subList(0, count);
  }
}
