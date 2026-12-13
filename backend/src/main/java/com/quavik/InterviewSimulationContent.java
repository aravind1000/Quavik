package com.quavik;

import java.util.List;
import java.util.Optional;

/**
 * Original, fictional practice material. This class supplies evidence prompts, never hiring scores.
 */
public final class InterviewSimulationContent {
  public static final int CONTENT_VERSION = 1;

  public record Criterion(String id, String title, String description, boolean required) {}

  public record Example(String input, String output, String explanation) {}

  /**
   * Server-held checks for authored reference validation, not proof that learner code was executed.
   */
  public record Check(String input, String output) {}

  public record Task(
      String id,
      String kind,
      String title,
      String prompt,
      String starterCode,
      List<Example> examples,
      List<Check> checks,
      List<String> rubric,
      List<String> probingQuestions,
      List<String> responseExpectations,
      String referenceExplanation,
      String referenceCode) {
    public Task {
      examples = List.copyOf(examples);
      checks = List.copyOf(checks);
      rubric = List.copyOf(rubric);
      probingQuestions = List.copyOf(probingQuestions);
      responseExpectations = List.copyOf(responseExpectations);
    }
  }

  public record Round(
      String id,
      String title,
      String interviewerName,
      String interviewerRole,
      String introduction,
      String warmupQuestion,
      List<Task> tasks,
      List<Criterion> criteria) {
    public Round {
      tasks = List.copyOf(tasks);
      criteria = List.copyOf(criteria);
    }
  }

  private InterviewSimulationContent() {}

  public static List<Round> rounds() {
    return List.of(
        new Round(
            "technical-one",
            "Technical round 1: reason about a contract",
            "Mira",
            "Backend interviewer",
            "I am Mira, your simulated backend interviewer. We will turn a precise contract into"
                + " Java, then make a data-structure invariant visible. Clarify assumptions and"
                + " explain tests as you work. This is practice with an original fictional"
                + " scenario, not a real employer interview.",
            "In about a minute, introduce a backend concept you have worked on or studied. State"
                + " one responsibility, one technical decision and one question you would"
                + " investigate next. You may use an explicitly fictional example; avoid personal,"
                + " customer or employer details.",
            List.of(batchTask(), queueTask()),
            List.of(
                new Criterion(
                    "contract",
                    "Honor the explicit contract",
                    "Explain nonnegative costs, zero-based output and the earliest-start tie rule;"
                        + " keep failed queue offers from changing state.",
                    true),
                new Criterion(
                    "invariants",
                    "Make the invariant visible",
                    "Describe why the window can shrink monotonically and why queue size stays"
                        + " between zero and capacity.",
                    true),
                new Criterion(
                    "boundaries",
                    "Supply boundary evidence",
                    "Work through a zero-budget or empty input and a full or empty queue; use long"
                        + " arithmetic for aggregate cost.",
                    true),
                new Criterion(
                    "alternatives",
                    "Discuss an alternative",
                    "Compare a simpler correct approach or representation and name its time, space"
                        + " or maintenance tradeoff.",
                    false))),
        new Round(
            "technical-two",
            "Technical round 2: design and repair a backend flow",
            "Julian",
            "Systems interviewer",
            "I am Julian, your simulated systems interviewer. We will sketch a small asynchronous"
                + " backend and review a retry policy. I am interested in boundaries, failure paths"
                + " and evidence. Diagrams and local runs are learning aids; they do not establish"
                + " production correctness.",
            "Explain how you would make an unfamiliar failure reproducible before changing code."
                + " Give one concrete observation you would collect and one assumption you would"
                + " check. A fictional service is welcome.",
            List.of(exportTask(), retryTask()),
            List.of(
                new Criterion(
                    "ownership",
                    "Define durable ownership and tenant boundaries",
                    "Identify where idempotency, tenant identity, job state and worker claims are"
                        + " enforced, including duplicate delivery.",
                    true),
                new Criterion(
                    "terminal-outcomes",
                    "Preserve terminal outcomes",
                    "Stop retries at success or permanent failure and keep total local stub calls"
                        + " within the explicit attempt limit.",
                    true),
                new Criterion(
                    "failure-evidence",
                    "Show a failure-path test",
                    "Describe a crash or duplicate-delivery test for the design and trace an edge"
                        + " case through the repaired retry loop.",
                    true),
                new Criterion(
                    "operations",
                    "Explain a limited operational signal",
                    "Propose a metric or event with a specific interpretation, and state a"
                        + " limitation or rejected alternative.",
                    false))),
        new Round(
            "hr",
            "HR practice: communicate decisions with evidence",
            "Avery",
            "People & collaboration",
            "I am Avery, your simulated people and collaboration interviewer. These prompts"
                + " practise concrete communication and reflection. Review is about examples,"
                + " decisions and stated tradeoffs; it does not infer personality, honesty,"
                + " protected traits, culture fit or hiring suitability.",
            "Briefly describe what you want to practise in a technical team conversation. You can"
                + " discuss a learning goal or an explicitly fictional situation. Personal history"
                + " and protected information are not requested.",
            List.of(disagreementTask(), prioritizationTask()),
            List.of(
                new Criterion(
                    "specific-example",
                    "Give a specific, bounded example",
                    "Separate the situation, your own action and an observable result or explicit"
                        + " uncertainty. Fictional examples are equally valid when labeled.",
                    true),
                new Criterion(
                    "collaboration",
                    "Offer a concrete collaboration plan",
                    "Name a clarifying question, an evidence-gathering step and how the decision or"
                        + " update would be communicated.",
                    true),
                new Criterion(
                    "priorities",
                    "Make capacity and tradeoffs explicit",
                    "Acknowledge that the requested work exceeds the available time; propose a"
                        + " feasible scope and escalation or delegation path.",
                    true),
                new Criterion(
                    "reflection",
                    "Reflect on a change you would make",
                    "Explain a specific next improvement or how new information would change the"
                        + " plan; no personality judgment is involved.",
                    false))));
  }

