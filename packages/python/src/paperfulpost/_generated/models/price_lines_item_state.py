from enum import StrEnum

class PriceLinesItemState(StrEnum):
    REFUNDABLE = "refundable"
    REFUNDED = "refunded"
    SETTLED = "settled"

    def __str__(self) -> str:
        return str(self.value)
