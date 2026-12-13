package com.quavik;

import static com.quavik.Db.*;
import static com.quavik.InterviewStudioService.*;

import java.time.*;
import java.util.*;

/** Records model proposals against evidence the owner actually saved; this is not a skill grade. */
final class InterviewQuestionFlow {
  private final Db db;
  private final Clock clock;

  InterviewQuestionFlow(Db db, Clock clock) {
    this.db = db;
    this.clock = clock;
  }

  Map<String, Object> state(String round) {
    var rows =
        db.rows(
            "select kind,main_position from ai_interview_questions where round_id=? order by"
                + " position",
            round);
    int main = (int) rows.stream().filter(r -> r.get("kind").equals("MAIN")).count();
    long probes =
        rows.stream()
            .filter(
                r ->
                    r.get("kind").equals("FOLLOW_UP")
                        && ((Number) r.get("mainPosition")).intValue() == main)
            .count();
    return Map.of(
        "version",
        1,
        "warmupLimit",
        1,
        "mainLimit",
        4,
        "probesPerMainLimit",
        3,
        "totalLimit",
        17,
        "questionsAsked",
        rows.size(),
        "mainQuestionsAsked",
        main,
        "probesForCurrentMain",
        probes);
  }

  Map<String, Object> accept(
      Map<String, Object> session, Map<String, Object> round, Map<String, Object> args) {
    if (!Set.of(
            "question",
            "questionKind",
            "groundedIn",
            "evidenceQuote",
            "artifactId",
            "artifactVersion")
        .containsAll(args.keySet())) throw error(400, "Unexpected question proposal field");
    String question = str(args.get("question"), 1600).trim();
    String kind = choice(args.get("questionKind"), "WARMUP", "MAIN", "FOLLOW_UP");
    if (question.isBlank()) throw error(400, "Question must not be empty");
    String roundId = round.get("id").toString();
    var prior =
        db.rows("select * from ai_interview_questions where round_id=? order by position", roundId);
    String normalized = normalize(question);
    if (prior.stream()
        .anyMatch(p -> normalize(p.get("questionText").toString()).equals(normalized)))
      throw error(409, "Repeat or clarify the current question without creating another question");
    if (prior.size() >= 17)
      throw error(409, "Question coverage complete; request learner confirmation to review");
    boolean continuing = prior.isEmpty() && ((Number) round.get("questionCount")).intValue() > 0;
    if (prior.isEmpty() && !continuing && !kind.equals("WARMUP"))
      throw error(409, "Begin this round with one short warmup");
    if ((!prior.isEmpty() || continuing) && kind.equals("WARMUP"))
      throw error(409, "The round warmup already happened");
    long previousSequence =
        prior.isEmpty() ? 0 : ((Number) prior.getLast().get("createdSequence")).longValue();
    if (continuing)
      previousSequence =
          ((Number)
                  db.one(
                          "select coalesce(max(sequence_no),0) as n from ai_interview_events where"
                              + " round_id=? and kind='TOOL_ACCEPTED' and"
                              + " text_content='askQuestion'",
                          roundId)
                      .get("n"))
              .longValue();
    var answers =
        db.rows(
            "select sequence_no,text_content from ai_interview_events where round_id=? and"
                + " role='LEARNER' and kind='TRANSCRIPT_FINAL' and sequence_no>? order by"
                + " sequence_no desc limit 1",
            roundId,
            previousSequence);
    if ((!prior.isEmpty() || continuing) && answers.isEmpty())
      throw error(
          409,
          "Wait for the learner's current answer transcription; do not stack another question");
    int main = (int) prior.stream().filter(p -> p.get("kind").equals("MAIN")).count();
    if (kind.equals("MAIN") && ++main > 4) throw error(409, "Main-question coverage limit reached");
    String evidenceKind = null, quote = null;
    var artifactReference = new LinkedHashMap<String, Object>();
    Long answerSequence =
        answers.isEmpty() ? null : ((Number) answers.getFirst().get("sequenceNo")).longValue();
    if (kind.equals("FOLLOW_UP")) {
      int currentMain = main;
      if (main == 0
          || prior.stream()
                  .filter(
                      p ->
                          p.get("kind").equals("FOLLOW_UP")
                              && ((Number) p.get("mainPosition")).intValue() == currentMain)
                  .count()
              >= 3)
        throw error(
            409,
            "At most three useful probes per main question; continue coverage or request review");
      evidenceKind = choice(args.get("groundedIn"), "ANSWER", "CODE", "WHITEBOARD", "RESUME");
      quote = args.get("evidenceQuote") == null ? null : str(args.get("evidenceQuote"), 160).trim();
      if (quote != null && normalize(quote).length() < (evidenceKind.equals("CODE") ? 2 : 8))
        throw error(400, "Cite a specific saved evidence excerpt");
      String evidence;
      if (evidenceKind.equals("ANSWER")) {
        if (quote == null) throw error(400, "An actual answer excerpt is required");
        evidence = answers.getFirst().get("textContent").toString();
        if (normalize(evidence).length() < 20)
          throw error(409, "Clarify this brief answer before probing a new constraint");
      } else if (evidenceKind.equals("RESUME")) {
        if (quote == null) throw error(400, "An actual approved profile excerpt is required");
        evidence =
            db.stringify(
                map(
                    db.parse(session.get("setupJson").toString())
                        .getOrDefault("approvedProfileSnapshot", Map.of())));
      } else {
        String artifactKind = evidenceKind.equals("CODE") ? "CODE" : "WHITEBOARD";
        var artifacts =
            db.rows(
                "select id,version,content from ai_interview_artifacts where round_id=? and kind=?",
                roundId,
                artifactKind);
        if (artifacts.isEmpty()) throw error(409, "Save the actual artifact before probing it");
        if (args.get("artifactId") != null
            && !Objects.equals(args.get("artifactId"), artifacts.getFirst().get("id")))
          throw error(400, "Use the current owned artifact");
        if (args.get("artifactVersion") != null
            && (!(args.get("artifactVersion") instanceof Integer
                    || args.get("artifactVersion") instanceof Long)
                || ((Number) args.get("artifactVersion")).longValue()
                    != ((Number) artifacts.getFirst().get("version")).longValue()))
          throw error(409, "Reload the current artifact version before probing it");
        var content = db.parse(artifacts.getFirst().get("content").toString());
        content.remove("snapshotBase64");
        content.remove("pngDataUrl");
        if (quote == null) {
          if (args.get("artifactId") == null || args.get("artifactVersion") == null)
            throw error(400, "Reference the exact current artifact ID and version");
          String taskKind =
              map(db.parse(round.get("taskJson").toString())).getOrDefault("kind", "").toString();
          if (!artifactKind.equals(taskKind)
              && !artifactKind.equals(round.get("taskKind"))
              && !(artifactKind.equals("CODE") && "CODING".equals(round.get("taskKind"))))
            throw error(409, "Open the current authored task before referencing its artifact");
          if (!usableArtifact(artifactKind, content))
            throw error(409, "An empty diagram, blank image or empty source is not evidence");
          artifactReference.put("groundingMethod", "ARTIFACT_REFERENCE");
        }
        artifactReference.put("artifactId", artifacts.getFirst().get("id"));
        artifactReference.put("artifactVersion", artifacts.getFirst().get("version"));
        evidence = db.stringify(content);
      }
      if (quote != null && !normalize(evidence).contains(normalize(quote)))
        throw error(
            409,
            "The cited excerpt is not present in saved evidence; wait for transcription or clarify"
                + " without inventing facts");
    }
    long sequence =
        ((Number)
                db.one(
                        "select next_sequence from ai_interview_sessions where id=?",
                        session.get("id"))
                    .get("nextSequence"))
            .longValue();
    db.update(
        "insert into"
            + " ai_interview_questions(id,round_id,position,kind,main_position,question_text,question_hash,evidence_kind,evidence_quote,answer_sequence,created_sequence,created_at)"
            + " values(?,?,?,?,?,?,?,?,?,?,?,?)",
        id(),
        roundId,
        prior.size() + 1,
        kind,
        main,
        question,
        hash(normalized),
        evidenceKind,
        quote,
        answerSequence,
        sequence,
        clock.instant().atOffset(ZoneOffset.UTC));
    db.update(
        "update ai_interview_rounds set"
            + " current_question=?,question_count=question_count+1,followup_count=followup_count+?,task_kind=case"
            + " when task_kind in ('CODING','WHITEBOARD') then task_kind else 'VOICE_QUESTION' end"
            + " where id=?",
        question,
        kind.equals("FOLLOW_UP") ? 1 : 0,
        roundId);
    var result = new LinkedHashMap<String, Object>();
    result.put("question", question);
    result.put("questionKind", kind);
    result.put("questionFlow", state(roundId));
    if (evidenceKind != null) {
      result.put("groundedIn", evidenceKind);
      result.put("evidenceQuote", quote);
      result.put("answerSequence", answerSequence);
      result.put("groundingMethod", quote == null ? "ARTIFACT_REFERENCE" : "QUOTE");
      result.putAll(artifactReference);
    }
    return result;
  }

