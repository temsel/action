def show(cents):
    """1350 -> '13.50 EUR'"""
    return f"{cents // 100}.{cents % 100:02d} EUR"
