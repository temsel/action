from shop.money import show


def test_show_pads_cents():
    assert show(1305) == "13.05 EUR"


def test_show_whole():
    assert show(1800) == "18.00 EUR"
