from enum import StrEnum

class BalanceCurrency(StrEnum):
    USD = "usd"

    def __str__(self) -> str:
        return str(self.value)
