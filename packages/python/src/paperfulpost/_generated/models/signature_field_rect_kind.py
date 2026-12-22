from enum import StrEnum

class SignatureFieldRectKind(StrEnum):
    DATE = "date"
    SIGN = "sign"

    def __str__(self) -> str:
        return str(self.value)
