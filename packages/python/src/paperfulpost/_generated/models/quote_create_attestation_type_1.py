from enum import StrEnum

class QuoteCreateAttestationType1(StrEnum):
    FALSE = "false"
    TRUE = "true"

    def __str__(self) -> str:
        return str(self.value)
