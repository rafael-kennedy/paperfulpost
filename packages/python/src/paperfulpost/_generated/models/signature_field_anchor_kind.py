from enum import StrEnum

class SignatureFieldAnchorKind(StrEnum):
    DATE = "date"
    SIGN = "sign"

    def __str__(self) -> str:
        return str(self.value)
