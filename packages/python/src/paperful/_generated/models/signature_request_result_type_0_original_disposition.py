from enum import StrEnum

class SignatureRequestResultType0OriginalDisposition(StrEnum):
    DESTROY = "destroy"
    HOLD = "hold"

    def __str__(self) -> str:
        return str(self.value)
