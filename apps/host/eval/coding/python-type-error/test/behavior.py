import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from usage import SAMPLE_LINE, report_line, sample_total

assert sample_total == 2565, sample_total
assert report_line(2850) == "$28.50 (total 25.65)", report_line(2850)
assert SAMPLE_LINE == "$28.50 (total 25.65)", SAMPLE_LINE
print("behavior tests passed")
