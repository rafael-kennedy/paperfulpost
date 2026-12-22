from enum import Enum

class PriceLinesItemState(str, Enum):
    REFUNDABLE = "refundable"
    REFUNDED = "refunded"
    SETTLED = "settled"

    def __str__(self) -> str:
        return str(self.value)