  public static Optional<Round> findRound(String id) {
    return rounds().stream().filter(round -> round.id().equals(id)).findFirst();
  }

  public static Optional<Task> findTask(String id) {
    return rounds().stream()
        .flatMap(round -> round.tasks().stream())
        .filter(task -> task.id().equals(id))
        .findFirst();
  }

  private static Task batchTask() {
    return new Task(
        "technical-one-budget-window",
        "CODE",
        "Choose a batch within the observation budget",
        """
        A fictional diagnostic collector has an ordered list of nonnegative observation costs.
        Select one contiguous, nonempty batch whose total cost is at most the available budget.
        Return the batch with the greatest number of observations. If several have that length,
        return the one with the earliest starting index. The collector cannot reorder or skip an
        observation inside a batch.

        Implement Main.longestBatch(int[] costs, long budget). Return a long array containing
        [zeroBasedStart, length, totalCost]. If no nonempty batch fits, return [-1, 0, 0].
        Empty input is valid. Costs and the budget may be zero.

        Constraints: 0 <= costs.length <= 200000; 0 <= each cost <= 1000000000;
        0 <= budget <= 200000000000000. Aggregate cost needs long arithmetic.
        Standard input is n and budget, followed by n integer costs, separated by whitespace.
        Standard output is start, length and total, separated by spaces. The supplied main
        method handles input/output; keep the function contract intact.

        First establish a correct approach, then explain why nonnegative costs make a moving
        window possible. A local sample run is unverified practice, not a hidden-test pass.
        """,
        batchProgram(
            """
            public static long[] longestBatch(int[] costs, long budget) {
              // TODO: return the earliest longest valid nonempty batch.
              return new long[] {-1, 0, 0};
            }
            """),
        List.of(
            new Example(
                "8 8\n1 2 0 4 1 5 0 2\n",
                "0 5 8",
                "Indices 0 through 4 have length 5 and total 8. No longer batch fits."),
            new Example(
                "4 0\n0 0 2 0\n",
                "0 2 0",
                "Zero-cost observations are valid; the first two form the longest zero-budget"
                    + " batch."),
            new Example("0 0\n", "-1 0 0", "There is no nonempty batch in an empty input.")),
        List.of(
            new Check("8 8\n1 2 0 4 1 5 0 2\n", "0 5 8"),
            new Check("5 3\n4 1 1 1 4\n", "1 3 3"),
            new Check("4 0\n0 0 2 0\n", "0 2 0"),
            new Check("0 0\n", "-1 0 0"),
            new Check("3 2\n3 4 5\n", "-1 0 0"),
            new Check(
                "5 3000000000\n1000000000 1000000000 1000000000 1000000000 1000000000\n",
                "0 3 3000000000"),
            new Check("6 4\n2 2 9 2 2 0\n", "3 3 4"),
            new Check("3 0\n0 0 0\n", "0 3 0")),
        List.of(
            "Return a valid contiguous batch, the exact sentinel for no fit, and the earliest start"
                + " when lengths tie.",
            "Maintain and explain the nonnegative sliding-window invariant, with O(n) time and O(1)"
                + " auxiliary space for the optimal approach.",
            "Use long for sums and show zero-cost, zero-budget, no-fit and empty-input behavior.",
            "Explain one representative trace and one rejected approach or constraint that would"
                + " invalidate this algorithm."),
        List.of(
            "If the first observation alone exceeds the budget, where should the left boundary move"
                + " and what must happen to the running sum?",
            "How do leading zeros affect the longest window and the earliest-start tie rule?",
            "Would this exact shrinking rule remain correct if negative costs were allowed? Give a"
                + " small counterexample or explain the missing assumption."),
        List.of(
            "Keep Main.longestBatch and its return format.",
            "Explain the invariant before claiming the optimization.",
            "Show an ordinary example, a boundary example and the long-sum case; label any local"
                + " run accurately."),
        """
        A simple correct starting point enumerates each start and extends the end while summing
        with long values: O(n^2) time and O(1) extra space. With nonnegative costs, adding a new
        rightmost item cannot lower the sum. Move left only while the sum exceeds the budget;
        after that, the remaining window is the longest valid window ending at this right edge.
        Each item enters and leaves at most once, so the scan is O(n). Update the best result
        only when length increases; earlier equal-length windows already have the earlier start.
        Never treat an empty window as a fitting nonempty batch. Zeros need no special shortcut.
        long is necessary even though every individual cost fits in an int. Negative costs would
        invalidate this monotone shrinking argument and require a different formulation.
        """,
        batchProgram(
            """
            public static long[] longestBatch(int[] costs, long budget) {
              int left = 0, bestStart = -1, bestLength = 0;
              long total = 0, bestTotal = 0;
              for (int right = 0; right < costs.length; right++) {
                total += costs[right];
                while (left <= right && total > budget) total -= costs[left++];
                int length = right - left + 1;
                if (length > bestLength) {
                  bestStart = left; bestLength = length; bestTotal = total;
                }
              }
              return new long[] {bestStart, bestLength, bestTotal};
            }
            """));
  }

