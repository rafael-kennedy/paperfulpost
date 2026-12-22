from enum import StrEnum

class SignatureRequestCreateOriginalType1Disposition(StrEnum):
    HOLD = "hold"

    def __str__(self) -> str:
        return str(self.value)
