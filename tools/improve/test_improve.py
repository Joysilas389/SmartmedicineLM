"""Tests for the improvement pipeline: python -m unittest discover tools/improve"""
import unittest

from improve_lib import (
    ALLOWED_STORES,
    analyse,
    candidates,
    draft_prompt,
    events_from_feedback,
    events_from_records,
    norm_topic,
    pseudonym,
    render_markdown,
    scrub,
)

SALT = "test-salt-0123456789abcdef"


def rec(user, store, data, deleted=False):
    return {"user_id": user, "store": store, "data": data, "deleted": deleted}


class Privacy(unittest.TestCase):
    def test_pseudonyms_are_stable_one_way_and_need_a_real_salt(self):
        a = pseudonym("user-1", SALT)
        self.assertEqual(a, pseudonym("user-1", SALT))
        self.assertNotEqual(a, pseudonym("user-2", SALT))
        self.assertNotIn("user-1", a)
        self.assertNotEqual(a, pseudonym("user-1", SALT + "x"))
        with self.assertRaises(ValueError):
            pseudonym("user-1", "short")

    def test_identifiers_are_scrubbed(self):
        s = scrub("I'm Kofi Mensah, email kofi.m@example.com, call +233 24 920 4110, card GHA-123456789-0, MRN: AB12345 see https://x.y/z")
        for leak in ("kofi.m@example.com", "920 4110", "GHA-123456789-0", "AB12345", "https://", "Kofi Mensah"):
            self.assertNotIn(leak, s)
        self.assertIn("[email]", s)
        self.assertLessEqual(len(scrub("x" * 5000)), 1500)

    def test_documents_and_other_stores_are_never_read(self):
        self.assertNotIn("documents", ALLOWED_STORES)
        self.assertNotIn("chunks", ALLOWED_STORES)
        rows = [
            rec("u1", "documents", {"id": "d1", "title": "First Aid 2026", "text": "copyrighted"}),
            rec("u1", "chunks", {"id": "c1", "text": "copyrighted passage"}),
            rec("u1", "highlights", {"id": "h1", "text": "private note"}),
            rec("u1", "messages", {"id": "m1", "role": "user", "content": "Explain nephrotic syndrome", "concept": "Nephrotic syndrome"}),
        ]
        ev = events_from_records(rows, SALT)
        self.assertEqual([e.kind for e in ev], ["question"])
        self.assertNotIn("copyrighted", " ".join(e.text for e in ev))

    def test_deleted_and_failed_records_are_skipped(self):
        rows = [
            rec("u1", "messages", {"id": "m1", "role": "user", "content": "hi"}, deleted=True),
            rec("u1", "messages", {"id": "m2", "role": "assistant", "content": "x", "error": "failed"}),
        ]
        self.assertEqual(events_from_records(rows, SALT), [])


class Analysis(unittest.TestCase):
    def setUp(self):
        rows = []
        for u in ("u1", "u2", "u3"):
            rows += [
                rec(u, "messages", {"id": f"{u}q", "role": "user", "content": "Teach me nephrotic syndrome", "concept": "Nephrotic syndrome — basics"}),
                rec(u, "messages", {"id": f"{u}a", "role": "assistant", "content": "...", "concept": "Nephrotic syndrome", "rating": "lost", "system": "Renal"}),
                rec(u, "reports", {"id": f"{u}r", "concept": "Digoxin", "note": "Said digoxin improves mortality in HFrEF; it does not."}),
                rec(u, "questions", {"id": f"{u}Q", "concept": "Thyroglossal duct cyst", "subject": "Embryology", "system": "Endocrine"}),
            ]
            for i in range(3):
                rows.append(rec(u, "attempts", {"id": f"{u}t{i}", "questionId": f"{u}Q", "concept": "Thyroglossal duct cyst", "correct": i == 0, "errorType": "" if i == 0 else "knowledge_gap"}))
        self.events = events_from_records(rows, SALT) + events_from_feedback([{"user_id": "u1", "kind": "idea", "message": "More renal please"}], SALT)

    def test_report_finds_confusion_errors_and_hard_topics(self):
        rep = analyse(self.events, min_attempts=5)
        self.assertEqual(rep.learners, 3)
        self.assertEqual(rep.top_topics[0], ("nephrotic syndrome", 3))
        self.assertEqual(rep.confusing[0]["topic"], "nephrotic syndrome")
        self.assertEqual(rep.confusing[0]["lost"], 3)
        self.assertEqual(rep.reported[0]["topic"], "digoxin")
        self.assertEqual(rep.reported[0]["count"], 3)
        self.assertEqual(rep.hardest[0]["topic"], "thyroglossal duct cyst")
        self.assertAlmostEqual(rep.hardest[0]["accuracy"], 0.33, places=2)
        self.assertEqual(rep.by_subject[0]["subject"], "Embryology")
        self.assertEqual(rep.error_types[0], ("knowledge_gap", 6))
        self.assertEqual(rep.feedback, {"idea": 1})
        md = render_markdown(rep)
        self.assertIn("Where learners got lost", md)
        self.assertIn("digoxin", md)

    def test_candidates_need_repeated_signals(self):
        props = candidates(analyse(self.events))
        kinds = {(p.kind, p.topic) for p in props}
        self.assertIn(("correction", "digoxin"), kinds)
        self.assertIn(("teaching", "nephrotic syndrome"), kinds)
        one = candidates(analyse(self.events[:4]))
        self.assertEqual(one, [], "a single learner's report is not enough")

    def test_draft_prompt_carries_evidence_without_identifiers(self):
        p = candidates(analyse(self.events))[0]
        prompt = draft_prompt(p)
        self.assertIn(p.topic, prompt)
        self.assertIn("NO_CHANGE", prompt)
        self.assertNotIn("u1", prompt)

    def test_topics_normalise(self):
        self.assertEqual(norm_topic("Nephrotic Syndrome — basics"), norm_topic("nephrotic syndrome"))
        self.assertEqual(norm_topic("Teach me the RAAS"), "raas")

    def test_existing_proposals_are_filtered_before_drafting(self):
        from improve_lib import filter_existing
        import improve

        props = candidates(analyse(self.events))
        self.assertEqual(len(props), 2)
        remaining = filter_existing(props, {("digoxin", "correction")})
        self.assertEqual([(p.topic, p.kind) for p in remaining], [("nephrotic syndrome", "teaching")])
        self.assertEqual(filter_existing(props, {("digoxin", "correction"), ("nephrotic syndrome", "teaching")}), [])
        self.assertEqual(improve.lookback_days_from(), 90)


if __name__ == "__main__":
    unittest.main()
