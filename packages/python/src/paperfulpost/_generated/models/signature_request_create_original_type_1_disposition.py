from enum import Enum

class SignatureRequestCreateOriginalType1Disposition(str, Enum):
    HOLD = "hold"

    def __str__(self) -> str:
        return str(self.value)
