from shop.cart import count, total

ITEMS = [{"price": 450, "quantity": 3}, {"price": 450, "quantity": 1}]


def test_total_counts_quantity():
    assert total(ITEMS) == 1800


def test_total_of_nothing_is_zero():
    assert total([]) == 0


def test_count():
    assert count(ITEMS) == 4
