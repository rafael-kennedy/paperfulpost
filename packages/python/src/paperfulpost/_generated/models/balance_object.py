from enum import Enum

class BalanceObject(str, Enum):
    BALANCE = "balance"

    def __str__(self) -> str:
        return str(self.value)
