"""The model-probe guard: a live engine stops the probe at once, low memory is waited for, then the probe aborts.

    python tools/test_model_probe_guard.py
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import model_probe_guard as G  # noqa: E402

MIB = 1024


class Clock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds


class MemoryRules(unittest.TestCase):
    def test_enough_ram_and_vram(self):
        memory = G.Memory(16 * 1024, (G.Card(0, "card", 15 * 1024),))
        self.assertEqual(G.memory_issues(memory, 8 * 1024, 15 * 1024), [])

    def test_low_ram_and_vram_name_the_numbers(self):
        memory = G.Memory(2 * 1024, (G.Card(0, "card", 12 * 1024),))
        issues = G.memory_issues(memory, 8 * 1024, 15 * 1024)
        self.assertIn("RAM: 2.0 GiB free < 8.0 GiB needed", issues)
        self.assertIn("GPU 0 (card): 12.0 GiB free < 15.0 GiB needed", issues)

    def test_unknown_vram_and_missing_card_abort(self):
        self.assertTrue(G.memory_issues(G.Memory(16 * 1024, (G.Card(0, "card", None),)), 0, 4 * 1024))
        self.assertTrue(G.memory_issues(G.Memory(16 * 1024, ()), 0, 4 * 1024))
        self.assertEqual(G.memory_issues(G.Memory(16 * 1024, ()), 0, 0), [])

    def test_engine_names(self):
        for name in ("nostroma.exe", "nostroma", "nostroma-split-2.exe", "nostroma-vision.exe"):
            self.assertTrue(G._is_engine_name(name), name)
        for name in ("python.exe", "node.exe", "nostroma-tool.exe"):
            self.assertFalse(G._is_engine_name(name), name)


class Run(unittest.TestCase):
    def run_guard(self, memories, *, engines=(), started_after_wait=None, engine_reads=None, wait_s=10, clock=None):
        clock = clock or Clock()
        it = iter(memories)
        seen = []
        reads = 0
        engine_it = iter(engine_reads) if engine_reads is not None else None

        def read_engines():
            nonlocal reads
            reads += 1
            if engine_it is not None:
                return list(next(engine_it))
            return list(engines) if reads == 1 or started_after_wait is None else list(started_after_wait)

        rc = G.run(ram_gib=8, vram_gib=4, wait_s=wait_s, poll_s=2,
                   read_engines_fn=read_engines,
                   read_memory_fn=lambda _gpus: next(it),
                   say=seen.append, clock=clock, sleep=clock.sleep)
        return rc, seen, clock

    def test_a_live_engine_aborts_without_reading_memory(self):
        rc, said, _ = self.run_guard([], engines=[G.Engine(123, "nostroma.exe", "nostroma.exe --serve")])
        self.assertEqual(rc, 1)
        self.assertTrue(any("pid 123 nostroma.exe" in line for line in said))

    def test_low_memory_is_waited_for_until_it_is_enough(self):
        low = G.Memory(2 * 1024, (G.Card(0, "card", 1 * 1024),))
        ok = G.Memory(16 * 1024, (G.Card(0, "card", 8 * 1024),))
        rc, said, clock = self.run_guard([low, ok])
        self.assertEqual(rc, 0)
        self.assertEqual(clock.now, 2, "one two-second poll")
        self.assertTrue(any("waiting" in line for line in said))
        self.assertTrue(any("OK after 2 s" in line for line in said))

    def test_an_engine_that_starts_during_the_wait_aborts_before_ok(self):
        low = G.Memory(2 * 1024, (G.Card(0, "card", 1 * 1024),))
        ok = G.Memory(16 * 1024, (G.Card(0, "card", 8 * 1024),))
        engine = G.Engine(456, "nostroma.exe", "nostroma.exe --serve")
        rc, said, _ = self.run_guard([low, ok], started_after_wait=[engine])
        self.assertEqual(rc, 1)
        self.assertTrue(any("pid 456 nostroma.exe" in line for line in said))
        self.assertFalse(any("OK after" in line for line in said))

    def test_an_engine_that_starts_on_a_later_memory_poll_aborts_there(self):
        low = G.Memory(2 * 1024, (G.Card(0, "card", 1 * 1024),))
        engine = G.Engine(789, "nostroma.exe", "nostroma.exe --serve")
        rc, said, clock = self.run_guard([low] * 10, engine_reads=[[], [], [engine]])
        self.assertEqual(rc, 1)
        self.assertTrue(any("pid 789 nostroma.exe" in line for line in said))
        self.assertEqual(clock.now, 2, "the first poll waited; the second poll saw the engine")
        self.assertTrue(any("waiting" in line for line in said))
        self.assertFalse(any("ABORT after 10" in line for line in said), "the guard did not wait for the memory timeout")

    def test_memory_that_never_frees_aborts_after_the_wait(self):
        low = G.Memory(1 * 1024, (G.Card(0, "card", 1 * 1024),))
        rc, said, clock = self.run_guard([low] * 10)
        self.assertEqual(rc, 1)
        self.assertGreaterEqual(clock.now, 10)
        self.assertTrue(any("ABORT after" in line for line in said))

    def test_memory_that_cannot_be_read_aborts(self):
        def broken(_gpus):
            raise OSError("no counter")
        seen = []
        rc = G.run(read_engines_fn=lambda: [], read_memory_fn=broken, say=seen.append, wait_s=0, ram_gib=1, vram_gib=1)
        self.assertEqual(rc, 1)
        self.assertTrue(any("memory could not be read" in line for line in seen))

    def test_a_process_list_that_cannot_be_read_aborts(self):
        def broken():
            raise OSError("access denied")
        seen = []
        rc = G.run(read_engines_fn=broken, read_memory_fn=lambda _g: G.Memory(16 * 1024, ()), say=seen.append,
                   ram_gib=0, vram_gib=0)
        self.assertEqual(rc, 1)
        self.assertTrue(any("process list could not be read" in line for line in seen))


if __name__ == "__main__":
    unittest.main()
