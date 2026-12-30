def line_total(item: dict[str, int]) -> int:
    return item["price_cents"] * item["quantity"]


def price_label(cents: int) -> str:
    return f"${cents / 100:.2f}"


def cart_total(items: list[dict[str, int]], discount_percent: int = 0) -> int:
    subtotal = sum(line_total(item) for item in items)
    return round(subtotal * (1 - discount_percent / 100))


SAMPLE_ITEMS = [
    {"name": "Notebook", "price_cents": 1250, "quantity": 2},
    {"name": "Pen", "price_cents": 350, "quantity": 1},
]

sample_total = cart_total(SAMPLE_ITEMS, 10)


def report_line(cents: int) -> str:
    return f"{price_label(cents)} (total {cart_total(SAMPLE_ITEMS, 10) / 1000})"


notebook = next((item for item in SAMPLE_ITEMS if item["name"] == "Notebook"), None)
notebook_total = line_total(notebook)

SAMPLE_LINE = report_line(2850)