  private static Task queueTask() {
    return new Task(
        "technical-one-queue-trace",
        "WHITEBOARD",
        "Make a bounded queue's state visible",
        """
        Sketch a FIFO queue with capacity 2. offer(value) returns true and appends the value if
        space exists; otherwise it returns false and leaves the queue unchanged. poll() removes
        and returns the oldest value, or EMPTY if no value exists. peek() returns the oldest
        value without removal, or EMPTY. This first exercise is single-threaded.

        Trace these nine operations in order: offer(A), offer(B), offer(C), poll(), offer(C),
        peek(), poll(), poll(), poll(). Draw or write the return value and queue contents after
        every operation. Explain 0 <= size <= 2 and how the head points to the oldest item.
        Drawings are optional: an ordered table in Diagram notes is an equally valid response.
        Then discuss how a circular array or a bounded wrapper around ArrayDeque could implement
        the same contract. Do not assume that an ArrayDeque's constructor capacity is a hard limit.
        """,
        "",
        List.of(
            new Example(
                "offer(A), offer(B), offer(C)",
                "true; true; false",
                "The third offer is rejected. Contents stay [A, B].")),
        List.of(),
        List.of(
            "Give all nine return values and post-operation states in FIFO order.",
            "Keep a failed offer and every peek from changing the contents.",
            "Show full, empty and wrap-around behavior without exceeding capacity.",
            "Separate the single-threaded contract from any proposed concurrency extension."),
        List.of(
            "What exactly changes when offer(C) fails while the queue is full?",
            "After removing A and adding C, which item does peek observe and why?",
            "If two producers are added, which compound check-and-update must be atomic?"),
        List.of(
            "Provide nine trace rows in a diagram or notes.",
            "Label head, tail and size, or use an equivalent representation.",
            "Explain two valid implementations and one limitation of each."),
        """
        The return values are true, true, false, A, true, B, B, C, EMPTY.
        The contents after each operation are [A], [A,B], [A,B], [B], [B,C],
        [B,C], [C], [], []. A circular array stores a head and size; the next insertion index
        is (head + size) modulo capacity, with explicit empty/full checks. It gives predictable
        bounded storage but makes index invariants easy to mishandle. An ArrayDeque wrapper can
        check size before append and is simpler to maintain, but the wrapper must enforce the
        limit itself. Both are valid for this single-threaded prompt. With multiple producers,
        testing capacity and inserting must be one atomic operation; merely using individually
        thread-safe calls does not establish that combined invariant. This discussion is a rubric,
        not deterministic grading of a learner's drawing.
        """,
        "");
  }

