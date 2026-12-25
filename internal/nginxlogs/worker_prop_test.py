import datetime
import os
import random
import tempfile
import unittest

import worker


class WorkerPropertyTests(unittest.TestCase):
    """Property tests for historical nginx log export bugs: 9bab2ae, 82d392f, 5defb75."""

    def test_prop_log_name_precision(self):
        rng = random.Random(92026)
        valid_bases = ["access.log", "error.log"]
        bad_suffixes = [".gz", ".zst", ".tar", ".bak", ".old", ".2026-10-15", ".1.gz", "-20261015"]
        for i in range(150):
            base = rng.choice(valid_bases)
            self.assertIsNotNone(worker.LOG_NAME.fullmatch(base))
            rotated = f"{base}.{rng.randint(1, 9999)}"
            self.assertIsNotNone(worker.LOG_NAME.fullmatch(rotated))
            bad = f"{base}{rng.choice(bad_suffixes)}"
            self.assertIsNone(worker.LOG_NAME.fullmatch(bad), f"unexpected match: {bad}")
            other = f"custom-{i}.log"
            self.assertIsNone(worker.LOG_NAME.fullmatch(other), f"unexpected match: {other}")

    def test_prop_mtime_day_filtering_independent_of_content(self):
        rng = random.Random(82392)
        target_day = datetime.date(2026, 10, 15)
        for trial in range(25):
            with tempfile.TemporaryDirectory() as root:
                expected = set()
                for j in range(12):
                    is_valid_name = rng.random() < 0.65
                    if is_valid_name:
                        name = rng.choice(["access.log", "error.log"]) + (f".{j}" if j > 0 else "")
                    else:
                        name = f"access.log.{j}.gz"
                    day_offset = rng.choice([-2, -1, 0, 1, 2])
                    file_day = target_day + datetime.timedelta(days=day_offset)
                    ts = datetime.datetime(file_day.year, file_day.month, file_day.day, 12, j % 59, 0).timestamp()
                    full = os.path.join(root, name)
                    # Deliberately write misleading dates / binary bytes inside the file.
                    payload = b"\x00\xff 1999-01-01 wrong date content\n" * rng.randint(1, 5)
                    with open(full, "wb") as f:
                        f.write(payload)
                    os.utime(full, (ts, ts))
                    if is_valid_name and day_offset == 0:
                        expected.add(name)

                # Symlink to a valid log must never be included.
                target_file = os.path.join(root, "outside.txt")
                with open(target_file, "wb") as f:
                    f.write(b"sym")
                sym = os.path.join(root, "access.log.9999")
                os.symlink(target_file, sym)

                files = []
                try:
                    if not expected:
                        with self.assertRaises(RuntimeError):
                            worker.inventory(root, files, day=target_day)
                    else:
                        worker.inventory(root, files, day=target_day)
                        got_names = {name for name, _, _ in files}
                        self.assertEqual(got_names, expected, f"trial {trial}: mtime-day mismatch")
                finally:
                    for _, fd, _ in files:
                        os.close(fd)

    def test_prop_archive_bound_monotone(self):
        rng = random.Random(5075)
        class FakeStat:
            def __init__(self, sz):
                self.st_size = sz
        for _ in range(100):
            s1 = rng.randint(0, 10**9)
            s2 = s1 + rng.randint(0, 10**9)
            b1 = worker.archive_bound([("access.log", 0, FakeStat(s1))])
            b2 = worker.archive_bound([("access.log", 0, FakeStat(s2))])
            self.assertGreaterEqual(b1, 0)
            self.assertGreaterEqual(b2, b1)


if __name__ == "__main__":
    unittest.main()
