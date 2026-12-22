from enum import StrEnum

class SignatureRequestOptionsOriginal(StrEnum):
    DESTROY = "destroy"
    HOLD = "hold"

    def __str__(self) -> str:
        return str(self.value)
