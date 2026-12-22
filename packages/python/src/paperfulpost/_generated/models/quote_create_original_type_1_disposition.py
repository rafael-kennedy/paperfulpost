from enum import Enum

class QuoteCreateOriginalType1Disposition(str, Enum):
    HOLD = "hold"

    def __str__(self) -> str:
        return str(self.value)