  private static Task exportTask() {
    return new Task(
        "technical-two-export-design",
        "WHITEBOARD",
        "Design a crash-tolerant report-export workflow",
        """
        A fictional learning application creates reports from synthetic data. POST /exports
        accepts a tenant-scoped idempotency key and a small report request. Work may take several
        minutes, so the API returns a job identifier for GET /exports/{id}. Two API instances and
        two workers may run. A worker can crash after producing the report but before recording
        success; delivery or polling may happen more than once. No real files, customer records
        or external service credentials are involved in this exercise.

        Sketch API, persistence, worker and artifact boundaries, plus states and ownership.
        Requirements: the same tenant/key and same request reuse one logical job; the same key
        with different request parameters is a conflict; one tenant cannot read another tenant's
        job; retries are bounded; a crash must not leave an invisible permanent RUNNING job.
        Explain how a second worker can safely reclaim abandoned work and avoid publishing two
        different final artifacts. Add one duplicate-delivery test and one crash/recovery test.

        Prefer a modest design. A PostgreSQL-backed job table with leases is sufficient. A
        transactional outbox plus a separate dispatcher is another valid option when an existing
        asynchronous delivery mechanism is part of your stated assumptions. Distinguish a useful
        interview sketch from proof of production isolation, availability or exactly-once execution.
        """,
        "",
        List.of(
            new Example(
                "Tenant A sends key report-7 twice with identical parameters",
                "Both requests refer to the same logical job",
                "A unique tenant/key constraint and a request fingerprint make the invariant"
                    + " durable across API instances.")),
        List.of(),
        List.of(
            "Make tenant/key uniqueness and request-fingerprint conflict behavior durable, and"
                + " enforce tenant ownership on reads and artifacts.",
            "Explain job states, transactional worker claiming, bounded attempts and lease expiry"
                + " after a crash.",
            "Define idempotent artifact publication and prove behavior with duplicate-delivery and"
                + " crash/recovery test sketches.",
            "Name an operational signal and compare two reasonable approaches without promising"
                + " exactly-once execution."),
        List.of(
            "Where is the idempotency invariant enforced if two API instances receive the same key"
                + " simultaneously?",
            "What will the next worker observe when the previous worker crashes after writing an"
                + " artifact but before committing success?",
            "Which parts are atomic in your design, and what does a lease protect versus what an"
                + " idempotent publication key protects?"),
        List.of(
            "Supply a diagram or structured textual alternative with boundaries and state"
                + " transitions.",
            "Walk through one race and one crash in chronological steps.",
            "State assumptions, an alternative, two deterministic tests and a specific monitoring"
                + " signal."),
        """
        One approach stores jobs with a unique (tenant_id, idempotency_key), a canonical request
        fingerprint, state, attempt count and lease deadline. The API inserts or reads the existing
        row transactionally and compares the fingerprint. Reads and artifact access always include
        the authenticated tenant predicate. Workers claim eligible rows transactionally, then
        heartbeat or finish using a claim token so an expired worker cannot overwrite a new claim.
        Publication uses a stable job/version artifact key and a compare-and-set completion step;
        duplicate physical work may occur, so execution is not described as exactly once.
        A cleanup policy removes abandoned temporary artifacts separately from published ones.
        A transactional outbox is also valid if a dispatcher is already needed; it adds delivery
        and reconciliation machinery and still requires idempotent consumers and tenant checks.
        Test concurrent identical requests for one logical job and a mismatched fingerprint for
        conflict. Crash at the artifact/commit boundary, expire the lease using a controlled clock,
        then show one public final artifact and bounded attempts. Lease-expired job age and retry
        exhaustion counts are useful signals, not invented availability scores.
        """,
        "");
  }

