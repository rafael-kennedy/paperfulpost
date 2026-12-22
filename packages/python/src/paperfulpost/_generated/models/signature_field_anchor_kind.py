from enum import Enum

class SignatureFieldAnchorKind(str, Enum):
    DATE = "date"
    SIGN = "sign"

    def __str__(self) -> str:
        return str(self.value)
