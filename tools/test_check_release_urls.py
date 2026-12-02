"""The addresses the release checklist names (tools/check_release_urls.py). No network: the checklist
is read from the tree and the release, its Latest and every response are made up here."""
import contextlib
import io
import os
import sys
import unittest
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import check_release_urls as cu  # noqa: E402

CHECKLIST = Path(cu.CHECKLIST).read_text(encoding="utf-8")
URLS = cu.checklist_urls(CHECKLIST)
TAGGED = [u for u in URLS if cu.address(u)[0] == "tagged"]
LATEST = [u for u in URLS if cu.address(u)[0] == "latest"]
RELEASE_TAG = cu.address(TAGGED[0])[1]
# The sizes the release gives each file it carries, keyed by name. The numbers are made up: what is
# tested is that the address is compared with the release's own size.
SIZES = {cu.address(url)[2]: 1000 + index for index, url in enumerate(TAGGED)}


def release(tag=RELEASE_TAG, sizes=SIZES):
    return {"tag_name": tag, "prerelease": True, "draft": False,
            "assets": [{"name": name, "size": size} for name, size in sizes.items()]}


def answers(overrides=None, latest=None):
    """What each address returns when everything is right: the tagged files answer with their size,
    and the latest ones 404 because no release is marked Latest (or answer with it when `latest` says
    a release is)."""
    out = {url: (200, SIZES[cu.address(url)[2]]) for url in TAGGED}
    out.update({url: (404, None) for url in LATEST})
    if latest:
        out.update({url: (200, SIZES[cu.address(url)[2]]) for url in LATEST})
    out.update(overrides or {})
    return out


def check(*args):
    """cu.check, without its ok/FAIL lines in the test output."""
    with contextlib.redirect_stdout(io.StringIO()):
        return cu.check(*args)


def head(known):
    def head(url):
        status, size = known[url]
        return status, ({} if size is None else {"content-length": str(size)})
    return head


class TheChecklistIsTheList(unittest.TestCase):
    def test_it_reads_every_release_address_once(self):
        self.assertTrue(URLS, "the checklist names no release address")
        self.assertEqual(len(URLS), len(set(URLS)), "an address is listed twice")
        self.assertTrue(TAGGED, "the checklist names no tag-pinned address")
        self.assertTrue(LATEST, "the checklist names no latest address")

    def test_a_tagged_address_carries_the_release_tag_and_a_latest_one_does_not(self):
        self.assertEqual({cu.address(url)[1] for url in TAGGED}, {RELEASE_TAG})
        self.assertEqual({cu.address(url)[1] for url in LATEST}, {None})


class TheAnswers(unittest.TestCase):
    def test_a_pre_release_is_ok_when_latest_is_missing_and_the_files_are_there(self):
        self.assertEqual(check(URLS, RELEASE_TAG, release(), None, head(answers())), [])

    def test_a_latest_address_that_answers_while_there_is_no_latest_is_a_problem(self):
        url = LATEST[0]
        problems = check(URLS, RELEASE_TAG, release(), None, head(answers({url: (200, 1234)})))
        self.assertEqual(len(problems), 1)
        self.assertIn("must answer 404", problems[0])

    def test_a_missing_file_is_a_problem(self):
        url = TAGGED[0]
        problems = check(URLS, RELEASE_TAG, release(), None, head(answers({url: (404, None)})))
        self.assertEqual(len(problems), 1)
        self.assertIn("must answer 200", problems[0])

    def test_a_wrong_size_is_a_problem(self):
        url = TAGGED[0]
        name = cu.address(url)[2]
        problems = check(URLS, RELEASE_TAG, release(), None, head(answers({url: (200, SIZES[name] - 1)})))
        self.assertEqual(len(problems), 1)
        self.assertIn(str(SIZES[name] - 1), problems[0])
        self.assertIn(str(SIZES[name]), problems[0])

    def test_a_latest_release_that_carries_the_file_must_answer(self):
        latest = release(tag="v9.9.9")
        self.assertEqual(check(URLS, RELEASE_TAG, release(), latest, head(answers(latest=True))), [])
        url = LATEST[0]
        problems = check(URLS, RELEASE_TAG, release(), latest, head(answers({url: (404, None)}, latest=True)))
        self.assertEqual(len(problems), 1)
        self.assertIn("must answer 200", problems[0])

    def test_a_file_the_release_does_not_carry_is_a_problem(self):
        absent = cu.SITE + "download/" + RELEASE_TAG + "/absent.bin"
        problems = check([absent], RELEASE_TAG, release(), None, head({absent: (200, 1)}))
        self.assertEqual(len(problems), 1)
        self.assertIn("is not an asset", problems[0])

    def test_an_address_from_another_tag_is_a_problem(self):
        url = cu.SITE + "download/v0.0.1/install.ps1"
        problems = check([url], RELEASE_TAG, release(), None, head({url: (200, SIZES["install.ps1"])}))
        self.assertEqual(len(problems), 1)
        self.assertIn("the release is " + RELEASE_TAG, problems[0])


if __name__ == "__main__":
    unittest.main()