  private static Task retryTask() {
    return new Task(
        "technical-two-retry-review",
        "CODE",
        "Repair a retry loop that ignores terminal results",
        """
        Review the runnable Java starter. It calls only a local synthetic outcome sequence;
        there is no network, payment service or sleep. Each character represents the next call:
        S = success, T = transient failure, P = permanent failure. If calls reach the end of the
        supplied sequence, its last character repeats. maxAttempts counts ALL calls, including
        the first call, and is from 1 through 1000. The nonempty sequence has 1 through 1000
        characters, each S, T or P.

        Fix Main.run(String outcomes, int maxAttempts). Stop immediately on S and return
        "SUCCEEDED calls". Stop immediately on P and return "FAILED_PERMANENT calls".
        Retry only T while capacity remains; if the last allowed call is T, return
        "FAILED_TRANSIENT calls". The output's call count must be the actual number consumed.
        Standard input is maxAttempts, then the sequence; output is the status and count.

        The starter builds but continues calling after both success and permanent failure.
        Explain the root cause, the smallest clear fix, and why adding an independent retry
        layer around this function could multiply downstream calls. A local run proves only
        that local execution; no verified badge or real service reliability is implied.
        """,
        retryProgram(
            """
            public static String run(String outcomes, int maxAttempts) {
              int calls = 0;
              String status = "FAILED_TRANSIENT";
              for (int attempt = 0; attempt < maxAttempts; attempt++) {
                char outcome = outcomes.charAt(Math.min(calls, outcomes.length() - 1));
                calls++;
                if (outcome == 'S') status = "SUCCEEDED";
                if (outcome == 'P') status = "FAILED_PERMANENT";
              }
              return status + " " + calls;
            }
            """),
        List.of(
            new Example(
                "4\nS\n",
                "SUCCEEDED 1",
                "Success on the first call is terminal; the repeated S must never be consumed."),
            new Example("4\nTTS\n", "SUCCEEDED 3", "Only transient failures are retried."),
            new Example(
                "3\nPSS\n",
                "FAILED_PERMANENT 1",
                "A later success cannot override an already terminal permanent failure.")),
        List.of(
            new Check("4\nS\n", "SUCCEEDED 1"),
            new Check("4\nTTS\n", "SUCCEEDED 3"),
            new Check("3\nPSS\n", "FAILED_PERMANENT 1"),
            new Check("2\nTTT\n", "FAILED_TRANSIENT 2"),
            new Check("5\nTTPS\n", "FAILED_PERMANENT 3"),
            new Check("5\nT\n", "FAILED_TRANSIENT 5"),
            new Check("1\nTS\n", "FAILED_TRANSIENT 1"),
            new Check("2\nTP\n", "FAILED_PERMANENT 2"),
            new Check("1\nS\n", "SUCCEEDED 1"),
            new Check("1\nP\n", "FAILED_PERMANENT 1")),
        List.of(
            "Return immediately on success and permanent failure, without consuming another stub"
                + " outcome.",
            "Count the first call in maxAttempts and never exceed that cap; repeat the final stub"
                + " outcome only when necessary.",
            "Trace immediate success, immediate permanent failure and exhausted transient attempts"
                + " with exact counts.",
            "Explain why retry ownership belongs at a chosen boundary and how nested caps multiply"
                + " rather than add."),
        List.of(
            "Which branch should leave the loop rather than merely update a variable?",
            "For maxAttempts=1 and outcomes=TS, is the S ever permitted to be observed?",
            "If an outer caller repeats this function three times with maxAttempts=4, what is the"
                + " worst-case call count and where would you put the single budget?"),
        List.of(
            "Keep the local stub deterministic and the input/output contract unchanged.",
            "Explain the defect and show a corrected function, then trace at least three outcomes.",
            "Discuss one rejected fix and a bounded counter/metric you would monitor in a real"
                + " adaptation."),
        """
        Updating status does not make a result terminal: the loop continues and may consume a
        contradictory later outcome. Early returns on S and P make the policy explicit. A loop
        from call 1 through maxAttempts includes the initial call and provides an exact upper
        bound. Only T reaches the next iteration. Repeating the stub's final character keeps the
        local test fixture deterministic and does not justify real retries of permanent errors.
        An equivalent state machine with a break and one final formatting step is also correct
        if it preserves the first terminal result and exact count; it has more state to review.
        Both are O(maxAttempts) time and O(1) extra space. Three outer attempts around four inner
        attempts can issue 12 calls, not 7. A real adaptation should assign retry ownership to one
        layer, classify failures, enforce an overall deadline and observe attempts per logical
        request and exhaustion, using a local stub for regression tests.
        """,
        retryProgram(
            """
            public static String run(String outcomes, int maxAttempts) {
              for (int calls = 1; calls <= maxAttempts; calls++) {
                char outcome = outcomes.charAt(Math.min(calls - 1, outcomes.length() - 1));
                if (outcome == 'S') return "SUCCEEDED " + calls;
                if (outcome == 'P') return "FAILED_PERMANENT " + calls;
              }
              return "FAILED_TRANSIENT " + maxAttempts;
            }
            """));
  }