  static boolean usableArtifact(String kind, Map<String, Object> content) {
    if (kind.equals("CODE")) return content.get("code") instanceof String code && !code.isBlank();
    if (!(content.get("board") instanceof Map<?, ?> board)
        || !(board.get("objects") instanceof List<?> objects)) return false;
    return objects.stream()
        .filter(v -> v instanceof Map<?, ?>)
        .map(v -> (Map<?, ?>) v)
        .anyMatch(
            o -> {
              if ("stroke".equals(o.get("type"))
                  && o.get("points") instanceof List<?> points
                  && points.size() >= 2)
                return points.stream().anyMatch(p -> !Objects.equals(p, points.getFirst()));
              if ("text".equals(o.get("type")))
                return o.get("text") instanceof String text && !text.isBlank();
              if ("rect".equals(o.get("type")))
                return o.get("width") instanceof Number w
                    && w.doubleValue() >= 1
                    && o.get("height") instanceof Number h
                    && h.doubleValue() >= 1;
              if ("arrow".equals(o.get("type")))
                return o.get("x1") instanceof Number
                    && o.get("y1") instanceof Number
                    && o.get("x2") instanceof Number
                    && o.get("y2") instanceof Number
                    && (!Objects.equals(o.get("x1"), o.get("x2"))
                        || !Objects.equals(o.get("y1"), o.get("y2")));
              return false;
            });
  }

  static String normalize(String s) {
    return s.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+", "");
  }
}
