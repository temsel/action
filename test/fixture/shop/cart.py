def total(items):
    """Sum of price times quantity, in cents."""
    return sum(item["price"] * item["quantity"] for item in items)


def count(items):
    return sum(item["quantity"] for item in items)
