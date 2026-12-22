from enum import Enum

class PriceCurrency(str, Enum):
    USD = "usd"

    def __str__(self) -> str:
        return str(self.value)
