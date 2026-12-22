from enum import StrEnum

class PriceCurrency(StrEnum):
    USD = "usd"

    def __str__(self) -> str:
        return str(self.value)
