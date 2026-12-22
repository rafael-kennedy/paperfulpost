from enum import StrEnum

class QuoteCreateOriginalType1Disposition(StrEnum):
    HOLD = "hold"

    def __str__(self) -> str:
        return str(self.value)