  private static Task disagreementTask() {
    return new Task(
        "hr-review-disagreement",
        "TEXT",
        "Turn a code-review disagreement into a testable decision",
        """
        Use this fictional situation, or clearly label an anonymized example you choose to supply.
        A teammate proposes a JVM-local lock to stop duplicate reservations. You suspect the
        application will run in two instances. The change is time-sensitive and the review thread
        is becoming repetitive. Both people want correct reservations, but their deployment
        assumptions have not been stated.

        Explain what you would say and do next. Include one clarifying question, one concrete
        experiment or source of evidence, your own next action and how you would communicate a
        decision. Describe an observable result or say what remains unknown. Reflection may name
        something you would change next time. Do not guess the teammate's motives or traits.
        No real employer information, private conversations or protected personal information is
        needed. The rubric assesses specificity and scenario reasoning, not personality or hiring fit.
        """,
        "",
        List.of(),
        List.of(),
        List.of(
            "State the shared technical goal and the deployment assumption that needs"
                + " clarification.",
            "Propose a bounded, concrete evidence step rather than repeating a preference or"
                + " judging a person.",
            "Separate your own next action from the team's decision and communicate the agreed"
                + " tradeoff or uncertainty.",
            "Give an observable outcome or explicitly unknown result and one specific reflection."),
        List.of(
            "What exact question would reveal whether one process or several instances must be"
                + " correct?",
            "How could a small two-instance regression test change the conversation without"
                + " attacking the proposal's author?",
            "If the team still needs a temporary mitigation, how would you record its limit and the"
                + " owner of the durable fix?"),
        List.of(
            "Use a specific situation/action/result/reflection structure, with uncertainty made"
                + " explicit.",
            "Give example wording and a test or evidence step.",
            "Keep the response focused on actions and tradeoffs; a fictional answer is valid when"
                + " labeled."),
        """
        One useful answer says: 'We both want each seat reserved once. Are two application instances
        in scope for this release? I can reproduce two competing reservations against a shared test
        database and compare the local lock with a database-enforced invariant.' The learner can own
        that test, agree on a short timebox, then summarize what it showed and what it did not prove.
        If a temporary mitigation is chosen, record its deployment assumption, owner and removal
        condition rather than presenting it as a durable distributed guarantee. An observable result
        can be a failing/passing regression or a documented unresolved risk; invented success is not
        required. Another valid approach is a short paired design review before the experiment when
        the deployment assumption is already documented. The useful reflection is concrete, such as
        stating the multi-instance requirement earlier. Review does not infer either person's character.
        """,
        "");
  }

  private static Task prioritizationTask() {
    return new Task(
        "hr-capacity-prioritization",
        "TEXT",
        "Make a feasible plan when three promises do not fit",
        """
        This is a fictional planning conversation. You have 90 minutes before a scheduled update.
        A: a report endpoint is failing for 40% of synthetic requests; a mitigation investigation is
        estimated at 30 minutes, with no promise yet that the underlying cause will be fixed.
        B: a 25-minute correctness review is due today and blocks tomorrow's release preparation.
        C: a feature-demo preparation request is estimated at 60 minutes and is wanted for the update.
        Assume you cannot silently extend the 90 minutes or count someone else's time as available.

        Propose a first plan and a short stakeholder update. Explain the impact-based order, what
        you will timebox, what you would ask to delegate or reduce, and when you would reassess.
        Supply actual minutes; 30 + 25 + 60 = 115, so all three full scopes do not fit. State the
        shortfall rather than promising them all. Then explain how the plan changes if the first
        15 minutes show that the mitigation needs a specialist who is not yet available.

        There is no single correct priority order without further assumptions. Evaluate the evidence,
        communicate limits and give a feasible action plan. Do not supply personal or employer data.
        """,
        "",
        List.of(
            new Example(
                "90 minutes available; requested scopes 30, 25 and 60 minutes",
                "25 minutes of requested work do not fit",
                "115 requested minus 90 available is a capacity shortfall, not a reason to invent"
                    + " extra time.")),
        List.of(),
        List.of(
            "Identify the 25-minute shortfall and distinguish mitigation investigation from a"
                + " guaranteed fix.",
            "Explain priorities using stated impact, urgency and dependency, with a plan whose own"
                + " allocations fit 90 minutes.",
            "Give a concrete communication, delegation or scope-reduction request and a"
                + " reassessment time.",
            "Adapt explicitly to the unavailable-specialist constraint while preserving ownership"
                + " and reporting uncertainty."),
        List.of(
            "Which assumption would you clarify before committing to the demo, and what exactly"
                + " would you reduce?",
            "What will you tell stakeholders if the 30-minute investigation produces evidence but"
                + " no mitigation?",
            "After 15 minutes the specialist is unavailable: which action can you still own, and"
                + " when is the next update?"),
        List.of(
            "Include a minute-by-minute allocation or a small table, plus a concise update"
                + " message.",
            "State what is deferred, delegated only with agreement, or reduced in scope.",
            "Show the revised plan under the new constraint without claiming a result that has not"
                + " happened."),
        """
        For example, propose a 30-minute investigation/mitigation timebox, 25 minutes for the blocking
        correctness review, 20 minutes to prepare a smaller existing-feature walkthrough, and 15
        minutes for communication and contingency: 90 total. Ask the demo owner to accept that smaller
        scope, or negotiate an alternative; do not assume consent or that an absent teammate can take
        work. This is one valid plan, not a universal ordering rule. The update should distinguish the
        endpoint's observed failure rate, the next investigation step and the unknown recovery time.
        If a specialist is needed after 15 minutes, record the evidence and contact path, propose a
        safe containment only if its limits are understood, agree an escalation owner and next update,
        then reallocate the remaining 75 minutes rather than repeating the original promise. Another
        reasonable plan delegates an agreed task to an available teammate or postpones the demo.
        The review checks explicit capacity, actions and communication, not confidence, personality,
        protected characteristics or whether a real employer would select the learner.
        """,
        "");
  }

  private static String batchProgram(String function) {
    return """
    import java.io.*;
    public class Main {
    %s
      public static void main(String[] args) throws Exception {
        FastInput input = new FastInput(System.in);
        int n = (int) input.nextLong();
        long budget = input.nextLong();
        int[] costs = new int[n];
        for (int i = 0; i < n; i++) costs[i] = (int) input.nextLong();
        long[] result = longestBatch(costs, budget);
        System.out.println(result[0] + " " + result[1] + " " + result[2]);
      }
      private static final class FastInput {
        private final InputStream in;
        FastInput(InputStream in) { this.in = new BufferedInputStream(in); }
        long nextLong() throws IOException {
          int c; do { c = in.read(); } while (c >= 0 && c <= 32);
          if (c < 0) throw new EOFException("Missing input");
          boolean negative = c == '-';
          if (negative) c = in.read();
          long value = 0;
          while (c >= '0' && c <= '9') { value = value * 10 + c - '0'; c = in.read(); }
          return negative ? -value : value;
        }
      }
    }
    """
        .formatted(function);
  }

  private static String retryProgram(String function) {
    return """
    import java.util.Scanner;
    public class Main {
    %s
      public static void main(String[] args) {
        Scanner input = new Scanner(System.in);
        int maxAttempts = input.nextInt();
        String outcomes = input.next();
        System.out.println(run(outcomes, maxAttempts));
      }
    }
    """
        .formatted(function);
  }
}
